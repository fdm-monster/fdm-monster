import { asValue } from "awilix";
import { DITokens } from "@/container.tokens";
import type { NextFunction, Request, Response } from "express";
import { PrinterCache } from "@/state/printer.cache";
import { OctoprintApi } from "@/services/octoprint.api";
import { MoonrakerType, OctoprintType, PrusaLinkType, BambuType, Go3DType } from "@/services/printer-api.interface";
import { Go3DApi } from "@/services/go-3d.api";
import { MoonrakerApi } from "@/services/moonraker.api";
import { SettingsStore } from "@/state/settings.store";
import { PrusaLinkApi } from "@/services/prusa-link/prusa-link.api";
import { BambuApi } from "@/services/bambu.api";

export const printerIdToken = "currentPrinterId";
export const printerApiToken = "printerApi";
export const currentPrinterToken = "currentPrinter";
export const printerLoginToken = "printerLogin";

export const printerResolveMiddleware = (key = "id") => {
  return (req: Request, res: Response, next: NextFunction) => {
    const printerCache = req.container.resolve<PrinterCache>(DITokens.printerCache);
    const settingsService = req.container.resolve<any>(DITokens.settingsStore) as SettingsStore;
    const moonrakerEnabled = settingsService.getServerSettings().experimentalMoonrakerSupport;
    const prusaLinkEnabled = settingsService.getServerSettings().experimentalPrusaLinkSupport;
    const bambuEnabled = settingsService.getServerSettings().experimentalBambuSupport;

    let scopedPrinter = undefined;
    let loginDto = undefined;

    const printerIdParam = req.params[key] as string;
    if (printerIdParam) {
      const printerId = Number.parseInt(printerIdParam, 10);
      scopedPrinter = printerCache.getCachedPrinterOrThrow(printerId);
      loginDto = printerCache.getLoginDto(printerId);

      req.container.register({
        [currentPrinterToken]: asValue(scopedPrinter),
        [printerLoginToken]: asValue(loginDto),
        [printerIdToken]: asValue(printerId),
      });

      switch (scopedPrinter.printerType) {
        case OctoprintType: {
          const octoprintApiInstance = req.container.resolve<OctoprintApi>(DITokens.octoprintApi);
          req.container.register({
            [printerApiToken]: asValue(octoprintApiInstance),
          });
          break;
        }
        case MoonrakerType: {
          const moonrakerInstance = req.container.resolve<MoonrakerApi>(DITokens.moonrakerApi);
          req.container.register({
            [printerApiToken]: moonrakerEnabled ? asValue(moonrakerInstance) : asValue(undefined),
          });
          break;
        }
        case PrusaLinkType: {
          const prusaLinkInstance = req.container.resolve<PrusaLinkApi>(DITokens.prusaLinkApi);
          req.container.register({
            [printerApiToken]: prusaLinkEnabled ? asValue(prusaLinkInstance) : asValue(undefined),
          });
          break;
        }
        case BambuType: {
          const bambuInstance = req.container.resolve<BambuApi>(DITokens.bambuApi);
          // Set printer ID so BambuApi can access the MQTT adapter from PrinterSocketStore
          bambuInstance.setPrinterId(printerId);
          req.container.register({
            [printerApiToken]: bambuEnabled ? asValue(bambuInstance) : asValue(undefined),
          });
          break;
        }
        case Go3DType: {
          const go3dInstance = req.container.resolve<Go3DApi>(DITokens.go3DApi);
          go3dInstance.setPrinterId(printerId);
          req.container.register({
            [printerApiToken]: asValue(go3dInstance),
          });
          break;
        }
      }
    } else {
      req.container.register({
        [currentPrinterToken]: asValue(undefined),
        [printerLoginToken]: asValue(undefined),
        [printerIdToken]: asValue(undefined),
        [printerApiToken]: asValue(undefined),
      });
    }

    next();
  };
};
