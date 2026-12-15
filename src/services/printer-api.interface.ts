import { AxiosPromise } from "axios";
import type { LoginDto } from "@/services/interfaces/login.dto";
import type { ServerConfigDto } from "@/services/moonraker/dto/server/server-config.dto";
import type { SettingsDto } from "@/services/octoprint/dto/settings/settings.dto";
import { ConnectionState } from "@/services/octoprint/dto/connection/connection-state.type";
import { Flags } from "@/services/moonraker/dto/octoprint-compat/api-printer.dto";
import { z } from "zod";
import { Readable } from "node:stream";

export const uploadFileInputSchema = z.object({
  stream: z.custom<Readable>((val) => {
    return val && typeof val === "object" && "pipe" in val && typeof val.pipe === "function";
  }, "Must be a readable stream"),
  fileName: z.string().min(1),
  contentLength: z.number().int().positive(),
  startPrint: z.boolean(),
  uploadToken: z.string().optional(),
});

export type UploadFileInput = z.infer<typeof uploadFileInputSchema>;

export const OctoprintType = 0;
export const MoonrakerType = 1;
export const PrusaLinkType = 2;
export const BambuType = 3;
export const Go3DType = 4;

export enum PrinterTypesEnum {
  Octoprint = 0,
  Moonraker = 1,
  PrusaLink = 2,
  Bambu = 3,
  Go3D = 4,
}

export type PrinterType =
  | typeof OctoprintType
  | typeof MoonrakerType
  | typeof PrusaLinkType
  | typeof BambuType
  | typeof Go3DType;

export interface FdmCurrentMessageDto {
  progress: {
    printTime: number | null;
    completion: number | null;
  };
  state: {
    text: string;
    error: string;
    flags: Flags;
  };
  job: {
    file: {
      name: string;
      path: string;
    };
  };
}

export interface StatusFlags {
  connected: boolean;
  operational: boolean;
  printing: boolean;
  paused: boolean;
  error: boolean;
  finished: boolean;
}

export interface FileDto {
  path: string;
  size: number | null;
  date: number | null;
  dir: boolean;
}

export interface FilesDto {
  dirs: FileDto[];
  files: FileDto[];
}

export enum ReprintState {
  PrinterNotAvailable = 0,
  NoLastPrint = 1,
  LastPrintReady = 2,
}

export interface PartialReprintFileDto {
  file?: FileDto;
  reprintState: ReprintState;
  connectionState: ConnectionState | null;
}

export interface ReprintFileDto extends PartialReprintFileDto {
  printerId: number;
}

export interface IPrinterApi {
  get type(): PrinterType;

  set login(login: LoginDto);

  getVersion(): Promise<string>;

  validateConnection(): Promise<void>;

  connect(): Promise<void>;

  disconnect(): Promise<void>;

  restartServer(): Promise<void>;

  restartHost(): Promise<void>;

  restartPrinterFirmware(): Promise<void>;

  startPrint(path: string): Promise<void>;

  pausePrint(): Promise<void>;

  resumePrint(): Promise<void>;

  cancelPrint(): Promise<void>;

  quickStop(): Promise<void>;

  sendGcode(script: string): Promise<void>;

  movePrintHead(amounts: { x?: number; y?: number; z?: number; speed?: number }): Promise<void>;

  homeAxes(axes: { x?: boolean; y?: boolean; z?: boolean }): Promise<void>;

  getFile(path: string): Promise<FileDto>;

  getFiles(recursive?: boolean, startDir?: string): Promise<FilesDto>;

  downloadFile(path: string): AxiosPromise<NodeJS.ReadableStream>;

  getFileChunk(path: string, startBytes: number, endBytes: number): AxiosPromise<string>;

  uploadFile(input: UploadFileInput): Promise<void>;

  deleteFile(path: string): Promise<void>;

  deleteFolder(path: string): Promise<void>;

  getSettings(): Promise<ServerConfigDto | SettingsDto>;

  getReprintState(): Promise<PartialReprintFileDto>;
}
