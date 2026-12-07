from contextlib import contextmanager
from dataclasses import dataclass
from itertools import groupby

import numpy as np

from tofscope.application.analyses import CapacityError, Conflict
from tofscope.application.signals import get_signal
from tofscope.presentation.data import Panel
from tofscope.presentation.explore import axis
from tofscope.science.projections import project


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
    for tile in body.tiles:
        if not 0 <= tile.start <= tile.end < nz:
            raise ValueError("Invalid grid frame extent.")
        size += (
            width * height
            if tile.orientation == "xy"
            else (
                (tile.end - tile.start + 1)
                * (height if tile.orientation == "yz" else width)
            )
        )
    estimate = size * 96 + 4096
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
