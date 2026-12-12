"""Full-resolution spectra reconstructed from selected raw event cells."""

from contextlib import nullcontext

import h5py
import numpy as np

from tofscope.science.vendor_events import EXTRA_SCRATCH_PER_WORD, contributions
from tofscope.storage.bounded_events import admitted_events
from tofscope.storage.dataset_io import locked_read
from tofscope.storage.explorer import integration_parameters


@locked_read
def subvolume_spectrum(path, roi, frames, *, reserve, progress=None, cancel=None):
    """Sum selected events into native mass bins and normalize per waveform/channel."""
    with h5py.File(path, "r") as f:
        if "FullSpectra/EventList" not in f:
            raise ValueError("This file does not retain raw events.")
        raw = f["FullSpectra/EventList"]
        peak_shape = f["PeakData/PeakData"].shape
        if (
            len(raw.shape) != 3
            or len(peak_shape) != 4
            or raw.shape[1:] != peak_shape[1:3]
        ):
            raise ValueError("Raw event spatial shape does not match the ion map.")
        first, last = frames
        if (
            type(first) is not int
            or type(last) is not int
            or not 0 <= first <= last < raw.shape[0]
        ):
            raise ValueError("Invalid raw event frame range.")
        axis = f["FullSpectra/MassAxis"]
        params = integration_parameters(f, vendor=True)
        with reserve(axis.size * 32 + 4096):
            counts = np.zeros(axis.size, dtype=np.float64)
            for z in range(first, last + 1):
                if cancel and cancel():
                    raise InterruptedError("Spectrum calculation cancelled.")
                with admitted_events(raw, z, reserve, roi=roi) as events:
                    extra = (reserve(events.samples.size * EXTRA_SCRATCH_PER_WORD)
                             if params.vendor else nullcontext())
                    with extra:
                        pixels, bins, weights = contributions(
                            events, *params, params.vendor,
                            detect_uncalibrated_waveforms=params.detect_uncalibrated_waveforms,
                        )
                        valid = (bins >= 0) & (bins < axis.size)
                        counts += np.bincount(
                            bins[valid], weights=None if weights is None else weights[valid],
                            minlength=axis.size,
                        ) / (params.normalization if weights is None else 1)
                        del pixels, bins, weights, valid
                if progress:
                    progress(z - first + 1, last - first + 1)
            return counts
