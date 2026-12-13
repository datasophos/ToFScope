import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ApiError, request, type Analysis, type Panel } from "../api/client";
import type { components } from "../api/generated";
import { gridExceedsBudget } from "./gridModel";

type Tile = components["schemas"]["GridTileInput"];

export function useGridProjections(
  analysis: Analysis,
  tiles: Tile[],
  visibleStart: number,
  useRoi: boolean,
) {
  const { id, revision, dataset, roi, fov_um, shape } = analysis;
  const selected = new Set(tiles.map((tile) => tile.signal_id));
  const key = JSON.stringify([
    tiles,
    id,
    dataset.generation,
    useRoi ? roi : null,
    fov_um,
    shape,
    analysis.signals
      .filter((signal) => selected.has(signal.id))
      .map(({ id, name, recipe, recipe_version, materialization_id }) => [
        id,
        name,
        recipe,
        recipe_version,
        materialization_id,
      ]),
  ]);
  const [result, setResult] = useState<{
    key: string;
    panels: (Panel | undefined)[];
    loaded: number;
    maxima: ReadonlyMap<string, number>;
    error?: string;
  }>({
    key: "",
    panels: [],
    loaded: 0,
    maxima: new Map(),
  });

  const checkpoint = useRef(result);
  const priority = useEffectEvent(() => visibleStart);

  useEffect(() => {
    const [inputs] = JSON.parse(key) as [Tile[]];
    if (!inputs.length) return;
    const previous = checkpoint.current;
    const panels: (Panel | undefined)[] =
      previous.key === key ? previous.panels.slice() : Array(inputs.length);
    const maxima = new Map(previous.key === key ? previous.maxima : undefined);
    const pending = new Set(
      Array.from(inputs.keys()).filter((index) => panels[index] === undefined),
    );
    if (!pending.size) return;
    const controller = new AbortController();
    let loaded = inputs.length - pending.size;
    const pixelCount = (panel: Panel) =>
      panel.axes[0].values.length * panel.axes[1].values.length;
    let pixels = panels.reduce(
      (total, panel) => total + (panel ? pixelCount(panel) : 0),
      0,
    );
    function publish(error?: string) {
      const next = {
        key,
        panels: panels.slice(),
        loaded,
        maxima: new Map(maxima),
        error,
      };
      checkpoint.current = next;
      setResult(next);
    }
    if (previous.key === key && previous.error) publish();
    async function fetchBatch(batch: Tile[]): Promise<Panel[]> {
      try {
        const result = await request<{ tiles: Panel[] }>(
          `/analyses/${id}/grid/projections`,
          {
            method: "POST",
            signal: controller.signal,
            body: JSON.stringify({
              revision,
              tiles: batch,
              ...(useRoi ? {} : { use_roi: false }),
            }),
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
          if (controller.signal.aborted) return;
          pixels += batch.reduce(
            (total, panel) => total + pixelCount(panel),
            0,
          );
          if (gridExceedsBudget(1, pixels))
            throw new Error(
              "This grid exceeds 16 million pixels. Hide signals or use wider depth windows.",
            );
          for (const [offset, index] of indices.entries()) {
            const panel = batch[offset];
            panels[index] = panel;
            const signalId = inputs[index].signal_id;
            maxima.set(
              signalId,
              Math.max(maxima.get(signalId) ?? 0, panel.intensity_range[1]),
            );
          }
          loaded += indices.length;
          publish();
        }
      } catch (error) {
        if (!controller.signal.aborted) publish(String(error));
      }
    }
    void load();
    return () => controller.abort();
  }, [id, key, revision, useRoi]);

  return result.key === key
    ? result
    : {
        panels: [],
        loaded: 0,
        maxima: new Map<string, number>(),
        error: undefined,
      };
}
