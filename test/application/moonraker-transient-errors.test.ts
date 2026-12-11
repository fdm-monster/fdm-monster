import { AxiosError } from "axios";
import {
  MAX_QUERY_FAILURES_BEFORE_NO_RESPONSE,
  MoonrakerWebsocketAdapter,
} from "@/services/moonraker/moonraker-websocket.adapter";
import { API_STATE } from "@/shared/dtos/api-state.type";

describe("MoonrakerWebsocketAdapter transient query errors", () => {
  const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const moonrakerClient = { getPrinterObjectsQuery: vi.fn() };
  const eventEmitter2 = { emit: vi.fn() };
  const configService = { get: vi.fn().mockReturnValue("false") };

  const createAdapter = () => {
    const adapter = new MoonrakerWebsocketAdapter(
      (() => logger) as any,
      moonrakerClient as any,
      eventEmitter2 as any,
      configService as any,
      "test",
    );
    adapter.printerId = 1;
    adapter.apiState = API_STATE.responding;
    vi.spyOn(adapter as any, "emitCurrentEvent").mockResolvedValue(undefined);
    return adapter;
  };
  const update = (adapter: MoonrakerWebsocketAdapter) => (adapter as any).updateCurrentStateSafely();
  const timeout = () => Object.assign(new AxiosError("timeout of 10000ms exceeded"), { isAxiosError: true });

  beforeEach(() => vi.clearAllMocks());

  it("keeps responding until several queries in a row fail", async () => {
    const adapter = createAdapter();
    moonrakerClient.getPrinterObjectsQuery.mockRejectedValue(timeout());

    for (let i = 1; i < MAX_QUERY_FAILURES_BEFORE_NO_RESPONSE; i++) {
      await update(adapter);
      expect(adapter.apiState).toBe(API_STATE.responding);
    }

    await update(adapter);
    expect(adapter.apiState).toBe(API_STATE.noResponse);
  });

  it("resets the failure count after a successful query", async () => {
    const adapter = createAdapter();
    moonrakerClient.getPrinterObjectsQuery.mockRejectedValue(timeout());
    for (let i = 1; i < MAX_QUERY_FAILURES_BEFORE_NO_RESPONSE; i++) {
      await update(adapter);
    }

    moonrakerClient.getPrinterObjectsQuery.mockResolvedValueOnce({ data: { result: { eventtime: 1, status: null } } });
    await update(adapter);
    expect(adapter.consecutiveQueryFailures).toBe(0);

    await update(adapter);
    expect(adapter.apiState).toBe(API_STATE.responding);
  });
});
