# Unreleased

- ToFScope now reuses recently viewed SIMS ion maps, SE images, and front projections when you switch signals using a cache, making the Explore view much more responsive. By default, the cache consumes up to 128 MiB of memory.
- Added `image_cache_bytes` to the ToFScope configuration so you can adjust the cache size in `tofscope.toml`.
- Dragging to zoom into a mass spectrum now auto-scales the intensity axis to the selected mass range. Ctrl/Cmd-scroll still keeps the current intensity scale. Use the **Fit Y to visible** button to rescale the intensity axis after scrolling.
- Added **Fit Y to visible** button to the mass spectrum and depth profile views so you can fit the intensity axis around the lowest and highest values in the current depth or frame range.
- Added a Grid Viewer for comparing top and side projections across your analysis signals. *Depth mode* displays consecutive depth frame windows in rows so you can compare how a signal evolves through the depth of the acquisition. Grids can be exported as PNG, PDF, or PowerPoint formats with customizable axes marks, scale bars, and colorbars.
- Added new colormap options and the ability to reverse colormaps in the Explore view and Grid Viewer.
- Improved display options in the Explore view to make it easier to swap between SIMS/SE images and XZ/YZ projections. Cleaned up the appearance of various menus.
- Grid Viewer display settings now reuse loaded projections. PDF and PowerPoint exports limit the resolution of very large plots to keep canvas memory bounded.
- The Grid Viewer now limits grids to 1,024 projections as well as 16 million pixels. Small projection requests can run under tighter server memory budgets.
