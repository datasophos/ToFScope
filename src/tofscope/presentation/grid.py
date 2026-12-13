from contextlib import contextmanager
from dataclasses import dataclass
from itertools import groupby

import numpy as np

from tofscope.application.analyses import CapacityError, Conflict
from tofscope.application.signals import get_signal
from tofscope.presentation.data import Panel
from tofscope.presentation.explore import axis, finite_max
from tofscope.science.projections import project
from tofscope.storage.explorer import _se_mean, file_key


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
    x0, x1, y0, y1 = snapshot.roi
    width, height = x1 - x0 + 1, y1 - y0 + 1
    size = 0
    se_scratch = 0
    se_names = ()
    if snapshot.has_se and any(tile.signal_id == "@se" for tile in body.tiles):
        with services.repository.metadata(owner, snapshot.dataset, aid) as meta:
            se_names = meta.image_names
    for tile in body.tiles:
        if not 0 <= tile.start <= tile.end < nz:
            raise ValueError("Invalid grid frame extent.")
        if tile.signal_id == "@se":
            if not snapshot.has_se or tile.orientation != "xy":
                raise ValueError("SE tiles require SE data and a top projection.")
            if tile.start >= len(se_names):
                size += 1
                continue
            rows, columns = services.repository.se_shape(
                owner, snapshot.dataset, tile.start, tile.end
            )
            pixels = rows * columns
            size += pixels
            se_scratch = max(se_scratch, pixels * 32)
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
                    key = file_key(path)
                    for index, tile in group:
                        frames = (tile.start, tile.end)
                        image, _ = _se_mean.__wrapped__(key, se_names, *frames)
                        if image is None:
                            image = np.full((1, 1), np.nan)
                        rows, columns = image.shape
                        result[index] = services.presenter.panel(
                            "image",
                            [
                                axis("x", "native pixel", np.arange(columns)),
                                axis("y", "native pixel", np.arange(rows)),
                            ],
                            values=image,
                            signal_id=signal_id,
                            signal_name="SE image",
                            frame_range=frames,
                            palette="gray",
                            intensity_range=(0, finite_max(image)),
                            aggregation="unregistered SE mean / actual pixel coverage",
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
                        snapshot.roi,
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
