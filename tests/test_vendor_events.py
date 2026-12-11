import unittest

import h5py
import numpy as np

from tofscope.science.integration import EventBatch
from tofscope.science.raw_peaks import integrate_peak_table
from tofscope.storage.explorer import integration_parameters


class VendorEventTests(unittest.TestCase):
    def test_metadata_and_waveform_windows(self):
        # Allowlisted timing and normalization metadata from both acquisition types.
        for ny, nx, timestamp_only in ((442, 512, False), (126, 128, False), (128, 128, True)):
            with self.subTest(raster=(ny, nx)), h5py.File(
                "fixture", "w", driver="core", backing_store=False
            ) as f:
                metadata = {
                    "NbrWaveforms": 2,
                    "NbrBlocks": 2,
                    "NbrMemories": 1,
                    "NbrCubes": 1,
                    "NbrSegments": nx,
                    "NbrWrites": 1,
                }
                for key, value in metadata.items():
                    f.attrs[key] = np.array([value], dtype="int32")
                fs = f.create_group("FullSpectra")
                fs.attrs["SampleInterval"] = np.array([1e-9], dtype="float32")
                ratio = 64 if timestamp_only else 16
                fs.attrs["ClockPeriod"] = np.array([1e-9 / ratio], dtype="float32")
                fs.attrs["Single Ion Signal"] = np.array([1 if timestamp_only else 2.88], dtype="float32")
                fs.attrs["MassCalibMode"] = np.array([0], dtype="int32")
                a, b = (812.24, 222.02) if timestamp_only else (673.77, 356.85)
                fs.attrs["MassCalibration a"] = [a]
                fs.attrs["MassCalibration b"] = [b]
                raw = fs.create_dataset("EventList", (1, ny, nx), dtype=h5py.vlen_dtype("uint32"))
                raw.attrs["Compression"] = [0]
                params = integration_parameters(f, vendor=True)
                self.assertEqual(params.ratio, ratio)
                self.assertEqual(params.normalization, 4)
                self.assertEqual(params.vendor.calibration_a, a)
                self.assertEqual(params.vendor.calibration_b, b)
                base = 500
                words = np.array([ratio * (base + 1) + ratio // 2], dtype="uint32")
                if not timestamp_only:
                    words = np.r_[words, np.uint32((2 << 24) | ((base + 2) * ratio)),
                                  np.array([2.88, 5.76], dtype="float32").view("uint32")]
                events = EventBatch(words, np.array([0]), np.array([len(words)]), (1, 1))
                bin_windows = np.array([[base + 1.8, base + 2.1], [base + 2.9, base + 3.1]])
                axis = ((np.arange(600) - b) / a) ** 2
                windows = ((bin_windows - b) / a) ** 2
                result = integrate_peak_table(events, axis, *params, windows, vendor=params.vendor)
                np.testing.assert_allclose(result.ravel(), [.25, 0] if timestamp_only else [.5, .5])

    def test_peak_lookup_preserves_overlapping_inclusive_windows(self):
        from tofscope.science.vendor_events import VendorEvents

        samples = np.tile(np.array([2, 3, 3, 4], dtype="uint32"), 20)
        events = EventBatch(samples, np.arange(0, 80, 4), np.full(20, 4), (4, 5))
        peaks = integrate_peak_table(
            events, np.arange(6)**2, 1, 2, [(4, 9), (9, 16)],
            vendor=VendorEvents(None, 1, 0),
        )
        np.testing.assert_array_equal(peaks, np.full((4, 5, 2), 1.5))

    def test_waveform_cannot_consume_words_from_the_next_pixel(self):
        from tofscope.science.vendor_events import VendorEvents

        words = np.array([(2 << 24) | 32, 0, 0], dtype="uint32")
        events = EventBatch(words, np.array([0, 2]), np.array([2, 1]), (1, 2))
        with self.assertRaisesRegex(ValueError, "Truncated waveform"):
            integrate_peak_table(events, np.arange(5)**2, 16, 4, [(3, 8)],
                                 vendor=VendorEvents(1, 1, 0))

    def test_compressed_words_are_rejected_before_decoding(self):
        with h5py.File("fixture", "w", driver="core", backing_store=False) as f:
            raw = f.create_dataset("FullSpectra/EventList", (1, 1, 1), dtype=h5py.vlen_dtype("uint32"))
            raw.attrs["Compression"] = [256]
            with self.assertRaisesRegex(ValueError, "Compressed raw event"):
                integration_parameters(f, vendor=True)
