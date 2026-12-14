import type { FilamentSlot } from "@/utils/parsers/filament-slots.util";
import { normalizeHexColor } from "@/utils/parsers/filament-slots.util";

/**
 * Snapmaker U1 (Moonraker/Klipper, 4 tool heads). Its firmware picks the tool head for every T of the G-code
 * from a "map table" that is only set when the print is started with the JSON-RPC websocket method
 * `server.files.start_local_print` (what Snapmaker Orca does). Plain uploads with print=true use the
 * default T0->head 1, T1->head 2... mapping, whatever filament is loaded.
 */
export const SNAPMAKER_U1_MACHINE_TYPE = /snapmaker\s*u1/i;
export const SNAPMAKER_U1_HEADS = 4;

export interface LoadedFilament {
  /** Tool head index, 0-3 (shown as 1-4 on the printer) */
  head: number;
  loaded: boolean;
  type: string | null;
  color: string | null;
  vendor: string | null;
}

export interface FilamentMapEntry {
  tool: number;
  head: number | null;
}

export interface FilamentMapStartOptions {
  /** [tool, head] pairs */
  mapTable: [number, number][];
  bedLevel: boolean;
  flowCalibrate: boolean;
  timelapse: boolean;
}

/**
 * Loaded filaments from the U1 `print_task_config` printer object
 * (`filament_exist`, `filament_type`, `filament_color_rgba` "E2DEDBFF", `filament_vendor`).
 */
export function parsePrintTaskConfig(config: Record<string, any> | null | undefined): LoadedFilament[] {
  const list = (key: string): any[] => (Array.isArray(config?.[key]) ? config![key] : []);
  const exists = list("filament_exist");
  const types = list("filament_type");
  const colors = list("filament_color_rgba");
  const vendors = list("filament_vendor");

  const heads: LoadedFilament[] = [];
  for (let head = 0; head < SNAPMAKER_U1_HEADS; head++) {
    const rgba = typeof colors[head] === "string" ? colors[head] : "";
    heads.push({
      head,
      loaded: exists[head] === true,
      type: typeof types[head] === "string" && types[head].trim() ? types[head].trim() : null,
      color: normalizeHexColor(rgba ? `#${rgba.replace(/^#/, "").substring(0, 6)}` : null),
      vendor: typeof vendors[head] === "string" && vendors[head].trim() ? vendors[head].trim() : null,
    });
  }
  return heads;
}

function rgb(color: string): [number, number, number] {
  const hex = color.replace("#", "");
  return [0, 2, 4].map((i) => Number.parseInt(hex.substring(i, i + 2), 16)) as [number, number, number];
}

/**
 * Perceptual-ish distance between two "#RRGGBB" colors ("redmean" weighted RGB), 0 for equal colors.
 */
export function colorDistance(a: string | null, b: string | null): number {
  if (!a || !b) return 1000;
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const rMean = (r1 + r2) / 2;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt((2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db);
}

const sameType = (a: string | null, b: string | null) => !!a && !!b && a.toUpperCase() === b.toUpperCase();

/**
 * Suggests a tool head for every tool of the file: loaded heads only, same filament type first, then the
 * closest color, preferring heads not taken by another tool. Tools that use more filament pick first.
 * `head` is null when nothing is loaded.
 */
export function suggestFilamentMap(required: FilamentSlot[], loaded: LoadedFilament[]): FilamentMapEntry[] {
  const candidates = loaded.filter((h) => h.loaded);
  const taken = new Set<number>();
  const result = new Map<number, number | null>();

  const order = [...required].sort((a, b) => (b.grams ?? 0) - (a.grams ?? 0) || a.tool - b.tool);
  for (const slot of order) {
    let best: LoadedFilament | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const head of candidates) {
      const score =
        (sameType(slot.type, head.type) || !slot.type ? 0 : 10000) +
        (taken.has(head.head) ? 5000 : 0) +
        colorDistance(slot.color, head.color);
      if (score < bestScore) {
        bestScore = score;
        best = head;
      }
    }
    result.set(slot.tool, best?.head ?? null);
    if (best) taken.add(best.head);
  }

  return required.map((slot) => ({ tool: slot.tool, head: result.get(slot.tool) ?? null }));
}
