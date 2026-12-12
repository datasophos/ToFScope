"""Small, read-only Tofwerk data layer, independent of the notebook UI.

Direct HDF5 access keeps reads bounded to a channel or a raw depth slice.
Fallback timing defaults follow RosettaSciIO. Vendor calibration metadata
enables decoding of packed timestamps and waveforms.
"""
import re
from functools import lru_cache
from pathlib import Path

import h5py
import numpy as np

from tofscope.storage.dataset_io import locked_read

DEFAULT_FILE = (
    Path(__file__).resolve().parent.parent
    / "2025-12-05_example_datasets/pfib_1301x128x128_AlTiPt.h5"
)


def scalar(value):
    values = np.asarray(value).reshape(-1)
    if not values.size:
        raise ValueError("Expected a scalar metadata value, got an empty array.")
    return values[0].item()


def decode(value):
    return value.decode(errors="replace") if isinstance(value, bytes) else str(value)


@locked_read
def inspect_file(path):
    path = Path(path).expanduser().resolve()
    with h5py.File(path, "r") as f:
        if "PeakData/PeakData" not in f:
            raise ValueError("This prototype requires a file containing PeakData/PeakData.")
        data = f["PeakData/PeakData"]
        if data.ndim != 4:
            raise ValueError("Expected a (depth, y, x, peak) data array.")
        table = f["PeakData/PeakTable"][:]
        if len(table) != data.shape[-1]:
            raise ValueError("Peak table length does not match the peak data channels.")
        peaks = [{"index": i, "label": decode(r['label']), "mass": float(r['mass']),
                      "low": float(r['lower integration limit']),
                      "high": float(r['upper integration limit'])} for i, r in enumerate(table)]
        spectrum = f['FullSpectra/SumSpectrum'][:]
        masses = f['FullSpectra/MassAxis'][:]
        fib = f.get('FIBParams')
        fov = float(scalar(fib.attrs['ViewField'])) * 1000 if fib is not None and 'ViewField' in fib.attrs else None
        raw_shape = f['FullSpectra/EventList'].shape if 'FullSpectra/EventList' in f else None
        image_names = sorted(f['FIBImages'].keys()) if 'FIBImages' in f else []
        return {"path": str(path), "name": path.name, "bytes": path.stat().st_size,
                    "shape": data.shape, "peaks": peaks, "masses": masses, "spectrum": spectrum,
                    "fov_um": fov, "raw_shape": raw_shape, "image_names": image_names}


def file_key(path):
    p = Path(path)
    return (str(p.resolve()), p.stat().st_mtime_ns, p.stat().st_size)


@lru_cache(maxsize=3)
def _stored_peak(key, index):
    with h5py.File(key[0], 'r') as f:
        d = f['PeakData/PeakData']
        if not 0 <= index < d.shape[-1]:
            raise ValueError('Peak index is outside the available channels.')
        result = np.asarray(d[:, :, :, index], dtype=np.float32)
        result.setflags(write=False)
        return result


@locked_read
def stored_peak(path, index):
    return _stored_peak(file_key(path), int(index))


def integrate_events(events, mass_axis, clock_ratio, normalization, low, high):
    """Compatibility adapter for one inclusive mass interval."""
    from tofscope.science.integration import integrate_event_windows
    return integrate_event_windows(events,mass_axis,clock_ratio,normalization,[(low,high)])


def integration_parameters(f, *, reader_defaults=False, vendor=False):
    fs = f['FullSpectra'].attrs
    root = f.attrs
    if vendor:
        from tofscope.science.vendor_events import EventParameters, VendorEvents

        raw = f["FullSpectra/EventList"]
        if scalar(raw.attrs.get("Compression", 0)) != 0:
            raise ValueError("Compressed raw event lists are unsupported.")
        calibration = ("MassCalibMode", "MassCalibration a", "MassCalibration b")
        # Timestamp files can carry some calibration attributes without the full set.
        if all(key in fs for key in calibration):
            if h5py.check_dtype(vlen=raw.dtype) != np.dtype("uint32"):
                raise ValueError("Packed raw events require variable-length uint32 words.")
            try:
                mode, a, b = (scalar(fs[key]) for key in calibration)
                interval = scalar(fs["SampleInterval"])
                period = scalar(fs["ClockPeriod"])
                factors = [scalar(root[key]) for key in
                           ("NbrWaveforms", "NbrBlocks", "NbrMemories", "NbrCubes")]
            except KeyError as exc:
                raise ValueError("Raw vendor calibration or timing metadata is incomplete.") from exc
            timing = f.get("TimingData")
            seg_ilf = scalar(timing.attrs.get("SegIlf", 1)) if timing is not None else 1
            if (mode != 0 or not np.isfinite([a, b, interval, period, seg_ilf, *factors]).all()
                    or min(a, interval, period, seg_ilf, *factors) <= 0 or interval < period):
                raise ValueError("Unsupported raw mass calibration or timing metadata.")
            normalization = float(np.prod(factors, dtype=float) / seg_ilf)
            ion = scalar(fs.get("Single Ion Signal", 0))
            scale = interval * 1e9 / (ion * normalization) if np.isfinite(ion) and ion > 0 else None
            return EventParameters(interval / period, normalization, VendorEvents(scale, a, b))
        return EventParameters(
            *integration_parameters(f, reader_defaults=reader_defaults),
            detect_uncalibrated_waveforms=True,
        )
    if reader_defaults:
        fs = {key: fs[key] for key in ('SampleInterval', 'ClockPeriod') if key in fs}
        root = {key: root[key] for key in ('NbrWaveforms', 'Configuration File Contents') if key in root}
        if 'ClockPeriod' not in fs:
            fs.setdefault('SampleInterval', 1.)
            fs['ClockPeriod'] = fs['SampleInterval']
        root.setdefault('NbrWaveforms', 1)
        config = decode(root.get('Configuration File Contents', b''))
        if not re.findall(r'Ch\d+Record\s*=\s*(\d+)', config):
            root['Configuration File Contents'] = config + '\nCh1Record=1\n'
    required = ('SampleInterval', 'ClockPeriod')
    if any(k not in fs for k in required) or 'NbrWaveforms' not in root:
        raise ValueError('Raw reintegration requires timing and NbrWaveforms metadata.')
    period = float(scalar(fs['ClockPeriod']))
    if not np.isfinite(period) or period <= 0:
        raise ValueError('Raw clock period must be finite and positive.')
    ratio = float(scalar(fs['SampleInterval'])) / period
    if not np.isfinite(ratio) or ratio < 1 or not np.isclose(ratio, round(ratio), rtol=1e-5):
        raise ValueError('Unsupported noninteger TDC/sample clock ratio.')
    ini = decode(root.get('Configuration File Contents', b''))
    channels = re.findall(r'Ch\d+Record\s*=\s*(\d+)', ini)
    if not channels:
        raise ValueError('Cannot determine active recording channels for normalization.')
    normalization = int(scalar(root['NbrWaveforms'])) * sum(int(v) != 0 for v in channels)
    if normalization <= 0:
        raise ValueError('No active channels or waveforms recorded.')
    return round(ratio), normalization


