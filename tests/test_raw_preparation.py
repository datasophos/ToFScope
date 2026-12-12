import hashlib
import os
import shutil
import unittest
from contextlib import nullcontext
from dataclasses import replace
from threading import Event
from unittest.mock import patch

import h5py
import numpy as np
from service_fixture import setup_case

from tofscope.api.app import build_services
from tofscope.science.raw_peaks import integrate_peak_table


class RawPreparationTests(unittest.TestCase):
    def setUp(self):
        setup_case(self)
        self.path = self.settings.data_root / 'a.h5'
        with h5py.File(self.path, 'r+') as f:
            del f['PeakData/PeakData']
            # Three completed writes and a deliberately nonempty spare event slot.
            f.attrs['NbrWrites'] = 3
        self.digest = hashlib.sha256(self.path.read_bytes()).hexdigest()
        self.s = build_services(self.settings)
        self.addCleanup(self.s.jobs.shutdown)
        self.addCleanup(self.s.analyses.close_all)

    def preview(self):
        return self.s.preparations.inspect('a', 'a.h5')

    def submit(self, name='prepared.h5'):
        return self.s.preparations.submit('a', 'a.h5', 'acquisition', self.preview().generation, name)

    def test_preparation_syncs_writable_handle(self):
        sync = os.fsync
        def require_writable(fd):
            os.write(fd, b'')
            sync(fd)
        with patch('tofscope.storage.raw_preparation.os.fsync', side_effect=require_writable):
            done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)

    def test_confirmation_preflight_does_not_modify_or_start_work(self):
        p = self.preview()
        self.assertTrue(p.requires_preparation)
        self.assertEqual(p.shape, (3, 1, 2, 2))
        self.assertGreater(p.required_bytes, self.path.stat().st_size)
        self.assertEqual(self.s.jobs.jobs, {})
        self.assertEqual(hashlib.sha256(self.path.read_bytes()).hexdigest(), self.digest)

    def test_vendor_raster_metadata_uses_column_count(self):
        with h5py.File(self.path, 'r+') as f:
            f.attrs.update(NbrSegments=[2], NbrBlocks=[2], NbrMemories=[1], NbrCubes=[1])
            f['FullSpectra'].attrs.update(MassCalibMode=[0], SampleInterval=[1e-9],
                                          ClockPeriod=[6.25e-11])
            f['FullSpectra'].attrs['MassCalibration a'] = [1.]
            f['FullSpectra'].attrs['MassCalibration b'] = [0.]
        self.assertEqual(self.preview().shape, (3, 1, 2, 2))

    def test_partial_vendor_calibration_allows_timestamp_preparation(self):
        with h5py.File(self.path, 'r+') as f:
            f['FullSpectra'].attrs['MassCalibMode'] = 0
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)

    def test_timestamp_outlier_does_not_block_preparation(self):
        with h5py.File(self.path, 'r+') as f:
            raw = f['FullSpectra/EventList']
            raw[0, 0, 0] = np.r_[np.uint32((1 << 24) | 4), raw[0, 0, 0]]
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        target = self.s.saves.files.path('a', done.saved_file.id)
        with h5py.File(target, 'r') as f:
            np.testing.assert_array_equal(f['PeakData/PeakData'][0, 0, 0], [1., .5])

    def test_partial_calibration_allows_timestamp_preparation_with_outliers(self):
        with h5py.File(self.path, 'r+') as f:
            fs = f['FullSpectra']
            fs.attrs['MassCalibMode'] = 0
            raw = fs['EventList']
            outlier = np.uint32((1 << 24) | 4)
            # The first outlier precedes a valid zero timestamp. The last
            # outlier is at the end of the cell.
            raw[0, 0, 0] = np.r_[outlier, np.uint32(0), raw[0, 0, 0], outlier]
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        target = self.s.saves.files.path('a', done.saved_file.id)
        with h5py.File(target, 'r') as f:
            np.testing.assert_array_equal(f['PeakData/PeakData'][0, 0], [[1., .5], [.25, .5]])

    def test_packed_waveform_with_missing_clock_and_calibration_fails_preparation(self):
        with h5py.File(self.path, 'r+') as f:
            fs = f['FullSpectra']
            fs.attrs['MassCalibMode'] = 0
            del fs.attrs['ClockPeriod']
            fs['EventList'][0, 0, 0] = np.r_[
                np.uint32((1 << 24) | 8000), np.array([8.0], dtype='float32').view('uint32')
            ]
        job = self.s.preparations.submit(
            'a', 'a.h5', 'acquisition', self.preview().generation, 'prepared.h5',
            accept_assumptions=True,
        )
        done = self.s.jobs.wait('a', job.id, 5)
        self.assertEqual(done.status, 'failed')
        self.assertIn('require vendor mass calibration', done.safe_error)

    def test_packed_waveform_with_missing_calibration_fails_preparation(self):
        from tofscope.science.integration import custom_peak_windows
        from tofscope.science.spectrum import subvolume_spectrum
        from tofscope.science.vendor_events import MissingWaveformCalibration

        with h5py.File(self.path, 'r+') as f:
            fs = f['FullSpectra']
            fs['EventList'][0, 0, 0] = np.r_[
                np.uint32((1 << 24) | 4), np.array([8.0], dtype='float32').view('uint32')
            ]
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'failed')
        self.assertIn('require vendor mass calibration', done.safe_error)
        with h5py.File(self.path, 'r+') as f:
            f['PeakData'].create_dataset('PeakData', (3, 1, 2, 2), dtype='float32')
        with self.assertRaises(MissingWaveformCalibration):
            custom_peak_windows(self.path, [(1., 3.)], 0, 0)
        with self.assertRaises(MissingWaveformCalibration):
            subvolume_spectrum(self.path, (0, 0, 0, 0), (0, 0),
                               reserve=lambda size: nullcontext())

    def test_sparse_stored_maps_open_even_when_raw_encoding_is_unsupported(self):
        with h5py.File(self.path, 'r+') as f:
            maps = f['PeakData'].create_dataset(
                'PeakData', (3, 1, 2, 2), chunks=(1, 1, 2, 1), dtype='float32'
            )
            maps[:, :, :, 0] = 1
            f['FullSpectra/EventList'].attrs['Compression'] = 1
            f.attrs['NbrWrites'] = '3'
        preview = self.preview()
        self.assertFalse(preview.requires_preparation)
        self.assertTrue(preview.incomplete_peak_data)
        self.s.repository.open('a', 'a.h5')
        with h5py.File(self.path, 'r+') as f:
            f.attrs['NbrWrites'] = 'unknown'
        self.assertFalse(self.preview().incomplete_peak_data)
        self.s.repository.open('a', 'a.h5')

    def test_sparse_stored_maps_open_when_raw_metadata_is_invalid(self):
        with h5py.File(self.path, 'r+') as f:
            maps = f['PeakData'].create_dataset(
                'PeakData', (3, 1, 2, 2), chunks=(1, 1, 2, 1), dtype='float32'
            )
            maps[:, :, :, 0] = 1

        for group, key, value in (
            ('FullSpectra', 'ClockPeriod', 0),
            ('FullSpectra', 'ClockPeriod', np.empty(0)),
            ('/', 'NbrSegments', np.empty(0)),
            ('FullSpectra/EventList', 'Compression', np.empty(0)),
        ):
            with self.subTest(group=group, key=key, value=value):
                with h5py.File(self.path, 'r+') as f:
                    attrs = f[group].attrs
                    present = key in attrs
                    previous = attrs.get(key)
                    attrs[key] = value
                try:
                    preview = self.preview()
                    self.assertFalse(preview.requires_preparation)
                    self.assertTrue(preview.incomplete_peak_data)
                    self.s.repository.open('a', 'a.h5')
                finally:
                    with h5py.File(self.path, 'r+') as f:
                        attrs = f[group].attrs
                        if present:
                            attrs[key] = previous
                        else:
                            del attrs[key]

    def test_packed_waveform_reaches_maps_custom_signals_and_roi_spectra(self):
        from tofscope.science.integration import custom_peak_windows
        from tofscope.science.spectrum import subvolume_spectrum

        window = (3.0, 3.9)
        with h5py.File(self.path, 'r+') as f:
            f.attrs.update(NbrSegments=2, NbrWaveforms=2, NbrBlocks=1, NbrMemories=1, NbrCubes=1)
            f["TimingData"].attrs["SegIlf"] = 2
            fs = f['FullSpectra']
            fs.attrs.update(MassCalibMode=0, SampleInterval=2e-9, ClockPeriod=1e-9)
            fs.attrs['MassCalibration a'] = 1.0
            fs.attrs['MassCalibration b'] = 0.0
            fs.attrs['Single Ion Signal'] = 2.0
            fs['MassAxis'][:] = np.arange(6) ** 2
            fs['EventList'][0, 0, 0] = np.r_[
                np.uint32((1 << 24) | 4), np.array([8.0], dtype='float32').view('uint32')
            ]
            table = f['PeakData/PeakTable']
            record = table[0]
            record['lower integration limit'], record['upper integration limit'] = window
            table[0] = record

        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        target = self.s.saves.files.path('a', done.saved_file.id)
        with h5py.File(target, 'r') as f:
            self.assertEqual(f['PeakData/PeakData'][0, 0, 0, 0], 8)
        signals = custom_peak_windows(target, [window], 0, 0)
        self.assertEqual(signals[0, 0, 0], 0)
        inclusive = custom_peak_windows(target, [(3.9, 4.0)], 0, 0)
        self.assertEqual(inclusive[0, 0, 0], 8)
        spectrum = subvolume_spectrum(target, (0, 0, 0, 0), (0, 0),
                                      reserve=lambda size: nullcontext())
        np.testing.assert_array_equal(spectrum, [0, 0, 8, 0, 0, 0])

    def test_allocated_zero_peak_maps_are_complete(self):
        with h5py.File(self.path, 'r+') as f:
            maps = f['PeakData'].create_dataset('PeakData', (3, 1, 2, 2),
                                                chunks=(1, 1, 2, 1), dtype='float32')
            maps[:] = 0
        self.assertFalse(self.preview().requires_preparation)

    def test_spare_frame_chunks_do_not_hide_missing_completed_chunks(self):
        with h5py.File(self.path, 'r+') as f:
            maps = f['PeakData'].create_dataset('PeakData', (4, 1, 2, 2),
                                                chunks=(1, 1, 2, 1), dtype='float32')
            maps[:2] = 0
            maps[3] = 0
        self.assertTrue(self.preview().incomplete_peak_data)
        with patch('tofscope.storage.peak_coverage.supports_chunk_iteration', return_value=False) as supports:
            self.assertTrue(self.preview().incomplete_peak_data)
            supports.assert_called_once()

    def test_incomplete_map_preview_propagates_capacity_errors(self):
        from tofscope.application.analyses import CapacityError

        with h5py.File(self.path, 'r+') as f:
            f['PeakData'].create_dataset('PeakData', (4, 1, 2, 2),
                                         chunks=(1, 1, 2, 1), dtype='float32')
        with (
            patch.object(self.s.repository.budget, 'reserve',
                         side_effect=CapacityError('Please retry')),
            self.assertRaisesRegex(CapacityError, 'Please retry'),
        ):
            self.preview()

    def test_missing_spare_chunks_do_not_trigger_reconstruction(self):
        with h5py.File(self.path, 'r+') as f:
            maps = f['PeakData'].create_dataset('PeakData', (4, 1, 2, 2),
                                                chunks=(1, 1, 2, 1), dtype='float32')
            maps[:3] = 0
        with patch('tofscope.storage.peak_coverage.supports_chunk_iteration', return_value=False):
            self.assertFalse(self.preview().requires_preparation)

    def test_indeterminate_peak_coverage_does_not_trigger_reconstruction(self):
        for writes, width, fill in ((2.5, 2, 0), (5, 2, 0), (3, 3, 0), (3, 2, 1)):
            with self.subTest(writes=writes, width=width, fill=fill):
                with h5py.File(self.path, 'r+') as f:
                    group = f['PeakData']
                    if 'PeakData' in group:
                        del group['PeakData']
                    group.create_dataset('PeakData', (4, 1, width, 2),
                                         chunks=(1, 1, width, 1), dtype='float32', fillvalue=fill)
                    f.attrs['NbrWrites'] = writes
                preview = self.preview()
                self.assertFalse(preview.requires_preparation)
                self.assertFalse(preview.incomplete_peak_data)

    def test_raw_only_preview_rejects_unsupported_compression(self):
        with h5py.File(self.path, 'r+') as f:
            f['FullSpectra/EventList'].attrs['Compression'] = 1
        with self.assertRaisesRegex(ValueError, 'Compressed raw event lists'):
            self.preview()

    def test_preparation_rejects_incorrect_written_values(self):
        def write_incorrect_frame(dataset, frame, values):
            dataset[frame] = values + 1

        with patch('tofscope.storage.raw_preparation._write_peak_frame', side_effect=write_incorrect_frame):
            done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'failed')
        self.assertFalse(list(self.s.saves.files.owner_root('a').iterdir()))

    def test_rebuild_preserves_full_region_of_shorter_map(self):
        with h5py.File(self.path, 'r+') as f:
            maps = f['PeakData'].create_dataset('PeakData', (2, 1, 2, 2),
                                                chunks=(1, 1, 2, 1), dtype='float32')
            space = maps.id.get_space()
            try:
                f.attrs['whole_original_map'] = h5py.h5r.create(
                    f.id, maps.name.encode(), h5py.h5r.DATASET_REGION, space
                )
            finally:
                space.close()
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        with h5py.File(self.s.saves.files.path('a', done.saved_file.id), 'r') as f:
            maps = f['PeakData/PeakData']
            self.assertEqual(maps.shape[0], 3)
            np.testing.assert_array_equal(maps[f.attrs['whole_original_map']], maps[:2])

    def test_missing_completed_frame_metadata_leaves_coverage_indeterminate(self):
        with h5py.File(self.path, 'r+') as f:
            del f.attrs['NbrWrites']
            f['PeakData'].create_dataset('PeakData', (4, 1, 2, 2),
                                         chunks=(1, 1, 2, 1), dtype='float32')
        self.assertFalse(self.preview().requires_preparation)

    def test_large_peak_frame_preserves_channel_planes_on_disk(self):
        from tofscope.storage.raw_preparation import _write_peak_frame

        shape = (512, 512, 32)
        values = np.empty(shape, dtype='float32')
        pixel = np.arange(512 * 512, dtype='float32').reshape(shape[:2])
        values[:] = pixel[..., None] + np.arange(shape[-1], dtype='float32')
        target = self.path.parent / 'large.h5'
        with h5py.File(target, 'w') as f:
            maps = f.create_dataset('maps', (2, *shape), dtype='float32',
                                    chunks=(1, *shape[:2], 1), compression='gzip')
            _write_peak_frame(maps, 1, values)
        with h5py.File(target, 'r') as f:
            self.assertEqual(f['maps'].id.get_num_chunks(), shape[-1])
            np.testing.assert_array_equal(f['maps'][1], values)

    def test_incomplete_stored_maps_are_rebuilt_in_a_copy(self):
        with h5py.File(self.path, 'r+') as f:
            maps = f['PeakData'].create_dataset('PeakData', (4, 1, 2, 2),
                                                chunks=(1, 1, 2, 1), dtype='float32')
            maps[0] = 99
            maps.attrs['label'] = 'ion maps'
            f['MapAlias'] = maps
            f.attrs['map'] = maps.ref
            f.attrs['valid_region'] = maps.regionref[0:2, :, :, :]
            f.attrs['spare_region'] = maps.regionref[3:, :, :, :]
        preview = self.preview()
        self.assertTrue(preview.requires_preparation)
        self.assertTrue(preview.incomplete_peak_data)
        self.s.repository.open('a', 'a.h5')
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        with h5py.File(self.s.saves.files.path('a', done.saved_file.id), 'r') as f:
            maps = f['PeakData/PeakData']
            self.assertEqual(maps.id.get_num_chunks(), 6)
            np.testing.assert_array_equal(maps[:, 0, 0, :], [[1., .5]] * 3)
            np.testing.assert_array_equal(maps[:, 0, 1, :], [[.25, .5], [.5, .5], [.75, .5]])
            self.assertEqual(f['MapAlias'], maps)
            self.assertEqual(f[f.attrs['map']], maps)
            self.assertEqual(maps.attrs['label'], 'ion maps')
            np.testing.assert_array_equal(maps[f.attrs['valid_region']], maps[:2])
            self.assertFalse(f.attrs['spare_region'])
        with h5py.File(self.path, 'r') as f:
            self.assertEqual(f['PeakData/PeakData'].id.get_num_chunks(), 2)

    def test_initial_inspection_retries_a_first_read_identity_change(self):
        from tofscope.storage import raw_preparation
        original = raw_preparation.h5py.File
        changed = False
        def hydrate(path, *args, **kwargs):
            nonlocal changed
            result = original(path, *args, **kwargs)
            if not changed and str(path) == str(self.path):
                changed = True
                st = self.path.stat()
                os.utime(self.path, ns=(st.st_atime_ns, st.st_mtime_ns + 1000000))
            return result
        with patch.object(raw_preparation.h5py, 'File', side_effect=hydrate):
            p = self.preview()
        self.assertTrue(p.requires_preparation)
        self.assertEqual(p.generation, self.s.repository.identity(self.path))

    def test_continuously_changing_initial_inspection_is_bounded(self):
        from tofscope.storage import raw_preparation
        from tofscope.storage.acquisitions import SourceChanged
        original = raw_preparation.h5py.File
        calls = 0
        def changing(path, *args, **kwargs):
            nonlocal calls
            result = original(path, *args, **kwargs)
            calls += 1
            st = self.path.stat()
            os.utime(self.path, ns=(st.st_atime_ns, st.st_mtime_ns + 1000000))
            return result
        with patch.object(raw_preparation.h5py, 'File', side_effect=changing), self.assertRaises(SourceChanged): self.preview()
        self.assertEqual(calls, 3)

    def test_reader_defaults_require_acknowledgment_and_are_recorded_in_copy(self):
        with h5py.File(self.path, 'r+') as f:
            del f['FullSpectra'].attrs['ClockPeriod']
            del f.attrs['Configuration File Contents']
            del f.attrs['NbrWaveforms']
        p = self.preview()
        self.assertEqual(len(p.assumptions), 3)
        with self.assertRaises(ValueError): self.submit()
        job = self.s.preparations.submit('a', 'a.h5', 'acquisition', p.generation, 'assumed.h5', accept_assumptions=True)
        done = self.s.jobs.wait('a', job.id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        target = self.s.saves.files.path('a', done.saved_file.id)
        with h5py.File(target, 'r') as f:
            import json

            from tofscope.storage.explorer import integration_parameters
            self.assertEqual(integration_parameters(f), (1, 1))
            self.assertEqual(json.loads(f['ToFScope/Preparation'].attrs['assumptions']), list(p.assumptions))
        with h5py.File(self.path, 'r') as f:
            self.assertNotIn('ClockPeriod', f['FullSpectra'].attrs)
            self.assertNotIn('Configuration File Contents', f.attrs)
            self.assertNotIn('NbrWaveforms', f.attrs)

    def test_reader_defaults_do_not_decode_unrelated_attributes(self):
        from types import SimpleNamespace

        from tofscope.storage.explorer import integration_parameters
        class Attributes:
            def __init__(self, values): self.values = values
            def __contains__(self, key): return key in self.values
            def __getitem__(self, key): return self.values[key]
            def get(self, key, default=None): return self.values.get(key, default)
            def __iter__(self): raise AssertionError('Unrelated attributes must not be decoded.')
        class Source:
            attrs = Attributes({'NbrWaveforms': 2})
            def __getitem__(self, key):
                assert key == 'FullSpectra'
                return SimpleNamespace(attrs=Attributes({'SampleInterval': 64.}))
        self.assertEqual(integration_parameters(Source(), reader_defaults=True), (1, 2))

    def test_prepare_float_values_completed_frames_and_self_contained_reopen(self):
        j = self.submit()
        done = self.s.jobs.wait('a', j.id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        self.assertEqual(done.kind, 'preparation')
        with self.assertRaises(KeyError): self.s.jobs.get('b', j.id)
        target = self.s.saves.files.path('a', done.saved_file.id)
        with h5py.File(target, 'r') as f:
            values = f['PeakData/PeakData'][:]
            self.assertEqual(values.shape, (3, 1, 2, 2))
            self.assertEqual(values.dtype, np.float32)
            np.testing.assert_array_equal(values[:, 0, 0, :], [[1., .5]] * 3)
            np.testing.assert_array_equal(values[:, 0, 1, :], [[.25, .5], [.5, .5], [.75, .5]])
            self.assertIn('FullSpectra/EventList', f)
            self.assertEqual(f.attrs['NbrPeaks'], 2)
        ref = self.s.repository.open('a', done.saved_file.id, 'saved')
        a = self.s.analyses.create_analysis('a', ref)
        self.assertEqual(a.shape, values.shape)
        self.assertFalse(self.s.preparations.inspect('a', done.saved_file.id, 'saved').requires_preparation)
        self.assertEqual(hashlib.sha256(self.path.read_bytes()).hexdigest(), self.digest)
        self.assertEqual(self.s.cache.budget.users.get('a', 0), 0)

    def test_preparation_reads_each_raw_frame_once_and_preserves_spare_events(self):
        from tofscope.storage import bounded_events, raw_preparation

        original = bounded_events.admitted_events
        frames = []

        def track(dataset, frame, reserve):
            frames.append(frame)
            return original(dataset, frame, reserve)

        with patch.object(raw_preparation, 'admitted_events', side_effect=track):
            done = self.s.jobs.wait('a', self.submit().id, 5)

        self.assertEqual(done.status, 'succeeded', done.safe_error)
        self.assertEqual(frames, [0, 1, 2, 3])
        target = self.s.saves.files.path('a', done.saved_file.id)
        with h5py.File(target, 'r') as output, h5py.File(self.path, 'r') as source:
            self.assertEqual(output['PeakData/PeakData'].shape[0], 3)
            for cell in np.ndindex(source['FullSpectra/EventList'].shape):
                np.testing.assert_array_equal(
                    output['FullSpectra/EventList'][cell], source['FullSpectra/EventList'][cell]
                )

    def test_source_changes_and_name_collisions_are_rejected(self):
        p = self.preview()
        with h5py.File(self.path, 'r+') as f: f.attrs['changed'] = True
        with self.assertRaises(ValueError):
            self.s.preparations.submit('a', 'a.h5', 'acquisition', p.generation, 'changed.h5')
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        with self.assertRaises(FileExistsError): self.submit()
        self.assertEqual(len(self.s.saves.files.list('a')), 1)

    def test_cancelled_preparation_never_publishes_and_releases_memory(self):
        entered, release = Event(), Event()
        self.addCleanup(release.set)
        from tofscope.storage import raw_preparation
        original = raw_preparation.integrate_peak_table
        def pause(*args, **kwargs):
            entered.set(); release.wait(3)
            return original(*args, **kwargs)
        with patch.object(raw_preparation, 'integrate_peak_table', side_effect=pause):
            j = self.submit()
            self.assertTrue(entered.wait(2))
            self.s.jobs.cancel('a', j.id)
            release.set()
            self.assertEqual(self.s.jobs.wait('a', j.id, 5).status, 'cancelled')
        self.assertEqual(self.s.saves.files.list('a'), [])
        self.assertFalse(list(self.s.saves.files.owner_root('a').glob('.tmp-*')))
        self.assertEqual(self.s.cache.budget.users.get('a', 0), 0)

    def test_kernel_counts_overlaps_endpoints_fractional_values_and_unsorted_windows(self):
        events = np.empty((1, 2), dtype=object)
        events[0, 0] = np.array([0, 64, 128, 192, 256, 320, 99999], dtype='uint32')
        events[0, 1] = np.array([], dtype='uint32')
        windows = [(3., 5.), (1., 3.), (2., 4.)]
        actual = integrate_peak_table(events, np.arange(6.), 64, 4, windows)
        np.testing.assert_array_equal(actual, [[[.75, .75, .75], [0, 0, 0]]])

    def test_kernel_matches_rosettasciio_for_disjoint_windows(self):
        from rsciio.tofwerk._reconstruction import compute_peak_data_from_eventlist
        events = np.empty((1, 2, 3), dtype=object)
        rng = np.random.default_rng(4)
        for idx in np.ndindex(events.shape):
            events[idx] = rng.integers(0, 500, size=25, dtype='uint32')
        windows = [(2.5, 3.5), (.5, 1.5), (4.5, 5.5)]
        table = [{'mass': (lo+hi)/2, 'lower_integration_limit': lo, 'upper_integration_limit': hi} for lo,hi in windows]
        expected = compute_peak_data_from_eventlist(events, np.arange(6.), 6, 64, 4, table, False, np.float32)
        np.testing.assert_array_equal(integrate_peak_table(events[0], np.arange(6.), 64, 4, windows), expected[0])

    def test_disk_or_memory_exhaustion_cleans_up_without_publication(self):
        usage = shutil.disk_usage(self.path.parent)
        with patch('tofscope.storage.saved_files.shutil.disk_usage', return_value=usage._replace(free=0)):
            done = self.s.jobs.wait('a', self.submit().id, 5)
            self.assertEqual(done.status, 'failed')
        self.s.cache.budget.settings = replace(self.settings, analysis_bytes=256 * 1024)
        done = self.s.jobs.wait('a', self.submit('memory.h5').id, 5)
        self.assertEqual(done.status, 'failed')
        self.assertEqual(self.s.saves.files.list('a'), [])
        self.assertFalse(list(self.s.saves.files.owner_root('a').glob('.tmp-*')))
        self.assertEqual(self.s.cache.budget.physical_bytes, 0)

    def test_consumed_copy_space_is_not_reserved_again_during_frame_writes(self):
        usage = shutil.disk_usage(self.path.parent)
        calls = 0
        def free_space(_):
            nonlocal calls
            calls += 1
            # Simulate copying the source leaving only enough for the next
            # compressed frame. The already-consumed copy must not count twice.
            return usage._replace(free=(100 if calls == 1 else 70) * 1024**2)
        with patch('tofscope.storage.saved_files.shutil.disk_usage', side_effect=free_space):
            done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)

    def test_shared_queue_limit_applies_to_other_preparations(self):
        from tofscope.application import preparations
        from tofscope.application.analyses import CapacityError
        self.s.jobs.settings = replace(self.settings, jobs_global=1)
        with h5py.File(self.settings.data_root / 'b.h5', 'r+') as f:
            del f['PeakData/PeakData']
        second = self.s.preparations.inspect('b', 'b.h5')
        entered, release = Event(), Event()
        self.addCleanup(release.set)
        original = preparations.prepare_copy
        def pause(*args, **kwargs):
            # Pause before HDF5 access: pausing inside the integration kernel
            # holds h5py's global lock and blocks the second submission's inspect.
            entered.set()
            release.wait()
            return original(*args, **kwargs)
        with patch.object(preparations, 'prepare_copy', side_effect=pause):
            first = self.submit()
            try:
                self.assertTrue(entered.wait(5))
                self.assertEqual(self.s.jobs.get('a', first.id).status, 'running')
                with self.assertRaises(CapacityError):
                    self.s.preparations.submit('b', 'b.h5', 'acquisition', second.generation, 'second.h5')
            finally:
                release.set()
            self.assertEqual(self.s.jobs.wait('a', first.id, 5).status, 'succeeded')

    def test_changing_source_during_integration_prevents_publication(self):
        from tofscope.storage import raw_preparation
        original = raw_preparation.integrate_peak_table
        def change(*args, **kwargs):
            result = original(*args, **kwargs)
            os.utime(self.path, ns=(self.path.stat().st_atime_ns, self.path.stat().st_mtime_ns + 1000000))
            return result
        with patch.object(raw_preparation, 'integrate_peak_table', side_effect=change):
            done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'obsolete')
        self.assertEqual(self.s.saves.files.list('a'), [])
        self.assertEqual(self.s.cache.budget.physical_bytes, 0)

    def test_kernel_respects_event_batch_offsets_and_random_overlaps(self):
        from tofscope.science.integration import EventBatch
        events = EventBatch(np.array([999, 64, 128, 999, 192], dtype='uint32'),
                            np.array([1, 4]), np.array([2, 1]), (1, 2))
        np.testing.assert_array_equal(integrate_peak_table(events, np.arange(6.), 64, 4, [(1,3)]), [[[.5], [.25]]])
        rng = np.random.default_rng(5)
        cells = np.empty((3, 4), dtype=object)
        for idx in np.ndindex(cells.shape): cells[idx] = rng.integers(0, 600, size=40, dtype='uint32')
        windows = [(1., 3.), (2., 5.), (0., 2.), (1., 2.), (2., 4.)]
        actual = integrate_peak_table(cells, np.arange(6.), 64, 4, windows)
        for idx in np.ndindex(cells.shape):
            samples = cells[idx] // 64
            masses = np.arange(6.)[samples[samples < 6]]
            expected = [np.count_nonzero((masses >= lo) & (masses <= hi)) / 4 for lo,hi in windows]
            np.testing.assert_array_equal(actual[idx], expected)

    def test_prepared_copy_reclaims_unused_space_and_uses_channel_chunks(self):
        with h5py.File(self.path, 'r+') as f:
            # Keep a live object after the deleted allocation so the source
            # cannot simply truncate its unused tail on close.
            f.create_dataset('orphan', data=np.ones(4 * 1024**2, dtype='uint8'))
            f.create_dataset('tail', data=np.arange(10))
            del f['orphan']
            f['MassAlias'] = f['FullSpectra/MassAxis']
            f['AEventAlias'] = f['FullSpectra/EventList']
            f['SpectrumLink'] = h5py.SoftLink('/FullSpectra/SumSpectrum')
        before = self.path.stat().st_size
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        target = self.s.saves.files.path('a', done.saved_file.id)
        self.assertLess(target.stat().st_size, before / 2)
        with h5py.File(self.path, 'r') as src, h5py.File(target, 'r') as dst:
            peak = dst['PeakData/PeakData']
            self.assertEqual(peak.chunks, (1, 1, 2, 1))
            self.assertEqual(peak.compression, 'gzip')
            self.assertEqual(peak.compression_opts, 1)
            self.assertFalse(peak.shuffle)
            self.assertEqual(dst['MassAlias'].id, dst['FullSpectra/MassAxis'].id)
            self.assertEqual(dst['AEventAlias'].id, dst['FullSpectra/EventList'].id)
            self.assertIsInstance(dst.get('SpectrumLink', getlink=True), h5py.SoftLink)
            np.testing.assert_array_equal(dst['tail'][:], src['tail'][:])
            for idx in np.ndindex(src['FullSpectra/EventList'].shape):
                np.testing.assert_array_equal(dst['FullSpectra/EventList'][idx], src['FullSpectra/EventList'][idx])

    def test_compact_copy_remaps_object_and_region_attributes(self):
        with h5py.File(self.path, 'r+') as f:
            tail = f.create_dataset('tail', data=np.arange(10))
            f.attrs['dataset_ref'] = tail.ref
            tail.attrs['group_ref'] = f['FullSpectra'].ref
            tail.attrs['region_ref'] = tail.regionref[2:7:2]
            compound = np.zeros((), dtype=[('targets', h5py.ref_dtype, (2,)), ('index', 'i4')])
            compound['targets'][0] = tail.ref
            compound['targets'][1] = f['FullSpectra'].ref
            compound['index'] = 7
            f.attrs['compound_refs'] = compound
            f.attrs.create('array_refs', np.array([tail.ref, tail.ref], dtype=h5py.ref_dtype),
                           dtype=np.dtype((h5py.ref_dtype, (2,))))
            f.attrs.create('array_numbers', np.array([2, 9], dtype='i4'),
                           dtype=np.dtype(('i4', (2,))))
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        target = self.s.saves.files.path('a', done.saved_file.id)
        with h5py.File(target, 'r') as f:
            self.assertEqual(f[f.attrs['dataset_ref']].name, '/tail')
            refs = f.attrs['compound_refs']
            self.assertEqual(f[refs['targets'][0]].name, '/tail')
            self.assertEqual(f[refs['targets'][1]].name, '/FullSpectra')
            self.assertEqual(refs['index'], 7)
            self.assertEqual(f[f.attrs['array_refs'][1]].name, '/tail')
            self.assertEqual(f.attrs.get_id('array_refs').shape, ())
            np.testing.assert_array_equal(f.attrs['array_numbers'], [2, 9])
            self.assertEqual(f.attrs.get_id('array_numbers').dtype.subdtype, (np.dtype('i4'), (2,)))
            self.assertEqual(f[f['tail'].attrs['group_ref']].name, '/FullSpectra')
            np.testing.assert_array_equal(f['tail'][f['tail'].attrs['region_ref']], [2, 4, 6])

    def test_compact_metadata_string_limit_rejects_without_publishing(self):
        from tofscope.storage.compact_copy import ATTRIBUTE_STRING_BYTES
        with h5py.File(self.path, 'r+') as f:
            f.attrs['oversized_note'] = 'x' * (ATTRIBUTE_STRING_BYTES + 10)
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'failed')
        self.assertEqual(self.s.saves.files.list('a'), [])
        self.assertFalse(list(self.s.saves.files.owner_root('a').glob('.tmp-*')))
        self.assertEqual(self.s.cache.budget.physical_bytes, 0)

    def test_compact_copy_preserves_unicode_metadata(self):
        with h5py.File(self.path, 'r+') as f:
            f.attrs['notes'] = 'Platinum α — measurement'
        done = self.s.jobs.wait('a', self.submit().id, 5)
        self.assertEqual(done.status, 'succeeded', done.safe_error)
        with h5py.File(self.s.saves.files.path('a', done.saved_file.id), 'r') as f:
            self.assertEqual(f.attrs['notes'], 'Platinum α — measurement')

    def test_cancellation_during_raw_copy_leaves_no_result(self):
        from tofscope.storage import raw_preparation
        original = raw_preparation.write_events
        entered, release = Event(), Event()
        self.addCleanup(release.set)
        def pause(*args, **kwargs):
            entered.set(); release.wait(3)
            return original(*args, **kwargs)
        with patch.object(raw_preparation, 'write_events', side_effect=pause):
            job = self.submit()
            self.assertTrue(entered.wait(2))
            self.s.jobs.cancel('a', job.id)
            release.set()
            self.assertEqual(self.s.jobs.wait('a', job.id, 5).status, 'cancelled')
        self.assertEqual(self.s.saves.files.list('a'), [])
        self.assertFalse(list(self.s.saves.files.owner_root('a').glob('.tmp-*')))
        self.assertEqual(self.s.cache.budget.physical_bytes, 0)
