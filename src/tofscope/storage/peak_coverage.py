"""Inspect allocation of stored ion maps without reading their intensities."""

import math

import h5py
import numpy as np


def supports_chunk_iteration(dataset):
    version = h5py.version.hdf5_version_tuple
    return hasattr(dataset.id, "chunk_iter") and (
        version >= (1, 12, 3) or (1, 10, 10) <= version < (1, 12, 0)
    )


def incomplete_peak_data(handle):
    data = handle.get("PeakData/PeakData")
    raw = handle.get("FullSpectra/EventList")
    if data is None or raw is None or data.ndim != 4 or raw.ndim != 3:
        return False
    writes = np.asarray(handle.attrs.get("NbrWrites", [])).ravel()
    if writes.size != 1:
        return False
    try:
        count = float(writes[0])
    except (TypeError, ValueError, OverflowError):
        return False
    if not count.is_integer():
        return False
    frames = int(count)
    if not 0 < frames <= raw.shape[0] or data.shape[1:3] != raw.shape[1:]:
        return False
    # A shorter stored array can be intentional. Look for unwritten regions
    # within its declared extent. Nonzero fill values can be explicit data.
    frames = min(frames, data.shape[0])
    if data.chunks is None or data.fillvalue != 0:
        return False
    grid = tuple(math.ceil(size / chunk) for size, chunk in zip(data.shape, data.chunks))
    allocated = data.id.get_num_chunks()
    if allocated == math.prod(grid):
        return False
    expected = math.ceil(frames / data.chunks[0]) * math.prod(grid[1:])
    if allocated < expected:
        return True
    covered = 0

    def visit(chunk):
        nonlocal covered
        if chunk.chunk_offset[0] < frames:
            covered += 1
        if covered == expected:
            return True

    if supports_chunk_iteration(data):
        data.id.chunk_iter(visit)
    else:
        for index in range(allocated):
            if visit(data.id.get_chunk_info(index)):
                break
    return covered < expected
