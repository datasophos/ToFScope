# Unreleased

- ToFScope now reuses recently viewed SIMS ion maps, SE images, and front projections when you switch signals using a cache, making the Explore view much more responsive. By default, the cache consumes up to 128 MiB of memory.
- Added `image_cache_bytes` to the ToFScope configuration so you can adjust the cache size in `tofscope.toml`.
- Dragging to zoom into a mass spectrum now auto-scales the intensity axis to the selected mass range. Ctrl/Cmd-scroll still keeps the current intensity scale. Use the **Fit Y to visible** button to rescale the intensity axis after scrolling.
- Added **Fit Y to visible** button to the mass spectrum and depth profile views so you can fit the intensity axis around the lowest and highest values in the current depth or frame range.
