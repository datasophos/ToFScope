"""Create verified PeakData in a new copy; never write to a raw acquisition."""
import hashlib
import json
import logging
import os
import re
from contextlib import contextmanager
from dataclasses import dataclass
from uuid import uuid4

import h5py
import numpy as np

from tofscope.application.analyses import CapacityError
from tofscope.science.raw_peaks import integrate_peak_table
from tofscope.science.vendor_events import EXTRA_SCRATCH_PER_WORD
from tofscope.storage.acquisitions import DatasetRef, SourceChanged
from tofscope.storage.bounded_events import admitted_events, write_events
from tofscope.storage.compact_copy import compact_copy
from tofscope.storage.explorer import decode, integration_parameters, scalar
from tofscope.storage.peak_coverage import incomplete_peak_data
from tofscope.storage.saved_files import (
    COPY_BYTES,
    SavedFile,
    file_id,
    filename,
    reserve_disk,
)


@dataclass(frozen=True)
class PreparationPreview:
    requires_preparation: bool
    generation: str
    shape: tuple[int, int, int, int]
    suggested_filename: str
    required_bytes: int
    assumptions: tuple[str, ...] = ()
    incomplete_peak_data: bool = False


def parameter_assumptions(f):
    warnings = []
    if 'ClockPeriod' not in f['FullSpectra'].attrs:
        warnings.append('Clock period is missing: assume events are sample indices (clock ratio 1).')
    if 'NbrWaveforms' not in f.attrs:
        warnings.append('Waveform count is missing: assume one waveform per pixel.')
    if not re.findall(r'Ch\d+Record\s*=\s*(\d+)', decode(f.attrs.get('Configuration File Contents', b''))):
        warnings.append('Recording-channel settings are missing: assume one active channel.')
    return tuple(warnings)


@contextmanager
def raw_metadata(repository, owner, source, task_id):
    """Preflight decoded metadata and frame scratch before allocation."""
    with repository.access(owner, source) as path, h5py.File(path, 'r') as f:
        repository.validate_layout(f)
        required = ('PeakData/PeakTable', 'FullSpectra/MassAxis', 'FullSpectra/SumSpectrum', 'FullSpectra/EventList')
        if any(name not in f for name in required):
            raise ValueError('Raw preparation requires a peak table, calibrated mass axis, summed spectrum and event list.')
        table, axis, spectrum, raw = (f[name] for name in required)
        event_type = h5py.check_dtype(vlen=raw.dtype)
        if (table.ndim != 1 or not len(table) or table.dtype.hasobject or axis.ndim != 1
                or not len(axis) or axis.dtype.kind not in 'iuf' or spectrum.shape != axis.shape
                or spectrum.dtype.kind not in 'iuf' or raw.ndim != 3
                or event_type is None or np.dtype(event_type).kind not in 'iu'):
            raise ValueError('Unsupported raw acquisition layout.')
        if 'NbrWrites' not in f.attrs or 'NbrSegments' not in f.attrs:
            raise ValueError('Raw preparation requires completed-frame and raster metadata.')
        write_count = float(scalar(f.attrs['NbrWrites']))
        if not np.isfinite(write_count) or not write_count.is_integer():
            raise ValueError('Completed frame count must be a finite integer.')
        writes = int(write_count)
        if not 0 < writes <= raw.shape[0] or any(n <= 0 for n in raw.shape[1:]):
            raise ValueError('Completed frame count exceeds the raw event data.')
        params = integration_parameters(f, reader_defaults=True, vendor=True)
        segment_extent = raw.shape[2] if params.vendor else raw.shape[1]
        if scalar(f.attrs['NbrSegments']) != segment_extent:
            raise ValueError('Raw raster metadata does not match the event list.')
        estimate = table.size * (table.dtype.itemsize * 4 + 1024) + axis.size * 32 + 4096
        with repository.budget.reserve(owner, task_id, int(estimate)):
            records, masses = table[:], axis[:]
            try:
                windows = np.column_stack((records['lower integration limit'], records['upper integration limit'])).astype('float64')
                finite = np.isfinite(records['mass']).all()
                valid_labels = records['label'].dtype.kind == 'S'
            except (ValueError, KeyError, TypeError):
                raise ValueError('Invalid raw peak table.') from None
            if (not finite or not valid_labels or not np.isfinite(windows).all()
                    or np.any(windows[:, 0] >= windows[:, 1]) or not np.isfinite(masses).all()):
                raise ValueError('Raw peak windows and mass calibration must be finite.')
            assumptions = parameter_assumptions(f) if params.vendor is None else ()
            yield f, records, masses, windows, (writes, *raw.shape[1:], len(records)), params, assumptions


