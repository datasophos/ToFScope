import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePanModifier } from "./usePanModifier";
import { axisTitle, plotInsets, formatPosition } from "./axes";
import { coordinateToFrame } from "../calibration/coordinates";
import type { Panel } from "../api/client";
import {
  mountChart,
  type ChartHandle,
  type ChartData,
} from "./selectedRenderer";
import { SelectionOverlay, type Range } from "./SelectionOverlay";
import { fitIntensityRange } from "./intensityRange";
import { HelpHeading } from "../components/HelpButton";
import { CurveMarker } from "../components/CurveMarker";
import { curveStyle, imageWithLegend, type LegendEntry } from "./curveStyle";
const imageInsets = plotInsets("image");
const exportIconPaths = {
  download: "M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4",
  document: "M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6",
  slides: "M3 4h18v13H3zM8 21h8m-4-4v4M7 8h10M7 12h6",
} as const;
export function PlotToolbarIcon({
  action,
}: {
  action: "reset" | "save" | "pan" | "fit-y" | keyof typeof exportIconPaths;
}) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {action === "pan" ? (
        <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />
      ) : action === "fit-y" ? (
        <path d="M6 3h12M6 21h12M12 6v12M9 9l3-3 3 3M9 15l3 3 3-3" />
      ) : action === "reset" ? (
        <>
          <g strokeOpacity="0.4">
            <circle cx="10" cy="10" r="7.5" />
            <path d="m15.5 15.5 6 6" />
          </g>
          <path d="M6.5 9a3.6 3.6 0 1 1 .8 3.5M6.5 6v3h3" />
        </>
      ) : action === "save" ? (
        <>
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="m3 17 6-6 4 4 3-3 5 5" />
        </>
      ) : (
        <path d={exportIconPaths[action]} />
      )}
    </svg>
  );
}

