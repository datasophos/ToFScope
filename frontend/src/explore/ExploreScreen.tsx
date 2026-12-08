import { GridScreen } from "../grid/GridScreen";
import { VolumeScreen } from "../volumes/VolumeScreen";
import { IdentifyDialog } from "../identification/IdentifyDialog";
import { IsotopeMeasurements } from "../identification/IsotopeMeasurements";
import { DepthEditor } from "../calibration/DepthEditor";
import {
  frameToCoordinate,
  coordinateToFrame,
} from "../calibration/coordinates";
import { useEffect, useEffectEvent, useState } from "react";
import { useAnalysis, type ImageCacheSettings } from "../app/useAnalysis";
import { hasChanges } from "../app/changes";
import { download, type Analysis, type Command } from "../api/client";
import { PlotPanel } from "../plots/PlotPanel";
import { HelpButton } from "../components/HelpButton";
import { help } from "./help";
import { SaveCopy } from "./SaveCopy";
import { SignalTray } from "./SignalTray";
import { SignalEditor } from "./SignalEditor";
import { useSignalEditor } from "./useSignalEditor";
import { ViewingDepths, availableFrames } from "./ViewingDepths";
import { ROIControls } from "./ROIControls";
import { ImageDisplayControls } from "./ImageDisplayControls";
import { useSubvolumeSpectrum } from "./useSubvolumeSpectrum";
import { SpectrumActions } from "./SpectrumActions";
import {
  downloadSpectrumCsv,
  spectrumIsOutOfDate,
  spectrumSelection,
  subvolumePanel,
} from "./subvolumeSpectrum";
import {
  roiFromBounds,
  roiBounds,
  roiToSeBounds,
  seBoundsToRoi,
  frameWindow,
  type ROI,
} from "./selection";
export function ExploreScreen({
  initial,
  imageCache,
  active,
  onStatus,
  onSaved,
  onSaveDismiss,
  saveRequest = 0,
}: {
  initial: Analysis;
  imageCache: ImageCacheSettings;
  active: boolean;
  onStatus: (a: Analysis, draft: boolean, busy: boolean) => void;
  onSaved: (a: Analysis) => void;
  onSaveDismiss: () => void;
  saveRequest?: number;
}) {
  const {
    state: a,
    data,
    error,
    send,
    refresh,
    setError,
    accept,
    pendingPanels,
    pendingCommands,
    panelStates,
  } = useAnalysis(initial, imageCache);
  const selectedScreen = a.spatial.screen;
  const grid = selectedScreen === "grid";
  const screens = ["explore", "volume", "grid"] as const;
  function selectScreen(screen: (typeof screens)[number]) {
    if (selectedScreen !== screen)
      void send((current) => ({
        type: "set_spatial",
        spatial: { ...current.spatial, screen },
      })).catch(() => {});
  }
  const editor = useSignalEditor(a, refresh);
  const spectrum = useSubvolumeSpectrum(a);
  const spectrumCurrent =
    !!spectrum.result &&
    spectrum.result.dataset_generation === a.dataset.generation &&
    !spectrumIsOutOfDate(spectrum.result, a);
  const calculateTooltip = spectrumCurrent
    ? "This ROI spectrum has already been calculated."
    : spectrum.result
      ? "Spectrum out of date: the selected ROI or frames changed. Update ROI to match the current selection."
      : undefined;
  const busy =
    spectrum.busy ||
    editor.submitting ||
    a.signals.some(
      (row) =>
        row.job_id &&
        (!editor.jobs[row.job_id] ||
          ["queued", "running"].includes(editor.jobs[row.job_id].status)),
    );
  const blockedSave = editor.draft
    ? "Finish or discard the signal draft before saving."
    : pendingCommands
      ? "Wait for the current edit to finish before saving."
      : busy
        ? "Finish or cancel calculations before saving."
        : "";
  const hasDraft = !!editor.draft;
  useEffect(
    () => onStatus(a, hasDraft, busy || pendingCommands > 0),
    [a, hasDraft, busy, pendingCommands, onStatus],
  );
  const [seLevels, setSeLevels] = useState<[number, number] | null>(null);
  const [max, setMax] = useState<string | null>(null),
    [details, setDetails] = useState<string>();
  const act = (c: Command) => void send(c).catch(() => {});
  const bounds = availableFrames(a);
  const frame = (value: number) => {
    if (a.spatial.screen === "volume") return;
    act({
      type: "set_depth",
      depth: {
        mode: "frame",
        index: Math.min(bounds[1], Math.max(bounds[0], Math.round(value))),
      },
    });
  };
  const normalizeDepth = useEffectEvent(() => {
    if (active && a.spatial.screen === "volume" && a.depth.mode === "frame")
      act({ type: "set_depth", depth: { mode: "all" } });
  });
  useEffect(() => {
    normalizeDepth();
  }, [active, a.spatial.screen, a.depth.mode]);
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape") setMax(null);
    if (
      (e.target as HTMLElement).closest(
        'input,select,textarea,button,[role="dialog"]',
      )
    )
      return;
    if (
      a.spatial.screen !== "volume" &&
      (e.key === "ArrowLeft" || e.key === "ArrowRight")
    ) {
      e.preventDefault();
      frame(
        (a.depth.mode === "frame" ? a.depth.index : bounds[0]) +
          (e.key === "ArrowRight" ? 1 : -1),
      );
    }
  });
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [active]);
  const selectedDepth =
    a.depth.mode === "frame"
      ? [a.depth.index, a.depth.index]
      : a.depth.mode === "window"
        ? [a.depth.first, a.depth.last]
        : undefined;
  const display = (patch: Partial<Analysis["display"]>) =>
    void send((latest) => ({
      type: "set_display",
      ...latest.display,
      ...patch,
      image: (patch.image ?? latest.display.image) as "sims" | "se",
    })).catch(() => {});
  const panels = data?.panels;
  const spectrumPanel =
    spectrum.showSelected &&
    spectrum.result &&
    panels?.spectrum &&
    spectrum.result.dataset_generation === a.dataset.generation
      ? subvolumePanel(panels.spectrum, spectrum.result)
      : panels?.spectrum;
  const seSize: [number, number] | undefined =
    panels?.ion?.axes.length === 2
      ? [panels.ion.axes[0].values.length, panels.ion.axes[1].values.length]
      : undefined;
  const d = editor.draft;
  const interval = d?.intervals[d.selectedInterval];
  const spectrumMode = d
    ? `${d.signalId ? "Editing" : "Creating"} ${d.name}`
    : "";
  const draftSelect = (values: number[]) => {
    if (d && !d.submittedJobId)
      editor.patchDraft({
        intervals: d.intervals.map((v, i) =>
          i === d.selectedInterval ? [String(values[0]), String(values[1])] : v,
        ),
      });
  };
  const common = (name: string) => ({
    name,
    maximized: max === name,
    onMaximize: () => setMax(max === name ? null : name),
    loading: pendingPanels.has(name),
  });
  const imageName =
    panels?.ion.signal_name ??
    a.signals.find((s) => s.id === a.image_signal_id)?.name ??
    "";
  const coordinate = (name: "profile" | "front", f: number) => {
    const p = panels?.[name];
    return p
      ? frameToCoordinate(
          f,
          p.axes[name === "front" ? 1 : 0],
          p.acquisition_frames ?? [],
        )
      : undefined;
  };
  const original = (name: "profile" | "front", v: number) => {
    const p = panels?.[name];
    return p
      ? coordinateToFrame(
          v,
          p.axes[name === "front" ? 1 : 0],
          p.acquisition_frames ?? [],
        )
      : undefined;
  };
  const depthSelection = (name: "profile" | "front") => {
    if (!selectedDepth) return undefined;
    const p = panels?.[name];
    if (!p?.acquisition_frames?.length) return undefined;
    const [lo, hi] = [p.acquisition_frames[0], p.acquisition_frames.at(-1)!];
    if (selectedDepth[1] < lo || selectedDepth[0] > hi) return undefined;
    return [
      coordinate(name, Math.max(lo, selectedDepth[0]))!,
      coordinate(name, Math.min(hi, selectedDepth[1]))!,
    ];
  };
  const coverage = (name: "profile" | "front") => {
    const p = panels?.[name];
    return p?.coordinate_kind === "depth"
      ? `${p.omitted_frames || 0} frame${p.omitted_frames === 1 ? "" : "s"} with unknown depth omitted${!p.acquisition_frames?.length ? " · No calibrated depth in acquisition" : ""}`
      : "";
  };
  const ionState = panelStates.ion ?? a;
  const ionFrames = panels?.ion.frame_range;
  return (
    <main
      className="explore-screen"
      data-testid="analysis"
      data-revision={a.revision}
    >
      <div className="analysis-heading">
        <div>
          <h1
            title={a.dataset.name || a.dataset.relative_path.split("/").pop()}
          >
            {a.dataset.name || a.dataset.relative_path.split("/").pop()}
          </h1>
          <span>
            {a.shape[0].toLocaleString()} frames · {a.shape[2]} × {a.shape[1]}{" "}
            pixels · {a.peaks.length} stored signals
          </span>
        </div>
        <div
          className="analysis-view-tabs"
          role="tablist"
          aria-label="Analysis view"
          onKeyDown={(event) => {
            const names = screens;
            const index = names.indexOf(selectedScreen);
            const next =
              event.key === "ArrowRight"
                ? (index + 1) % names.length
                : event.key === "ArrowLeft"
                  ? (index + names.length - 1) % names.length
                  : event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? names.length - 1
                      : undefined;
            if (next === undefined) return;
            event.preventDefault();
            event.currentTarget
              .querySelectorAll<HTMLButtonElement>('[role="tab"]')
              .item(next)
              .focus();
            selectScreen(names[next]);
          }}
        >
          {screens.map((screen) => (
            <button
              key={screen}
              role="tab"
              id={`${a.id}-${screen}-tab`}
              aria-selected={selectedScreen === screen}
              aria-controls={`${a.id}-${screen === "grid" ? "grid" : "view"}-panel`}
              tabIndex={selectedScreen === screen ? 0 : -1}
              onClick={() => selectScreen(screen)}
            >
              {screen === "explore"
                ? "Explore"
                : screen === "volume"
                  ? "3D volume"
                  : "Grid Viewer"}
            </button>
          ))}
        </div>
        <div className="row">
          <SaveCopy
            analysis={a}
            active={active}
            blocked={blockedSave}
            saveRequest={saveRequest}
            onSaved={(latest) => {
              accept(latest);
              onSaved(latest);
            }}
            onDismiss={onSaveDismiss}
          />
          <small data-testid="save-state">
            {editor.draft || hasChanges(a)
              ? "Unsaved changes"
              : a.saved_revision === a.revision
                ? "Saved"
                : "No changes"}
          </small>
          <HelpButton label="Saving" content={help.saving} />
        </div>
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
          <button onClick={() => void refresh()}>Retry</button>
        </div>
      )}
      {editor.error && !d && (
        <div role="alert" className="error">
          {editor.error}
          <button onClick={editor.dismissError}>Dismiss</button>
        </div>
      )}
      {grid && (
        <div
          role="tabpanel"
          id={`${a.id}-grid-panel`}
          aria-labelledby={`${a.id}-grid-tab`}
        >
          <GridScreen
            key={a.dataset.generation}
            analysis={a}
            active={active && grid}
            send={send}
          />
        </div>
      )}
      <div
        hidden={grid}
        className="signal-workspace"
        role="tabpanel"
        id={`${a.id}-view-panel`}
        aria-labelledby={`${a.id}-${a.spatial.screen}-tab`}
      >
        <SignalTray
          active={active}
          analysis={a}
          send={send}
          editor={editor}
          id={details}
          onDetails={setDetails}
        />
        <ViewingDepths analysis={a} send={send}>
          <DepthEditor analysis={a} send={send} active={active} />
        </ViewingDepths>
        <div className={a.spatial.screen === "volume" ? "spatial-panels" : ""}>
          {a.spatial.screen === "volume" &&
            a.depth.mode !== "frame" &&
            active && <VolumeScreen analysis={a} send={send} />}
          {a.spatial.screen !== "volume" && (
            <div className="plot-grid">
              <PlotPanel
                {...common("ion")}
                title={ionState.display.image === "se" ? "SE Image" : "Ion map"}
                help={ionState.display.image === "se" ? help.se : help.ion}
                panel={
                  panels?.ion && ionState.display.image === "se"
                    ? {
                        ...panels.ion,
                        intensity_range: seLevels ?? panels.ion.intensity_range,
                      }
                    : panels?.ion
                }
                expectedKind="image"
                status={
                  <span>
                    {ionState.display.image === "se"
                      ? "SE · native pixels"
                      : imageName}
                    {ionFrames && ` · frames ${ionFrames[0]}–${ionFrames[1]}`}
                    {pendingPanels.has("ion") ? " · Updating…" : ""}
                  </span>
                }
                toolbarControls={
                  <>
                    {a.has_se && (
                      <div
                        className="plot-segmented-control"
                        role="group"
                        aria-label="Image source"
                      >
                        <button
                          aria-pressed={a.display.image === "sims"}
                          onClick={() => display({ image: "sims" })}
                        >
                          SIMS
                        </button>
                        <button
                          aria-pressed={a.display.image === "se"}
                          onClick={() => display({ image: "se" })}
                        >
                          SE
                        </button>
                      </div>
                    )}
                    <ROIControls analysis={a} send={send} />
                    <ImageDisplayControls
                      analysis={a}
                      display={display}
                      sePanel={
                        ionState.display.image === "se"
                          ? panels?.ion
                          : undefined
                      }
                      seLevels={seLevels}
                      onSeLevels={setSeLevels}
                    />
                  </>
                }
                mode="xy"
                selection={
                  ionState.display.image === "sims"
                    ? roiBounds(a.roi as ROI, a.shape, a.fov_um)
                    : seSize && seSize.every((n) => n > 0)
                      ? roiToSeBounds(a.roi as ROI, a.shape, seSize)
                      : undefined
                }
                onSelect={(b) => {
                  if (ionState.display.image !== a.display.image) return;
                  if (
                    a.display.image === "sims" ||
                    (seSize && seSize.every((n) => n > 0))
                  )
                    act({
                      type: "set_roi",
                      roi:
                        a.display.image === "sims"
                          ? roiFromBounds(b, a.shape, a.fov_um)
                          : seBoundsToRoi(b, a.shape, seSize!),
                    });
                }}
              />
              <div
                className={`spectrum-workbench ${max === "spectrum" ? "maximized" : ""} ${d ? "has-editor" : ""}`}
              >
                <SignalEditor editor={editor} analysis={a} />
                <PlotPanel
                  {...common("spectrum")}
                  spectrumLog={a.display.spectrum_log}
                  onSpectrumLogChange={(log) => display({ spectrum_log: log })}
                  maximized={false}
                  expanded={max === "spectrum"}
                  title="Mass spectrum"
                  toolbarControls={
                    <button
                      className="plot-csv-button"
                      aria-label="Mass spectrum CSV"
                      title="Export mass spectrum CSV"
                      disabled={!spectrumPanel?.series?.length}
                      onClick={() =>
                        spectrumPanel &&
                        downloadSpectrumCsv(
                          spectrumPanel,
                          a.dataset.name ||
                            a.dataset.relative_path.split(/[\\/]/).pop() ||
                            "",
                          spectrum.showSelected ? spectrum.result : null,
                        )
                      }
                    >
                      CSV
                    </button>
                  }
                  help={help.spectrum}
                  panel={spectrumPanel}
                  status={
                    spectrum.busy ||
                    (spectrum.showSelected && spectrum.result) ? (
                      <>
                        {spectrum.showSelected && spectrum.result && (
                          <span>
                            Selected spectrum ·{" "}
                            {spectrumSelection(spectrum.result)}{" "}
                          </span>
                        )}
                        {spectrum.busy && (
                          <div className="spectrum-progress" role="status">
                            <span>Calculating ROI spectrum</span>
                            <progress
                              aria-label="ROI spectrum calculation progress"
                              max={spectrum.job?.total || 1}
                              value={
                                spectrum.job?.total
                                  ? spectrum.job.done
                                  : undefined
                              }
                            />
                            {spectrum.job?.total ? (
                              <span>
                                {spectrum.job.done} / {spectrum.job.total}{" "}
                                frames
                              </span>
                            ) : (
                              <span>Preparing…</span>
                            )}
                            <button
                              onClick={() => void spectrum.cancel()}
                              disabled={!spectrum.job}
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </>
                    ) : undefined
                  }
                  selectionMode={d ? "select" : "zoom"}
                  selection={interval?.map(Number)}
                  selectionWindows={d?.intervals.map(
                    ([low, high]) =>
                      [Number(low), Number(high)] as [number, number],
                  )}
                  selectedWindow={d?.selectedInterval}
                  onWindowSelect={(index) =>
                    editor.patchDraft({ selectedInterval: index })
                  }
                  onSelect={draftSelect}
                  zoomWindow={
                    interval
                      ? (interval.map(Number) as [number, number])
                      : undefined
                  }
                  headingControls={
                    <>
                      <div
                        className="spectrum-source"
                        role="group"
                        aria-label="Spectrum source"
                      >
                        <button
                          aria-pressed={!spectrum.showSelected}
                          onClick={() => spectrum.setShowSelected(false)}
                        >
                          Total sum
                        </button>
                        <span
                          title={
                            !spectrum.result
                              ? "Calculate an ROI spectrum to view it."
                              : undefined
                          }
                        >
                          <button
                            aria-pressed={spectrum.showSelected}
                            disabled={!spectrum.result}
                            onClick={() => spectrum.setShowSelected(true)}
                          >
                            ROI
                          </button>
                        </span>
                      </div>
                      {d && (
                        <span className="plot-status">
                          {spectrumMode}
                          {d.submittedJobId ? " · calculating" : ""}
                        </span>
                      )}
                      {!spectrum.busy && (
                        <span
                          title={calculateTooltip}
                          tabIndex={spectrumCurrent ? 0 : undefined}
                        >
                          <button
                            onClick={() => void spectrum.calculate()}
                            disabled={pendingCommands > 0 || spectrumCurrent}
                            title={calculateTooltip}
                            aria-description={
                              !spectrumCurrent && spectrum.result
                                ? calculateTooltip
                                : undefined
                            }
                          >
                            {spectrum.result && !spectrumCurrent && (
                              <span
                                className="spectrum-outdated"
                                aria-hidden="true"
                              >
                                ⚠
                              </span>
                            )}{" "}
                            {spectrum.result && !spectrumCurrent
                              ? "Update ROI"
                              : "Calculate ROI"}
                          </button>
                        </span>
                      )}
                      {spectrum.error && (
                        <span role="alert">{spectrum.error}</span>
                      )}
                      {!d && (
                        <SpectrumActions>
                          <button onClick={editor.openNew}>
                            Create signal
                          </button>
                          <IdentifyDialog
                            analysis={a}
                            spectrum={spectrumPanel}
                            send={send}
                            active={active}
                            onDraft={editor.openIdentified}
                            refresh={refresh}
                          />
                          <IsotopeMeasurements
                            analysis={a}
                            active={active}
                            refresh={refresh}
                          />
                        </SpectrumActions>
                      )}
                    </>
                  }
                />
              </div>
              <PlotPanel
                {...common("front")}
                title="Front projection"
                help={help.front}
                panel={panels?.front}
                expectedKind="image"
                status={
                  <span>
                    {panels?.front.signal_name ?? ""} · {coverage("front")}
                    {pendingPanels.has("front") ? " · Updating…" : ""}
                  </span>
                }
                toolbarControls={
                  <div
                    className="plot-segmented-control"
                    role="group"
                    aria-label="Projection orientation"
                  >
                    {(["xz", "yz"] as const).map((orientation) => (
                      <button
                        key={orientation}
                        aria-pressed={
                          a.display.front_orientation === orientation
                        }
                        onClick={() => {
                          if (a.display.front_orientation !== orientation)
                            display({ front_orientation: orientation });
                        }}
                      >
                        {orientation.toUpperCase()}
                      </button>
                    ))}
                  </div>
                }
                selection={
                  depthSelection("front")
                    ? [
                        panels?.front.axes[0].boundaries[0] ?? 0,
                        panels?.front.axes[0].boundaries.at(-1) ??
                          a.fov_um ??
                          (a.display.front_orientation === "yz"
                            ? a.shape[1]
                            : a.shape[2]),
                        ...depthSelection("front")!,
                      ]
                    : undefined
                }
                mode="y"
                onClick={(_, y) => {
                  const f = original("front", y);
                  if (f !== undefined) frame(f);
                }}
                onSelect={(b) => {
                  const v = b.slice(2).map((x) => original("front", x));
                  if (v.some((x) => x === undefined)) return;
                  const [first, last] = frameWindow(v as number[], bounds);
                  act({
                    type: "set_depth",
                    depth: { mode: "window", first, last },
                  });
                }}
              />
              <PlotPanel
                {...common("profile")}
                title="Depth profile"
                toolbarControls={
                  <button
                    className="plot-csv-button"
                    aria-label="Profile CSV"
                    title="Export depth profile CSV"
                    onClick={() =>
                      void download(a.id, "csv").catch((e) =>
                        setError(e.message),
                      )
                    }
                  >
                    CSV
                  </button>
                }
                help={help.profile}
                panel={panels?.profile}
                status={
                  coverage("profile") || pendingPanels.has("profile") ? (
                    <span>
                      {coverage("profile")}
                      {pendingPanels.has("profile") ? " · Updating…" : ""}
                    </span>
                  ) : undefined
                }
                headingControls={
                  <label>
                    <input
                      type="checkbox"
                      checked={a.display.relative}
                      onChange={(e) => display({ relative: e.target.checked })}
                    />
                    Relative profiles
                  </label>
                }
                legendActions={{
                  imageSignalId:
                    panelStates.profile?.image_signal_id ?? a.image_signal_id,
                  onDetails: (id) => {
                    setDetails(id);
                    document
                      .querySelector(".signal-tray")
                      ?.scrollIntoView({ block: "nearest" });
                  },
                  onVisibility: (id, visible) =>
                    act({
                      type: "set_profile_visible",
                      signal_id: id,
                      visible,
                    }),
                }}
                selection={depthSelection("profile")}
                onClick={(x) => {
                  const f = original("profile", x);
                  if (f !== undefined) frame(f);
                }}
                onSelect={(b) => {
                  const v = b.map((x) => original("profile", x));
                  if (v.some((x) => x === undefined)) return;
                  const [first, last] = frameWindow(v as number[], bounds);
                  act({
                    type: "set_depth",
                    depth: { mode: "window", first, last },
                  });
                }}
                onAllDepths={() =>
                  act({ type: "set_depth", depth: { mode: "all" } })
                }
              />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
