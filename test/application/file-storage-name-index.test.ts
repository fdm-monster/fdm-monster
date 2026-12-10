import { FileStorageService } from "@/services/file-storage.service";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("FileStorageService.findFileIdsByOriginalName", () => {
  let baseDir: string;
  let service: FileStorageService;

  const storeFile = (subdir: string, id: string, ext: string, originalName: string | null, modifiedAt: Date) => {
    const filePath = join(baseDir, subdir, `${id}.${ext}`);
    writeFileSync(filePath, "G28\n");
    if (originalName) {
      writeFileSync(filePath + ".json", JSON.stringify({ _originalFileName: originalName }));
    }
    utimesSync(filePath, modifiedAt, modifiedAt);
  };

  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "fdmm-name-index-"));
    for (const subdir of ["gcode", "3mf", "bgcode"]) mkdirSync(join(baseDir, subdir));
    const loggerFactory = () => ({ log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() });
    const typeormService = { getDataSource: () => ({ getRepository: () => ({}) }) };
    service = new FileStorageService(loggerFactory as any, typeormService as any);
    (service as any).storageBasePath = baseDir;
  });

  afterEach(() => rmSync(baseDir, { recursive: true, force: true }));

  it("maps original names to stored files, newest file wins", async () => {
    storeFile("gcode", "old-same", "gcode", "Araña.gcode", new Date("2026-01-01"));
    storeFile("gcode", "new-same", "gcode", "Araña.gcode", new Date("2026-06-01"));
    storeFile("3mf", "plate", "3mf", "Plate.3mf", new Date("2026-02-01"));
    storeFile("gcode", "no-metadata", "gcode", null, new Date("2026-03-01"));

    const result = await service.findFileIdsByOriginalName([
      "Araña.gcode",
      "Plate.3mf",
      "missing.gcode",
      "no-metadata.gcode",
    ]);

    expect(Object.fromEntries(result)).toEqual({ "Araña.gcode": "new-same", "Plate.3mf": "plate" });
  });

  it("caches the index until metadata changes", async () => {
    storeFile("gcode", "first", "gcode", "First.gcode", new Date("2026-01-01"));
    expect((await service.findFileIdsByOriginalName(["Later.gcode"])).size).toBe(0);

    storeFile("gcode", "later", "gcode", "Later.gcode", new Date("2026-01-02"));
    expect((await service.findFileIdsByOriginalName(["Later.gcode"])).size).toBe(0);

    await service.saveMetadata("later", { fileName: "Later.gcode" }, undefined, "Later.gcode");
    expect((await service.findFileIdsByOriginalName(["Later.gcode"])).get("Later.gcode")).toBe("later");
  });
});
