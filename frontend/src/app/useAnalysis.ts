import { useEffect, useRef, useState, useCallback } from "react";
import {
  request,
  ApiError,
  post,
  type Analysis,
  type Data,
  type Command,
  type Session,
} from "../api/client";
import { CommandQueue } from "../api/commandQueue";
import { frontProjectionKey, ionImageKey } from "./imagePanelKeys";
import { ImagePanelCache } from "./imagePanelCache";

export type ImageCacheSettings = Pick<Session, "image_cache_bytes">;

export function useAnalysis(
  initial: Analysis,
  // A running server can serve rebuilt assets before its API has been restarted.
  { image_cache_bytes = 128 * 1024 ** 2 }: Partial<ImageCacheSettings>,
) {
  const [state, setState] = useState(initial),
    [data, setData] = useState<Data | null>(null),
    [error, setError] = useState("");
  const [pendingPanels, setPendingPanels] = useState(new Set<string>());
  const [pendingCommands, setPendingCommands] = useState(0);
  const [panelStates, setPanelStates] = useState<Record<string, Analysis>>({});
  const images = useRef(new ImagePanelCache());
  const current = useRef(initial),
    mounted = useRef(true),
    loading = useRef(false),
    dataRef = useRef<Data | null>(null),
    prepared = useRef<Analysis | null>(null);
  const queue = useRef(
    new CommandQueue<Analysis>((id, e) => post(`/analyses/${id}/commands`, e)),
  );
  const accept = useCallback((a: Analysis) => {
    if (
      !mounted.current ||
      a.id !== current.current.id ||
      a.revision < current.current.revision
    )
      return;
    if (JSON.stringify(a) === JSON.stringify(current.current)) return;
    current.current = a;
    queue.current.observe(a);
    setState(a);
  }, []);
  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const a = await request<Analysis>(`/analyses/${initial.id}`);
      accept(a);
      if (!mounted.current || a.revision !== current.current.revision) return;
      if (dataRef.current?.revision === a.revision) return;
      const keys = {
        ion: `ion:${ionImageKey(a)}`,
        front: `front:${frontProjectionKey(a)}`,
      };
      const before = prepared.current;
      const parts: string[] = [];
      const reused: Data["panels"] = {};
      for (const name of ["ion", "front"] as const) {
        const panel = images.current.get(keys[name]);
        if (!panel) {
          parts.push(name);
          continue;
        }
        reused[name] = panel;
        if (name === "ion" && a.display.image === "se") {
          const signal = a.signals.find((s) => s.id === a.image_signal_id);
          // SE pixels are independent of the selected signal, but panel metadata follows it.
          reused.ion = {
            ...panel,
            signal_id: signal?.id,
            signal_name: signal?.name,
            signal_version: signal?.recipe_version,
          };
        } else if (
          panel.palette !== a.display.colormap ||
          panel.palette_reversed !== a.display.colormap_reversed
        ) {
          reused[name] = {
            ...panel,
            palette: a.display.colormap,
            palette_reversed: a.display.colormap_reversed,
          };
        }
      }
      if (dataRef.current && Object.keys(reused).length) {
        dataRef.current = {
          ...dataRef.current,
          panels: { ...dataRef.current.panels, ...reused },
        };
        setData(dataRef.current);
        setPanelStates((old) => ({
          ...old,
          ...Object.fromEntries(Object.keys(reused).map((key) => [key, a])),
        }));
      }
      if (!before || before.dataset.generation !== a.dataset.generation)
        parts.push("spectrum", "profile");
      else {
        const different = (x: unknown, y: unknown) =>
          JSON.stringify(x) !== JSON.stringify(y);
        const image = (v: Analysis) =>
          v.signals.find((s) => s.id === v.image_signal_id);
        const active = different(image(before), image(a)),
          geometry =
            different(before.depth_anchors, a.depth_anchors) ||
            before.depth_unit !== a.depth_unit ||
            before.depth_coordinates !== a.depth_coordinates;
        if (
          active ||
          geometry ||
          different(before.roi, a.roi) ||
          different(
            before.signals.filter((s) =>
              before.profile_signal_ids.includes(s.id),
            ),
            a.signals.filter((s) => a.profile_signal_ids.includes(s.id)),
          ) ||
          before.display.relative !== a.display.relative
        )
          parts.push("profile");
      }
      setPendingPanels(new Set(parts));
      const d = parts.length
        ? await request<Data>(
            `/analyses/${a.id}/data?panels=${parts.join(",")}`,
          )
        : {
            analysis_id: a.id,
            revision: a.revision,
            dataset_generation: a.dataset.generation,
            panels: {},
          };
      if (
        mounted.current &&
        d.dataset_generation === current.current.dataset.generation &&
        d.revision === a.revision &&
        d.revision === current.current.revision
      ) {
        for (const name of ["ion", "front"] as const) {
          const panel = d.panels[name];
          if (!panel) continue;
          images.current.set(
            keys[name],
            panel,
            image_cache_bytes,
            keys[name === "ion" ? "front" : "ion"],
          );
        }
        const merged = {
          ...d,
          panels: { ...dataRef.current?.panels, ...d.panels },
        };
        dataRef.current = merged;
        prepared.current = a;
        setData(merged);
        setPanelStates((old) => ({
          ...old,
          ...Object.fromEntries(Object.keys(d.panels).map((key) => [key, a])),
        }));
        setPendingPanels(new Set());
        setError("");
      }
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      loading.current = false;
    }
  }, [initial.id, accept, image_cache_bytes]);
  useEffect(() => {
    mounted.current = true;
    let view: string | undefined,
      disposed = false;
    let attaching = false;
    const attach = async () => {
      if (attaching || disposed) return;
      attaching = true;
      try {
        const v = await post<{ id: string }>(`/analyses/${initial.id}/views`);
        if (disposed)
          void request(`/views/${v.id}`, { method: "DELETE" }).catch(() => {});
        else view = v.id;
      } catch (e) {
        if (!disposed) setError((e as Error).message);
      } finally {
        attaching = false;
      }
    };
    void attach();
    const initialPoll = setTimeout(() => void refresh(), 0);
    const poll = setInterval(() => void refresh(), 1000),
      heartbeat = setInterval(() => {
        if (!view) {
          void attach();
          return;
        }
        void post(`/views/${view}/heartbeat`).catch((e) => {
          if (disposed) return;
          if (e instanceof ApiError && e.status === 404) {
            view = undefined;
            void attach();
          } else setError(e.message);
        });
      }, 15000);
    return () => {
      disposed = true;
      mounted.current = false;
      clearTimeout(initialPoll);
      clearInterval(poll);
      clearInterval(heartbeat);
      if (view)
        void request(`/views/${view}`, { method: "DELETE" }).catch(() => {});
    };
  }, [initial.id, refresh]);
  const send = async (command: Command | ((state: Analysis) => Command)) => {
    setPendingCommands((count) => count + 1);
    try {
      setError("");
      const a = await queue.current.send(current.current, command);
      accept(a);
      await refresh();
      return a;
    } catch (e) {
      setError((e as Error).message);
      await refresh();
      throw e;
    } finally {
      setPendingCommands((count) => count - 1);
    }
  };
  return {
    state,
    data,
    error,
    send,
    refresh,
    accept,
    setError,
    pendingPanels,
    pendingCommands,
    panelStates,
  };
}
