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
            go3DClient: Go3DClient,
        printerLogin: LoginDto,
        printerSocketStore: PrinterSocketStore,
        loggerFactory: ILoggerFactory,
    ) {
        this.logger = loggerFactory(Go3DApi.name);
        this.client = go3DClient;
        this.printerLogin = printerLogin;
        this.printerSocketStore = printerSocketStore;
        this.logger.debug("Constructed Go3D API client", this.logMeta());
    }

    get type(): PrinterType {
        return Go3DType;
    }
    set login(login: LoginDto) {
        this.printerLogin = login;
    }
    async getVersion(): Promise<string> {
        const response = await this.client.getHealth(this.printerLogin);
        return response.version ?? "1.0";
    }
    async validateConnection(): Promise<void> {
        this.logger.debug("Validating Go3D connection", this.logMeta());
        await this.client.getHealth(this.printerLogin);
    }
    async connect(): Promise<void> {
        await this.validateConnection();
    }
    disconnect(): Promise<void> {
        return Promise.resolve();
    }
    restartServer(): Promise<void> {
        return Promise.reject(new Error("Method not supported"));
    }
    restartHost(): Promise<void> {
        return Promise.reject(new Error("Method not supported"));
    }
    restartPrinterFirmware(): Promise<void> {
        return Promise.reject(new Error("Method not supported"));
    }
    async startPrint(_path: string): Promise<void> {
        // Go3D starts printing in the upload command. Reject direct restarts.
        return Promise.reject(new Error("Start print is only supported through file upload"));
    }
    async pausePrint(): Promise<void> {
        await this.client.postPrintControl(this.printerLogin, "pause");
    }
    async resumePrint(): Promise<void> {
        await this.client.postPrintControl(this.printerLogin, "resume");
    }
    async cancelPrint(): Promise<void> {
        await this.client.postPrintControl(this.printerLogin, "cancel");
    }
    quickStop(): Promise<void> {
        return this.cancelPrint();
    }
    sendGcode(_script: string): Promise<void> {
        return Promise.reject(new Error("Method not supported"));
    }
    movePrintHead(_amounts: { x?: number; y?: number; z?: number; speed?: number; }): Promise<void> {
        return Promise.reject(new Error("Method not supported"));
    }
    homeAxes(_axes: { x?: boolean; y?: boolean; z?: boolean; }): Promise<void> {
        return Promise.reject(new Error("Method not supported"));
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
    async uploadFile(input: UploadFileInput): Promise<void> {
        await this.client.uploadFileAsMultiPart(
            this.printerLogin,
            input.stream,
            input.fileName,
            input.contentLength,
            input.uploadToken,
        );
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