def inspect_source(repository, owner, relative_path, location='acquisition'):
    # A cloud file can change identity while the first read hydrates it. No
    # analysis or user-confirmed generation exists yet: inspect a fresh stable
    # snapshot, without weakening generation checks on jobs or open analyses.
    for attempt in range(3):
        try:
            return _inspect_source_once(repository, owner, relative_path, location)
        except SourceChanged:
            if attempt == 2:
                raise SourceChanged('File is still changing or downloading; wait for sync to finish, then open it again.') from None


def _inspect_source_once(repository, owner, relative_path, location):
    provisional = DatasetRef('', '', relative_path, location)
    path = repository.path(owner, provisional)
    source = DatasetRef(hashlib.sha256((repository.salt + str(path)).encode()).hexdigest(),
                        repository.identity(path), relative_path, location, path.name)
    with repository.access(owner, source), h5py.File(path, 'r') as handle:
        repository.validate_layout(handle)
        incomplete = incomplete_peak_data(handle)
        stored = handle.get('PeakData/PeakData')
        stored_shape = None if stored is None else stored.shape
        if stored_shape is not None:
            if len(stored_shape) != 4:
                raise ValueError('Invalid integrated acquisition layout.')
            if not incomplete:
                return source, PreparationPreview(False, source.generation, stored_shape, '', 0)
    try:
        with raw_metadata(repository, owner, source, source.key) as (_, _, _, _, shape, _, assumptions):
            # Admit a source copy and a worst-case frame, then check as compressed
            # output grows instead of reserving an entire uncompressed cube.
            needed = path.stat().st_size + int(np.prod(shape[1:])) * 8 + 64 * 1024**2
            return source, PreparationPreview(True, source.generation, shape, path.stem + '_prepared.h5', needed, assumptions, incomplete)
    except (SourceChanged, CapacityError):
        raise
    except (ValueError, TypeError, OverflowError):
        if stored_shape is None:
            raise
        return source, PreparationPreview(False, source.generation, stored_shape, '', 0,
                                          incomplete_peak_data=True)


def _write_peak_frame(dataset, frame, values):
    # Large frames are stored in one HDF5 chunk per ion channel. Passing
    # contiguous planes avoids strided transfers through the HDF5 chunk cache.
    if values.nbytes >= 32 * 1024**2:
        for channel in range(values.shape[-1]):
            dataset[frame, :, :, channel] = np.ascontiguousarray(values[:, :, channel])
    else:
        dataset[frame] = values


