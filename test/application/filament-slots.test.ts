import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { GCodeParser } from "@/utils/parsers/gcode.parser";
import { BGCodeParser } from "@/utils/parsers/bgcode.parser";
import { ThreeMFParser } from "@/utils/parsers/3mf.parser";
import {
  extractFilamentColors,
  extractPlateFilamentColors,
  extractUsedFilamentTypes,
  normalizeHexColor,
  sumFilamentUsage,
} from "@/utils/parsers/filament-slots.util";

const testData = (file: string) => path.join(__dirname, "..", "api", "test-data", file);

describe("filament colors", () => {
  describe(normalizeHexColor.name, () => {
    it("normalizes case, quotes and alpha", () => {
      expect(normalizeHexColor("#ff8000")).toBe("#FF8000");
      expect(normalizeHexColor('"#00AE42"')).toBe("#00AE42");
      expect(normalizeHexColor("#00AE42FF")).toBe("#00AE42");
    });

    it("rejects empty and invalid values", () => {
      expect(normalizeHexColor(undefined)).toBeNull();
      expect(normalizeHexColor('""')).toBeNull();
      expect(normalizeHexColor("red")).toBeNull();
      expect(normalizeHexColor("#FFF")).toBeNull();
    });
  });

  describe(extractFilamentColors.name, () => {
    it("prefers the extruder colour for PrusaSlicer and falls back to the filament colour", () => {
      expect(
        extractFilamentColors(
          { extruder_colour: '#E5E5E5;"";#FFFF00', filament_colour: "#FF8000;#1A1A1A;#FF8000" },
          "PrusaSlicer",
        ),
      ).toEqual(["#E5E5E5", "#1A1A1A", "#FFFF00"]);
    });

    it("prefers the filament colour for OrcaSlicer / Bambu Studio", () => {
      expect(extractFilamentColors({ extruder_colour: "#018001", filament_colour: "#00AE42" }, "OrcaSlicer")).toEqual([
        "#00AE42",
      ]);
    });

    it("leaves out slots that the print does not use", () => {
      expect(
        extractFilamentColors(
          {
            extruder_colour: "#E5E5E5;#1A1A1A;#FFFF00;#FF0000;#0000FF",
            filament_used_g: "0.00, 12.30, 0.00, 1.20, 0.00",
          },
          "PrusaSlicer",
        ),
      ).toEqual(["#1A1A1A", "#FF0000"]);
    });

    it("keeps every slot when usage is missing or does not match the slot count", () => {
      expect(extractFilamentColors({ filament_colour: "#FFFFFF;#FEC600", filament_used_g: "18.28" })).toEqual([
        "#FFFFFF",
        "#FEC600",
      ]);
    });

    it("returns null without color information", () => {
      expect(extractFilamentColors({})).toBeNull();
      expect(extractFilamentColors({ filament_colour: '""' })).toBeNull();
    });
  });

  describe(sumFilamentUsage.name, () => {
    it("adds up per-slot usage and keeps single values", () => {
      expect(sumFilamentUsage("0.00, 12.30, 0.00, 1.20, 0.00")).toBe(13.5);
      expect(sumFilamentUsage("18.28")).toBe(18.28);
      expect(sumFilamentUsage(undefined)).toBeNull();
      expect(sumFilamentUsage("n/a")).toBeNull();
    });
  });

  describe(extractUsedFilamentTypes.name, () => {
    it("keeps only the types of the slots that are used", () => {
      expect(
        extractUsedFilamentTypes({ filament_type: "PLA;PETG;PLA;PLA;PLA", filament_used_g: "0, 12.3, 0, 0, 0" }),
      ).toBe("PETG");
      expect(
        extractUsedFilamentTypes({ filament_type: "PETG;PLA;PLA;PLA", filament_used_g: "18.28, 0.00, 0.00, 2.00" }),
      ).toEqual(["PETG", "PLA"]);
    });

    it("collapses identical types and handles files without usage", () => {
      expect(extractUsedFilamentTypes({ filament_type: "PLA;PLA;PLA;PLA;PLA" })).toBe("PLA");
      expect(extractUsedFilamentTypes({ filament_type: "PLA" })).toBe("PLA");
      expect(extractUsedFilamentTypes({})).toBeNull();
    });
  });

  describe(extractPlateFilamentColors.name, () => {
    it("reads the filaments used per plate", () => {
      const xml = `<config>
        <plate><metadata key="index" value="1"/>
          <filament id="1" type="PLA" color="#00AE42" used_g="6.75"/>
          <filament id="3" type="PLA" color="#ffffff" used_g="1.00"/>
        </plate>
        <plate><metadata key="index" value="2"/></plate>
      </config>`;
      const result = extractPlateFilamentColors(xml);
      expect(result.get(1)).toEqual(["#00AE42", "#FFFFFF"]);
      expect(result.has(2)).toBe(false);
    });
  });

  describe("parsers", () => {
    it("gcode: PrusaSlicer with empty extruder colour uses the filament colour", async () => {
      const { normalized } = await new GCodeParser().parse(testData("sample.gcode"));
      expect(normalized.filamentColors).toEqual(["#FF8000"]);
    });

    it("gcode: reads the summary even when the slicer config after it is longer than 25KB", async () => {
      // PrusaSlicer MMU profiles write a config block of 25KB+ after "; filament used [g]".
      const dir = await mkdtemp(path.join(tmpdir(), "fdmm-gcode-"));
      const file = path.join(dir, "mmu.gcode");
      const longConfig = Array.from({ length: 800 }, (_, i) => `; setting_${i} = ${"x".repeat(40)}`).join("\n");
      await writeFile(
        file,
        [
          "; generated by PrusaSlicer 2.9.4+linux",
          "G28",
          ...Array.from({ length: 1000 }, () => "G1 X10 Y10 E0.1"),
          "; filament used [g] = 0.00, 12.30, 0.00",
          "; prusaslicer_config = begin",
          "; extruder_colour = #E5E5E5;#1A1A1A;#FFFF00",
          longConfig,
          "; prusaslicer_config = end",
        ].join("\n"),
      );

      try {
        const { normalized } = await new GCodeParser().parse(file);
        expect(normalized.filamentColors).toEqual(["#1A1A1A"]);
        expect(normalized.filamentUsedGrams).toBe(12.3);
        expect(normalized.totalFilamentUsedGrams).toBe(12.3);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("bgcode: MMU file only reports the slot that is used", async () => {
      const { normalized } = await new BGCodeParser().parse(testData("Shape-Box_0.4n_0.2mm_PLA_MK4ISMMU3_20m.bgcode"));
      expect(normalized.filamentColors).toEqual(["#FF8000"]);
    });

    it("3mf: sliced Bambu file reports colors per plate and overall", async () => {
      const { normalized } = await new ThreeMFParser().parse(testData("bambu-2-plates.gcode.3mf"));
      expect(normalized.filamentColors).toEqual(["#00AE42"]);
      expect(normalized.plates?.map((p) => p.filamentColors)).toEqual([["#00AE42"], ["#00AE42"]]);
    });

    it("3mf: unsliced Bambu project falls back to the project filament colours", async () => {
      const { normalized } = await new ThreeMFParser().parse(testData("bambu-2-plates.3mf"));
      expect(normalized.filamentColors).toEqual(["#00AE42"]);
    });

    it("3mf: PrusaSlicer project uses the extruder colours from its config", async () => {
      const { normalized } = await new ThreeMFParser().parse(testData("Shape-Box.3mf"));
      expect(normalized.filamentColors).toEqual(["#FF8000", "#DB5182", "#3EC0FF", "#FF4F4F", "#FBEB7D"]);
    });
  });
});
