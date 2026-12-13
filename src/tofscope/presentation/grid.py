from contextlib import contextmanager
from dataclasses import dataclass
from itertools import groupby

import numpy as np

from tofscope.application.analyses import CapacityError, Conflict
from tofscope.application.signals import get_signal
from tofscope.presentation.data import Axis, Panel
from tofscope.presentation.explore import axis, finite_max
from tofscope.science.projections import project
from tofscope.science.se_preview import prepare_se_preview


@dataclass
class GridProjections:
    tiles: list[Panel]


def spatial_axis(name, size, start, end, fov):
    points = np.arange(start, end + 1)
    return axis(
        name,
        "µm" if fov else "pixel",
        (points + 0.5) * fov / size if fov else points,
        fov / size if fov else 1,
    )


def se_edges(start, end, sims_size, native_size):
    # Keep native sampling density while making the outer edges match the ROI.
    pixels = ((end - start + 1) * native_size + sims_size - 1) // sims_size
    return np.linspace(start, end + 1, pixels + 1)


def se_axis(name, edges, sims_size, fov):
    boundaries = edges * (fov / sims_size) if fov else edges - 0.5
    centers = (boundaries[:-1] + boundaries[1:]) / 2
    return Axis(name, "µm" if fov else "pixel", centers.tolist(), boundaries.tolist())


def se_tile_shapes(repository, owner, dataset, aid, tiles):
    with repository.metadata(owner, dataset, aid) as metadata:
        names = metadata.image_names
        shapes = {
            index: metadata.se_shape(tile.start, tile.end)
            for index, tile in enumerate(tiles)
            if tile.signal_id == "@se" and tile.start < len(names)
        }
    return names, shapes


@contextmanager
def projections(services, owner, aid, body):
    entry = services.analyses.entry(owner, aid)
    with entry.lock:
        snapshot = entry.snapshot
        if entry.closed:
            raise KeyError("Analysis unavailable.")
        if snapshot.revision != body.revision:
            raise Conflict("Analysis revision changed.", snapshot.revision)
    nz, ny, nx, _ = snapshot.shape
    roi = snapshot.roi if body.use_roi else (0, nx - 1, 0, ny - 1)
    x0, x1, y0, y1 = roi
    width, height = x1 - x0 + 1, y1 - y0 + 1
    size = 0
    se_scratch = 0
    se_names = ()
    se_shapes = {}
    se_grids = {}
    if snapshot.has_se and any(tile.signal_id == "@se" for tile in body.tiles):
        se_names, se_shapes = se_tile_shapes(
            services.repository, owner, snapshot.dataset, aid, body.tiles
        )
    for index, tile in enumerate(body.tiles):
        if not 0 <= tile.start <= tile.end < nz:
            raise ValueError("Invalid grid frame extent.")
        if tile.signal_id == "@se":
            if not snapshot.has_se or tile.orientation != "xy":
                raise ValueError("SE tiles require SE data and a top projection.")
            if tile.start >= len(se_names):
                size += 1
                se_grids[index] = (np.array([x0, x1 + 1]), np.array([y0, y1 + 1]))
                continue
            rows, columns = se_shapes[index]
            x_edges = se_edges(x0, x1, nx, columns)
            y_edges = se_edges(y0, y1, ny, rows)
            se_grids[index] = (x_edges, y_edges)
            pixels = (len(x_edges) - 1) * (len(y_edges) - 1)
            size += pixels
            se_scratch = max(se_scratch, (rows * columns + pixels) * 64)
            continue
        size += (
            width * height
            if tile.orientation == "xy"
            else (
                (tile.end - tile.start + 1)
                * (height if tile.orientation == "yz" else width)
            )
        )
    estimate = size * 96 + se_scratch + 4096
    if estimate > services.presenter.settings.response_bytes * 4:
        raise CapacityError(
            "Projection batch is too large. Narrow the ROI or frame range."
        )
    ordered = sorted(enumerate(body.tiles), key=lambda item: item[1].signal_id)
    result = {}
    with services.cache.budget.reserve(owner, aid, estimate):
        orientations = {tile.orientation for tile in body.tiles}
        spatial = {}
        if orientations & {"xy", "xz"}:
            spatial["x"] = spatial_axis("x", nx, x0, x1, snapshot.fov_um)
        if orientations & {"xy", "yz"}:
            spatial["y"] = spatial_axis("y", ny, y0, y1, snapshot.fov_um)
        for signal_id, group in groupby(ordered, key=lambda item: item[1].signal_id):
            if signal_id == "@se":
                with services.repository.access(owner, snapshot.dataset) as path:
                    for index, tile in group:
                        frames = (tile.start, tile.end)
                        x_edges, y_edges = se_grids[index]
                        values, _ = prepare_se_preview(
                            path,
                            se_names,
                            ([tile.start, tile.end + 1], y_edges, x_edges),
                            (ny, nx),
                        )
                        image = values[0]
                        result[index] = services.presenter.panel(
                            "image",
                            [
                                se_axis("x", x_edges, nx, snapshot.fov_um),
                                se_axis("y", y_edges, ny, snapshot.fov_um),
                            ],
                            values=image,
                            signal_id=signal_id,
                            signal_name="SE image",
                            frame_range=frames,
                            palette="gray",
                            intensity_range=(0, finite_max(image)),
                            aggregation="area-weighted SE mean over the ROI",
                        )
                continue
            signal = get_signal(snapshot, signal_id)
            recipe = signal.recipe
            if recipe is None:
                raise ValueError("Signal has no calculated data yet.")
            with services.cache.load(
                owner,
                aid,
                snapshot.dataset,
                recipe,
                materialization_id=signal.materialization_id,
            ) as lease:
                for index, tile in group:
                    frames = (tile.start, tile.end)
                    values = project(
                        lease.array,
                        recipe.frames,
                        frames,
                        roi,
                        tile.orientation,
                    )
                    axes = (
                        [spatial["x"], spatial["y"]]
                        if tile.orientation == "xy"
                        else [
                            spatial[tile.orientation[0]],
                            axis("frame", "frame", np.arange(tile.start, tile.end + 1)),
                        ]
                    )
                    result[index] = services.presenter.panel(
                        "image",
                        axes,
                        values=values,
                        signal_id=signal_id,
                        signal_name=signal.name,
                        frame_range=frames,
                        intensity_range=(
                            0,
                            float(np.max(values, where=np.isfinite(values), initial=0)),
                        ),
                        aggregation="original-resolution sum",
                    )
        services.repository.assert_current(owner, snapshot.dataset)
        yield GridProjections([result[index] for index in range(len(body.tiles))])
