import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setupTestApp } from "../test-server";
import { expectOkResponse } from "../extensions";
import { AppConstants } from "@/server.constants";
import { DITokens } from "@/container.tokens";
import { FileStorageService } from "@/services/file-storage.service";
import TestAgent from "supertest/lib/agent";
import { Test } from "supertest";

const baseRoute = AppConstants.apiRoute + "/file-storage";
const virtualDirRoute = `${baseRoute}/virtual-directories`;

describe("File storage folders", () => {
  let request: TestAgent<Test>;
  let fileStorageService: FileStorageService;
  let mediaPath: string;
  let previousMediaPath: string | undefined;

  beforeAll(async () => {
    mediaPath = await mkdtemp(join(tmpdir(), "fdmm-folders-"));
    previousMediaPath = process.env[AppConstants.MEDIA_PATH];
    process.env[AppConstants.MEDIA_PATH] = mediaPath;

    let container;
    ({ request, container } = await setupTestApp(true));
    fileStorageService = container.resolve<FileStorageService>(DITokens.fileStorageService);
    await fileStorageService.ensureStorageDirectories();
  });

  afterAll(async () => {
    if (previousMediaPath === undefined) {
      delete process.env[AppConstants.MEDIA_PATH];
    } else {
      process.env[AppConstants.MEDIA_PATH] = previousMediaPath;
    }
    await rm(mediaPath, { recursive: true, force: true });
  });

  let fileCounter = 0;
  const storeFile = async (name: string, path?: string) => {
    const id = `folder-test-${++fileCounter}`;
    await writeFile(join(mediaPath, AppConstants.defaultPrintFilesStorage, "gcode", `${id}.gcode`), "G28\n");
    await fileStorageService.saveMetadata(id, { fileName: name }, "hash", name);
    if (path) {
      await fileStorageService.updateFileMetadata(id, { path });
    }
    return id;
  };

  const pathOf = async (id: string) => (await fileStorageService.loadMetadata(id))?._path;

  it("moves several files at once with PATCH /batch", async () => {
    const a = await storeFile("a.gcode");
    const b = await storeFile("b.gcode");

    const res = await request.patch(`${baseRoute}/batch`).send({
      updates: [
        { fileStorageId: a, path: "Navidad" },
        { fileStorageId: b, path: "Navidad" },
      ],
    });

    expectOkResponse(res);
    expect(res.body.successCount).toBe(2);
    expect(await pathOf(a)).toBe("Navidad");
    expect(await pathOf(b)).toBe("Navidad");
  });

  it("moves a file back to the root with an empty path", async () => {
    const id = await storeFile("root.gcode", "Llaveros");

    const res = await request.patch(`${baseRoute}/${id}`).send({ path: "" });

    expectOkResponse(res);
    expect(await pathOf(id)).toBeUndefined();
  });

  it("keeps the folder when the file is re-analyzed", async () => {
    const id = await storeFile("analyzed.gcode", "Figuras/Anime");

    await fileStorageService.saveMetadata(id, { fileName: "analyzed.gcode", filamentType: "PLA" }, "hash2");

    const metadata = await fileStorageService.loadMetadata(id);
    expect(metadata._path).toBe("Figuras/Anime");
    expect(metadata.filamentType).toBe("PLA");
  });

  it("accepts accents and ñ in folder names", async () => {
    const res = await request.post(virtualDirRoute).send({ path: "Año Nuevo/Corazón" });
    expectOkResponse(res);

    const id = await storeFile("corazon.gcode");
    const move = await request.patch(`${baseRoute}/${id}`).send({ path: "Año Nuevo/Corazón" });
    expectOkResponse(move);
    expect(await pathOf(id)).toBe("Año Nuevo/Corazón");
  });

  it("rejects invalid folder paths", async () => {
    for (const path of ["../fuera", "/absoluta", "con//vacio", "termina/"]) {
      const res = await request.post(virtualDirRoute).send({ path });
      expect(res.statusCode).toBe(400);
    }
  });

  it("refuses to delete a folder that still has files, and deletes it with its sub-folders when empty", async () => {
    const created = await request.post(virtualDirRoute).send({ path: "Bases/Grandes" });
    const basesMarkerId = created.body.createdMarkers[0].markerId;
    const id = await storeFile("base.gcode", "Bases/Grandes");

    const refused = await request.delete(`${virtualDirRoute}/${basesMarkerId}`);
    expect(refused.statusCode).toBe(409);

    await fileStorageService.updateFileMetadata(id, { path: "" });
    const deleted = await request.delete(`${virtualDirRoute}/${basesMarkerId}`);
    expectOkResponse(deleted);

    const list = await request.get(virtualDirRoute);
    const paths = list.body.directories.map((d: any) => d.path);
    expect(paths).not.toContain("Bases");
    expect(paths).not.toContain("Bases/Grandes");
  });

  it("renames a folder with its sub-folders and files", async () => {
    await request.post(virtualDirRoute).send({ path: "Enamorados/Llaveros" });
    const inside = await storeFile("corazon-llavero.gcode", "Enamorados/Llaveros");
    const direct = await storeFile("rosa.gcode", "Enamorados");
    const similar = await storeFile("otro.gcode", "EnamoradosViejo");

    const res = await request.post(`${virtualDirRoute}/rename`).send({ from: "Enamorados", to: "San Valentín" });

    expectOkResponse(res);
    expect(res.body.movedFiles).toBe(2);
    expect(await pathOf(inside)).toBe("San Valentín/Llaveros");
    expect(await pathOf(direct)).toBe("San Valentín");
    expect(await pathOf(similar)).toBe("EnamoradosViejo");

    const list = await request.get(virtualDirRoute);
    const paths = list.body.directories.map((d: any) => d.path);
    expect(paths).toEqual(expect.arrayContaining(["San Valentín", "San Valentín/Llaveros"]));
    expect(paths).not.toContain("Enamorados");
  });

  it("refuses to rename into itself or onto an existing folder", async () => {
    await request.post(virtualDirRoute).send({ path: "Uno" });
    await request.post(virtualDirRoute).send({ path: "Dos" });

    expect((await request.post(`${virtualDirRoute}/rename`).send({ from: "Uno", to: "Uno/Sub" })).statusCode).toBe(400);
    expect((await request.post(`${virtualDirRoute}/rename`).send({ from: "Uno", to: "Dos" })).statusCode).toBe(409);
    expect((await request.post(`${virtualDirRoute}/rename`).send({ from: "NoExiste", to: "Tres" })).statusCode).toBe(
      404,
    );
  });
});
