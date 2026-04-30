import { FileStorageService } from "@/services/file-storage.service";
import { AppConstants } from "@/server.constants";
import { ILoggerFactory } from "@/handlers/logger-factory";
import { TypeormService } from "@/services/typeorm/typeorm.service";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe(FileStorageService.name, () => {
  let mediaPath: string;
  let previousMediaPath: string | undefined;
  let service: FileStorageService;

  const loggerFactory = (() => ({
    log: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })) as unknown as ILoggerFactory;
  const typeormService = {
    getDataSource: () => ({ getRepository: () => ({}) }),
  } as unknown as TypeormService;

  beforeEach(async () => {
    mediaPath = await mkdtemp(join(tmpdir(), "fdmm-file-storage-"));
    previousMediaPath = process.env[AppConstants.MEDIA_PATH];
    process.env[AppConstants.MEDIA_PATH] = mediaPath;
    service = new FileStorageService(loggerFactory, typeormService);
    await service.ensureStorageDirectories();
  });

  afterEach(async () => {
    if (previousMediaPath === undefined) {
      delete process.env[AppConstants.MEDIA_PATH];
    } else {
      process.env[AppConstants.MEDIA_PATH] = previousMediaPath;
    }
    await rm(mediaPath, { recursive: true, force: true });
  });

  it("listAllFiles should report the original file name stored by saveMetadata, not the storage id", async () => {
    // Regression: listAllFiles read metadata._fileName, which saveMetadata never writes.
    // fileName fell back to the "<id>.gcode" name on disk, so file search never matched.
    const fileStorageId = "5a83295c86b5593d05ea9b28f78435d1";
    const originalFileName = "NAV-Arbol_0.4n_0.2mm_PLA_59m.gcode";
    await writeFile(join(mediaPath, AppConstants.defaultPrintFilesStorage, "gcode", `${fileStorageId}.gcode`), "G28\n");
    await service.saveMetadata(fileStorageId, {}, "abc123", originalFileName);

    const files = await service.listAllFiles();

    expect(files).toHaveLength(1);
    expect(files[0].fileStorageId).toBe(fileStorageId);
    expect(files[0].fileName).toBe(originalFileName);
    expect(files[0].fileHash).toBe("abc123");
  });

  it("listAllFiles should fall back to the name on disk when there is no metadata", async () => {
    const fileStorageId = "0123456789abcdef0123456789abcdef";
    await writeFile(join(mediaPath, AppConstants.defaultPrintFilesStorage, "gcode", `${fileStorageId}.gcode`), "G28\n");

    const files = await service.listAllFiles();

    expect(files).toHaveLength(1);
    expect(files[0].fileName).toBe(`${fileStorageId}.gcode`);
  });
});
