# Grid Viewer design

## Purpose

Add a Grid Viewer tab alongside Explore and 3D for comparing signal distributions within an analysis. The Stanford report supplied the reference for multi-signal projection grids and shareable layouts.

## Controls and projections

- Show all signals defined in the active analysis by default. Allow individual signals to be hidden. Use analysis order consistently across modes. Show an empty state and disable export when every signal is hidden.
- Give the Grid Viewer its own start and end frames, shared by its three modes. Default to all available frames. Apply the analysis's XY ROI, or the full XY field when no ROI is set.
- **Top** shows one XY projection per selected signal, summed over the Grid Viewer's frame range.
- **Side** shows one projection per selected signal. Support XZ and YZ, following the corresponding Explore projection conventions and cropping to the selected frames.
- **Depth** shows signals across columns and consecutive, non-overlapping frame windows down rows, with the shallowest window first. A positive integer width in frames controls the windows. Show actual frame intervals and frame counts, including any shorter final window. Each projection sums the signal over its window, so a shorter window has fewer frames contributing to its counts. A single-frame extent produces one row.
- Default depth colors to a fixed scale per signal across all included windows. Offer independent scaling per tile. Display the applied scale and identify the scaling mode in exports. Use per-tile scaling for Top and Side by default, as in the reference report.

## Layout and export

Use a continuous grid. Wrap Top and Side tiles to the available width. Preserve the signal columns and frame-window rows in Depth, with scrolling as needed and signal headings visible while scrolling vertically.

Export the current grid as a full-grid PNG, a paginated PDF, or an editable PowerPoint deck. Preserve the selected signals, their order, mode, frame intervals, and color scales. Repeat applicable signal and frame-window headings when paginating. In PowerPoint, use separate editable text and image objects for labels and projections. The projection pixels are embedded as images.

A page-based viewer was also considered. It would preview report page breaks directly, but comparisons across those breaks would require paging. The continuous layout keeps comparisons available while letting each export format handle its own page boundaries.

## Implementation constraints

Reuse existing UI controls, plot rendering, and styling wherever they fit. Extract shared pieces from Explore when a control is coupled to Explore state. Keep Grid Viewer frame and signal visibility state independent.


Reuse existing projection and coordinate conventions where possible. Keep projection sums at original resolution and compute color bounds from the underlying projection data. Showing and exporting the same tile should give the same data and color scale. Preserve recognizable signal names and frame labels when paginating or splitting wide grids. Make unavailable signal data visibly distinct from valid zero counts.

Overlapping windows and hand-picked intervals can follow later. Layout sizing, export page dimensions, and the default window width can be settled during implementation planning.
