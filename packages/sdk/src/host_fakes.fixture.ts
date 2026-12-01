import type { BridgeConnection, MistyBridge } from "./client.js";
import { MistyError } from "./errors.js";
import type { Frame, HelloResult, WireError } from "./protocol.js";

export type FakeHandler = (params: unknown) => unknown;

export interface FakeSub {
  id: number;
  topic: string;
  params: unknown;
}

export const settle = async (rounds = 4) => {
  for (let round = 0; round < rounds; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

export function helloContext(over: Partial<HelloResult> = {}): HelloResult {
  return {
    app_id: "app-1",
    space: { id: "space-1", name: "Studio", is_mod: false },
    me: { user_id: "ana", name: "Ana", role: "member", tone: "blue" },
    theme: { mode: "dark", tokens: { "--misty-bg": "black" }, fonts: { sans: "Inter", mono: "Mono" } },
    route: { path: "/", params: {} },
    permissions: ["files", "chat.post", "rooms", "members", "calls"],
    ...over,
  };
}

export function fakeHost(handlers: Record<string, FakeHandler> = {}) {
  const { port1, port2 } = new MessageChannel();
  const frames: Frame[] = [];
  const subs: FakeSub[] = [];
  const unsubs: number[] = [];
  const mcp: unknown[] = [];
  const routes = new Map(Object.entries(handlers));
  let closed = false;

  const reply = (id: number, outcome: { ok: true; result: unknown } | { ok: false; error: WireError }) => {
    if (!closed) port2.postMessage({ t: "res", id, ...outcome });
  };

  port2.onmessage = (event) => {
    const frame = event.data as Frame;
    frames.push(frame);
    if (frame.t === "req") {
      const handler = routes.get(frame.method);
      if (!handler) {
        reply(frame.id, { ok: false, error: { code: "unsupported", message: `No ${frame.method} here.` } });
        return;
      }
      Promise.resolve()
        .then(() => handler(frame.params))
        .then(
          (result) => reply(frame.id, { ok: true, result }),
          (error: unknown) =>
            reply(frame.id, {
              ok: false,
              error:
                error instanceof MistyError
                  ? { code: error.code, message: error.message }
                  : { code: "internal", message: String(error) },
            }),
        );
    } else if (frame.t === "sub") {
      subs.push({ id: frame.id, topic: frame.topic, params: frame.params });
    } else if (frame.t === "unsub") {
      unsubs.push(frame.id);
    } else if (frame.t === "mcp") {
      mcp.push(frame.message);
    }
  };

  const live = (topic: string) => subs.filter((sub) => sub.topic === topic && !unsubs.includes(sub.id));

  return {
    channel: port1,
    port: port2,
    frames,
    subs,
    unsubs,
    mcp,
    handle(method: string, handler: FakeHandler) {
      routes.set(method, handler);
    },
    requests(method: string) {
      return frames.flatMap((frame) => (frame.t === "req" && frame.method === method ? [frame.params] : []));
    },
    subscribed(topic: string) {
      return live(topic);
    },
    emit(topic: string, data: unknown) {
      for (const sub of live(topic)) port2.postMessage({ t: "evt", id: sub.id, data });
    },
    end(topic: string, error?: WireError) {
      for (const sub of live(topic)) port2.postMessage({ t: "end", id: sub.id, ...(error ? { error } : {}) });
    },
    sendMcp(message: unknown) {
      port2.postMessage({ t: "mcp", message });
    },
    close() {
      closed = true;
      port2.onmessage = null;
      port2.close();
    },
  };
}

export type FakeHost = ReturnType<typeof fakeHost>;

export interface FakeBridgeOptions {
  versions?: unknown;
  version?: unknown;
  hello?: (params: unknown, host: FakeHost) => unknown;
  handlers?: Record<string, FakeHandler>;
  refuse?: Error;
}

export function fakeBridge(options: FakeBridgeOptions = {}) {
  const hosts: FakeHost[] = [];
  const restarts = new Set<(connection: BridgeConnection) => void>();
  const open = (over: Partial<FakeBridgeOptions> = {}): BridgeConnection => {
    const settings = { ...options, ...over };
    const host = fakeHost(settings.handlers ?? {});
    host.handle("hello", (params) => (settings.hello ? settings.hello(params, host) : helloContext()));
    hosts.push(host);
    return {
      channel: host.channel,
      version: settings.version ?? 1,
      ...(settings.versions === undefined ? {} : { versions: settings.versions }),
    };
  };
  const bridge: MistyBridge = {
    connect: () => (options.refuse ? Promise.reject(options.refuse) : Promise.resolve(open())),
    onRestart(listener) {
      restarts.add(listener);
      return () => restarts.delete(listener);
    },
  };
  return {
    bridge,
    hosts,
    get host() {
      return hosts.at(-1)!;
    },
    listening: () => restarts.size,
    restart(over: Partial<FakeBridgeOptions> = {}) {
      const start = open(over);
      for (const listener of [...restarts]) listener(start);
      return hosts.at(-1)!;
    },
  };
}
