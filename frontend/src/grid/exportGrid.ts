import type { Panel } from "../api/client";
import { gridPalette, gridRaster, type GridCell } from "./gridModel";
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
const frameGutter = 64;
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

export function exportCanvasSize(rasterWidth: number, rasterHeight: number) {
  const aspect = plotWidth / plotHeight;
  const width = Math.min(
    4096,
    Math.max((plotWidth * exportDpi) / 72, rasterWidth, rasterHeight * aspect),
  );
  return { width: Math.ceil(width), height: Math.ceil(width / aspect) };
}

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
  ({ palette, reversed } = gridPalette(cell.panel, palette, reversed));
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
  ({ palette, reversed } = gridPalette(cell.panel, palette, reversed));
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
  const { width, height } = exportCanvasSize(raster.width, raster.height);
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not allocate the projection canvas.");
  context.scale(canvas.width / plotWidth, canvas.height / plotHeight);
  context.imageSmoothingEnabled = false;
  drawTile(context, raster, cell, palette, features, reversed);
  return canvas;
}

function shortLabel(value: string, max = 30) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function labelDepthGrid(
  cells: GridCell[],
  columns: number,
  label: (text: string, x: number, y: number, width: number) => void,
) {
  label("Frames", 0, 35, frameGutter);
  cells.slice(0, columns).forEach((cell, column) => {
    label(
      shortLabel(cell.signal),
      frameGutter + column * tileWidth,
      35,
      plotWidth,
    );
  });
  for (let index = 0; index < cells.length; index += columns) {
    const y = titleHeight + (index / columns) * tileHeight;
    label(cells[index].window ?? "", 0, y + plotHeight / 2, frameGutter - 4);
  }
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
  footer: string[] = [],
) {
  const depth = cells[0]?.window !== undefined;
  const gutter = depth ? frameGutter : 0;
  const plotOffset = depth ? 0 : 18;
  if (format === "png") {
    const width = columns * tileWidth + gutter;
    const gridBottom =
      Math.ceil(cells.length / columns) * tileHeight + titleHeight;
    const height = gridBottom + (footer.length ? 12 * footer.length + 14 : 0);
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
    context.font = "11px sans-serif";
    if (depth) {
      labelDepthGrid(cells, columns, (value, x, y, maxWidth) =>
        context.fillText(value, x + 12, y + 11, maxWidth),
      );
    }
    footer.forEach((line, index) =>
      context.fillText(line, 12, gridBottom + 8 + index * 12, width - 24),
    );
    context.imageSmoothingEnabled = false;
    for (const [index, cell] of cells.entries()) {
      const x = (index % columns) * tileWidth + 12 + gutter;
      const y = Math.floor(index / columns) * tileHeight + titleHeight;
      if (!depth)
        context.fillText(shortLabel(cell.signal), x, y + 11, plotWidth);
      const raster = cellRaster(cell, palette, reversed);
      if (raster)
        drawTile(
          context,
          raster,
          cell,
          palette,
          features,
          reversed,
          x,
          y + plotOffset,
        );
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
  const pageWidth = 1000 + gutter;
  const pdf =
    format === "pdf"
      ? new (await import("jspdf")).jsPDF({
          unit: "pt",
          format: [pageWidth, 710],
          orientation: "landscape",
          compress: true,
        })
      : undefined;
  const ppt =
    format === "pptx" ? new (await import("pptxgenjs")).default() : undefined;
  ppt?.defineLayout({ name: "GRID", width: pageWidth / 72, height: 710 / 72 });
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
    label(title, 20, 12, pageWidth - 40, 16);
    if (depth) {
      labelDepthGrid(page.cells, page.columns, (value, x, y, width) =>
        label(value, x + 20, y, width),
      );
    }
    const footerY =
      titleHeight +
      (Math.ceil(page.cells.length / page.columns) - 1) * tileHeight +
      plotOffset +
      plotHeight +
      (depth ? 10 : 3);
    footer.forEach((line, index) =>
      label(line, 20, footerY + index * 11, pageWidth - 40, 10),
    );
    for (const [position, cell] of page.cells.entries()) {
      const x = (position % page.columns) * tileWidth + 20 + gutter;
      const y = Math.floor(position / page.columns) * tileHeight + titleHeight;
      if (!depth) label(shortLabel(cell.signal), x, y, plotWidth);
      const raster = image(cell, palette, features, reversed);
      if (raster) {
        const data = raster.toDataURL();
        pdf?.addImage(data, "PNG", x, y + plotOffset, plotWidth, plotHeight);
        slide?.addImage({
          data,
          x: x / 72,
          y: (y + plotOffset) / 72,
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
