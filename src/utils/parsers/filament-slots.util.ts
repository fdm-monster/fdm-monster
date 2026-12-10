const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Normalizes a slicer color value ("#ff8000", "\"#FF8000\"", "#FF8000FF") to "#RRGGBB".
 * Returns null for empty or invalid values.
 */
export function normalizeHexColor(value: string | undefined | null): string | null {
  if (!value) return null;
  const trimmed = value.trim().replace(/^"|"$/g, "").trim();
  if (!HEX_COLOR.test(trimmed)) return null;
  return trimmed.substring(0, 7).toUpperCase();
}

function splitList(value: string | undefined, separator: RegExp): string[] {
  if (!value) return [];
  return value.split(separator).map((v) => v.trim());
}

function parseNumberList(value: string | undefined): number[] {
  return splitList(value, /[,;]/).map((v) => Number.parseFloat(v));
}

/**
 * Indexes of the filament slots that the print uses, based on the per-slot usage the slicer writes
 * (`filament used [g]` or `filament used [mm]`, e.g. "0.00, 12.30, 0.00").
 *
 * @returns null when per-slot usage is not available for `slotCount` slots, or no slot reports usage
 */
export function getUsedSlots(metadata: Record<string, any>, slotCount: number): Set<number> | null {
  const usage = parseNumberList(metadata.filament_used_g || metadata.filament_used_mm);
  if (slotCount < 1 || usage.length !== slotCount || usage.some((v) => Number.isNaN(v))) return null;

  const used = new Set(usage.flatMap((v, slot) => (v > 0 ? [slot] : [])));
  return used.size > 0 ? used : null;
}

/**
 * Total of a per-slot usage list written by the slicer ("0.00, 12.30, 1.20" -> 13.5). A single value is
 * returned as is.
 */
export function sumFilamentUsage(value: string | undefined): number | null {
  const values = parseNumberList(value).filter((v) => !Number.isNaN(v));
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) * 100) / 100;
}

/**
 * Filament types of the slots used by the print ("PLA;PETG;PLA;PLA;PLA" with only slot 2 used -> "PETG").
 * Returns a single string when every used slot has the same type, otherwise the distinct types in slot order.
 */
export function extractUsedFilamentTypes(metadata: Record<string, any>): string | string[] | null {
  const types = splitList(metadata.filament_type, /;/).map((t) => t.replace(/^"|"$/g, "").trim());
  if (types.every((t) => !t)) return null;

  const usedSlots = getUsedSlots(metadata, types.length);
  const distinct = [...new Set(types.filter((t, slot) => t && (!usedSlots || usedSlots.has(slot))))];
  if (distinct.length === 0) return null;
  return distinct.length === 1 ? distinct[0] : distinct;
}

/**
 * PrusaSlicer/SuperSlicer show the extruder color in the plater when it is set and fall back to the
 * filament color. OrcaSlicer/Bambu Studio and derivatives use the filament color, their extruder color
 * is a printer default unrelated to the loaded material.
 */
function prefersExtruderColour(slicer: string | undefined | null): boolean {
  return /prusaslicer|superslicer|slic3r/i.test(slicer ?? "");
}

/**
 * Extracts the colors of the filaments used by a sliced file from its slicer config
 * (`filament_colour` / `extruder_colour`, one entry per filament slot, separated by ";").
 *
 * When per-slot usage is available (`filament_used_g` / `filament_used_mm`), slots that are not used
 * by the print are left out, so a single color print on a 5 slot MMU only reports one color.
 *
 * @returns colors as "#RRGGBB" in slot order, or null when the file has no color information
 */
export function extractFilamentColors(metadata: Record<string, any>, slicer?: string | null): string[] | null {
  const filamentColours = splitList(metadata.filament_colour, /;/);
  const extruderColours = splitList(metadata.extruder_colour, /;/);
  const slotCount = Math.max(filamentColours.length, extruderColours.length);
  if (slotCount === 0) return null;

  const [primary, fallback] = prefersExtruderColour(slicer)
    ? [extruderColours, filamentColours]
    : [filamentColours, extruderColours];

  const usedSlots = getUsedSlots(metadata, slotCount);

  const colors: string[] = [];
  for (let slot = 0; slot < slotCount; slot++) {
    if (usedSlots && !usedSlots.has(slot)) continue;
    const color = normalizeHexColor(primary[slot]) ?? normalizeHexColor(fallback[slot]);
    if (color) colors.push(color);
  }

  return colors.length > 0 ? colors : null;
}

/**
 * Extracts the colors of the filaments used per plate from a Bambu Studio / OrcaSlicer
 * `Metadata/slice_info.config`, e.g.
 * `<plate><metadata key="index" value="1"/><filament id="1" type="PLA" color="#00AE42" used_g="6.75"/></plate>`
 *
 * @returns a map of plate number to colors in filament order (only plates that list filaments)
 */
export function extractPlateFilamentColors(sliceInfoXml: string): Map<number, string[]> {
  const result = new Map<number, string[]>();
  const plateBlocks = sliceInfoXml.match(/<plate>[\s\S]*?<\/plate>/g) ?? [];

  for (const block of plateBlocks) {
    const indexMatch = block.match(/<metadata\s+key="index"\s+value="(\d+)"/);
    if (!indexMatch) continue;

    const colors: string[] = [];
    for (const filamentTag of block.match(/<filament\s[^>]*>/g) ?? []) {
      const color = normalizeHexColor(filamentTag.match(/\scolor="([^"]*)"/)?.[1]);
      if (color) colors.push(color);
    }

    if (colors.length > 0) {
      result.set(Number.parseInt(indexMatch[1], 10), colors);
    }
  }

  return result;
}

export interface FilamentSlot {
  /** Tool index used in the G-code (T0, T1, ...) */
  tool: number;
  color: string | null;
  type: string | null;
  grams: number | null;
}

/**
 * Per-tool filament info of a sliced file: tool index, color, type and grams, for the slots the print uses
 * (all slots when per-slot usage is not available).
 */
export function extractFilamentSlots(metadata: Record<string, any>, slicer?: string | null): FilamentSlot[] {
  const filamentColours = splitList(metadata.filament_colour, /;/);
  const extruderColours = splitList(metadata.extruder_colour, /;/);
  const types = splitList(metadata.filament_type, /;/).map((t) => t.replace(/^"|"$/g, "").trim());
  const grams = parseNumberList(metadata.filament_used_g);
  const slotCount = Math.max(filamentColours.length, extruderColours.length, types.length);
  if (slotCount === 0) return [];

  const [primary, fallback] = prefersExtruderColour(slicer)
    ? [extruderColours, filamentColours]
    : [filamentColours, extruderColours];
  const usedSlots = getUsedSlots(metadata, slotCount);

  const slots: FilamentSlot[] = [];
  for (let slot = 0; slot < slotCount; slot++) {
    if (usedSlots && !usedSlots.has(slot)) continue;
    const used = grams.length === slotCount ? grams[slot] : Number.NaN;
    slots.push({
      tool: slot,
      color: normalizeHexColor(primary[slot]) ?? normalizeHexColor(fallback[slot]),
      type: types[slot] || null,
      grams: Number.isNaN(used) ? null : used,
    });
  }
  return slots;
}
