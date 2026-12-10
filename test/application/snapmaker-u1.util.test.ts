import { colorDistance, parsePrintTaskConfig, suggestFilamentMap } from "@/services/moonraker/snapmaker-u1.util";
import { extractFilamentSlots } from "@/utils/parsers/filament-slots.util";

// print_task_config as read from a real U1 (firmware 2.1.2)
const lihuaConfig = {
  filament_exist: [true, true, true, true],
  filament_type: ["PLA", "PLA", "PLA", "PLA"],
  filament_color_rgba: ["E2DEDBFF", "080A0DFF", "E72F1DFF", "F4C032FF"],
  filament_vendor: ["Snapmaker", "Snapmaker", "Generic", "Generic"],
  extruder_map_table: [0, 1, 2, 3],
};

describe("snapmaker-u1.util", () => {
  it("parses the loaded filaments", () => {
    expect(parsePrintTaskConfig(lihuaConfig)).toEqual([
      { head: 0, loaded: true, type: "PLA", color: "#E2DEDB", vendor: "Snapmaker" },
      { head: 1, loaded: true, type: "PLA", color: "#080A0D", vendor: "Snapmaker" },
      { head: 2, loaded: true, type: "PLA", color: "#E72F1D", vendor: "Generic" },
      { head: 3, loaded: true, type: "PLA", color: "#F4C032", vendor: "Generic" },
    ]);
  });

  it("handles a missing or partial config", () => {
    const heads = parsePrintTaskConfig({ filament_exist: [false, true], filament_type: ["", "PETG"] });
    expect(heads).toHaveLength(4);
    expect(heads[0]).toEqual({ head: 0, loaded: false, type: null, color: null, vendor: null });
    expect(heads[1]).toMatchObject({ loaded: true, type: "PETG", color: null });
    expect(parsePrintTaskConfig(undefined).every((h) => !h.loaded)).toBe(true);
  });

  it("measures color distance", () => {
    expect(colorDistance("#FF0000", "#FF0000")).toBe(0);
    expect(colorDistance("#FF0008", "#E72F1D")).toBeLessThan(colorDistance("#FF0008", "#F4C032"));
    expect(colorDistance(null, "#FFFFFF")).toBe(1000);
  });

  it("maps a red tool to the loaded red head", () => {
    const loaded = parsePrintTaskConfig(lihuaConfig);
    expect(suggestFilamentMap([{ tool: 2, color: "#FF0008", type: "PLA", grams: 1.16 }], loaded)).toEqual([
      { tool: 2, head: 2 },
    ]);
  });

  it("maps every tool by color and avoids sharing a head", () => {
    const loaded = parsePrintTaskConfig(lihuaConfig);
    const required = [
      { tool: 0, color: "#F4C032", type: "PLA", grams: 10 },
      { tool: 1, color: "#FFFFFF", type: "PLA", grams: 5 },
      { tool: 2, color: "#000000", type: "PLA", grams: 1 },
      { tool: 3, color: "#FFFFFE", type: "PLA", grams: 0.5 },
    ];
    const map = suggestFilamentMap(required, loaded);
    expect(map.slice(0, 3)).toEqual([
      { tool: 0, head: 3 },
      { tool: 1, head: 0 },
      { tool: 2, head: 1 },
    ]);
    // The second white has no free white head left: it takes the remaining head instead of sharing
    expect(map[3]).toEqual({ tool: 3, head: 2 });
  });

  it("prefers the same filament type over a closer color", () => {
    const loaded = parsePrintTaskConfig({
      filament_exist: [true, true, false, false],
      filament_type: ["PLA", "PETG"],
      filament_color_rgba: ["FF0000FF", "0000FFFF"],
    });
    expect(suggestFilamentMap([{ tool: 0, color: "#FF0000", type: "PETG", grams: 1 }], loaded)).toEqual([
      { tool: 0, head: 1 },
    ]);
  });

  it("returns no head when nothing is loaded", () => {
    expect(
      suggestFilamentMap([{ tool: 0, color: "#FF0000", type: "PLA", grams: 1 }], parsePrintTaskConfig({})),
    ).toEqual([{ tool: 0, head: null }]);
  });

  it("extracts the used tools of a U1 G-code", () => {
    // Header of a real Snapmaker Orca file that only prints with T2
    const metadata = {
      filament_used_g: "0.00, 0.00, 1.16, 0.00",
      extruder_colour: "#FFFFFF;#000000;#FF0008;#F4E2C1",
      filament_colour: "#FFFFFF;#000000;#FF0008;#F4E2C1",
      filament_type: "PLA;PLA;PLA;PLA",
    };
    expect(extractFilamentSlots(metadata, "Snapmaker_Orca 2.2.4")).toEqual([
      { tool: 2, color: "#FF0008", type: "PLA", grams: 1.16 },
    ]);
  });

  it("extracts every tool when per-tool usage is missing", () => {
    const slots = extractFilamentSlots({ filament_colour: "#FF0000;#00FF00", filament_type: "PLA;PETG" });
    expect(slots).toEqual([
      { tool: 0, color: "#FF0000", type: "PLA", grams: null },
      { tool: 1, color: "#00FF00", type: "PETG", grams: null },
    ]);
  });
});
