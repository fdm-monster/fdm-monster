import { connect, type NatsConnection, type Subscription } from "@nats-io/transport-node";
import EventEmitter2 from "eventemitter2";
import type { ILoggerFactory } from "@/handlers/logger-factory";
import type { LoggerService } from "@/handlers/logger";
import { Go3DType, type FdmCurrentMessageDto } from "@/services/printer-api.interface";
import type { IWebsocketAdapter } from "@/services/websocket-adapter.interface";
import type { ISocketLogin } from "@/shared/dtos/socket-login.dto";
import type { LoginDto } from "@/services/interfaces/login.dto";
import { API_STATE, type ApiState } from "@/shared/dtos/api-state.type";
import { SOCKET_STATE, type SocketState } from "@/shared/dtos/socket-state.type";
import { go3dEvent, WsMessage } from "@/constants/event.constants";
import type { SettingsStore } from "@/state/settings.store";

interface Go3DStatus {
  status?: string;
  activePrintFile?: string | null;
  progress?: number;
  nozzleTemperature?: number;
  bedTemperature?: number;
  targetNozzleTemperature?: number;
  targetBedTemperature?: number;
}

export class Go3DNatsAdapter implements IWebsocketAdapter {
  public readonly printerType = Go3DType;
  public printerId?: number;
  public socketState: SocketState = SOCKET_STATE.unopened;
  public apiState: ApiState = API_STATE.unset;
  public login: LoginDto;
  public lastMessageReceivedTimestamp: number | null = null;

  private connection: NatsConnection | null = null;
  private statusSubscription: Subscription | null = null;
  private eventsAllowed = true;
  private connectAttempt: Promise<void> | null = null;
  private readonly logger: LoggerService;

  constructor(
    loggerFactory: ILoggerFactory,
    private readonly eventEmitter2: EventEmitter2,
    private readonly settingsStore: SettingsStore,
  ) {
    this.logger = loggerFactory(Go3DNatsAdapter.name);
  }

  registerCredentials(socketLogin: ISocketLogin): void {
    this.printerId = socketLogin.printerId;
    this.login = socketLogin.loginDto;
  }

  needsReopen(): boolean {
    return (
      this.apiState === API_STATE.responding &&
      (this.socketState === SOCKET_STATE.closed || this.socketState === SOCKET_STATE.error)
    );
  }

  needsSetup(): boolean {
    return this.socketState === SOCKET_STATE.unopened;
  }

  needsReauth(): boolean {
    return false;
  }

  isClosedOrAborted(): boolean {
    return this.socketState === SOCKET_STATE.closed || this.socketState === SOCKET_STATE.aborted;
  }

  async reauthSession(): Promise<void> {
    return;
  }

  setupSocketSession(): Promise<void> {
    this.updateSocketState(SOCKET_STATE.opening);
    return Promise.resolve();
  }

  open(): void {
    if (!this.printerId || !this.login) {
      this.updateSocketState(SOCKET_STATE.aborted);
      this.updateApiState(API_STATE.noResponse);
      return;
    }

    if (this.connection) {
      this.updateSocketState(SOCKET_STATE.opened);
      this.updateApiState(API_STATE.responding);
      return;
    }

    this.connectAttempt ??= this.connectToNats();
  }

  close(): void {
    this.statusSubscription?.unsubscribe();
    this.statusSubscription = null;
    const connection = this.connection;
    this.connection = null;
    this.connectAttempt = null;
    this.updateSocketState(SOCKET_STATE.closed);
    if (connection) {
      connection.close().catch((error) => {
        this.logger.warn("Failed to close Go3D NATS connection", error);
      });
    }
  }

  resetSocketState(): void {
    if (this.connection) {
      this.connection.close().catch(() => {});
      this.connection = null;
    }
    this.statusSubscription?.unsubscribe();
    this.statusSubscription = null;
    this.connectAttempt = null;
    this.socketState = SOCKET_STATE.unopened;
    this.apiState = API_STATE.unset;
  }

  allowEmittingEvents(): void {
    this.eventsAllowed = true;
  }

  disallowEmittingEvents(): void {
    this.eventsAllowed = false;
  }

