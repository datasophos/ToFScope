"""Decode uncompressed packed event records and convert native peak limits."""

from dataclasses import dataclass

import numpy as np

# Bounded event reads already admit 64 scratch bytes per word.
# Allow for waveform expansion or peak-table grouping on top of that.
EXTRA_SCRATCH_PER_WORD = 48


class MissingWaveformCalibration(ValueError):
    """Packed waveform records were found without vendor calibration."""


@dataclass(frozen=True)
class VendorEvents:
    waveform_scale: float | None
    calibration_a: float
    calibration_b: float

    def peak_bins(self, bounds):
        with np.errstate(invalid="ignore"):
            bins = np.trunc(self.calibration_a * np.sqrt(bounds) + self.calibration_b + .5)
        # Negative mass lies below the calibrated range.
        return np.where(bounds < 0, -np.inf, bins)


@dataclass(frozen=True)
class EventParameters:
    ratio: float
    normalization: float
    vendor: VendorEvents | None = None
    detect_uncalibrated_waveforms: bool = False

    def __iter__(self):
        return iter((self.ratio, self.normalization))


def contributions(events, ratio, normalization, vendor, *, detect_uncalibrated_waveforms=False):
    """Return pixel, bin and intensity arrays for an admitted event batch."""
    words = events.samples
    lengths = events.lengths
    if vendor is None or not np.any(words > 0xffffff):
        pixels = np.repeat(np.arange(len(lengths)), lengths)
        positions = (np.repeat(events.offsets - np.cumsum(lengths) + lengths, lengths)
                     + np.arange(lengths.sum()))
        samples = words[positions].astype(np.int64)
        if detect_uncalibrated_waveforms and words.dtype == np.uint32:
            for index in np.flatnonzero(samples > 0xffffff):
                start = positions[index] + 1
                stop = start + (samples[index] >> 24)
                pixel = pixels[index]
                if stop > events.offsets[pixel] + lengths[pixel]:
                    continue
                # Zero is also a valid timestamp. Require at least one
                # amplitude outside the ordinary 24-bit timestamp range.
                magnitude = words[start:stop] & 0x7fffffff
                amplitudes = (magnitude > 0xffffff) & (magnitude < 0x7f800000)
                if amplitudes.any() and np.all((magnitude == 0) | amplitudes):
                    raise MissingWaveformCalibration(
                        "Packed waveform events require vendor mass calibration metadata."
                    )
        bins = samples // int(ratio) if vendor is None else np.trunc(samples / ratio + .5).astype(np.int64)
        return pixels, bins, None

    cursor = events.offsets.copy()
    ends = cursor + lengths
    pixels = np.flatnonzero(lengths)
    output_pixels = np.empty(int(lengths.sum()), dtype=np.int64)
    output_bins = np.empty_like(output_pixels)
    weights = np.empty(output_pixels.size, dtype=np.float64)
    used = 0
    while pixels.size:
        positions = cursor[pixels]
        headers = words[positions].astype(np.uint32)
        sizes = (headers >> 24).astype(np.int64)
        next_positions = positions + 1 + sizes
        if np.any(next_positions > ends[pixels]):
            raise ValueError("Truncated waveform record in raw event list.")
        waveform = sizes > 0
        if waveform.any() and vendor.waveform_scale is None:
            raise ValueError("Waveform integration requires Single Ion Signal metadata.")
        counts = np.maximum(sizes, 1)
        records = np.repeat(np.arange(len(pixels)), counts)
        relative = np.arange(len(records)) - np.repeat(np.cumsum(counts) - counts, counts)
        start = np.trunc((headers & 0xffffff) / ratio + .5).astype(np.int64)
        stop = used + len(records)
        output_pixels[used:stop] = pixels[records]
        output_bins[used:stop] = start[records] + relative
        batch_weights = weights[used:stop]
        batch_weights.fill(1 / normalization)
        payload = waveform[records]
        if payload.any():
            word_indices = positions[records[payload]] + 1 + relative[payload]
            amplitudes = words[word_indices].astype(np.uint32).view(np.float32)
            if not np.isfinite(amplitudes).all():
                raise ValueError("Nonfinite amplitude in raw waveform.")
            batch_weights[payload] = amplitudes.astype(np.float64) * vendor.waveform_scale
        used = stop
        cursor[pixels] = next_positions
        pixels = pixels[next_positions < ends[pixels]]
    return output_pixels[:used], output_bins[:used], weights[:used]
