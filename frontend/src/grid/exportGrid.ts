import type { Panel } from "../api/client";
import { gridRaster, type GridCell } from "./gridModel";
import { setPngDensity } from "./pngDensity";
import {
  defaultPlotFeatures,
  drawProjectionGuides,
  projectionBox,
  type PlotFeatures,
} from "./projectionPlot";

const tileWidth = 240;
const tileHeight = 212;
const titleHeight = 55;
const exportDpi = 300;
const pixelsPerPoint = exportDpi / 72;

export function paginateGrid(
  cells: GridCell[],
  columns: number,
  pageColumns = 4,
  pageRows = 3,
) {
  const pages: { cells: GridCell[]; columns: number }[] = [];
  const rows = Math.ceil(cells.length / columns);
  for (let row = 0; row < rows; row += pageRows) {
    for (let col = 0; col < columns; col += pageColumns) {
      const page = [];
      const width = Math.min(pageColumns, columns - col);
      for (let i = row; i < Math.min(rows, row + pageRows); i++) {
        page.push(...cells.slice(i * columns + col, i * columns + col + width));
      }
      if (page.length) pages.push({ cells: page, columns: width });
    }
  }
  return pages;
}

const plotWidth = 216;
const plotHeight = 173;

function drawTile(
  context: CanvasRenderingContext2D,
  raster: HTMLCanvasElement,
  cell: GridCell,
  palette: Panel["palette"],
  features: PlotFeatures,
  reversed: boolean,
  x = 0,
  y = 0,
) {
  const plot = projectionBox(cell.panel.axes, plotWidth, plotHeight, features);
  const box = { ...plot, x: x + plot.x, y: y + plot.y };
  context.drawImage(raster, box.x, box.y, box.w, box.h);
  drawProjectionGuides(
    context,
    box,
    cell.panel.axes,
    cell.maximum,
    palette,
    features,
    reversed,
  );
}

function cellRaster(
  cell: GridCell,
  palette: Panel["palette"],
  reversed: boolean,
) {
  return cell.panel.coverage?.some((row) => row.some(Boolean))
    ? gridRaster(cell.panel, palette, cell.maximum, reversed)
    : null;
}

function image(
  cell: GridCell,
  palette: Panel["palette"],
  features: PlotFeatures,
  reversed: boolean,
) {
  const raster = cellRaster(cell, palette, reversed);
  if (!raster) return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(
    Math.max(
      (plotWidth * exportDpi) / 72,
      raster.width,
      (raster.height * plotWidth) / plotHeight,
    ),
  );
  canvas.height = Math.ceil(
    Math.max(
      (plotHeight * exportDpi) / 72,
      raster.height,
      (raster.width * plotHeight) / plotWidth,
    ),
  );
  const context = canvas.getContext("2d")!;
  context.scale(canvas.width / plotWidth, canvas.height / plotHeight);
  context.imageSmoothingEnabled = false;
  drawTile(context, raster, cell, palette, features, reversed);
  return canvas;
}

