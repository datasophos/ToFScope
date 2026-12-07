import numpy as np


def project(volume, coverage, frames, roi, orientation):
    start, end = frames
    x0, x1, y0, y1 = roi
    low, high = max(start, coverage[0]), min(end, coverage[1])
    crop = volume[low - coverage[0] : high - coverage[0] + 1, y0 : y1 + 1, x0 : x1 + 1]
    if orientation == "xy":
        if low <= high:
            return crop.sum(axis=0, dtype=np.float64)
        return np.full((y1 - y0 + 1, x1 - x0 + 1), np.nan)

    yz = orientation == "yz"
    result = np.full((end - start + 1, y1 - y0 + 1 if yz else x1 - x0 + 1), np.nan)
    if low <= high:
        result[low - start : high - start + 1] = crop.sum(
            axis=2 if yz else 1, dtype=np.float64
        )
    return result
