import { afterEach, describe, expect, it, vi } from "vitest";
import { MistyError } from "./errors.js";
import { memoryServer } from "./memory_server.fixture.js";
import { openRoomClient } from "./room_client.js";
import { CLOSE_CODES, type TransportConnection } from "./transport.js";
import { socketConstructor, webSocketTransport } from "./transport_websocket.js";
import type { WebSocketConstructor } from "./transport_websocket.js";

const settle = async () => {
  for (let round = 0; round < 4; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

interface FakeSocket {
  url: string;
  readyState: number;
  binaryType: string;
  sent: unknown[];
  closedWith: number | undefined;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason?: string }) => void) | null;
  onerror: (() => void) | null;
  send(data: unknown): void;
  close(code?: number): void;
  open(): void;
  receive(data: unknown): void;
  drop(code: number, reason?: string): void;
}

function socketKind(behave: { onSend?: (socket: FakeSocket, data: unknown) => void; fail?: Error } = {}) {
  const made: FakeSocket[] = [];
  class Socket implements FakeSocket {
    readyState = 0;
    binaryType = "blob";
    sent: unknown[] = [];
    closedWith: number | undefined;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: ((event: { code: number; reason?: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly url: string) {
      if (behave.fail) throw behave.fail;
      made.push(this);
    }
    send(data: unknown) {
      this.sent.push(data);
      behave.onSend?.(this, data);
    }
    close(code?: number) {
      this.closedWith = code;
      this.readyState = 3;
    }
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    receive(data: unknown) {
      this.onmessage?.({ data });
    }
    drop(code: number, reason?: string) {
      this.readyState = 3;
      this.onclose?.({ code, ...(reason === undefined ? {} : { reason }) });
    }
  }
  return { Socket: Socket as unknown as WebSocketConstructor, made };
}

const said = { type: "opened", room: "rm_deck", role: "view", options: { history: false, gc: true, file: "f1", project: "pr_1", sealed: true }, seats: 2, max_bytes: 9, identity: { kind: "integration", id: "int_1", name: "Bot" } };

function recorder() {
  const events: unknown[][] = [];
  return {
    events,
    sink: {
      opened: (value: unknown) => events.push(["opened", value]),
      binary: (frame: Uint8Array) => events.push(["binary", [...frame]]),
      text: (message: unknown) => events.push(["text", message]),
      closed: (code: number, reason: string) => events.push(["closed", code, reason]),
    },
  };
}

const request = { space: "space-1", key: "deck", options: { gc: false } };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("webSocketTransport", () => {
  it("opens the server's collab socket and sends the open message with the token", async () => {
    const { Socket, made } = socketKind();
    const token = vi.fn(async () => "tok_1");
    const { sink } = recorder();
    webSocketTransport({ url: "https://misty.example/v1/collab/", token, WebSocket: Socket }).open(request, sink);
    await settle();
    expect(token).toHaveBeenCalledWith(undefined);
    const socket = made[0];
    expect(socket.url).toBe("wss://misty.example/v1/collab");
    expect(socket.binaryType).toBe("arraybuffer");
    socket.open();
    expect(JSON.parse(socket.sent[0] as string)).toMatchObject({
      type: "open",
      v: 1,
      space: "space-1",
      key: "deck",
      options: { gc: false },
      token: "tok_1",
    });
  });

  it("asks for a fresh token and dials a moved address when told to", async () => {
    const { Socket, made } = socketKind();
    const token = vi.fn(async () => "tok_2");
    webSocketTransport({ url: "http://a.example", token, WebSocket: Socket }).open(
      { ...request, url: "http://b.example/v1", fresh: true },
      recorder().sink,
    );
    await settle();
    expect(token).toHaveBeenCalledWith({ fresh: true });
    expect(made[0].url).toBe("ws://b.example/v1/collab");
  });

  it("is admitted once, then passes frames and messages both ways", async () => {
    const { Socket, made } = socketKind();
    const { events, sink } = recorder();
    const link = webSocketTransport({ url: "https://s.example", token: async () => "t", WebSocket: Socket }).open(request, sink);
    await settle();
    const socket = made[0];
    socket.open();
    link.sendBinary(new Uint8Array([7]));
    socket.receive("not json");
    socket.receive(JSON.stringify({ type: "opened" }));
    socket.receive(JSON.stringify(said));
    socket.receive(JSON.stringify(said));
    socket.receive(new Uint8Array([1, 2, 3]).buffer);
    socket.receive(new Uint8Array([0, 4, 5, 0]).subarray(1, 3));
    socket.receive(42);
    link.sendBinary(new Uint8Array([8]));
    link.sendText({ type: "file_save" });
    expect(events).toEqual([
      ["opened", { ...said, role: "view", options: { file: "f1", project: "pr_1", sealed: true, gc: true }, identity: { kind: "integration", id: "int_1", name: "Bot" } }],
      ["text", said],
      ["binary", [1, 2, 3]],
      ["binary", [4, 5]],
    ]);
    expect(socket.sent.slice(1)).toEqual([new Uint8Array([8]), JSON.stringify({ type: "file_save" })]);
  });

  it("reports the socket's close code once, and a lost link when there is none", async () => {
    const { Socket, made } = socketKind();
    const { events, sink } = recorder();
    webSocketTransport({ url: "https://s.example", token: async () => "t", WebSocket: Socket }).open(request, sink);
    await settle();
    made[0].open();
    made[0].drop(4003, "forbidden");
    made[0].drop(1000);
    made[0].receive(JSON.stringify(said));
    expect(events).toEqual([["closed", 4003, "forbidden"]]);

    const second = socketKind();
    const other = recorder();
    webSocketTransport({ url: "https://s.example", token: async () => "t", WebSocket: second.Socket }).open(request, other.sink);
    await settle();
    second.made[0].drop(0);
    expect(other.events).toEqual([["closed", 1006, ""]]);
  });

  it("closes as unauthorized when the token is refused, and as a lost link otherwise", async () => {
    const { Socket, made } = socketKind();
    const refused = recorder();
    webSocketTransport({
      url: "https://s.example",
      token: async () => {
        throw new MistyError("permission_denied", "Signed out.");
      },
      WebSocket: Socket,
    }).open(request, refused.sink);
    const failed = recorder();
    webSocketTransport({
      url: "https://s.example",
      token: async () => {
        throw new Error("offline");
      },
      WebSocket: Socket,
    }).open(request, failed.sink);
    await settle();
    expect(made).toHaveLength(0);
    expect(refused.events).toEqual([["closed", 4001, "Signed out."]]);
    expect(failed.events).toEqual([["closed", 1006, "offline"]]);
  });

  it("says so when the runtime has no WebSocket or the socket can't be made", async () => {
    vi.stubGlobal("WebSocket", undefined);
    expect(socketConstructor()).toBeUndefined();
    const missing = recorder();
    webSocketTransport({ url: "https://s.example", token: async () => "t" }).open(request, missing.sink);
    await settle();
    expect(missing.events).toEqual([["closed", 1011, expect.stringContaining("no WebSocket")]]);

    const { Socket } = socketKind({ fail: new Error("bad url") });
    const broken = recorder();
    webSocketTransport({ url: "https://s.example", token: async () => "t", WebSocket: Socket }).open(request, broken.sink);
    await settle();
    expect(broken.events).toEqual([["closed", 1006, "bad url"]]);
  });

  it("uses the runtime's own WebSocket when none is given", async () => {
    const { Socket, made } = socketKind();
    vi.stubGlobal("WebSocket", Socket);
    expect(socketConstructor()).toBe(Socket);
    webSocketTransport({ url: "https://s.example", token: async () => "t" }).open(request, recorder().sink);
    await settle();
    expect(made).toHaveLength(1);
  });

  it("closes a socket that is still connecting once it opens, and an open one at once", async () => {
    const { Socket, made } = socketKind();
    const transport = webSocketTransport({ url: "https://s.example", token: async () => "t", WebSocket: Socket });
    const connecting = transport.open(request, recorder().sink);
    await settle();
    connecting.close();
    expect(made[0].closedWith).toBeUndefined();
    made[0].onopen?.();
    expect(made[0].closedWith).toBe(1000);
    expect(made[0].sent).toEqual([]);

    const { events, sink } = recorder();
    const live = transport.open(request, sink);
    await settle();
    made[1].open();
    made[1].receive(JSON.stringify(said));
    live.close();
    live.close();
    expect(made[1].closedWith).toBe(1000);
    expect(made[1].onmessage).toBeNull();
    live.sendText({ type: "late" });
    expect(made[1].sent).toHaveLength(1);
    expect(events.map((event) => event[0])).toEqual(["opened"]);
  });

  it("never dials when closed before the token arrives", async () => {
    const { Socket, made } = socketKind();
    let give!: (token: string) => void;
    const link = webSocketTransport({
      url: "https://s.example",
      token: () => new Promise<string>((resolve) => (give = resolve)),
      WebSocket: Socket,
    }).open(request, recorder().sink);
    link.close();
    give("t");
    await settle();
    expect(made).toHaveLength(0);
  });

  it("carries a live room to the server and reconnects after the link drops", async () => {
    const server = memoryServer();
    const links = new Map<FakeSocket, TransportConnection>();
    const { Socket, made } = socketKind({
      onSend: (socket, data) => {
        if (typeof data === "string") {
          const message = JSON.parse(data) as Record<string, unknown>;
          if (message.type !== "open") {
            links.get(socket)?.sendText(message);
            return;
          }
          links.set(
            socket,
            server.transport.open(
              { space: message.space as string, key: message.key as string, options: message.options as object },
              {
                opened: (opened) => socket.receive(JSON.stringify(opened)),
                binary: (frame) => socket.receive(frame.slice().buffer),
                text: (said) => socket.receive(JSON.stringify(said)),
                closed: (code, reason) => socket.drop(code, reason),
              },
            ),
          );
          return;
        }
        links.get(socket)?.sendBinary(data as Uint8Array);
      },
    });
    const opening = setInterval(() => {
      for (const socket of made) if (socket.readyState === 0) socket.open();
    }, 1);
    const client = openRoomClient({
      transport: webSocketTransport({ url: "https://s.example", token: async () => "t", WebSocket: Socket }),
      space: "space-1",
      key: "board",
    });
    try {
      await client.synced;
      client.doc.getText("t").insert(0, "hi");
      await vi.waitFor(() => expect(server.rooms.get("board")!.doc.getText("t").toString()).toBe("hi"));
      server.opens[0].close(CLOSE_CODES.internal);
      await vi.waitFor(() => expect(client.connected).toBe(false));
      client.doc.getText("t").insert(2, "!");
      await vi.waitFor(() => expect(made.length).toBeGreaterThan(1), { timeout: 3_000 });
      await vi.waitFor(() => expect(server.rooms.get("board")!.doc.getText("t").toString()).toBe("hi!"));
    } finally {
      clearInterval(opening);
      client.close();
    }
  });
});
