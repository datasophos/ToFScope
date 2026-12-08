"""Validated, durable spatial display state; numerical recipes remain signals."""

from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    model_validator,
)

Number = Annotated[float, Field(strict=True, allow_inf_nan=False)]


Colormap = Literal[
    "gray", "viridis", "magma", "cividis", "inferno", "plasma", "oslo", "batlow", "lajolla"
]
DisplayColormap = Colormap | Literal["ion"]


class SpatialModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Vector(SpatialModel):
    x: Number
    y: Number
    z: Number


class Camera(SpatialModel):
    eye: Vector = Vector(x=1.25, y=1.25, z=1.25)
    center: Vector = Vector(x=0.0, y=0.0, z=0.0)
    up: Vector = Vector(x=0.0, y=0.0, z=1.0)
    projection: Literal["perspective", "orthographic"] = "perspective"

    @model_validator(mode="after")
    def nondegenerate(self):
        if sum(v * v for v in (self.up.x, self.up.y, self.up.z)) < 1e-12:
            raise ValueError("Camera up vector must be nonzero.")
        if sum(v * v for v in (self.eye.x, self.eye.y, self.eye.z)) < 1e-12:
            raise ValueError("Camera eye must be nonzero.")
        return self


class SpatialLayer(SpatialModel):
    signal_id: str = Field(min_length=1, max_length=128)
    visible: StrictBool = True
    colorscale: Literal[
        "Viridis", "Magma", "Plasma", "Cividis", "Reds", "Blues", "Greens", "Purples", "Gray"
    ] = "Viridis"
    colorscale_reversed: StrictBool = False
    opacity: Number = Field(default=0.12, ge=0, le=1)
    percentile: Number = Field(default=70.0, ge=0, le=100)
    levels: tuple[Number, Number] | None = None
    camera: Camera = Camera()

    @model_validator(mode="after")
    def ordered_levels(self):
        if self.levels is not None and self.levels[0] >= self.levels[1]:
            raise ValueError("Lower level must be below upper level.")
        return self


class GridView(SpatialModel):
    mode: Literal["xy", "xz", "yz", "depth"] = "xy"
    frames: tuple[StrictInt, StrictInt] | None = None
    window_width: StrictInt | None = Field(default=None, ge=1)
    hidden_signal_ids: tuple[str, ...] = Field(default=(), max_length=129)
    fixed_scale: StrictBool = True
    tile_size: Literal["fit", "small", "medium", "large"] = "fit"
    show_axes: StrictBool = True
    show_scale_bar: StrictBool = False
    show_colorbar: StrictBool = True
    colormap: Colormap | None = None
    colormap_reversed: StrictBool = False


class SpatialView(SpatialModel):
    screen: Literal["explore", "volume", "grid"] = "explore"
    grid: GridView = GridView()
    layers: tuple[SpatialLayer, ...] = Field(default=(), max_length=129)
    mode: Literal["overlay", "tiles"] = "overlay"
    tile_columns: StrictInt = Field(default=2, ge=1, le=4)
    tile_rows: StrictInt = Field(default=2, ge=1, le=4)
    quality: Literal["Fast", "Detailed"] = "Fast"
    scale: Literal["independent", "shared"] = "independent"
    linked: StrictBool = True
    camera: Camera = Camera()
    solo: str | None = Field(default=None, max_length=128)
    page: StrictInt = Field(default=0, ge=0, le=128)
    frame_stretch: Number = Field(default=1.2, ge=0.01, le=1000)
    depth_exaggeration: Number = Field(default=1.0, ge=0.01, le=1000)

    @model_validator(mode="after")
    def references(self):
        ids = [x.signal_id for x in self.layers]
        if len(ids) != len(set(ids)) or self.solo is not None and self.solo not in ids:
            raise ValueError("Invalid spatial layer references.")
        return self


def validate_spatial(spatial, signals, has_se=True, frame_count=None):
    ready = {s.id for s in signals if s.recipe is not None}
    if has_se:
        ready.add('@se')
    if not {x.signal_id for x in spatial.layers} <= ready:
        raise ValueError("Spatial layers must reference ready named signals.")
    hidden = spatial.grid.hidden_signal_ids
    if len(set(hidden)) != len(hidden) or not set(hidden) <= {s.id for s in signals}:
        raise ValueError("Invalid grid signal references.")
    frames = spatial.grid.frames
    if frames is not None and (not 0 <= frames[0] <= frames[1] or (
        frame_count is not None and frames[1] >= frame_count
    )):
        raise ValueError("Grid frame range outside acquisition.")
    return spatial