function shortLabel(value: string, max = 30) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function download(blob: Blob, format: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `tofscope-grid.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const yieldFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function exportGrid(
  format: "png" | "pdf" | "pptx",
  cells: GridCell[],
  columns: number,
  palette: Panel["palette"],
  title: string,
  progress: (label: string) => void,
  features: PlotFeatures = defaultPlotFeatures,
  reversed = false,
) {
  if (format === "png") {
    const width = columns * tileWidth;
    const height = Math.ceil(cells.length / columns) * tileHeight + titleHeight;
    const pixelWidth = Math.ceil((width * exportDpi) / 72);
    const pixelHeight = Math.ceil((height * exportDpi) / 72);
    if (
      pixelWidth > 16384 ||
      pixelHeight > 16384 ||
      pixelWidth * pixelHeight > 32_000_000
    )
      throw new Error(
        "This grid is too large for a single PNG. Use PDF or PowerPoint.",
      );
    const canvas = document.createElement("canvas");
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not allocate the PNG canvas.");
    context.scale(pixelsPerPoint, pixelsPerPoint);
    context.fillStyle = "white";
    context.fillRect(
      0,
      0,
      pixelWidth / pixelsPerPoint,
      pixelHeight / pixelsPerPoint,
    );
    context.fillStyle = "black";
    context.font = "14px sans-serif";
    context.fillText(title, 12, 28, width - 24);
    context.imageSmoothingEnabled = false;
    for (const [index, cell] of cells.entries()) {
      const x = (index % columns) * tileWidth + 12;
      const y = Math.floor(index / columns) * tileHeight + titleHeight;
      const { signal, window = "" } = cell;
      context.fillText(shortLabel(signal), x, y + 14, tileWidth - 24);
      context.fillText(window, x, y + 30);
      const raster = cellRaster(cell, palette, reversed);
      if (raster)
        drawTile(context, raster, cell, palette, features, reversed, x, y + 35);
      else context.fillText("No signal data", x, y + 100);
      if (index % 8 === 0) {
        progress(`Exporting tile ${index + 1} of ${cells.length}`);
        await yieldFrame();
      }
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve),
    );
    if (!blob)
      throw new Error("Could not encode the PNG. Use PDF or PowerPoint.");
    download(await setPngDensity(blob, exportDpi), format);
    return;
  }

  const pages = paginateGrid(cells, columns);
  const pdf =
    format === "pdf"
      ? new (await import("jspdf")).jsPDF({
          unit: "pt",
          format: [1000, 710],
          orientation: "landscape",
          compress: true,
        })
      : undefined;
  const ppt =
    format === "pptx" ? new (await import("pptxgenjs")).default() : undefined;
  ppt?.defineLayout({ name: "GRID", width: 1000 / 72, height: 710 / 72 });
  if (ppt) ppt.layout = "GRID";

  // The built-in PDF font cannot encode isotope and charge glyphs.
  const pdfLabels = new Map<string, string>();
  for (const [index, page] of pages.entries()) {
    progress(`Exporting page ${index + 1} of ${pages.length}`);
    await yieldFrame();
    if (pdf && index) pdf.addPage();
    const slide = ppt?.addSlide();
    function label(
      value: string,
      x: number,
      y: number,
      width: number,
      size = 11,
    ) {
      if (pdf && /[^\x20-\x7eµ·–…]/u.test(value)) {
        const key = `${size}/${width}/${value}`;
        let data = pdfLabels.get(key);
        if (!data) {
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil((width * exportDpi) / 72);
          canvas.height = Math.ceil(((size + 5) * exportDpi) / 72);
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Could not draw the PDF label.");
          context.scale(pixelsPerPoint, pixelsPerPoint);
          context.font = `${size}px sans-serif`;
          context.fillText(value, 0, size, width);
          data = canvas.toDataURL();
          pdfLabels.set(key, data);
        }
        pdf.addImage(data, "PNG", x, y, width, size + 5);
      } else {
        pdf?.setFontSize(size).text(value, x, y + size, { maxWidth: width });
      }
      slide?.addText(value, {
        x: x / 72,
        y: y / 72,
        w: width / 72,
        h: size / 52,
        fontSize: size,
        margin: 0,
      });
    }
    label(title, 20, 15, 960, 16);
    for (const [position, cell] of page.cells.entries()) {
      const x = (position % page.columns) * tileWidth + 20;
      const y = Math.floor(position / page.columns) * tileHeight + titleHeight;
      const { signal, window = "" } = cell;
      label(shortLabel(signal), x, y, 216);
      label(window, x, y + 15, 216);
      const raster = image(cell, palette, features, reversed);
      if (raster) {
        const data = raster.toDataURL();
        pdf?.addImage(data, "PNG", x, y + 31, plotWidth, plotHeight);
        slide?.addImage({
          data,
          x: x / 72,
          y: (y + 31) / 72,
          w: plotWidth / 72,
          h: plotHeight / 72,
        });
      } else label("No signal data", x, y + 88, 216);
    }
  }
  if (pdf) download(pdf.output("blob"), format);
  if (ppt)
    await ppt.writeFile({ fileName: "tofscope-grid.pptx", compression: true });
}
