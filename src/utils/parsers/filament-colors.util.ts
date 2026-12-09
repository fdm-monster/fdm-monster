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

  const usage = splitList(metadata.filament_used_g || metadata.filament_used_mm, /[,;]/).map((v) =>
    Number.parseFloat(v),
  );
  const hasPerSlotUsage = usage.length === slotCount && usage.every((v) => !Number.isNaN(v));
  const anySlotUsed = hasPerSlotUsage && usage.some((v) => v > 0);

  const colors: string[] = [];
  for (let slot = 0; slot < slotCount; slot++) {
    if (anySlotUsed && !(usage[slot] > 0)) continue;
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
