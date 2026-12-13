import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { Analysis, Command, Panel } from "../api/client";
import { HelpButton } from "../components/HelpButton";
import { PreciseNumberInput } from "../components/PreciseNumberInput";
import { FrameRangeSlider } from "../shared/FrameRangeSlider";
import { ToolPopover } from "../explore/ToolPopover";
import { PlotToolbarIcon } from "../plots/PlotPanel";
import { simsColormapOptions } from "../plots/colormaps";
import { ColormapPicker } from "../shared/ColormapPicker";
import {
  gridExceedsBudget,
  gridRaster,
  gridPalette,
  partitionFrames,
  type GridCell,
} from "./gridModel";
import {
  defaultPlotFeatures,
  drawProjectionGuides,
  projectionBox,
  type PlotFeatures,
} from "./projectionPlot";
import { GridIntensityLevels } from "./GridIntensityLevels";
import { useGridProjections } from "./useGridProjections";

const exportIcons = { png: "save", pdf: "document", pptx: "slides" } as const;
const tileWidths = { small: 230, medium: 350, large: 520 };
const depthLabelWidth = 112;
const depthGridGap = 8;
const minTileWidth = 220;
type GridView = NonNullable<Analysis["spatial"]["grid"]>;

function GridTile({
  panel,
  limits: [minimum, maximum],
  palette,
  reversed,
  features,
}: {
  panel: Panel;
  limits: [number, number];
  palette: Panel["palette"];
  reversed: boolean;
  features: PlotFeatures;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let raster: HTMLCanvasElement | undefined;
    const guides = document.createElement("canvas");
    guides.className = "grid-projection-guides";
    function draw() {
      if (!raster || !node) return;
      const { clientWidth: width, clientHeight: height } = node;
      const box = projectionBox(panel.axes, width, height, features);
      Object.assign(raster.style, {
        left: `${box.x}px`,
        top: `${box.y}px`,
        width: `${box.w}px`,
        height: `${box.h}px`,
      });
      const ratio = window.devicePixelRatio || 1;
      guides.width = Math.ceil(width * ratio);
      guides.height = Math.ceil(height * ratio);
      const context = guides.getContext("2d");
      if (!context) return;
      context.scale(ratio, ratio);
      drawProjectionGuides(
        context,
        box,
        panel.axes,
        [minimum, maximum],
        palette,
        features,
        reversed,
      );
    }
    const resize = new ResizeObserver(draw);
    const observer = new IntersectionObserver(
      ([item]) => {
        if (item.isIntersecting) {
          raster = gridRaster(panel, palette, [minimum, maximum], reversed);
          raster.className = "grid-projection-raster";
          node.replaceChildren(raster, guides);
          draw();
        } else {
          raster = undefined;
          node.replaceChildren();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    resize.observe(node);
    return () => {
      observer.disconnect();
      resize.disconnect();
      node.replaceChildren();
    };
  }, [panel, palette, minimum, maximum, features, reversed]);
  if (!panel.coverage?.some((row) => row.some(Boolean)))
    return <div className="grid-tile-image">No signal data</div>;
  return (
    <div
      className="grid-tile-image"
      ref={host}
      role="img"
      aria-label={`${panel.signal_name ?? "Projection"}. ${panel.axes.map(({ name, unit }) => `${name} (${unit})`).join(", ")}. Intensity scale.`}
    />
  );
}

export function GridScreen({
  analysis,
  active,
  send,
}: {
  analysis: Analysis;
  active: boolean;
  send: (command: (current: Analysis) => Command) => Promise<Analysis>;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const [gridWidth, setGridWidth] = useState(0);
  const host = useRef<HTMLElement>(null);
  const [showSe, setShowSe] = useState(false);
  const [useRoi, setUseRoi] = useState(true);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const resize = new ResizeObserver(([entry]) =>
      setGridWidth(entry.contentRect.width),
    );
    resize.observe(node);
    return () => resize.disconnect();
  }, []);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const levelsId = useId();
  const [levelSignal, setLevelSignal] = useState("");
  const [customLevels, setCustomLevels] = useState<
    Partial<Record<string, [number, number]>>
  >({});
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [firstDraft, setFirstDraft] = useState<string>();
  const [lastDraft, setLastDraft] = useState<string>();
  const [widthDraft, setWidthDraft] = useState<string>();
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState("");
  const [failure, setFailure] = useState("");
  const grid = analysis.spatial.grid;
  const showAxes = grid?.show_axes ?? defaultPlotFeatures.axes;
  const showScaleBar = grid?.show_scale_bar ?? defaultPlotFeatures.scaleBar;
  const showColorbar = grid?.show_colorbar ?? defaultPlotFeatures.colorbar;
  const features = useMemo(
    () => ({
      axes: showAxes,
      scaleBar: showScaleBar,
      colorbar: showColorbar,
    }),
    [showAxes, showScaleBar, showColorbar],
  );
  const lastFrame = analysis.shape[0] - 1;
  const [start, end] = grid?.frames ?? [0, lastFrame];
  const mode = grid?.mode ?? "xy";
  const fixed = grid?.fixed_scale ?? true;
  const palette =
    grid?.colormap ??
    (analysis.display.colormap === "ion"
      ? "viridis"
      : analysis.display.colormap);
  const reversed = grid?.colormap_reversed ?? false;
  const hidden = new Set(grid?.hidden_signal_ids);
  function updateGrid(
    next: Partial<GridView> | ((current: GridView) => Partial<GridView>),
  ) {
    void send((current) => {
      const currentGrid = current.spatial.grid ?? {};
      return {
        type: "set_spatial",
        spatial: {
          ...current.spatial,
          grid: {
            ...currentGrid,
            ...(typeof next === "function" ? next(currentGrid) : next),
          },
        },
      };
    }).catch(() => {});
  }

  function editFrame(endpoint: 0 | 1, text: string) {
    (endpoint === 0 ? setFirstDraft : setLastDraft)(text);
    const value = Number(text);
    if (!text || !Number.isSafeInteger(value) || value < 0 || value > lastFrame)
      return;
    updateGrid((current) => {
      const [low, high] = current.frames ?? [0, lastFrame];
      return {
        frames:
          endpoint === 0
            ? [Math.min(value, high), high]
            : [low, Math.max(value, low)],
      };
    });
  }
  const sliderStart = Math.max(0, Math.min(lastFrame, Math.round(start) || 0));
  const sliderEnd = Math.max(
    sliderStart,
    Math.min(lastFrame, Math.round(end) || 0),
  );
  const depth = mode === "depth";
  const frameCount = end - start + 1;
  const width = grid?.window_width ?? Math.max(1, Math.ceil(frameCount / 5));
  const readySignals = analysis.signals.filter((signal) => signal.recipe);
  const supportsSe = analysis.has_se && (mode === "xy" || depth);
  const signals = [
    ...(supportsSe && showSe ? [{ id: "@se", name: "SE image" }] : []),
    ...readySignals.filter((signal) => !hidden.has(signal.id)),
  ];
  const fullField = [0, analysis.shape[2] - 1, 0, analysis.shape[1] - 1];
  const hasRoi = analysis.roi.some((edge, index) => edge !== fullField[index]);
  const showFullField = hasRoi && !useRoi;
  const [x0, x1, y0, y1] = showFullField ? fullField : analysis.roi;
  const roiWidth = x1 - x0 + 1;
  const roiHeight = y1 - y0 + 1;
  const tilePixels =
    mode === "xz" || mode === "yz"
      ? Math.max(0, end - start + 1) * (mode === "xz" ? roiWidth : roiHeight)
      : roiWidth * roiHeight;
  // Keep decoded values and coverage within a predictable browser memory budget.
  const windowWidth = depth ? width : frameCount;
  const windowCount = Math.ceil(frameCount / windowWidth);
  const simsCount = signals.length - Number(supportsSe && showSe);
  const tooLarge = gridExceedsBudget(
    windowCount * signals.length,
    tilePixels,
    windowCount * simsCount,
  );
  const windows =
    tooLarge || !signals.length ? [] : partitionFrames(start, end, windowWidth);
  const inputs = windows.flatMap(({ start, end }) =>
    signals.map(({ id }) => ({
      signal_id: id,
      start,
      end,
      orientation: depth ? ("xy" as const) : mode,
    })),
  );
  const tileSize = grid?.tile_size ?? "fit";
  const tileWidth = tileSize === "fit" ? undefined : tileWidths[tileSize];
  const depthTileWidth =
    tileWidth ??
    Math.max(
      minTileWidth,
      (gridWidth - depthLabelWidth) / Math.max(1, signals.length) -
        depthGridGap,
    );
  const depthTileHeight = Math.round(Math.min(636, depthTileWidth * 0.75 + 12));
  const depthRowHeight = depthTileHeight + depthGridGap;
  const gridStyle: CSSProperties = depth
    ? ({
        gridTemplateColumns: `${depthLabelWidth}px repeat(${signals.length}, ${tileWidth ? `${tileWidth}px` : `minmax(${minTileWidth}px, 1fr)`})`,
        "--grid-depth-tile-height": `${depthTileHeight}px`,
        "--grid-depth-gap": `${depthGridGap}px`,
      } as CSSProperties)
    : tileWidth
      ? {
          gridTemplateColumns: `repeat(auto-fill, min(100%, ${tileWidth}px))`,
        }
      : {};
  const visibleRow = Math.min(
    Math.floor(scrollTop / depthRowHeight),
    Math.max(0, windows.length - 1),
  );
  const firstRow = depth ? Math.max(0, visibleRow - 2) : 0;
  const lastRow = depth
    ? Math.min(windows.length, visibleRow + 16)
    : windows.length;
  const { panels, loaded, error, maxima } = useGridProjections(
    analysis,
    inputs,
    visibleRow * signals.length,
    !showFullField,
  );
  const ready = inputs.length > 0 && loaded === inputs.length;
  const levelKey = (id: string) => JSON.stringify([mode, id]);
  const selectedLevelSignal =
    signals.find(({ id }) => id === levelSignal)?.id ?? signals[0]?.id;
  const selectedLevelMaximum = maxima.get(selectedLevelSignal ?? "");
  const ranges = (panel: Panel, signalId: string): [number, number] => {
    const sharedMaximum =
      depth && fixed && ready ? maxima.get(signalId) : undefined;
    return (
      customLevels[levelKey(signalId)] ?? [
        0,
        sharedMaximum ?? panel.intensity_range[1],
      ]
    );
  };
  const windowLabel = ({ start, end }: (typeof windows)[number]) =>
    `${start}–${end}`;

  async function exportFile(format: "png" | "pdf" | "pptx") {
    setFailure("");
    setExporting("Preparing export…");
    try {
      const cells: GridCell[] = panels.map((panel, index) => {
        if (!panel)
          throw new Error("Wait for all projections before exporting.");
        const signal = signals[index % signals.length];
        return {
          panel,
          limits: ranges(panel, signal.id),
          signal: signal.name,
          window: depth
            ? windowLabel(windows[Math.floor(index / signals.length)])
            : undefined,
        };
      });
      const firstWindow = windows[0];
      const lastWindow = windows.at(-1);
      const windowNote =
        firstWindow && lastWindow && lastWindow.count < firstWindow.count
          ? `${firstWindow.count} frames per row except the final row (${lastWindow.count}).`
          : "";
      const { exportGrid } = await import("./exportGrid");
      await exportGrid(
        format,
        cells,
        depth ? signals.length : Math.min(signals.length, 4),
        palette,
        {
          depth: "Depth series",
          xy: "Top projection (XY)",
          xz: "Side projection (XZ)",
          yz: "Side projection (YZ)",
        }[mode],
        setExporting,
        features,
        reversed,
        [
          depth ? "" : `Frames ${start}–${end}`,
          `${showFullField ? "Full field" : "ROI"} (pixels)  X ${x0}–${x1}, Y ${y0}–${y1}`,
          signals.some(({ id }) => customLevels[levelKey(id)])
            ? "Selected intensity levels apply to all tiles of each adjusted signal."
            : depth && fixed
              ? "Images of the same signal share a color scale."
              : "Each image has its own color scale.",
          depth ? windowNote : "",
        ].filter(Boolean),
      );
    } catch (error) {
      setFailure(String(error));
    } finally {
      setExporting("");
    }
  }

  return (
    <section ref={host} className="grid-viewer" aria-label="Grid Viewer">
      <div className="row grid-controls">
        <div
          className="depth-mode-controls"
          role="group"
          aria-label="Projection"
        >
          {(
            [
              ["xy", "Top (XY)"],
              ["xz", "Side (XZ)"],
              ["yz", "Side (YZ)"],
              ["depth", "Depth"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              aria-pressed={mode === value}
              onClick={() => {
                setScrollTop(0);
                updateGrid({ mode: value });
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {hasRoi && (
          <div className="grid-region" role="group" aria-label="XY region">
            <div className="depth-mode-controls">
              <button aria-pressed={useRoi} onClick={() => setUseRoi(true)}>
                ROI
              </button>
              <button aria-pressed={!useRoi} onClick={() => setUseRoi(false)}>
                Full field
              </button>
            </div>
            <HelpButton
              label="XY region"
              content="To change the active ROI, use the controls in the Explore view"
            />
          </div>
        )}
        <div
          className="grid-frame-controls"
          role="group"
          aria-label="Grid frame range"
        >
          <FrameRangeSlider
            lastFrame={lastFrame}
            range={[sliderStart, sliderEnd]}
            onChange={([low, high]) => {
              if (low !== start || high !== end)
                updateGrid({ frames: [low, high] });
            }}
            editing={active && rangeOpen}
            onEdit={() => setRangeOpen(!rangeOpen)}
          />
          {active && rangeOpen && (
            <ToolPopover
              title="Edit depth range"
              width={300}
              onClose={() => setRangeOpen(false)}
            >
              <div className="grid-range-fields">
                <label onBlur={() => setFirstDraft(undefined)}>
                  First frame
                  <PreciseNumberInput
                    label="First grid frame"
                    value={firstDraft ?? String(start)}
                    onChange={(value) => editFrame(0, value)}
                    min={0}
                    max={sliderEnd}
                    step={1}
                  />
                </label>
                <label onBlur={() => setLastDraft(undefined)}>
                  Last frame
                  <PreciseNumberInput
                    label="Last grid frame"
                    value={lastDraft ?? String(end)}
                    onChange={(value) => editFrame(1, value)}
                    min={sliderStart}
                    max={lastFrame}
                    step={1}
                  />
                </label>
              </div>
            </ToolPopover>
          )}
          {depth && (
            <label
              className="grid-window-width"
              onBlur={() => setWidthDraft(undefined)}
            >
              <span>Window width</span>
              <PreciseNumberInput
                label="Frames per window"
                value={widthDraft ?? String(width)}
                onChange={(text) => {
                  setWidthDraft(text);
                  const windowWidth = Number(text);
                  if (
                    text === "" ||
                    (Number.isSafeInteger(windowWidth) && windowWidth >= 1)
                  )
                    updateGrid({
                      window_width: text === "" ? null : windowWidth,
                    });
                }}
                min={1}
                step={1}
              />
            </label>
          )}
        </div>
        <div
          className="grid-toolbar-actions"
          role="group"
          aria-label="Grid actions"
        >
          <button
            aria-expanded={displayOpen}
            aria-haspopup="dialog"
            onClick={() => setDisplayOpen(!displayOpen)}
          >
            Display options
          </button>
          {active && displayOpen && (
            <ToolPopover
              title="Grid display"
              className="grid-signal-popover grid-display-popover"
              width={300}
              onClose={() => setDisplayOpen(false)}
            >
              <div className="image-display-colormap">
                <span>SIMS colormap</span>
                <ColormapPicker
                  label="SIMS colormap"
                  value={palette}
                  options={simsColormapOptions}
                  reversed={reversed}
                  onChange={(value) =>
                    updateGrid({ colormap: value as GridView["colormap"] })
                  }
                />
              </div>
              <label className="popover-check-row">
                <span className="signal-choice">
                  <input
                    type="checkbox"
                    checked={reversed}
                    onChange={(event) =>
                      updateGrid({ colormap_reversed: event.target.checked })
                    }
                  />
                </span>
                Reverse colormap
              </label>
              <div className="grid-levels-section">
                <button
                  type="button"
                  className="grid-levels-toggle"
                  aria-expanded={levelsOpen}
                  aria-controls={levelsId}
                  disabled={!ready}
                  onClick={() => setLevelsOpen(!levelsOpen)}
                >
                  Intensity levels
                  <span aria-hidden="true">{levelsOpen ? "▾" : "▸"}</span>
                </button>
                <div id={levelsId} hidden={!levelsOpen}>
                  {levelsOpen &&
                    ready &&
                    selectedLevelSignal &&
                    selectedLevelMaximum !== undefined && (
                      <GridIntensityLevels
                        signals={signals}
                        signalId={selectedLevelSignal}
                        onSelect={setLevelSignal}
                        panels={panels}
                        maximum={selectedLevelMaximum}
                        levels={customLevels[levelKey(selectedLevelSignal)]}
                        onChange={(limits) =>
                          setCustomLevels((current) => ({
                            ...current,
                            [levelKey(selectedLevelSignal)]: limits,
                          }))
                        }
                      />
                    )}
                </div>
              </div>
              <div
                className="grid-display-choice"
                role="group"
                aria-label="Tile size"
              >
                <strong>Tile size</strong>
                <div className="depth-mode-controls">
                  {(["fit", "small", "medium", "large"] as const).map(
                    (size) => (
                      <button
                        key={size}
                        aria-pressed={tileSize === size}
                        onClick={() => updateGrid({ tile_size: size })}
                      >
                        {size.charAt(0).toUpperCase() + size.slice(1)}
                      </button>
                    ),
                  )}
                </div>
              </div>
              {depth && (
                <div
                  className="grid-display-choice"
                  role="group"
                  aria-label="Colorbar scale"
                >
                  <strong>Colorbar scale</strong>
                  <div className="depth-mode-controls">
                    <button
                      aria-pressed={!fixed}
                      onClick={() => updateGrid({ fixed_scale: false })}
                    >
                      Individual
                    </button>
                    <button
                      aria-pressed={fixed}
                      onClick={() => updateGrid({ fixed_scale: true })}
                      title="Use one scale per signal across all depth windows"
                    >
                      Fixed per signal
                    </button>
                  </div>
                </div>
              )}
              {(
                [
                  ["show_axes", "Axes and ticks", showAxes],
                  ["show_scale_bar", "Spatial scale bar", showScaleBar],
                  ["show_colorbar", "Intensity colorbar", showColorbar],
                ] as const
              ).map(([key, label, checked]) => (
                <label className="popover-check-row" key={key}>
                  <span className="signal-choice">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) =>
                        updateGrid({ [key]: event.target.checked })
                      }
                    />
                  </span>
                  <span>{label}</span>
                </label>
              ))}
            </ToolPopover>
          )}
          <button
            aria-expanded={columnsOpen}
            aria-haspopup="dialog"
            onClick={() => setColumnsOpen(!columnsOpen)}
          >
            Signals ({signals.length})
          </button>
          {active && columnsOpen && (
            <ToolPopover
              title="Signals to show in grid"
              className="grid-signal-popover"
              width={230}
              onClose={() => setColumnsOpen(false)}
            >
              <div className="signal-rows grid-signal-rows">
                {supportsSe && (
                  <label className="popover-check-row">
                    <span className="signal-choice">
                      <input
                        type="checkbox"
                        checked={showSe}
                        onChange={(event) => setShowSe(event.target.checked)}
                      />
                    </span>
                    <span>SE image</span>
                  </label>
                )}
                {readySignals.map(({ id, name }) => (
                  <label key={id} className="popover-check-row">
                    <span className="signal-choice">
                      <input
                        type="checkbox"
                        checked={!hidden.has(id)}
                        onChange={(event) => {
                          const visible = event.target.checked;
                          updateGrid((current) => {
                            const next = new Set(current.hidden_signal_ids);
                            if (visible) next.delete(id);
                            else next.add(id);
                            return { hidden_signal_ids: [...next] };
                          });
                        }}
                      />
                    </span>
                    <span>{name}</span>
                  </label>
                ))}
              </div>
            </ToolPopover>
          )}
          <div className="grid-export-slot">
            <button
              className="grid-export-trigger"
              aria-label="Export…"
              aria-expanded={exportOpen}
              aria-haspopup="dialog"
              disabled={!ready || !!exporting}
              onClick={() => setExportOpen(!exportOpen)}
            >
              <span className="grid-export-label">
                <PlotToolbarIcon action="download" />
                Export…
              </span>
            </button>
            {!!inputs.length && !ready && !error && (
              <div className="grid-loading" role="status">
                <progress
                  aria-label="Loading projections"
                  value={loaded}
                  max={inputs.length}
                />
                <span
                  style={{
                    minInlineSize: `${2 * String(inputs.length).length + 1}ch`,
                  }}
                >
                  {loaded}/{inputs.length}
                </span>
              </div>
            )}
          </div>
          {active && exportOpen && (
            <ToolPopover
              title="Export grid"
              className="grid-signal-popover"
              width={190}
              onClose={() => setExportOpen(false)}
            >
              <div className="grid-export-actions">
                {(["png", "pdf", "pptx"] as const).map((format) => (
                  <button
                    key={format}
                    disabled={!ready || !!exporting}
                    onClick={() => {
                      setExportOpen(false);
                      void exportFile(format);
                    }}
                  >
                    <PlotToolbarIcon action={exportIcons[format]} />
                    {format.toUpperCase()}
                  </button>
                ))}
              </div>
            </ToolPopover>
          )}
        </div>
      </div>
      {(error || failure) && <p role="alert">{error || failure}</p>}
      {exporting && <p role="status">{exporting}</p>}
      {!windows.length && (
        <p>Enter a valid frame range{depth ? " and window width" : ""}.</p>
      )}
      {tooLarge && (
        <p role="alert">
          This grid exceeds the browser limit of 1,024 projections or 16 million
          pixels. Narrow the ROI or frame range, hide signals, or use wider
          depth windows.
        </p>
      )}
      {!signals.length && <p>Select at least one signal.</p>}
      {!!inputs.length && (
        <div
          className={depth ? "depth-grid" : "projection-grid"}
          onScroll={
            depth
              ? (event) => setScrollTop(event.currentTarget.scrollTop)
              : undefined
          }
          style={gridStyle}
        >
          {depth && (
            <div className="grid-headings">
              <span className="grid-frame-heading">Frames</span>
              {signals.map(({ id, name }) => (
                <strong className="grid-heading" key={id}>
                  {name}
                </strong>
              ))}
            </div>
          )}
          {depth && firstRow > 0 && (
            <div
              aria-hidden="true"
              className="grid-spacer"
              style={{ height: firstRow * depthRowHeight }}
            />
          )}
          {windows.slice(firstRow, lastRow).map((window, row) => (
            <div className="grid-row" key={window.start}>
              {depth && (
                <strong className="grid-frame-range">
                  {window.start}–{window.end}
                </strong>
              )}
              {signals.map(({ id, name }, column) => {
                const panel =
                  panels[(row + firstRow) * signals.length + column];
                return (
                  <div
                    className="grid-tile"
                    key={id}
                    aria-label={
                      id === "@se"
                        ? `SE image, frames ${windowLabel(window)}`
                        : undefined
                    }
                    role={id === "@se" ? "group" : undefined}
                  >
                    {!depth && <strong>{name}</strong>}
                    {panel &&
                    (id !== "@se" ||
                      panel.coverage?.some((values) =>
                        values.some(Boolean),
                      )) ? (
                      <GridTile
                        panel={panel}
                        {...gridPalette(panel, palette, reversed)}
                        features={features}
                        limits={ranges(panel, id)}
                      />
                    ) : (
                      <div className="grid-tile-image">
                        {panel
                          ? "No SE data"
                          : error
                            ? "Unavailable"
                            : "Loading…"}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          {depth && lastRow < windows.length && (
            <div
              aria-hidden="true"
              className="grid-spacer"
              style={{
                height: (windows.length - lastRow) * depthRowHeight,
              }}
            />
          )}
        </div>
      )}
    </section>
  );
}
