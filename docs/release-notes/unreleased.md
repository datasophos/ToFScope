# Unreleased

- ToFScope now reuses recently viewed SIMS ion maps, SE images, and front projections when you switch signals. Each cache defaults to a 64 MiB estimated memory budget per open analysis.
- Added `image_cache_bytes` to the ToFScope configuration so you can adjust the cache size in `tofscope.toml`.
