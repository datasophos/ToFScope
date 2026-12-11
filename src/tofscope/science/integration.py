"""Inclusive mass-window unions; display transforms never enter this module."""

from dataclasses import dataclass

import numpy as np

from tofscope.storage.dataset_io import locked_read


@dataclass(frozen=True)
class EventBatch:
    """Reader-independent event values and each spatial cell's slice into them."""

    samples: np.ndarray
    offsets: np.ndarray
    lengths: np.ndarray
    shape: tuple[int, ...]


def canonical_intervals(intervals, axis_limits):
    """Sort and merge touching/overlapping intervals, rejecting invalid limits."""
    try:
        limits = np.asarray(axis_limits, dtype=float)
        pairs = np.asarray(tuple(intervals), dtype=float)
    except (ValueError, TypeError) as exc:
        raise ValueError("Mass windows must contain finite lower/upper pairs.") from exc
    if limits.shape != (2,) or np.isnan(limits).any() or limits[0] >= limits[1]:
        raise ValueError("Invalid calibrated mass-axis limits.")
    if pairs.ndim != 2 or pairs.shape[1] != 2 or not len(pairs):
        raise ValueError("Add at least one mass interval with lower and upper limits.")
    if (
        not np.isfinite(pairs).all()
        or np.any(pairs[:, 0] >= pairs[:, 1])
        or np.any(pairs[:, 0] < limits[0])
        or np.any(pairs[:, 1] > limits[1])
    ):
        raise ValueError(
            "Mass windows must be finite, lower < upper, and within the calibrated mass axis."
        )
    merged = []
    for low, high in sorted(map(tuple, pairs)):
        if merged and low <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(high, merged[-1][1]))
        else:
            merged.append((float(low), float(high)))
    return tuple(merged)


def integrate_event_windows(events, mass_axis, clock_ratio, normalization, intervals, *, vendor=None, partial_vendor_calibration=False):
    """Sum each raw contribution once over the union of selected mass windows."""
    # Compare exact stored bin values with user bounds without rounding those
    # bounds down to the file's (often float32) dtype.
    axis = np.asarray(mass_axis, dtype=np.float64)
    if axis.ndim != 1 or not axis.size or not np.isfinite(axis).all():
        raise ValueError("Mass axis must be a nonempty finite one-dimensional array.")
    windows = canonical_intervals(intervals, (float(axis.min()), float(axis.max())))
    if (
        not np.isfinite([clock_ratio, normalization]).all()
        or clock_ratio < 1
        or (vendor is None and int(clock_ratio) != clock_ratio)
        or normalization <= 0
    ):
        raise ValueError("Invalid timing ratio or normalization.")
    included = np.zeros(len(axis), dtype=bool)
    coordinates = axis
    if vendor is not None:
        coordinates = np.arange(len(axis))
        windows = vendor.peak_bins(np.asarray(windows))
    for low, high in windows:
        included |= (coordinates >= low) & (coordinates <= high)
    if isinstance(events, EventBatch):
        lengths = events.lengths
        offsets = events.offsets
        raw_samples = events.samples
    else:
        cells = events.ravel()
        lengths = np.fromiter(
            (len(cell) for cell in cells), dtype=np.int64, count=cells.size
        )
        offsets = np.concatenate(([0], np.cumsum(lengths[:-1])))
        raw_samples = np.concatenate(list(cells)) if lengths.sum() else np.empty(0)
    if not lengths.sum():
        return np.zeros(events.shape, dtype=np.float32)
    from tofscope.science.vendor_events import contributions

    batch = EventBatch(raw_samples, offsets, lengths, events.shape)
    pixels, bins, weights = contributions(batch, clock_ratio, normalization, vendor,
                                         partial_vendor_calibration=partial_vendor_calibration)
    valid = (bins >= 0) & (bins < len(axis))
    selected = valid.copy()
    selected[valid] = included[bins[valid]]
    counts = np.bincount(pixels[selected], weights=None if weights is None else weights[selected],
                         minlength=len(lengths))
    return (counts.reshape(events.shape) / (normalization if weights is None else 1)).astype(np.float32)


@locked_read
def custom_peak_windows(
    path, intervals, first, last, progress=None, cancel=None, reserve=None
):
    """Reconstruct a union in one read per supported acquisition depth slice."""
    from operator import index

    import h5py

    try:
        if isinstance(first, bool) or isinstance(last, bool):
            raise TypeError
        first, last = index(first), index(last)
    except TypeError as exc:
        raise ValueError("Integration frames must be integers.") from exc
    with h5py.File(path, "r") as f:
        if "FullSpectra/EventList" not in f:
            raise ValueError("This file does not retain raw events.")
        nz, ny, nx, _ = f["PeakData/PeakData"].shape
        raw = f["FullSpectra/EventList"]
        from contextlib import ExitStack

        class Unmanaged:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                pass

            def release(self):
                pass

        reserve = reserve or (lambda size: Unmanaged())
        with ExitStack() as allocation:
            allocation.enter_context(
                reserve(int(f["FullSpectra/MassAxis"].size * 32 + 4096))
            )
            return _integrate_frames(
                f, raw, nz, ny, nx, intervals, first, last, progress, cancel, reserve
            )


def _integrate_frames(
    f, raw, nz, ny, nx, intervals, first, last, progress, cancel, reserve
):
    from tofscope.science.vendor_events import EXTRA_SCRATCH_PER_WORD
    from tofscope.storage.bounded_events import admitted_events
    from tofscope.storage.explorer import integration_parameters

    axis = f["FullSpectra/MassAxis"][:]
    windows = canonical_intervals(intervals, (float(axis.min()), float(axis.max())))
    if not 0 <= first <= last < nz or last >= raw.shape[0] or raw.shape[1:] != (ny, nx):
        raise ValueError("Requested frame range or raw spatial shape is invalid.")
    params = integration_parameters(f, vendor=True)
    volume = np.empty((last - first + 1, ny, nx), dtype=np.float32)
    for i, z in enumerate(range(first, last + 1)):
        if cancel is not None and cancel():
            raise InterruptedError("Integration cancelled.")
        with admitted_events(raw, z, reserve) as events:
            extra = events.samples.size * EXTRA_SCRATCH_PER_WORD if params.vendor else 0
            with reserve(extra):
                volume[i] = integrate_event_windows(
                    events, axis, *params, windows, vendor=params.vendor,
                    partial_vendor_calibration=params.partial_vendor_calibration,
                )
        if progress is not None:
            progress(i + 1, len(volume))
    return volume