def custom_peak(path, low, high, first, last, progress=None):
    """Compatibility adapter for a single raw integration interval."""
    from tofscope.science.integration import custom_peak_windows
    return custom_peak_windows(path,[(low,high)],first,last,progress)


@locked_read
def se_image(path, names, frame):
    if not names or not 0 <= frame < len(names):
        return None
    with h5py.File(path, 'r') as f:
        return f[f'FIBImages/{names[frame]}/Data'][:]


def sum_depth_window(volume, frames, window):
    """Sum original ion intensities over an inclusive depth interval."""
    first,last=window
    if not frames[0]<=first<=last<=frames[1]:
        raise ValueError('Depth window lies outside the loaded frames.')
    return volume[first-frames[0]:last-frames[0]+1].sum(axis=0,dtype=np.float64)


@locked_read
def se_mean(path, names, first, last):
    return _se_mean(file_key(path),tuple(names),int(first),int(last))


@lru_cache(maxsize=2)
def _se_mean(key, names, first, last, workers=1):
    """Stream an unregistered SE mean, averaging only valid pixel coverage."""
    from tofscope.science.se_preview import prepare_se_mean
    return prepare_se_mean(key[0], names, first, last, workers=workers)


def roi_from_bounds(bounds, shape, fov=None):
    """Convert dragged plot bounds to inclusive pixel-center selections."""
    if len(bounds) != 4 or not np.isfinite(bounds).all():
        raise ValueError('Region coordinates must be finite.')
    result = []
    for a, b, n in [(bounds[0], bounds[1], shape[2]), (bounds[2], bounds[3], shape[1])]:
        a, b = sorted((a, b))
        spacing, offset = (fov / n, .5) if fov else (1., 0.)
        first = int(np.clip(np.ceil(a / spacing - offset - 1e-9), 0, n-1))
        last = int(np.clip(np.floor(b / spacing - offset + 1e-9), 0, n-1))
        if first > last:
            first = last = int(np.clip(round((a+b)/2/spacing-offset), 0, n-1))
        result.extend([first, last])
    return tuple(result)


def preview_grid(volume, frames, roi, max_depth=96, max_xy=32,*,z_coordinates=None):
    """Block means for a compact display volume; profiles use original data.

    Unlike simple striding, pooling preserves contributions from thin features.
    Partial edge blocks are averaged only over their actual extent.
    """
    x0, x1, y0, y1 = roi
    a = volume[:, y0:y1 + 1, x0:x1 + 1]
    axes = [np.arange(frames[0], frames[0] + len(a), dtype=float),
            np.arange(y0, y1 + 1, dtype=float), np.arange(x0, x1 + 1, dtype=float)]
    if z_coordinates is not None:
        axes[0]=np.asarray(z_coordinates,dtype=float)
        if axes[0].shape!=(len(a),) or not np.isfinite(axes[0]).all():raise ValueError('Preview depth coordinates must cover every input frame.')
    for dim, limit in enumerate((max_depth, max_xy, max_xy)):
        stride = max(1, int(np.ceil(a.shape[dim] / limit)))
        starts = np.arange(0, a.shape[dim], stride)
        sizes = np.diff(np.append(starts, a.shape[dim]))
        shape = [1, 1, 1]
        shape[dim] = len(sizes)
        a = np.add.reduceat(a, starts, axis=dim) / sizes.reshape(shape)
        axes[dim] = np.add.reduceat(axes[dim], starts) / sizes
    return np.asarray(a, dtype=np.float32), axes
