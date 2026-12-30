import { setupTestApp } from "../test-server";
import { createTestPrinter } from "./test-data/create-printer";
import { DITokens } from "@/container.tokens";
import { PrintJobService } from "@/services/orm/print-job.service";
import { FileAnalysisService } from "@/services/file-analysis.service";
import { FileStorageService } from "@/services/file-storage.service";
import type { PrintJobMetadata } from "@/entities/print-job.entity";
import { AppConstants } from "@/server.constants";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

describe("PrintJobController", () => {
  let testRequest: any;
  let printJobService: PrintJobService;
  let fileAnalysisService: FileAnalysisService;
  let fileStorageService: FileStorageService;
  const baseRoute = `${AppConstants.apiRoute}/print-jobs`;

  beforeAll(async () => {
    const { request, container } = await setupTestApp(false, undefined, true, false);
    testRequest = request;
    printJobService = container.resolve<PrintJobService>(DITokens.printJobService);
    fileAnalysisService = container.resolve<FileAnalysisService>(DITokens.fileAnalysisService);
    fileStorageService = container.resolve<FileStorageService>(DITokens.fileStorageService);
  });

  it("GET /print-jobs/search returns array", async () => {
    const res = await testRequest.get(`${baseRoute}/search`).set("Accept", "application/json");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it("GET /print-jobs/search-paged returns paged result", async () => {
    const res = await testRequest.get(`${baseRoute}/search-paged?page=1&pageSize=5`).set("Accept", "application/json");
    expect(res.status).toBe(200);
    expect(typeof res.body).toBe("object");
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(typeof res.body.count).toBe("number");
    expect(typeof res.body.pages).toBe("number");
  });

  it("marks re-analysis as failed when metadata persistence fails", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fdmm-reanalysis-metadata-"));
    const file = path.join(dir, "metadata-failure.gcode");
    const getFilePath = vi.spyOn(fileStorageService, "getFilePath").mockReturnValue(file);
    const analyzeFile = vi.spyOn(fileAnalysisService, "analyzeFile").mockResolvedValue({
      metadata: { fileName: "metadata-failure.gcode", fileFormat: "gcode" } as PrintJobMetadata,
      thumbnails: [],
    });
    const saveMetadata = vi
      .spyOn(fileStorageService, "saveMetadata")
      .mockRejectedValue(new Error("metadata write failed"));

    try {
      await writeFile(file, "G1 X1");
      const printer = await createTestPrinter(testRequest);
      const job = await printJobService.markStarted(printer.id, "metadata-failure.gcode");
      job.fileStorageId = "metadata-failure";
      await printJobService.printJobRepository.save(job);

      const response = await testRequest.post(`${baseRoute}/${job.id}/re-analyze`).set("Accept", "application/json");
      expect(response.status).toBe(500);
      const updatedJob = await printJobService.printJobRepository.findOne({ where: { id: job.id } });
      expect(updatedJob?.analysisState).toBe("FAILED");
      expect(updatedJob?.statusReason).toBe("Analysis failed: metadata write failed");
    } finally {
      getFilePath.mockRestore();
      analyzeFile.mockRestore();
      saveMetadata.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ["Analysis failed: older attempt", null],
    ["Thermal runaway", "Thermal runaway"],
  ])("handles status reason %s after a successful re-analysis", async (statusReason, expected) => {
    const printer = await createTestPrinter(testRequest);
    const job = await printJobService.markStarted(printer.id, "status-reason.gcode");
    job.statusReason = statusReason;
    await printJobService.printJobRepository.save(job);

    await printJobService.handleFileAnalyzed(job.id, {
      fileName: job.fileName,
      fileFormat: "gcode",
    } as PrintJobMetadata);

    const updatedJob = await printJobService.printJobRepository.findOneByOrFail({ id: job.id });
    expect(updatedJob.analysisState).toBe("ANALYZED");
    expect(updatedJob.statusReason).toBe(expected);
  });

  it("marks re-analysis as failed when an unsupported thumbnail is provided", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fdmm-reanalysis-"));
    const file = path.join(dir, "unsupported-version.bgcode");
    const getFilePath = vi.spyOn(fileStorageService, "getFilePath").mockReturnValue(file);

    try {
      // BGCode file header: magic, unsupported version 2, and no checksum.
      const fileHeader = Buffer.alloc(10);
      fileHeader.write("GCDE");
      fileHeader.writeUInt32LE(2, 4);

      await writeFile(file, fileHeader);

      const printer = await createTestPrinter(testRequest);
      const job = await printJobService.markStarted(printer.id, "unsupported-version.bgcode");
      job.fileStorageId = "unsupported-version";
      await printJobService.printJobRepository.save(job);

      const res = await testRequest.post(`${baseRoute}/${job.id}/re-analyze`).set("Accept", "application/json");

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: "Re-analysis failed",
        message: "Unsupported BGCode version: 2",
      });

      const updatedJob = await printJobService.printJobRepository.findOne({ where: { id: job.id } });
      expect(updatedJob?.analysisState).toBe("FAILED");
      expect(updatedJob?.statusReason).toBe("Analysis failed: Unsupported BGCode version: 2");
    } finally {
      getFilePath.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps a newer successful re-analysis when an older attempt fails", async () => {
    const printer = await createTestPrinter(testRequest);
    const job = await printJobService.markStarted(printer.id, "overlapping-analysis.gcode");
    job.fileStorageId = "overlapping-analysis";
    await printJobService.printJobRepository.save(job);

    const metadata = { fileName: job.fileName, fileFormat: "gcode" } as PrintJobMetadata;
    const firstStarted = Promise.withResolvers<void>();
    const firstAnalysis = Promise.withResolvers<void>();
    const analyzeFile = vi
      .spyOn(fileAnalysisService, "analyzeFile")
      .mockImplementationOnce(async () => {
        firstStarted.resolve();
        await firstAnalysis.promise;
        throw new Error("older analysis failed");
      })
      .mockResolvedValueOnce({ metadata, thumbnails: [] });
    const getFilePath = vi.spyOn(fileStorageService, "getFilePath").mockReturnValue("/fake/overlapping-analysis.gcode");
    const saveMetadata = vi.spyOn(fileStorageService, "saveMetadata").mockResolvedValue(undefined);

    try {
      const olderRequest = testRequest.post(`${baseRoute}/${job.id}/re-analyze`).set("Accept", "application/json");
      const olderResponse = olderRequest.then((response: { status: number }) => response);
      await firstStarted.promise;

      const newerResponse = await testRequest
        .post(`${baseRoute}/${job.id}/re-analyze`)
        .set("Accept", "application/json");
      expect(newerResponse.status).toBe(200);

      firstAnalysis.resolve();
      const olderResult = await olderResponse;
      expect(olderResult.status).toBe(500);

      const updatedJob = await printJobService.printJobRepository.findOne({ where: { id: job.id } });
      expect(updatedJob?.analysisState).toBe("ANALYZED");
    } finally {
      analyzeFile.mockRestore();
      getFilePath.mockRestore();
      saveMetadata.mockRestore();
    }
  });

  describe("GET /print-jobs/:id", () => {
    it("should get single job", async () => {
      const printer = await createTestPrinter(testRequest);
      const job = await printJobService.markStarted(printer.id, "test-get.gcode");

      const res = await testRequest.get(`${baseRoute}/${job!.id}`).set("Accept", "application/json");

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(job!.id);
      expect(res.body.fileName).toBe("test-get.gcode");
      expect(res.body.printerId).toBe(printer.id);
    });

    it("should return 404 for non-existent job", async () => {
      const res = await testRequest.get(`${baseRoute}/999999`).set("Accept", "application/json");

      expect(res.status).toBe(404);
      expect(res.body.error).toContain("not found");
    });
  });

  describe("Status setting endpoints", () => {
    describe("POST /print-jobs/:id/set-completed", () => {
      it("should mark UNKNOWN job as COMPLETED", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-set-completed.gcode");

        // Set to UNKNOWN first
        job!.status = "UNKNOWN";
        await printJobService.printJobRepository.save(job!);

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-completed`).set("Accept", "application/json");

        expect(res.status).toBe(200);
        expect(res.body.message).toBe("Job marked as completed");
        expect(res.body.previousStatus).toBe("UNKNOWN");
        expect(res.body.newStatus).toBe("COMPLETED");

        const updatedJob = await printJobService.printJobRepository.findOne({ where: { id: job!.id } });
        expect(updatedJob?.status).toBe("COMPLETED");
        expect(updatedJob?.endedAt).toBeTruthy();
        expect(updatedJob?.progress).toBe(100);
      });

      it("should reject marking QUEUED job as COMPLETED", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-printing-completed.gcode");

        job.status = "QUEUED";
        await printJobService.printJobRepository.save(job);

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-completed`).set("Accept", "application/json");

        expect(res.status).toBe(400);
        expect(res.body.error).toContain('Can only mark jobs which are not "PENDING" | "QUEUED" as completed');
      });
    });

    describe("POST /print-jobs/:id/set-failed", () => {
      it("should mark PRINTING job as FAILED", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-failed.gcode");

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-failed`).set("Accept", "application/json");

        expect(res.status).toBe(200);
        expect(res.body.message).toBe("Job marked as failed");
        expect(res.body.previousStatus).toBe("PRINTING");
        expect(res.body.newStatus).toBe("FAILED");

        // Verify job was updated
        const updatedJob = await printJobService.printJobRepository.findOne({ where: { id: job!.id } });
        expect(updatedJob?.status).toBe("FAILED");
        expect(updatedJob?.endedAt).toBeTruthy();
        expect(updatedJob?.statusReason).toBe("Manually marked as failed by user");
        expect(updatedJob?.statistics?.failureReason).toBe("Manually marked as failed by user");
      });

      it("should mark UNKNOWN job as FAILED", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-unknown-failed.gcode");

        // Set to UNKNOWN first
        job!.status = "UNKNOWN";
        await printJobService.printJobRepository.save(job!);

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-failed`).set("Accept", "application/json");

        expect(res.status).toBe(200);
        expect(res.body.previousStatus).toBe("UNKNOWN");
        expect(res.body.newStatus).toBe("FAILED");
      });

      it("should allow marking COMPLETED job as FAILED", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-completed.gcode");
        await printJobService.markFinished(printer.id, "test-completed.gcode");

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-failed`).set("Accept", "application/json");

        expect(res.status).toBe(200);
        expect(res.body.message).toBe("Job marked as failed");
        expect(res.body.previousStatus).toBe("COMPLETED");
        expect(res.body.newStatus).toBe("FAILED");
      });

      it("should return 404 for non-existent job", async () => {
        const res = await testRequest.post(`${baseRoute}/999999/set-failed`).set("Accept", "application/json");

        expect(res.status).toBe(404);
        expect(res.body.error).toContain("not found");
      });
    });

    describe("POST /print-jobs/:id/set-cancelled", () => {
      it("should mark PRINTING job as CANCELLED", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-cancelled.gcode");

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-cancelled`).set("Accept", "application/json");

        expect(res.status).toBe(200);
        expect(res.body.message).toBe("Job marked as cancelled");
        expect(res.body.previousStatus).toBe("PRINTING");
        expect(res.body.newStatus).toBe("CANCELLED");

        // Verify job was updated
        const updatedJob = await printJobService.printJobRepository.findOne({ where: { id: job!.id } });
        expect(updatedJob?.status).toBe("CANCELLED");
        expect(updatedJob?.endedAt).toBeTruthy();
        expect(updatedJob?.statusReason).toBe("Manually marked as cancelled by user");
      });

      it("should mark PAUSED job as CANCELLED", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-paused-cancelled.gcode");
        await printJobService.handlePrintPaused(printer.id);

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-cancelled`).set("Accept", "application/json");

        expect(res.status).toBe(200);
        expect(res.body.previousStatus).toBe("PAUSED");
        expect(res.body.newStatus).toBe("CANCELLED");
      });

      it("should calculate actual print time for cancelled job", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-time-cancelled.gcode");

        // Wait a bit to have actual print time
        await new Promise((resolve) => setTimeout(resolve, 100));

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-cancelled`).set("Accept", "application/json");

        expect(res.status).toBe(200);

        const updatedJob = await printJobService.printJobRepository.findOne({ where: { id: job!.id } });
        expect(updatedJob?.statistics?.actualPrintTimeSeconds).toBeGreaterThan(0);
      });

      it("should reject marking COMPLETED job as CANCELLED", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-completed-cancel.gcode");
        await printJobService.markFinished(printer.id, "test-completed-cancel.gcode");

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-cancelled`).set("Accept", "application/json");

        expect(res.status).toBe(400);
        expect(res.body.error).toContain("Can only mark UNKNOWN, PRINTING, or PAUSED jobs");
      });
    });

    describe("POST /print-jobs/:id/set-unknown", () => {
      it("should mark PRINTING job as UNKNOWN", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-unknown.gcode");

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-unknown`).set("Accept", "application/json");

        expect(res.status).toBe(200);
        expect(res.body.message).toBe("Job marked as unknown");
        expect(res.body.previousStatus).toBe("PRINTING");
        expect(res.body.newStatus).toBe("UNKNOWN");

        // Verify job was updated
        const updatedJob = await printJobService.printJobRepository.findOne({ where: { id: job!.id } });
        expect(updatedJob?.status).toBe("UNKNOWN");
        expect(updatedJob?.statusReason).toBe("Manually marked as unknown by user (state uncertain)");
        // UNKNOWN jobs should NOT have endedAt set (outcome is uncertain)
        expect(updatedJob?.endedAt).toBeFalsy();
      });

      it("should mark PAUSED job as UNKNOWN", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-paused-unknown.gcode");
        await printJobService.handlePrintPaused(printer.id);

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-unknown`).set("Accept", "application/json");

        expect(res.status).toBe(200);
        expect(res.body.previousStatus).toBe("PAUSED");
        expect(res.body.newStatus).toBe("UNKNOWN");
      });

      it("should reject marking COMPLETED job as UNKNOWN", async () => {
        const printer = await createTestPrinter(testRequest);
        const job = await printJobService.markStarted(printer.id, "test-completed-unknown.gcode");
        await printJobService.markFinished(printer.id, "test-completed-unknown.gcode");

        const res = await testRequest.post(`${baseRoute}/${job!.id}/set-unknown`).set("Accept", "application/json");

        expect(res.status).toBe(400);
        expect(res.body.error).toContain("Can only mark PRINTING or PAUSED jobs");
        expect(res.body.suggestion).toContain("uncertain state");
      });

      it("should reject marking PENDING job as UNKNOWN", async () => {
        const printer = await createTestPrinter(testRequest);

        // Create a PENDING job
        const job = await printJobService.createPendingJob(printer.id, "test-pending.gcode", {
          fileName: "test-pending.gcode",
          fileFormat: "gcode",
          gcodePrintTimeSeconds: null,
          nozzleDiameterMm: null,
          filamentDiameterMm: null,
          filamentDensityGramsCm3: null,
          filamentUsedMm: null,
          filamentUsedCm3: null,
          filamentUsedGrams: null,
          totalFilamentUsedGrams: null,
          layerHeight: null,
          firstLayerHeight: null,
          bedTemperature: null,
          nozzleTemperature: null,
          fillDensity: null,
          filamentType: null,
          printerModel: null,
          slicerVersion: null,
          maxLayerZ: null,
          totalLayers: null,
        });

        const res = await testRequest.post(`${baseRoute}/${job.id}/set-unknown`).set("Accept", "application/json");

        expect(res.status).toBe(400);
        expect(res.body.error).toContain("Can only mark PRINTING or PAUSED jobs");
      });

      it("should return 404 for non-existent job", async () => {
        const res = await testRequest.post(`${baseRoute}/999999/set-unknown`).set("Accept", "application/json");

        expect(res.status).toBe(404);
        expect(res.body.error).toContain("not found");
      });
    });
  });

  describe("DELETE /print-jobs/:id", () => {
    it("should delete job without file", async () => {
      const printer = await createTestPrinter(testRequest);
      const job = await printJobService.createPendingJob(printer.id, "test-delete.gcode", {
        fileName: "test-delete.gcode",
        fileFormat: "gcode",
        gcodePrintTimeSeconds: null,
        nozzleDiameterMm: null,
        filamentDiameterMm: null,
        filamentDensityGramsCm3: null,
        filamentUsedMm: null,
        filamentUsedCm3: null,
        filamentUsedGrams: null,
        totalFilamentUsedGrams: null,
        layerHeight: null,
        firstLayerHeight: null,
        bedTemperature: null,
        nozzleTemperature: null,
        fillDensity: null,
        filamentType: null,
        printerModel: null,
        slicerVersion: null,
        maxLayerZ: null,
        totalLayers: null,
      });

      const res = await testRequest.delete(`${baseRoute}/${job.id}`).set("Accept", "application/json");

      expect(res.status).toBe(200);
      expect(res.body.message).toContain("Job deleted");
      expect(res.body.jobId).toBe(job.id);

      // Verify job was deleted
      const deletedJob = await printJobService.printJobRepository.findOne({ where: { id: job.id } });
      expect(deletedJob).toBeNull();
    });

    it("should reject deleting active print job", async () => {
      const printer = await createTestPrinter(testRequest);
      const job = await printJobService.markStarted(printer.id, "test-active-delete.gcode");

      const res = await testRequest.delete(`${baseRoute}/${job!.id}`).set("Accept", "application/json");

      expect(res.status).toBe(400);
      expect(res.body.error).toContain("Cannot delete active print job");
    });
  });
});