export function PlotPanel({
  name,
  title,
  help,
  panel,
  expectedKind,
  loading = false,
  maximized,
  onMaximize,
  onSelect,
  onClick,
  selection,
  selectionWindows,
  selectedWindow,
  onWindowSelect,
  markers,
  mode = "x",
  onAllDepths,
  zoomWindow,
  controls,
  toolbarControls,
  headingControls,
  status,
  legendActions,
  expanded = false,
  selectionMode = "select",
  spectrumLog,
  onSpectrumLogChange,
}: {
  name: string;
  title: string;
  help: string;
  panel?: Panel;
  expectedKind?: Panel["kind"];
  loading?: boolean;
  maximized: boolean;
  onMaximize: () => void;
  onSelect: (bounds: number[]) => void;
  onClick?: (x: number, y: number, unitsPerPixel: number) => void;
  selection?: number[];
  selectionWindows?: Range[];
  selectedWindow?: number;
  onWindowSelect?: (index: number) => void;
  markers?: number[];
  mode?: "x" | "xy" | "y";
  onAllDepths?: () => void;
  zoomWindow?: Range;
  controls?: ReactNode;
  toolbarControls?: ReactNode;
  headingControls?: ReactNode;
  status?: ReactNode;
  expanded?: boolean;
  selectionMode?: "select" | "zoom";
  spectrumLog?: boolean;
  onSpectrumLogChange?: (log: boolean) => void;
  legendActions?: {
    imageSignalId: string;
    onDetails: (id: string) => void;
    onVisibility: (id: string, visible: boolean) => void;
  };
}) {
  const isSpectrum = name === "spectrum" || spectrumLog !== undefined;
  const fitYLabel = isSpectrum
    ? "Fit Y to visible peaks"
    : "Fit Y to visible traces";
  const body = useRef<HTMLDivElement>(null),
    element = useRef<HTMLDivElement>(null),
    chart = useRef<ChartHandle | null>(null);
  const [stageSize, setStageSize] = useState(0);
  const [zoom, setZoom] = useState<Range | null>(null);
  const [intensityWindow, setIntensityWindow] = useState<Range | null>(null);
  const resetZoom = () => {
    setZoom(null);
    setIntensityWindow(null);
  };
  const [panning, setPanning] = useState(false);
  const panModifier = usePanModifier();
  const [hovered, setHovered] = useState(false);
  const panActive = panning || (panModifier && hovered);
  const [yScale, setYScale] = useState<"log" | "linear">(
    spectrumLog === false ? "linear" : "log",
  );
  const [previousSpectrumLog, setPreviousSpectrumLog] = useState(spectrumLog);
  if (spectrumLog !== previousSpectrumLog) {
    setPreviousSpectrumLog(spectrumLog);
    if (spectrumLog !== undefined) setYScale(spectrumLog ? "log" : "linear");
  }
  const [exportError, setExportError] = useState<string | null>(null);
  const legend: LegendEntry[] =
    name === "profile" || name === "calibration"
      ? (panel?.series || []).map((series) => ({
          id: series.signal_id,
          label: series.label,
          ...curveStyle(series.style_index),
        }))
      : [];
  const series = legend.length
    ? panel!.series!.map((series, index) => ({ ...series, ...legend[index] }))
    : panel?.series;
  const axis = panel?.axes[0];
  const range: Range =
    axis && axis.boundaries.length
      ? [axis.boundaries[0], axis.boundaries.at(-1)!]
      : [0, 1];
  const coordinateKey = panel?.axes.map((a) => `${a.name}:${a.unit}`).join("/");
  const [previousCoordinateKey, setPreviousCoordinateKey] =
    useState(coordinateKey);
  if (coordinateKey !== previousCoordinateKey) {
    setPreviousCoordinateKey(coordinateKey);
    resetZoom();
  }
  const xRange =
    panel?.kind === "image" || expectedKind === "image" ? range : zoom || range;
  const high = useMemo(() => {
    if (panel?.relative) return 1;
    let maximum = 1;
    for (const series of panel?.series ?? [])
      for (const value of series.values)
        if (value !== null) maximum = Math.max(maximum, value);
    return maximum;
  }, [panel]);
  const fittedRange = useMemo(
    () =>
      intensityWindow && axis && panel?.kind === "line"
        ? fitIntensityRange(
            axis.values,
            panel.series ?? [],
            intensityWindow,
            isSpectrum ? yScale : "linear",
            !!panel.relative,
            name === "profile" ? "visible" : "zero",
          )
        : undefined,
    [axis, panel, intensityWindow, isSpectrum, name, yScale],
  );
  const ya = panel?.axes[1],
    yRange: Range =
      ya && ya.boundaries.length
        ? [ya.boundaries[0], ya.boundaries.at(-1)!]
        : (fittedRange ?? [0, high * 1.08]);
  const xLabel = axis ? axisTitle(axis) : "";
  const yLabel = ya
    ? axisTitle(ya)
    : panel?.relative
      ? "Relative intensity"
      : name === "profile" || name === "calibration"
        ? "Mean intensity"
        : "Intensity";
  const [cursor, setCursor] = useState<number | null>(null);
  const [previousCursorSource, setPreviousCursorSource] = useState({
    version: panel?.content_version,
    zoom,
  });
  if (
    previousCursorSource.version !== panel?.content_version ||
    previousCursorSource.zoom !== zoom
  ) {
    setPreviousCursorSource({ version: panel?.content_version, zoom });
    setCursor(null);
  }
  const hoverFrame =
    cursor !== null && axis && panel?.coordinate_kind === "depth"
      ? coordinateToFrame(cursor, axis, panel.acquisition_frames ?? [])
      : undefined;
  const hoverLabel =
    cursor === null || !axis || !axis.values.length
      ? ""
      : `${axis.name === "m/z" ? "m/z" : axis.name === "depth" ? "Depth" : "Frame"} = ${formatPosition(cursor, axis)}${axis.name === "m/z" || axis.unit === "frame" || !axis.unit ? "" : ` ${axis.unit}`}${hoverFrame !== undefined ? ` · nearest frame ${Math.round(hoverFrame)}` : ""}`;
  const data: ChartData | undefined = panel
    ? {
        kind: panel.kind,
        xLabel,
        yLabel,
        xInteger: axis?.unit === "frame",
        yInteger: ya?.unit === "frame",
        x: panel.axes[0].values,
        y: ya?.values,
        xBoundaries: panel.axes[0].boundaries,
        yBoundaries: ya?.boundaries,
        values: panel.values,
        series,
        xRange,
        yRange,
        range: panel.intensity_range,
        palette: panel.palette,
        paletteReversed: panel.palette_reversed,
        log: panel.log,
        yScale: isSpectrum ? yScale : undefined,
        relative: panel.relative,
        yReverse: panel.kind === "image",
      }
    : undefined;
  const image = panel?.kind === "image" || expectedKind === "image";
  const stageReady = !image || stageSize > 0;
  useEffect(() => {
    if (!element.current || !body.current) return;
    const observer = new ResizeObserver(() => {
      chart.current?.resize();
      if (image && body.current) {
        const { width, height } = body.current.getBoundingClientRect();
        const side = Math.floor(Math.min(width, height));
        setStageSize((current) => (current === side ? current : side));
      }
    });
    observer.observe(element.current);
    observer.observe(body.current);
    return () => {
      observer.disconnect();
      chart.current?.destroy();
      chart.current = null;
    };
  }, [image]);
  const updateChart = useEffectEvent(() => {
    if (!data || !element.current || (data.kind === "image" && !stageSize))
      return;
    if (!chart.current) chart.current = mountChart(element.current, data);
    else chart.current.update(data);
  });
  const rangeLow = panel?.intensity_range[0];
  const rangeHigh = panel?.intensity_range[1];
  useEffect(() => {
    updateChart();
  }, [
    panel?.content_version,
    panel?.palette,
    panel?.palette_reversed,
    rangeLow,
    rangeHigh,
    zoom,
    intensityWindow,
    stageSize,
    yScale,
  ]);
  return (
    <section
      className={`plot-panel ${maximized ? "maximized" : ""}`}
      onPointerOver={(e) =>
        setHovered(
          (e.target as Element).closest(".plot-panel") === e.currentTarget,
        )
      }
      onPointerMove={(e) =>
        setHovered(
          (e.target as Element).closest(".plot-panel") === e.currentTarget,
        )
      }
      onPointerLeave={() => setHovered(false)}
      data-testid={`panel-${name}`}
      data-kind={panel?.kind}
      data-palette={panel?.palette}
      data-x-axis={xLabel}
      data-y-axis={yLabel}
      data-content-version={panel?.content_version}
      data-y-scale={isSpectrum ? yScale : undefined}
    >
      <header>
        <div className="plot-heading">
          <HelpHeading title={title} content={help} />
          {headingControls}
        </div>
        <div className="row">
          {toolbarControls}
          {onAllDepths && <button onClick={onAllDepths}>All depths</button>}
          {isSpectrum && (
            <button
              onClick={() => {
                const log = yScale !== "log";
                setYScale(log ? "log" : "linear");
                onSpectrumLogChange?.(log);
              }}
              aria-label={`Use ${yScale === "log" ? "linear" : "logarithmic"} y scale`}
              aria-pressed={yScale === "log"}
            >
              {yScale === "log" ? "Log y" : "Linear y"}
            </button>
          )}
          {zoomWindow && (
            <button onClick={() => setZoom(zoomWindow)}>Zoom to draft</button>
          )}
          {!image && (
            <>
              <button
                className="plot-icon-button plot-pan-button"
                aria-label="Pan"
                aria-pressed={panActive}
                title="Pan horizontally: drag to move the view. Hold Cmd/Ctrl for temporary pan; turn off to select or zoom."
                onClick={() => setPanning(!panning)}
              >
                <PlotToolbarIcon action="pan" />
              </button>
              <button
                className="plot-icon-button"
                onClick={resetZoom}
                aria-label="Reset zoom"
                title="Reset zoom"
              >
                <PlotToolbarIcon action="reset" />
              </button>
              {(isSpectrum || name === "profile") && (
                <button
                  className="plot-icon-button"
                  onClick={() => setIntensityWindow(xRange)}
                  disabled={panel?.kind !== "line"}
                  aria-label={fitYLabel}
                  title={
                    isSpectrum
                      ? fitYLabel
                      : "Fit Y to the lowest and highest visible profile values"
                  }
                >
                  <PlotToolbarIcon action="fit-y" />
                </button>
              )}
            </>
          )}
          <button
            onClick={async () => {
              setExportError(null);
              try {
                const href = chart.current?.exportImage();
                if (href) {
                  const a = document.createElement("a");
                  a.href = legend.length
                    ? await imageWithLegend(href, legend)
                    : href;
                  a.download = `tofscope-${name}.png`;
                  a.click();
                }
              } catch {
                setExportError("PNG export failed. Please try again.");
              }
            }}
            className="plot-icon-button"
            aria-label={`Export ${title} PNG`}
            title="Save plot/image as PNG"
          >
            <PlotToolbarIcon action="save" />
          </button>
          <button
            className="plot-icon-button"
            aria-label={`${maximized || expanded ? "Restore" : "Maximize"} ${title}`}
            title={`${maximized || expanded ? "Restore" : "Maximize"} ${title}`}
            onClick={onMaximize}
          >
            {maximized || expanded ? "↙" : "↗"}
          </button>
        </div>
      </header>
      {(status || controls) && (
        <div className="plot-context">
          {status && <div className="plot-status">{status}</div>}
          {controls && <div className="plot-controls">{controls}</div>}
        </div>
      )}
      {legend.length > 0 && (
        <ul className="profile-legend" aria-label="Depth profile legend">
          {legend.map((entry) => (
            <li key={entry.id} data-curve-id={entry.id}>
              <CurveMarker style={entry} />
              {legendActions ? (
                <>
                  <button
                    className="text-button"
                    onClick={() => legendActions.onDetails(entry.id)}
                  >
                    {entry.label}
                    {entry.id === legendActions.imageSignalId
                      ? " · Images"
                      : ""}
                  </button>
                  {entry.id !== legendActions.imageSignalId && (
                    <button
                      aria-label={`Hide ${entry.label}`}
                      onClick={() =>
                        legendActions.onVisibility(entry.id, false)
                      }
                    >
                      ×
                    </button>
                  )}
                </>
              ) : (
                <span>{entry.label}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {exportError && <p role="alert">{exportError}</p>}
      <div className="plot-body" ref={body}>
        {image && (loading || !stageReady) && (
          <div
            className="plot-loading"
            role="status"
            aria-label="Loading image plot"
            style={{
              transform: `translate(${(imageInsets.left - imageInsets.right) / 2}px, ${(imageInsets.top - imageInsets.bottom) / 2}px)`,
            }}
          >
            <div className="plot-loading-message">
              <span className="plot-spinner" aria-hidden="true" />
              <span>Loading image…</span>
            </div>
          </div>
        )}
        <div
          className={`plot-stage ${image ? "image" : ""}`}
          onDoubleClick={isSpectrum ? resetZoom : undefined}
          data-testid={`plot-stage-${name}`}
          data-stage-ready={stageReady ? "true" : "false"}
          style={
            image && stageSize
              ? { width: stageSize, height: stageSize }
              : undefined
          }
        >
          <div className="chart" ref={element} />
          {panel && (
            <SelectionOverlay
              label={`${title} selection`}
              xRange={xRange}
              insets={plotInsets(panel.kind)}
              panDomain={range}
              onHover={panel.kind === "line" ? (x) => setCursor(x) : undefined}
              yRange={yRange}
              reverseY={image}
              selection={selection}
              selectionWindows={selectionWindows}
              selectedWindow={selectedWindow}
              onWindowSelect={onWindowSelect}
              markers={markers}
              onSelect={onSelect}
              onClick={onClick}
              onZoom={
                image
                  ? undefined
                  : (range, gesture) => {
                      setZoom(range);
                      if (isSpectrum && gesture === "drag")
                        setIntensityWindow(range);
                    }
              }
              mode={mode}
              image={image}
              palette={panel.palette}
              selectionMode={
                image ? "select" : panActive ? "pan" : selectionMode
              }
            />
          )}
          {hoverLabel && (
            <div className="plot-cursor-readout" role="tooltip">
              {hoverLabel}
            </div>
          )}
        </div>
      </div>
      <footer className="plot-axis-description">
        {axis?.name} · {axis?.unit}
        {ya
          ? ` / ${ya.name} · ${ya.unit}`
          : ` / ${panel?.relative ? "relative intensity" : panel?.units || "intensity"}`}
      </footer>
    </section>
  );
}
