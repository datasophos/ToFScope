# Unreleased

- ToFScope now reuses recently viewed SIMS ion maps, SE images, and front projections when you switch signals. The image and projection caches each default to 4 million pixels per open analysis. For example, the image cache can hold 61 images at 256 × 256 pixels.
- Added `image_cache_pixels` to the ToFScope configuration so you can adjust the cache size in `tofscope.toml`.