def prepare_copy(repository, files, owner, source, name, required_bytes, cancelled, progress, task_id):
    name = filename(name)
    directory = files.owner_root(owner)
    destination = directory / name
    if os.path.lexists(destination):
        raise FileExistsError('Output already exists; choose a new name.')
    temporary = directory / f'.tmp-{uuid4()}.h5'
    def check():
        if cancelled.is_set():
            raise InterruptedError('Preparation cancelled.')
        repository.assert_current(owner, source)
    try:
        with raw_metadata(repository, owner, source, task_id) as (f, table, axis, windows, shape, params, assumptions):
            def create_peak_data(group, key):
                group.create_dataset(
                    key, shape=shape, dtype='float32', chunks=(1, shape[1], shape[2], 1),
                    compression='gzip', compression_opts=1, shuffle=False,
                )

            check()
            with reserve_disk(directory, required_bytes), repository.budget.reserve(owner, task_id, COPY_BYTES):
                descriptor = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
                os.close(descriptor)
                with h5py.File(temporary, 'w') as out:
                    compact_copy(f, out, check, progress,
                                 lambda n: repository.budget.reserve(owner, task_id, n),
                                 create_peak_data=create_peak_data)
            scratch = int(np.prod(shape[1:])) * 24 + 4096
            digest = hashlib.sha256()
            with repository.budget.reserve(owner, task_id, scratch), h5py.File(temporary, 'r+') as output:
                if assumptions:
                    fs = output['FullSpectra'].attrs
                    if 'ClockPeriod' not in fs:
                        fs['SampleInterval'] = fs.get('SampleInterval', 1.)
                        fs['ClockPeriod'] = fs['SampleInterval']
                    if 'NbrWaveforms' not in output.attrs:
                        output.attrs['NbrWaveforms'] = 1
                    config = decode(output.attrs.get('Configuration File Contents', b''))
                    if not re.findall(r'Ch\d+Record\s*=\s*(\d+)', config):
                        output.attrs['Configuration File Contents'] = config + '\n[ToFScope reconstruction assumptions]\nCh1Record=1\n'
                data = output['PeakData/PeakData']
                raw = f['FullSpectra/EventList']
                target_raw = output['FullSpectra/EventList']
                def reserve(size):
                    return repository.budget.reserve(owner, task_id, size)

                frame_disk = int(np.prod(shape[1:])) * 8 + 64 * 1024**2
                for z in range(raw.shape[0]):
                    check()
                    with admitted_events(raw, z, reserve) as events:
                        raw_disk = events.samples.nbytes + events.lengths.size * 32
                        with reserve_disk(directory, frame_disk + raw_disk):
                            write_events(target_raw, z, events, reserve)
                            if z < shape[0]:
                                check()
                                with reserve(events.samples.size * EXTRA_SCRATCH_PER_WORD):
                                    values = integrate_peak_table(
                                        events, axis, *params, windows, vendor=params.vendor,
                                        detect_uncalibrated_waveforms=params.detect_uncalibrated_waveforms,
                                    )
                                    _write_peak_frame(data, z, values)
                                    digest.update(values)
                                    del values
                    progress('Copying and integrating raw events', z + 1, raw.shape[0])
                output.attrs['NbrPeaks'] = shape[-1]
                group = output.require_group('ToFScope/Preparation')
                group.attrs.update(schema_version=1, algorithm='vendor-events-v1' if params.vendor else 'inclusive-window-counts-v1',
                    source_name=source.name, source_generation=source.generation,
                    completed_frames=shape[0], clock_ratio=params.ratio, normalization=params.normalization,
                    sha256=digest.hexdigest())
                group.attrs['assumptions'] = json.dumps(assumptions)
                output.flush()
            # Verify the written frame values, not merely the dataset dimensions.
            with repository.budget.reserve(owner, task_id, scratch), h5py.File(temporary, 'r') as output:
                verified = hashlib.sha256()
                for z in range(shape[0]):
                    check()
                    verified.update(output['PeakData/PeakData'][z])
                    progress('Verifying integrated data', z + 1, shape[0])
                if verified.hexdigest() != digest.hexdigest() or not np.array_equal(output['PeakData/PeakTable'][:], table):
                    raise ValueError('Prepared peak data verification failed.')
            with temporary.open('r+b') as stream:
                os.fsync(stream.fileno())
            check()
            result = SavedFile(file_id(name), name, temporary.stat().st_size)
        # All source-generation contexts must exit before publication: a
        # post-publication recheck must not label a complete copy as failed.
        if cancelled.is_set():
            raise InterruptedError('Preparation cancelled.')
        os.link(temporary, destination)
        return result
    finally:
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            logging.getLogger(__name__).warning('Could not remove a preparation temporary file.')
