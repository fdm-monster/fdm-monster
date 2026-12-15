import { AxiosPromise } from "axios";
import { LoginDto } from "./interfaces/login.dto";
import { ServerConfigDto } from "./moonraker/dto/server/server-config.dto";
import { SettingsDto } from "./octoprint/dto/settings/settings.dto";
import { FileDto, FilesDto, Go3DType, IPrinterApi, PartialReprintFileDto, PrinterType, UploadFileInput } from "./printer-api.interface";
import { Go3DClient } from "./go3d/go3d.client";
import { PrinterSocketStore } from "@/state/printer-socket.store";
import { ILoggerFactory } from "@/handlers/logger-factory";
import { LoggerService } from "@/handlers/logger";

const defaultLog = { adapter: "go-3d" };

export class Go3DApi implements IPrinterApi {
    logger: LoggerService;
    client: Go3DClient;
    printerLogin: LoginDto;
    private readonly printerSocketStore: PrinterSocketStore;
    private printerId?: number;

    constructor(
        bambuClient: Go3DClient,
        printerLogin: LoginDto,
        printerSocketStore: PrinterSocketStore,
        loggerFactory: ILoggerFactory,
    ) {
        this.logger = loggerFactory(Go3DApi.name);
        this.client = bambuClient;
        this.printerLogin = printerLogin;
        this.printerSocketStore = printerSocketStore;
        this.logger.debug("Constructed Bambu API client", this.logMeta());
    }

    get type(): PrinterType {
        return Go3DType;
    }
    set login(login: LoginDto) {
        this.printerLogin = login;
    }
    getVersion(): Promise<string> {
        // throw new Error("Method not implemented.");
        return Promise.resolve("1.0");
    }
    validateConnection(): Promise<void> {
        this.logger.debug("Validating Go3D connection", this.logMeta());

        return Promise.resolve();
    }
    connect(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    disconnect(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    restartServer(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    restartHost(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    restartPrinterFirmware(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    startPrint(path: string): Promise<void> {
        throw new Error("Method not implemented.");
    }
    pausePrint(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    resumePrint(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    cancelPrint(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    quickStop(): Promise<void> {
        throw new Error("Method not implemented.");
    }
    sendGcode(script: string): Promise<void> {
        throw new Error("Method not implemented.");
    }
    movePrintHead(amounts: { x?: number; y?: number; z?: number; speed?: number; }): Promise<void> {
        throw new Error("Method not implemented.");
    }
    homeAxes(axes: { x?: boolean; y?: boolean; z?: boolean; }): Promise<void> {
        throw new Error("Method not implemented.");
    }
    getFile(path: string): Promise<FileDto> {
        throw new Error("Method not implemented.");
    }
    getFiles(recursive?: boolean, startDir?: string): Promise<FilesDto> {
        throw new Error("Method not implemented.");
    }
    downloadFile(path: string): AxiosPromise<NodeJS.ReadableStream> {
        throw new Error("Method not implemented.");
    }
    getFileChunk(path: string, startBytes: number, endBytes: number): AxiosPromise<string> {
        throw new Error("Method not implemented.");
    }
    uploadFile(input: UploadFileInput): Promise<void> {
        throw new Error("Method not implemented.");
    }
    deleteFile(path: string): Promise<void> {
        throw new Error("Method not implemented.");
    }
    deleteFolder(path: string): Promise<void> {
        throw new Error("Method not implemented.");
    }
    getSettings(): Promise<ServerConfigDto | SettingsDto> {
        throw new Error("Method not implemented.");
    }
    getReprintState(): Promise<PartialReprintFileDto> {
        throw new Error("Method not implemented.");
    }

    private logMeta() {
        return defaultLog;
    }

}