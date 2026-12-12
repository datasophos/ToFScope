# Repository Guidelines

## Project Structure

The Python application lives in `src/tofscope/`, organized into `api/`, `application/`, `presentation/`, `science/`, and `storage/`. The React/TypeScript client is in `frontend/src/`, grouped by app, calibration, explore, plots, and shared components. Python tests are in `tests/`; browser workflows and frontend tests are in `frontend/e2e/` and alongside frontend modules. Project documentation and validation records are in `docs/`. Packaged frontend assets are generated into `src/tofscope/static/`.

## Build, Test, and Run

- `npm --prefix frontend ci` installs locked frontend dependencies.
- `npm --prefix frontend run typecheck` checks TypeScript without emitting files.
- `npm --prefix frontend test` runs Vitest; `npm --prefix frontend run test:e2e` runs Playwright workflows.
- `uv run python -m unittest discover -s tests -v` runs Python tests.
- `uv run python scripts/build_frontend.py` builds the client and refreshes packaged static assets. For UI-only changes, refresh the browser to load the new hashed assets; a server restart is usually unnecessary.
- `uv run tofscope --data-root /path/to/acquisitions` starts the local app.

When a restart is necessary, restart the existing app process using its current port and data directory. Do not open another app tab or launch a duplicate service just to pick up UI changes.

## Style and Naming

Use four spaces for Python and two spaces for TypeScript/TSX. Keep Python modules and functions in `snake_case`; React components and component files use `PascalCase`; frontend utilities use `camelCase`. Name tests `test_*.py`, `*.test.ts`, or `*.spec.ts` according to the existing suite. Follow nearby formatting and typing patterns. Treat `src/tofscope/static/` as build output; edit `frontend/` sources and regenerate assets instead of changing bundled files by hand.

In documentation prose, refer to the interface as “the Explore view”, "the Grid Viewer", or "the 3D View" or use another descriptive noun such as “the Explore workspace.” Use “Explore” by itself when quoting the tab label. When referring to a UI element, such as a button, tab, slider, etc. refer to the component with a descriptive noun, for example "Click the 'Signals' button to define..." rather than "Signals defines...". Use a style of prose that empowers users, rather than using imperatives. For example: "You can click X to do Y" rather than "Use X to...".

## Scientific Image Geometry

Preserve the physical aspect ratio of scientific images and spatial projections throughout the app and in exports. Use calibrated coordinate extents when both axes have comparable units. Fit images with comparable axes into the available space without stretching them. For incomparable units, such as distance and frame number, label both axes and use independent display scales. Do not infer a physical aspect ratio from the number of samples.

## Testing

Run the focused test closest to a change, then the relevant broader suite. Scientific changes should preserve original-resolution calculations and include numerical assertions. UI behavior changes should include frontend or browser coverage when practical. The README lists full source, distribution, and container checks.

Every pull request must reach 100% patch coverage for changed executable code. Check both lines and branches in the relevant local Python, frontend unit, and browser coverage reports. Add tests for any uncovered lines or branches, including lines reported as partial. Confirm 100% patch coverage in Codecov before merging when the PR changes executable code.

## Release Notes

Document significant changes in `docs/release-notes/unreleased.md`. Create the file if it does not exist. Describe changes in user-facing terms. Phrase release notes as changes, such as "ToFScope now supports..." or "Added...", rather than primarily as instructions. Use personal pronouns like "you can" rather than "users can".

## Commits and Pull Requests

Recent commits use concise imperative subjects, such as `Refine scientific plot controls` and `Fix portable browser artifacts`. Keep commits focused and describe the user-visible or scientific effect. Pull requests should summarize the change, link related issues when available, list verification commands and results, and include screenshots for visible UI changes.

## Configuration and Data Safety

Use `tofscope.example.toml` as the configuration reference; keep local paths and credentials out of commits. Treat acquisition files as read-only and use disposable copies for write or export validation.
