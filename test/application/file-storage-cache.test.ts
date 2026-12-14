import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStorageService } from "@/services/file-storage.service";
import { AppConstants } from "@/server.constants";
import { ILoggerFactory } from "@/handlers/logger-factory";
import { TypeormService } from "@/services/typeorm/typeorm.service";

describe("FileStorageService file list cache", () => {
  let mediaPath: string;
  let previousMediaPath: string | undefined;
  let service: FileStorageService;
  let gcodeDir: string;

  const loggerFactory = (() => ({
    log: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })) as unknown as ILoggerFactory;
  const typeormService = { getDataSource: () => ({ getRepository: () => ({}) }) } as unknown as TypeormService;

  beforeEach(async () => {
    mediaPath = await mkdtemp(join(tmpdir(), "fdmm-cache-"));
    previousMediaPath = process.env[AppConstants.MEDIA_PATH];
    process.env[AppConstants.MEDIA_PATH] = mediaPath;
    service = new FileStorageService(loggerFactory, typeormService);
    await service.ensureStorageDirectories();
    gcodeDir = join(mediaPath, AppConstants.defaultPrintFilesStorage, "gcode");
  });

  afterEach(async () => {
    if (previousMediaPath === undefined) {
      delete process.env[AppConstants.MEDIA_PATH];
    } else {
      process.env[AppConstants.MEDIA_PATH] = previousMediaPath;
    }
    await rm(mediaPath, { recursive: true, force: true });
  });

  const storeFile = async (id: string, name: string) => {
    await writeFile(join(gcodeDir, `${id}.gcode`), "G28\n");
    await service.saveMetadata(id, { fileName: name }, "hash", name);
  };

  it("serves repeated listings from the cache", async () => {
    await storeFile("a", "a.gcode");
    await service.listAllFiles();

    const readdirSpy = vi.spyOn(service as any, "scanAllFiles");
    const files = await service.listAllFiles();

    expect(files).toHaveLength(1);
    expect(readdirSpy).not.toHaveBeenCalled();
  });

  it("reflects metadata rewrites made through the service (same folder contents)", async () => {
    await storeFile("a", "a.gcode");
    await service.listAllFiles();

    await service.updateFileMetadata("a", { path: "Navidad" });
    expect((await service.listAllFiles())[0].metadata._path).toBe("Navidad");

    await service.saveMetadata("a", { fileName: "a.gcode", filamentType: "PETG" }, "hash");
    expect((await service.listAllFiles())[0].metadata.filamentType).toBe("PETG");
  });

  it("reflects files added or removed outside of the service", async () => {
    await storeFile("a", "a.gcode");
    expect(await service.listAllFiles()).toHaveLength(1);

    await writeFile(join(gcodeDir, "copied-by-hand.gcode"), "G28\n");
    expect((await service.listAllFiles()).map((f) => f.fileStorageId).sort()).toEqual(["a", "copied-by-hand"]);

    await unlink(join(gcodeDir, "copied-by-hand.gcode"));
    expect((await service.listAllFiles()).map((f) => f.fileStorageId)).toEqual(["a"]);
  });

  it("reflects deletes and new folders", async () => {
    await storeFile("a", "a.gcode");
    await storeFile("b", "b.gcode");
    await service.listAllFiles();
    await service.listVirtualDirectories();

    await service.deleteFile("a");
    expect((await service.listAllFiles()).map((f) => f.fileStorageId)).toEqual(["b"]);

    await service.createVirtualDirectory("Llaveros");
    expect((await service.listVirtualDirectories()).map((d) => d.path)).toEqual(["Llaveros"]);
  });

  it("does not let callers change the cached list", async () => {
    await storeFile("a", "a.gcode");
    const first = await service.listAllFiles();
    first.pop();

    expect(await service.listAllFiles()).toHaveLength(1);
  });
});
