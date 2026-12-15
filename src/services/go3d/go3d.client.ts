import FormData from "form-data";
import { Readable } from "node:stream";
import { uploadDoneEvent, uploadFailedEvent, uploadProgressEvent } from "@/constants/event.constants";
import { AxiosError } from "axios";
import { LoggerService } from "@/handlers/logger";
import { ILoggerFactory } from "@/handlers/logger-factory";
import { HttpClientFactory } from "@/services/core/http-client.factory";
import { ExternalServiceError } from "@/exceptions/runtime.exceptions";
import EventEmitter2 from "eventemitter2";
import { SettingsStore } from "@/state/settings.store";
import { OctoprintHttpClientBuilder } from "../octoprint/utils/octoprint-http-client.builder";
import { LoginDto } from "../interfaces/login.dto";

export class Go3DClient {
  protected logger: LoggerService;

  constructor(
    loggerFactory: ILoggerFactory,
    private readonly httpClientFactory: HttpClientFactory,
    private readonly eventEmitter2: EventEmitter2,
    private readonly settingsStore: SettingsStore,
  ) {
    this.logger = loggerFactory(Go3DClient.name);
  }

  async getHealth(login: LoginDto): Promise<{ status?: string; version?: string }> {
    const response = await this.createAnonymousClient(login.printerURL).get("api/health", {
      headers: login.apiKey ? { "X-Api-Key": login.apiKey } : undefined,
    });
    return response.data ?? {};
  }

  async postPrintControl(login: LoginDto, action: "pause" | "resume" | "cancel"): Promise<void> {
    await this.createAnonymousClient(login.printerURL, (builder) => {
      if (login.apiKey) {
        builder.withHeaders({ "X-Api-Key": login.apiKey });
      }
    }).post(`api/print-control/${action}`);
  }

  async uploadFileAsMultiPart(
    login: LoginDto,
    stream: Readable,
    fileName: string,
    contentLength: number,
    progressToken?: string,
  ) {
    const urlPath = "api/print-file/upload";

    const formData = new FormData();

    formData.append("file", stream, {
      filename: fileName,
      knownLength: contentLength,
    });

    // Calculate the header that axios uses to determine progress
    const result: number = await new Promise<number>((resolve, reject) => {
      return formData.getLength((err, length) => {
        if (err) reject(new Error("Could not retrieve formData length"));
        resolve(length);
      });
    });

    try {
      const response = await this.createAnonymousClient(login.printerURL, (builder) =>
        builder
          .withMultiPartFormData()
          .withTimeout(this.settingsStore.getTimeoutSettings().apiUploadTimeout)
          .withHeaders({
            ...formData.getHeaders(),
            "Content-Length": result.toString(),
            ...(login.apiKey ? { "X-Api-Key": login.apiKey } : {}),
          })
          .withOnUploadProgress((p) => {
            if (progressToken) {
              this.eventEmitter2.emit(`${uploadProgressEvent(progressToken)}`, progressToken, p);
            }
          }),
      ).post(urlPath, formData);

      if (progressToken) {
        this.eventEmitter2.emit(`${uploadDoneEvent(progressToken)}`, progressToken);
      }

      return response.data;
    } catch (e: any) {
      if (progressToken) {
        this.eventEmitter2.emit(`${uploadFailedEvent(progressToken)}`, progressToken, (e as AxiosError)?.message);
      }
      let data;
      try {
        data = JSON.parse(e.response?.body);
      } catch {
        data = e.response?.body;
      }
      throw new ExternalServiceError(
        {
          error: e.message,
          statusCode: e.response?.statusCode,
          data,
          success: false,
          stack: e.stack,
        },
        "Go3D",
      );
    }
  }

  private createAnonymousClient(baseAddress: string, buildFluentOptions?: (base: OctoprintHttpClientBuilder) => void) {
    const builder = new OctoprintHttpClientBuilder();

    return this.httpClientFactory.createClientWithBaseUrl(builder, baseAddress, (b) => {
      if (buildFluentOptions) {
        buildFluentOptions(b);
      }
    });
  }
}
