import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { post, request, type Job } from "../api/client";
import type { components } from "../api/generated";
import { folderName, useFolderLocations } from "./FolderLocations";

export type PreparationPreview = components["schemas"]["PreparationPreview"];
export type RawSelection = {
  name: string;
  path: string;
  location: "acquisition" | "saved";
  preview: PreparationPreview;
};

export function RawPreparation({
  selection,
  onCancel,
  onPrepared,
  onOpenStored,
}: {
  selection: RawSelection;
  onCancel: () => void;
  onPrepared: (path: string) => Promise<void>;
  onOpenStored: () => Promise<void>;
}) {
  const { folders } = useFolderLocations();
  const [name, setName] = useState(selection.preview.suggested_filename);
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [openingStored, setOpeningStored] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLElement>(null);
  const canPrepare = selection.preview.requires_preparation;
  const active =
    busy ||
    (!!job &&
      !["succeeded", "failed", "cancelled", "obsolete"].includes(job.status));
  useEffect(() => {
    dialog.current
      ?.querySelector<HTMLElement>(canPrepare ? "input" : "button")
      ?.focus();
  }, [canPrepare]);
  useEffect(() => {
    if (
      !job ||
      ["succeeded", "failed", "cancelled", "obsolete"].includes(job.status)
    )
      return;
    let alive = true;
    const timer = setTimeout(() => {
      request<Job>(`/jobs/${job.id}`)
        .then(async (next) => {
          if (!alive) return;
          setJob(next);
          if (next.status === "succeeded" && next.saved_file) {
            setBusy(true);
            try {
              await onPrepared(next.saved_file.id);
            } catch {
              setError(
                `Saved ${next.saved_file.name}, but couldn't open it yet. Your prepared copy is safe. Try “Open prepared copy” again.`,
              );
            } finally {
              setBusy(false);
            }
          } else if (next.status === "cancelled") {
            setError("Preparation cancelled. The raw file is unchanged.");
          } else if (["failed", "obsolete"].includes(next.status)) {
            setError(
              next.safe_error ||
                "The source changed. Return to the file list and try again.",
            );
          }
        })
        .catch((e) => {
          if (alive) {
            setError(e.message);
            setJob({ ...job });
          }
        });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [job, onPrepared]);
  const start = async () => {
    setBusy(true);
    setError("");
    try {
      setJob(
        await post<Job>("/acquisitions/prepare", {
          relative_path: selection.path,
          location: selection.location,
          generation: selection.preview.generation,
          filename: name,
          accept_assumptions: !!selection.preview.assumptions?.length,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape" && !active && !openingStored) {
      event.preventDefault();
      onCancel();
    }
    if (event.key !== "Tab") return;
    const nodes = dialog.current?.querySelectorAll<HTMLElement>(
      "button:not([disabled]), input:not([disabled])",
    );
    if (!nodes?.length) return;
    const first = nodes[0],
      last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const [frames, y, x, channels] = selection.preview.shape;
  return (
    <div className="scrim">
      <section
        className="dialog raw-preparation"
        role="dialog"
        aria-modal="true"
        aria-label={
          selection.preview.incomplete_peak_data
            ? "Stored ion maps may be incomplete"
            : "Prepare raw acquisition"
        }
        ref={dialog}
        onKeyDown={keys}
      >
        <h2>
          {canPrepare
            ? "Prepare raw acquisition?"
            : "Stored ion maps may be incomplete"}
        </h2>
        {!canPrepare ? (
          <p>
            <strong>{selection.name}</strong> may contain gaps in its stored ion
            maps. Rebuilding from raw events is unavailable.
          </p>
        ) : (
          <>
            <p>
              <strong>{selection.name}</strong>{" "}
              {selection.preview.incomplete_peak_data
                ? "has stored ion maps that may be incomplete. You can open them as stored or rebuild them from raw events."
                : "has raw events but no integrated ion maps."}{" "}
              ToFScope will integrate its {channels} peak windows across{" "}
              {frames.toLocaleString()} completed frames ({x} × {y} pixels) and
              open a new copy. This can take several minutes.
            </p>
            <p>
              The original file will remain unchanged. At least{" "}
              {(selection.preview.required_bytes / 1024 ** 3).toFixed(2)} GB of
              free space is required to start. Final size depends on
              compression; preparation stops safely if space runs low.
            </p>
            {!!selection.preview.assumptions?.length && (
              <section
                className="preparation-assumptions"
                aria-label="Reconstruction assumptions"
              >
                <strong>Missing acquisition metadata</strong>
                <ul>
                  {selection.preview.assumptions.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
                <p>
                  These are RosettaSciIO's fallback assumptions. Counts may be
                  incorrect if they do not match the acquisition. Continue only
                  if these assumptions are appropriate.
                </p>
              </section>
            )}
            <label className="preparation-filename">
              Prepared filename
              <input
                aria-label="Prepared filename"
                value={name}
                disabled={active || openingStored || job?.status === "succeeded"}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <p>
              Save in{" "}
              <strong title={folders?.save_destination}>
                {folders?.save_destination
                  ? folderName(folders.save_destination)
                  : "Saved files"}
              </strong>
            </p>
          </>
        )}
        {job && (
          <div role="status" aria-live="polite">
            <p>
              {job.stage || job.status}
              {job.total > 0
                ? ` · ${job.done.toLocaleString()}/${job.total.toLocaleString()}`
                : ""}
            </p>
            <progress
              aria-label="Preparation progress"
              max={job.total || 1}
              value={job.done}
            />
          </div>
        )}
        {openingStored && <p role="status">Opening stored maps…</p>}
        {error && <p role="alert">{error}</p>}
        <div className="row preparation-actions">
          {active ? (
            <button
              disabled={!job || busy}
              onClick={async () => {
                try {
                  setJob(await post<Job>(`/jobs/${job!.id}/cancel`));
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Cancel preparation
            </button>
          ) : (
            <>
              <button disabled={openingStored} onClick={onCancel}>
                Back to files
              </button>
              {selection.preview.incomplete_peak_data &&
                job?.status !== "succeeded" && (
                  <button
                    aria-disabled={openingStored}
                    onClick={async (event) => {
                      if (openingStored) return;
                      event.currentTarget.focus();
                      setOpeningStored(true);
                      setError("");
                      try {
                        await onOpenStored();
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        setOpeningStored(false);
                      }
                    }}
                  >
                    Open stored maps
                  </button>
                )}
              {canPrepare &&
                (job?.status === "succeeded" && job.saved_file ? (
                  <button
                    className="primary"
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onPrepared(job.saved_file!.id);
                      } catch {
                        setError(
                          `Your prepared copy is still saved as ${job.saved_file!.name}. Opening is unavailable right now; try again shortly.`,
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Open prepared copy
                  </button>
                ) : (
                  <button
                    className="primary"
                    disabled={openingStored || !name.trim()}
                    onClick={() => void start()}
                  >
                    {selection.preview.assumptions?.length
                      ? "Prepare with assumptions"
                      : "Prepare and open"}
                  </button>
                ))}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
