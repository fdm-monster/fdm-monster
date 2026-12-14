import { WebSocketServer } from "ws";
import { AddressInfo } from "node:net";
import { MoonrakerClient } from "@/services/moonraker/moonraker.client";

describe("MoonrakerClient.callWebsocketRpc", () => {
  let server: WebSocketServer;
  let url: string;
  let received: any[];
  let headers: Record<string, any>[];
  let reply: (request: any) => any;

  beforeEach(async () => {
    received = [];
    headers = [];
    server = new WebSocketServer({ port: 0, path: "/websocket" });
    server.on("connection", (socket, request) => {
      headers.push(request.headers);
      socket.on("message", (data) => {
        const request = JSON.parse(data.toString());
        received.push(request);
        // Unrelated notifications must be ignored
        socket.send(JSON.stringify({ jsonrpc: "2.0", method: "notify_status_update", params: [] }));
        const response = reply(request);
        if (response) socket.send(JSON.stringify(response));
      });
    });
    await new Promise((resolve) => server.on("listening", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const call = (method: string, params: any, timeoutMs?: number, apiKey?: string) =>
    MoonrakerClient.prototype.callWebsocketRpc.call({}, { printerURL: url, apiKey } as any, method, params, timeoutMs);

  it("sends the request and resolves with its result", async () => {
    reply = (request) => ({ jsonrpc: "2.0", id: request.id, result: { state: "success", message: "Print started" } });

    const result = await call("server.files.start_local_print", { path: "a.gcode" }, undefined, "secret");

    expect(result).toEqual({ state: "success", message: "Print started" });
    expect(received[0]).toMatchObject({
      jsonrpc: "2.0",
      method: "server.files.start_local_print",
      params: { path: "a.gcode" },
    });
    expect(headers[0]["x-api-key"]).toBe("secret");
  });

  it("rejects with the JSON-RPC error", async () => {
    reply = (request) => ({ jsonrpc: "2.0", id: request.id, error: { code: 400, message: "File not found" } });
    await expect(call("server.files.start_local_print", {})).rejects.toThrow("File not found");
  });

  it("times out without a response", async () => {
    reply = () => null;
    await expect(call("server.files.start_local_print", {}, 200)).rejects.toThrow("Timeout");
  });
});
