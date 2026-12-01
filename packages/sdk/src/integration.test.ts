import { afterEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { agentsIn, joinAsAgent } from "./agents.js";
import { bindOpenFile, defineIntegration, whenGlobal } from "./integration.js";
import type { IntegrationCall, OpenFileHost } from "./integration.js";
import type { PageTool, PageToolOptions } from "./page_tools.js";
import type { FileRoom } from "./room.js";
import type { Route } from "./types.js";

interface Registered {
  tool: PageTool<never>;
  signal: AbortSignal;
}

function pageWithTools(visibility = "visible") {
  const registered: Registered[] = [];
  vi.stubGlobal("document", {
    visibilityState: visibility,
    modelContext: {
      registerTool: async (tool: PageTool<never>, options: { signal: AbortSignal }) => {
        registered.push({ tool, signal: options.signal });
      },
    },
  });
  vi.stubGlobal("window", { innerWidth: 1000, innerHeight: 500 });
  return registered;
}

function fakeRoom(fileId: string, ready: Promise<void> = Promise.resolve()) {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  clearInterval((awareness as unknown as { _checkInterval: ReturnType<typeof setInterval> })._checkInterval);
  return {
    fileId,
    doc,
    ready,
    awareness,
    identity: () => null,
    destroy: vi.fn(),
  } as unknown as FileRoom & { fileId: string; destroy: ReturnType<typeof vi.fn> };
}

function fakeHost(options: { route?: Route; supports?: boolean; permissions?: string[]; room?: (fileId: string) => FileRoom } = {}) {
  let route: Route = options.route ?? { path: "/", params: {} };
  const routeListeners = new Set<(route: Route) => void>();
  const rooms: (FileRoom & { fileId: string; destroy: ReturnType<typeof vi.fn> })[] = [];
  const forFile = vi.fn((fileId: string) => {
    const made = (options.room?.(fileId) ?? fakeRoom(fileId)) as FileRoom & { fileId: string; destroy: ReturnType<typeof vi.fn> };
    rooms.push(made);
    return made;
  });
  const misty = {
    room: Object.assign(() => undefined, { forFile }),
    route: () => route,
    onRoute: (listener: (route: Route) => void) => {
      routeListeners.add(listener);
      return () => routeListeners.delete(listener);
    },
    supports: (name: string) => name === "room.sync" && options.supports !== false,
    permissions: options.permissions ?? ["rooms"],
  } as unknown as OpenFileHost;
  const go = (file?: string) => {
    route = { path: "/", params: file ? { file } : {} };
    for (const listener of [...routeListeners]) listener(route);
  };
  return { misty, rooms, forFile, go, listening: () => routeListeners.size };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("defineIntegration", () => {
  it("registers the app's tools once it is ready and runs them with who is calling", async () => {
    const registered = pageWithTools();
    const calls: IntegrationCall[] = [];
    const integration = defineIntegration({
      ready: async () => ({ cards: ["a"] }),
      tools: (app) => [
        {
          name: "list_cards",
          title: "List cards",
          description: "Lists the cards.",
          inputSchema: { type: "object" },
          annotations: { readOnlyHint: true },
          phrase: "Listing cards",
          execute: (_input, call) => {
            calls.push(call);
            return app.cards;
          },
        },
      ],
    });
    await integration.ready;
    expect(registered.map(({ tool }) => tool.name)).toEqual(["list_cards"]);
    expect(registered[0]!.tool).toMatchObject({ title: "List cards", annotations: { readOnlyHint: true }, phrase: "Listing cards" });
    const signal = new AbortController().signal;
    const result = registered[0]!.tool.execute({} as never, { signal, agent: { id: "ag_1", name: "Scout" } });
    expect(result).toEqual(["a"]);
    expect(calls[0]).toMatchObject({ signal, agent: { id: "ag_1", name: "Scout" }, room: null });
    registered[0]!.tool.execute({} as never, { signal });
    expect(calls[1]!.agent).toBeNull();
    expect(integration.live).toBeNull();
    integration.stop();
    expect(registered[0]!.signal.aborted).toBe(true);
  });

  it("registers nothing more once stopped before it is ready", async () => {
    const registered = pageWithTools();
    let start!: (app: object) => void;
    const integration = defineIntegration({
      ready: () => new Promise<object>((resolve) => (start = resolve)),
      tools: () => [{ name: "a", description: "A", inputSchema: {}, execute: () => null }],
      live: vi.fn(),
    });
    integration.stop();
    start({});
    await integration.ready;
    expect(registered).toEqual([]);
  });

  it("opens the file the app has open as a live room and hands it to the tools", async () => {
    const registered = pageWithTools();
    const host = fakeHost({ route: { path: "/", params: { file: "f1" } } });
    const binding = { destroy: vi.fn() };
    const calls: IntegrationCall[] = [];
    const integration = defineIntegration({
      ready: async () => ({}),
      tools: () => [
        {
          name: "edit",
          description: "Edits.",
          inputSchema: {},
          execute: (_input, call) => calls.push(call),
        },
      ],
      live: () => ({ misty: host.misty, bind: () => binding }),
    });
    await integration.ready;
    await integration.live!.ready;
    expect(integration.live!.binding).toBe(binding);
    registered[0]!.tool.execute({} as never, { signal: new AbortController().signal });
    expect(calls[0]!.room).toBe(host.rooms[0]);
    integration.stop();
    expect(binding.destroy).toHaveBeenCalledOnce();
    expect(host.rooms[0]!.destroy).toHaveBeenCalledOnce();
    expect(integration.live).toBeNull();
  });

  it("leaves the file closed when the app says there is nothing to bind", async () => {
    pageWithTools();
    const integration = defineIntegration({ ready: async () => ({}), tools: () => [], live: async () => null });
    await integration.ready;
    expect(integration.live).toBeNull();
  });
});

describe("an integration call's pointer", () => {
  async function callWith(options: Partial<PageToolOptions>, visibility = "visible") {
    const registered = pageWithTools(visibility);
    let call!: IntegrationCall;
    const integration = defineIntegration({
      ready: async () => ({}),
      tools: () => [{ name: "point", description: "Points.", inputSchema: {}, execute: (_input, given) => (call = given) }],
    });
    await integration.ready;
    registered[0]!.tool.execute({} as never, { signal: new AbortController().signal, ...options });
    return { call, integration };
  }

  it("tells Misty where the agent acts, then waits for the pointer to get there", async () => {
    vi.useFakeTimers();
    const point = vi.fn();
    const { call, integration } = await callWith({ point, agent: { id: "ag_wait", name: "Scout" } });
    let arrived = false;
    const first = call.act({ left: 0, top: 0, width: 100, height: 100 }, "Picking a card").then(() => (arrived = true));
    expect(point).toHaveBeenCalledWith({ left: 0, top: 0, width: 100, height: 100 }, "Picking a card");
    await vi.advanceTimersByTimeAsync(100);
    expect(arrived).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    await first;
    const farther = call.act({ x: 0.9, y: 0.9 });
    await vi.advanceTimersByTimeAsync(800);
    await farther;
    const element = { getBoundingClientRect: () => ({ left: 900, top: 450, width: 0, height: 0 }) };
    await call.act(element as unknown as Element);
    integration.stop();
  });

  it("moves at once when there is nowhere to point, the page is hidden, the call is fast or motion is reduced", async () => {
    const { call } = await callWith({ agent: { id: "ag_fast", name: "Scout" } });
    await expect(call.act(null)).resolves.toBeUndefined();
    await expect(call.act({ nowhere: true } as never)).resolves.toBeUndefined();
    const hidden = await callWith({ agent: { id: "ag_hidden", name: "Scout" } }, "hidden");
    await expect(hidden.call.act({ x: 0.5, y: 0.5 })).resolves.toBeUndefined();
    const fast = await callWith({ fast: true });
    await expect(fast.call.act({ x: 0.1, y: 0.1 })).resolves.toBeUndefined();
    const calm = await callWith({ agent: { id: "ag_calm", name: "Scout" } });
    vi.useFakeTimers();
    const first = calm.call.act({ x: 0.1, y: 0.1 });
    await vi.advanceTimersByTimeAsync(200);
    await first;
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    await expect(calm.call.act({ x: 0.9, y: 0.9 })).resolves.toBeUndefined();
  });

  it("stops waiting when the agent stops the call", async () => {
    pageWithTools();
    const registered = pageWithTools();
    let call!: IntegrationCall;
    const integration = defineIntegration({
      ready: async () => ({}),
      tools: () => [{ name: "point", description: "Points.", inputSchema: {}, execute: (_input, given) => (call = given) }],
    });
    await integration.ready;
    const controller = new AbortController();
    registered[0]!.tool.execute({} as never, { signal: controller.signal, agent: { id: "ag_stop", name: "Scout" } });
    const moving = call.act({ x: 0.5, y: 0.5 });
    controller.abort(new Error("Stopped by the person."));
    await expect(moving).rejects.toThrow("Stopped by the person.");
    const other = new AbortController();
    registered[0]!.tool.execute({} as never, { signal: other.signal, agent: { id: "ag_stop2", name: "Scout" } });
    const again = call.act({ x: 0.5, y: 0.5 });
    other.abort();
    await expect(again).rejects.toBeDefined();
  });
});

describe("bindOpenFile", () => {
  it("follows the file in the route, binding each and leaving the last", async () => {
    const host = fakeHost();
    const bindings: { room: FileRoom; destroy: ReturnType<typeof vi.fn> }[] = [];
    const opened = bindOpenFile(host.misty, {
      bind: (room) => {
        const made = { room, destroy: vi.fn() };
        bindings.push(made);
        return made;
      },
    });
    expect(opened.live).toBe(true);
    await opened.ready;
    expect(opened.room).toBeNull();
    expect(host.forFile).not.toHaveBeenCalled();
    host.go("f1");
    await opened.ready;
    expect(opened.room).toBe(host.rooms[0]);
    expect(opened.binding).toBe(bindings[0]);
    const agent = joinAsAgent(host.rooms[0]!, { id: "ag_1", name: "Scout" });
    host.go("f1");
    expect(host.forFile).toHaveBeenCalledOnce();
    host.go("f2");
    expect(bindings[0]!.destroy).toHaveBeenCalledOnce();
    expect(host.rooms[0]!.destroy).toHaveBeenCalledOnce();
    expect(agentsIn(host.rooms[0]!)).toEqual([]);
    expect(() => agent.transact(() => undefined)).toThrow();
    await opened.ready;
    expect(opened.room).toBe(host.rooms[1]);
    opened.destroy();
    opened.destroy();
    expect(host.listening()).toBe(0);
    host.go("f3");
    expect(host.forFile).toHaveBeenCalledTimes(2);
  });

  it("opens the file it is given and ignores the route", async () => {
    const host = fakeHost({ route: { path: "/", params: { file: "route-file" } } });
    const opened = bindOpenFile(host.misty, { file: "named", bind: () => ({ destroy: () => undefined }) });
    await opened.ready;
    expect(host.forFile).toHaveBeenCalledWith("named", {});
    expect(host.listening()).toBe(0);
    opened.destroy();
  });

  it("binds nothing where Misty can't sync rooms or the app may not use them", async () => {
    const bind = vi.fn();
    const old = fakeHost({ route: { path: "/", params: { file: "f1" } }, supports: false });
    const unsynced = bindOpenFile(old.misty, { bind });
    expect(unsynced.live).toBe(false);
    await unsynced.ready;
    const barred = bindOpenFile(fakeHost({ route: { path: "/", params: { file: "f1" } }, permissions: [] }).misty, { bind });
    await barred.ready;
    expect(bind).not.toHaveBeenCalled();
    expect(old.forFile).not.toHaveBeenCalled();
  });

  it("fails its ready when the room can't open, the file never loads or binding fails", async () => {
    const throwing = fakeHost({
      route: { path: "/", params: { file: "f1" } },
      room: () => {
        throw new Error("Can't open.");
      },
    });
    await expect(bindOpenFile(throwing.misty, { bind: () => ({ destroy: () => undefined }) }).ready).rejects.toThrow("Can't open.");

    const broken = fakeHost({ route: { path: "/", params: { file: "f1" } } });
    const failing = bindOpenFile(broken.misty, {
      bind: () => {
        throw new Error("Editor refused.");
      },
    });
    await expect(failing.ready).rejects.toThrow("Editor refused.");
    expect(broken.rooms[0]!.destroy).toHaveBeenCalledOnce();
    expect(failing.room).toBeNull();
  });

  it("drops a binding that finishes after the file changed", async () => {
    const host = fakeHost({ route: { path: "/", params: { file: "f1" } } });
    let finish!: () => void;
    const late = { destroy: vi.fn() };
    const opened = bindOpenFile(host.misty, {
      bind: (room) =>
        (room as unknown as { fileId: string }).fileId === "f1"
          ? new Promise((resolve) => (finish = () => resolve(late)))
          : { destroy: vi.fn() },
    });
    await flush();
    host.go(undefined);
    finish();
    await flush();
    expect(late.destroy).toHaveBeenCalledOnce();
    expect(opened.binding).toBeNull();
    opened.destroy();
  });

  it("never binds a room that loads after the file changed", async () => {
    let load!: () => void;
    const host = fakeHost({
      route: { path: "/", params: { file: "slow" } },
      room: (fileId) => fakeRoom(fileId, fileId === "slow" ? new Promise<void>((resolve) => (load = resolve)) : Promise.resolve()),
    });
    const bind = vi.fn(() => ({ destroy: () => undefined }));
    const opened = bindOpenFile(host.misty, { bind });
    host.go("quick");
    load();
    await opened.ready;
    await flush();
    expect(bind).toHaveBeenCalledOnce();
    expect(bind.mock.calls[0]![0]).toBe(host.rooms[1]);
    opened.destroy();
  });
});

describe("whenGlobal", () => {
  it("resolves at once with a global already there", async () => {
    (globalThis as Record<string, unknown>).mistyTestReady = 1;
    await expect(whenGlobal("mistyTestReady")).resolves.toBe(1);
    delete (globalThis as Record<string, unknown>).mistyTestReady;
  });

  it("waits for the app to set the global it names, as it passes the test", async () => {
    const target = globalThis as Record<string, unknown>;
    const waiting = whenGlobal<{ ready: boolean }>("mistyTestApp", (value) => (value as { ready?: boolean } | undefined)?.ready === true);
    target.mistyTestApp = { ready: false };
    expect(target.mistyTestApp).toEqual({ ready: false });
    target.mistyTestApp = { ready: true };
    await expect(waiting).resolves.toEqual({ ready: true });
    target.mistyTestApp = "replaced";
    expect(target.mistyTestApp).toBe("replaced");
    delete target.mistyTestApp;
  });
});
