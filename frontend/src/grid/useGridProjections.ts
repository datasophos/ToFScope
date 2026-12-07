import { useEffect, useEffectEvent, useState } from "react";
import { ApiError, request, type Analysis, type Panel } from "../api/client";
import type { components } from "../api/generated";

type Tile = components["schemas"]["GridTileInput"];

export function useGridProjections(
  analysis: Analysis,
  tiles: Tile[],
  visibleStart: number,
) {
  const key = JSON.stringify([analysis.id, analysis.revision, tiles]);
  const [result, setResult] = useState<{
    key: string;
    panels: (Panel | undefined)[];
    loaded: number;
    error?: string;
  }>({
    key: "",
    panels: [],
    loaded: 0,
  });

  const priority = useEffectEvent(() => visibleStart);

  useEffect(() => {
    const [id, revision, inputs] = JSON.parse(key) as [string, number, Tile[]];
    if (!inputs.length) return;
    const controller = new AbortController();
    const panels: (Panel | undefined)[] = Array(inputs.length);
    const pending = new Set(inputs.keys());
    let loaded = 0;
    async function fetchBatch(batch: Tile[]): Promise<Panel[]> {
      try {
        const result = await request<{ tiles: Panel[] }>(
          `/analyses/${id}/grid/projections`,
          {
            method: "POST",
            signal: controller.signal,
            body: JSON.stringify({ revision, tiles: batch }),
          },
        );
        return result.tiles;
      } catch (error) {
        if (
          batch.length < 2 ||
          !(error instanceof ApiError) ||
          error.code !== "capacity"
        )
          throw error;
        const middle = Math.ceil(batch.length / 2);
        return [
          ...(await fetchBatch(batch.slice(0, middle))),
          ...(await fetchBatch(batch.slice(middle))),
        ];
      }
    }
    async function load() {
      try {
        while (pending.size && !controller.signal.aborted) {
          const start = priority();
          const indices: number[] = [];
          for (
            let index = start;
            index < Math.min(start + 8, inputs.length);
            index++
          ) {
            if (pending.delete(index)) indices.push(index);
          }
          for (const index of pending) {
            if (indices.length === 8) break;
            indices.push(index);
            pending.delete(index);
          }
          const batch = await fetchBatch(indices.map((index) => inputs[index]));
          for (const [offset, index] of indices.entries())
            panels[index] = batch[offset];
          loaded += indices.length;
          if (!controller.signal.aborted)
            setResult({ key, panels: panels.slice(), loaded });
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setResult({ key, panels, loaded, error: String(error) });
      }
    }
    void load();
    return () => controller.abort();
  }, [key]);

  return result.key === key
    ? result
    : { panels: [], loaded: 0, error: undefined };
}