  private async connectToNats(): Promise<void> {
    const server = this.getNatsUrl();
    if (!server) {
      this.updateSocketState(SOCKET_STATE.error);
      this.updateApiState(API_STATE.noResponse);
      throw new Error("Go3D NATS URL could not be determined");
    }

    try {
      this.updateSocketState(SOCKET_STATE.opening);
      this.connection = await connect({
        servers: server,
        name: `fdm-monster-go3d-${this.printerId}`,
        timeout: this.settingsStore.getTimeoutSettings().apiTimeout,
        maxReconnectAttempts: -1,
        ...(this.login.apiKey ? { token: this.login.apiKey } : {}),
      });

      this.updateSocketState(SOCKET_STATE.authenticated);
      this.updateApiState(API_STATE.responding);
      this.statusSubscription = this.connection.subscribe("printer.status");
      void this.consumeStatusMessages();

      this.connection.closed().then((error) => {
        if (error) {
          this.logger.warn("Go3D NATS connection closed", error);
        }
        if (this.eventsAllowed) {
          this.updateSocketState(SOCKET_STATE.closed);
          this.updateApiState(API_STATE.noResponse);
        }
      });
    } catch (error) {
      this.connection = null;
      this.updateSocketState(SOCKET_STATE.error);
      this.updateApiState(API_STATE.noResponse);
      this.logger.error("Failed to connect to Go3D NATS", error);
    } finally {
      this.connectAttempt = null;
    }
  }

  private getNatsUrl(): string | null {
    if (process.env.GO3D_NATS_URL) {
      return process.env.GO3D_NATS_URL;
    }
    if (this.login.password?.startsWith("nats://") || this.login.password?.startsWith("tls://")) {
      return this.login.password;
    }
    try {
      const url = new URL(this.login.printerURL);
      return `nats://${url.hostname}:4222`;
    } catch {
      return null;
    }
  }

  private async consumeStatusMessages(): Promise<void> {
    if (!this.statusSubscription) {
      return;
    }

    for await (const message of this.statusSubscription) {
      this.lastMessageReceivedTimestamp = Date.now();
      try {
        const payload = JSON.parse(new TextDecoder().decode(message.data)) as Go3DStatus;
        await this.emitStatus(payload);
      } catch (error) {
        this.logger.warn("Failed to decode Go3D NATS status", error);
      }
    }
  }

  private async emitStatus(status: Go3DStatus): Promise<void> {
    const statusText = status.status ?? "operational";
    const progress = status.progress ?? 0;
    const printing = statusText === "printing";
    const paused = statusText === "paused";
    const error = statusText === "error";
    const finished = statusText === "completed";
    const filename = status.activePrintFile ?? "";

    const currentMessage: FdmCurrentMessageDto = {
      progress: {
        printTime: null,
        completion: progress,
      },
      state: {
        text: statusText,
        error: error ? "Printer reported an error" : "",
        flags: {
          connected: true,
          operational: statusText === "operational" || printing || paused,
          printing,
          paused,
          error,
          finished,
        },
      },
      job: {
        file: {
          name: filename,
          path: filename,
        },
      },
    };

    this.updateSocketState(SOCKET_STATE.authenticated);
    this.updateApiState(API_STATE.responding);

    await this.emitEvent("current", {
      ...currentMessage,
      go3d: {
        nozzleTemperature: status.nozzleTemperature,
        bedTemperature: status.bedTemperature,
        targetNozzleTemperature: status.targetNozzleTemperature,
        targetBedTemperature: status.targetBedTemperature,
      },
    });
  }

  private async emitEvent(event: string, payload?: unknown): Promise<void> {
    if (!this.eventsAllowed) {
      return;
    }
    await this.eventEmitter2.emitAsync(go3dEvent(event), {
      event,
      payload,
      printerId: this.printerId,
      printerType: Go3DType,
    });
  }

  private emitEventSync(event: string, payload: unknown): void {
    if (!this.eventsAllowed) {
      return;
    }
    this.eventEmitter2.emit(go3dEvent(event), {
      event,
      payload,
      printerId: this.printerId,
      printerType: Go3DType,
    });
  }

  private updateSocketState(state: SocketState): void {
    this.socketState = state;
    this.emitEventSync(WsMessage.WS_STATE_UPDATED, state);
  }

  private updateApiState(state: ApiState): void {
    this.apiState = state;
    this.emitEventSync(WsMessage.API_STATE_UPDATED, state);
  }
}
