import { scaleLinear } from "d3-scale";
import type { Panel } from "../api/client";
import { axisTitle, formatTick } from "../plots/axes";
import { vtkColorStops } from "../volumes/vtkColors";
import { projectionAspect } from "./gridModel";

export type PlotFeatures = {
  axes: boolean;
  scaleBar: boolean;
  colorbar: boolean;
};

export const defaultPlotFeatures: PlotFeatures = {
  axes: true,
  scaleBar: false,
  colorbar: true,
};

export function projectionBox(
  axes: Panel["axes"],
  width: number,
  height: number,
  features: PlotFeatures,
) {
  const left = features.axes ? 45 : 4;
  const right = features.colorbar ? 55 : 8;
  const top = 8;
  const bottom = features.axes ? 35 : 7;
  const availableWidth = Math.max(1, width - left - right);
  const availableHeight = Math.max(1, height - top - bottom);
  const aspect = projectionAspect(axes);
  const w = Math.min(availableWidth, availableHeight * aspect);
  const h = w / aspect;
  return {
    x: left + (availableWidth - w) / 2,
    y: top + (availableHeight - h) / 2,
    w,
    h,
  };
}

function axisDomain(axis: Panel["axes"][number]): [number, number] {
  return [axis.boundaries[0], axis.boundaries.at(-1)!];
}

function tickValues(axis: Panel["axes"][number], count: number) {
  const ticks = scaleLinear().domain(axisDomain(axis)).ticks(count);
  return axis.unit === "frame" || axis.unit === "pixel"
    ? ticks.filter(Number.isInteger)
    : ticks;
}

export function intensityTicks(maximum: number, minimum = 0) {
  return scaleLinear()
    .domain([minimum, maximum])
    .ticks(3)
    .filter(Number.isInteger);
}

export function drawProjectionGuides(
  ctx: CanvasRenderingContext2D,
  box: ReturnType<typeof projectionBox>,
  axes: Panel["axes"],
  limits: [number, number],
  palette: Panel["palette"],
  features: PlotFeatures,
  reversed = false,
) {
  const [xAxis, yAxis] = axes;
  const { x, y, w, h } = box;
  ctx.save();
  ctx.font = "10px system-ui, sans-serif";
  ctx.fillStyle = "#233845";
  ctx.strokeStyle = "#526b7a";
  ctx.lineWidth = 1;
  function line(x1: number, y1: number, x2: number, y2: number) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  if (features.axes) {
    const [xLow, xHigh] = axisDomain(xAxis);
    const [yLow, yHigh] = axisDomain(yAxis);
    line(x, y, x, y + h);
    line(x, y + h, x + w, y + h);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const tick of tickValues(xAxis, w < 120 ? 2 : 3)) {
      const position = ((tick - xLow) / (xHigh - xLow)) * w + x;
      line(position, y + h, position, y + h + 4);
      ctx.fillText(formatTick(tick), position, y + h + 6);
    }
    ctx.fillText(axisTitle(xAxis), x + w / 2, y + h + 20);
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const tick of tickValues(yAxis, 3)) {
      const position = ((tick - yLow) / (yHigh - yLow)) * h + y;
      line(x - 4, position, x, position);
      ctx.fillText(formatTick(tick), x - 6, position, 31);
    }
    ctx.save();
    ctx.translate(x - 39, y + h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText(axisTitle(yAxis), 0, 0);
    ctx.restore();
  }
  if (features.colorbar) {
    const [minimum, maximum] = limits;
    const span = maximum - minimum;
    const start = x + w + 9;
    const gradient = ctx.createLinearGradient(0, y + h, 0, y);
    const stops = vtkColorStops(
      palette === "gray" ? "Gray" : (palette ?? "viridis"),
      reversed,
    );
    for (const [offset, r, g, b] of stops) {
      gradient.addColorStop(offset, `rgb(${r}, ${g}, ${b})`);
    }
    const [, r, g, b] = stops[0];
    ctx.fillStyle = span > 0 ? gradient : `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(start, y, 8, h);
    ctx.strokeRect(start, y, 8, h);
    ctx.fillStyle = "#233845";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const ticks = intensityTicks(maximum, minimum);
    for (const tick of ticks.length > 1 ? ticks : [...new Set(limits)]) {
      const position = y + h * (1 - (span > 0 ? (tick - minimum) / span : 0));
      line(start + 8, position, start + 11, position);
      ctx.fillText(formatTick(tick), start + 13, position, 30);
    }
  }
  if (
    features.scaleBar &&
    ["µm", "nm", "mm"].includes(xAxis.unit) &&
    w >= 45 &&
    h >= 35
  ) {
    const [low, high] = axisDomain(xAxis);
    const extent = high - low;
    if (extent > 0) {
      const target = extent / 3;
      const magnitude = 10 ** Math.floor(Math.log10(target));
      const length =
        ([5, 2, 1].find((step) => step * magnitude <= target) ?? 1) * magnitude;
      const size = (w * length) / extent;
      const right = x + w - 7;
      const center = right - size / 2;
      const label = `${formatTick(length)} ${xAxis.unit}`;
      const background = Math.min(
        w - 8,
        Math.max(size + 8, ctx.measureText(label).width + 8),
      );
      const left = Math.max(
        x + 4,
        Math.min(center - background / 2, x + w - background - 4),
      );
      ctx.fillStyle = "rgba(17, 28, 36, 0.8)";
      ctx.fillRect(left, y + h - 31, background, 27);
      ctx.fillStyle = "#fff";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(label, left + background / 2, y + h - 28, background - 6);
      ctx.fillRect(left + (background - size) / 2, y + h - 11, size, 2);
    }
  }
  ctx.restore();
}
