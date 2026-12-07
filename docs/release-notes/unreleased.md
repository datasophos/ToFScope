# Unreleased

- ToFScope now reuses recently viewed SIMS ion maps, SE images, and front projections when you switch signals using a cache, making the Explore view much more responsive. By default, the cache consumes up to 128 MiB of memory.
- Added `image_cache_bytes` to the ToFScope configuration so you can adjust the cache size in `tofscope.toml`.
- Dragging to zoom into a mass spectrum now auto-scales the intensity axis to the selected mass range. Ctrl/Cmd-scroll still keeps the current intensity scale. Use the **Fit Y to visible** button to rescale the intensity axis after scrolling.
- Added **Fit Y to visible** button to the mass spectrum and depth profile views so you can fit the intensity axis around the lowest and highest values in the current depth or frame range.
- Added a Grid Viewer for comparing top and side projections across your analysis signals. Depth mode places consecutive frame windows in rows so you can compare a signal through depth. You can export the grid as PNG, PDF, or PowerPoint. You can choose which axes, scale bars, and colorbars to show on screen and in exports. Saved analyses restore your Grid Viewer settings when reopened.
- The footer now shows the Git commit when you run ToFScope from a source checkout. A `.dirty` suffix indicates uncommitted changes when the app started.
- Added Inferno, Plasma, Oslo, Batlow, and Lajolla and a reverse-colormap option in the Explore view and Grid Viewer.
- The Grid Viewer toolbar now uses a compact layout with the depth range and window width grouped together.
- The Grid Viewer Depth view now uses a compact Frames column with single-line ranges and centered signal titles. The Frames column stays visible as you scroll horizontally.
- You can drag the highlighted part of the Grid Viewer depth range slider to move the selected range without resizing it.
- Depth grid exports now label each signal column and frame row once per page. A footer records the region of interest, color scaling, and any shorter final frame window.
- Top and side projection grid exports now use a short title and show the frame range, region of interest, and color scaling in a footer.
