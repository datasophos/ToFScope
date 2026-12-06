# Unreleased

- ToFScope now reuses recently viewed SIMS ion maps, SE images, and front projections when you switch signals using a cache, making the Explore view much more responsive. By default, the cache consumes up to 128 MiB of memory.
- Added `image_cache_bytes` to the ToFScope configuration so you can adjust the cache size in `tofscope.toml`.
