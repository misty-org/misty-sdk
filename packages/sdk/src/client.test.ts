import { afterEach, describe, expect, it, vi } from "vitest";
import { connect, createMisty, pickProtocol } from "./client.js";
import type { Misty } from "./client.js";
import { fakeBridge, fakeHost, helloContext, settle } from "./host_fakes.fixture.js";
import type { FakeHost } from "./host_fakes.fixture.js";
import type { FileRef } from "./types.js";

const file = (id: string, name: string): FileRef => ({ id, name, mime: "text/plain", size: 1, updated_at: "2026-11-30" });

const inMisty = (bridge: ReturnType<typeof fakeBridge>["bridge"]) => vi.stubGlobal("window", { misty: bridge });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("connect() inside Misty", () => {
  it("says it isn't in Misty when the page has no window.misty", async () => {
    await expect(connect()).rejects.toMatchObject({ code: "unsupported" });
    vi.stubGlobal("window", {});
    await expect(connect()).rejects.toMatchObject({ code: "unsupported" });
  });

  it("greets Misty with the SDK's protocols and hands back the app's context", async () => {
    const fake = fakeBridge({ hello: () => helloContext({ category: "text", protocol: 1 }) });
    inMisty(fake.bridge);
    const misty = await connect({ applyTheme: false });
    expect(fake.host.requests("hello")[0]).toMatchObject({ protocol: 1, versions: [1] });
    expect(misty.appId).toBe("app-1");
    expect(misty.category).toBe("text");
    expect(misty.protocol).toBe(1);
    expect(misty.space()).toMatchObject({ id: "space-1" });
    expect(misty.me()).toMatchObject({ user_id: "ana" });
    expect(misty.permissions).toContain("files");
    expect(misty.supports("chat.post")).toBe(true);
    expect(misty.supports("room.frames")).toBe(false);
    misty.close();
  });

  it("leaves a category it doesn't know as none", async () => {
    const fake = fakeBridge({ hello: () => helloContext({ category: "spreadsheet" as never }) });
    inMisty(fake.bridge);
    const misty = await connect({ applyTheme: false });
    expect(misty.category).toBeNull();
    misty.close();
  });

  it("refuses a Misty that speaks no protocol the SDK knows, closing its channel", async () => {
    const fake = fakeBridge({ version: 7, versions: [7, 8] });
    inMisty(fake.bridge);
    await expect(connect()).rejects.toMatchObject({ code: "unsupported", message: expect.stringContaining("7,8") });
  });

  it("fails when Misty can't open the connection", async () => {
    inMisty(fakeBridge({ refuse: new Error("no port") }).bridge);
    await expect(connect()).rejects.toThrow("no port");
    inMisty(fakeBridge({ refuse: "gone" as unknown as Error }).bridge);
    await expect(connect()).rejects.toMatchObject({ code: "internal", message: "gone" });
  });

  it("fails when Misty refuses the hello", async () => {
    const { MistyError } = await import("./errors.js");
    inMisty(
      fakeBridge({
        hello: () => {
          throw new MistyError("permission_denied", "This app isn't installed.");
        },
      }).bridge,
    );
    await expect(connect()).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("gives up when Misty never opens the connection or never answers", async () => {
    inMisty({ connect: () => new Promise(() => {}), onRestart: () => () => {} });
    await expect(connect({ timeoutMs: 20 })).rejects.toMatchObject({ code: "unsupported" });
    inMisty(fakeBridge({ hello: () => new Promise(() => {}) }).bridge);
    await expect(connect({ timeoutMs: 20 })).rejects.toMatchObject({ code: "internal" });
  });

  it("closes a connection Misty opens after it gave up", async () => {
    let open: ((value: unknown) => void) | undefined;
    const fake = fakeBridge();
    inMisty({ connect: () => new Promise((resolve) => (open = resolve)), onRestart: fake.bridge.onRestart });
    await expect(connect({ timeoutMs: 10 })).rejects.toMatchObject({ code: "unsupported" });
    const late = fakeHost();
    const closed = vi.fn();
    late.channel.close = closed;
    open!({ channel: late.channel, version: 1 });
    await settle();
    expect(closed).toHaveBeenCalled();
  });

  it("keeps working across a restart of Misty, calling the same app again", async () => {
    const fake = fakeBridge({ handlers: { "members.list": () => [] } });
    inMisty(fake.bridge);
    const misty = await connect({ applyTheme: false });
    const routes: unknown[] = [];
    misty.onRoute((route) => routes.push(route));
    const next = fake.restart({ handlers: { "members.list": () => [{ user_id: "bo" }] } });
    await expect(misty.members.list()).resolves.toEqual([{ user_id: "bo" }]);
    expect(next.subscribed("route")).toHaveLength(1);
    next.emit("route", { path: "/b", params: {} });
    await settle();
    expect(routes).toEqual([{ path: "/b", params: {} }]);
    misty.close();
    expect(fake.listening()).toBe(0);
  });

  it("closes when Misty restarts as another app, Space or person", async () => {
    const fake = fakeBridge();
    inMisty(fake.bridge);
    const misty = await connect({ applyTheme: false });
    const closed = vi.fn();
    misty.onClose(closed);
    fake.restart({ hello: () => helloContext({ space: { id: "space-2", name: "Other", is_mod: false } }) });
    await settle();
    expect(closed).toHaveBeenCalledOnce();
    await expect(misty.members.list()).rejects.toMatchObject({ code: "closed" });
  });

  it("closes when Misty restarts speaking another protocol or refuses the new hello", async () => {
    const fake = fakeBridge();
    inMisty(fake.bridge);
    const first = await connect({ applyTheme: false });
    const closed = vi.fn();
    first.onClose(closed);
    fake.restart({ version: 9 });
    expect(closed).toHaveBeenCalledOnce();

    const again = fakeBridge();
    inMisty(again.bridge);
    const second = await connect({ applyTheme: false });
    const ended = vi.fn();
    second.onClose(ended);
    again.restart({
      hello: () => {
        throw new Error("restarting");
      },
    });
    await settle();
    expect(ended).toHaveBeenCalledOnce();
  });
});

describe("pickProtocol", () => {
  it("picks the highest version both sides speak", () => {
    expect(pickProtocol({ version: 1 })).toBe(1);
    expect(pickProtocol({ version: 1, versions: [1, 2, "x"] })).toBe(1);
    expect(pickProtocol({ version: 3 })).toBeNull();
    expect(pickProtocol({ version: "1" })).toBeNull();
  });
});

describe("a connected Misty", () => {
  const open = (handlers: Record<string, (params: unknown) => unknown> = {}, over = {}) => {
    const host = fakeHost(handlers);
    const misty = createMisty(host.channel, helloContext(over), { applyTheme: false });
    return { host, misty };
  };

  it("calls Misty for members, chat, files, calls and navigation with the wire's names", async () => {
    const answers: Record<string, unknown> = {
      "members.list": [],
      "members.mentionables": [],
      "chat.post": { message_id: "m1" },
      "chat.open": null,
      "chat.notify": null,
      "files.pick": [],
      "files.open": null,
      "files.save": file("f1", "a.txt"),
      "files.list": { files: [] },
      "files.upload": file("f2", "b.txt"),
      "files.download": { file: file("f2", "b.txt"), data: new ArrayBuffer(1) },
      "route.navigate": null,
      "calls.join": null,
      "calls.leave": null,
      "calls.mute": null,
    };
    const { host, misty } = open(Object.fromEntries(Object.entries(answers).map(([method, result]) => [method, () => result])));
    await misty.members.list();
    await misty.members.mentionables("an");
    await expect(misty.chat.post({ channel: "general" }, [{ kind: "text", text: "Hi" }])).resolves.toEqual({ message_id: "m1" });
    await misty.chat.openChat({ dm: "bo" });
    await misty.chat.notify("bo", "Look", { path: "/x", params: {} });
    await misty.files.pick({ accept: ["text/plain"] });
    await misty.files.open("f1", "app-2");
    await misty.files.save({ name: "a.txt", mime: "text/plain", data: new Uint8Array([1]) });
    await misty.files.list({ folder: "docs" });
    await misty.files.upload({ name: "b.txt", mime: "text/plain", data: new Uint8Array([2]) });
    await misty.files.download("f2");
    await misty.navigate({ path: "/x", params: {} }, { replace: true });
    await misty.calls.join("voice-1");
    await misty.calls.leave();
    await misty.calls.setMuted(true);
    expect(host.requests("members.mentionables")).toEqual([{ query: "an" }]);
    expect(host.requests("chat.notify")).toEqual([{ user_id: "bo", text: "Look", route: { path: "/x", params: {} } }]);
    expect(host.requests("files.open")).toEqual([{ file_id: "f1", app_id: "app-2" }]);
    expect(host.requests("files.download")).toEqual([{ file_id: "f2" }]);
    expect(host.requests("route.navigate")).toEqual([{ route: { path: "/x", params: {} }, replace: true }]);
    expect(host.requests("calls.join")).toEqual([{ channel_id: "voice-1" }]);
    expect(host.requests("calls.mute")).toEqual([{ muted: true }]);
    misty.close();
  });

  it("passes Misty's errors on to the maker", async () => {
    const { MistyError } = await import("./errors.js");
    const { misty } = open({
      "files.save": () => {
        throw new MistyError("permission_denied", "No files permission.");
      },
    });
    await expect(misty.files.save({ name: "a", mime: "text/plain", data: new Uint8Array() })).rejects.toMatchObject({
      code: "permission_denied",
      message: "No files permission.",
    });
    await expect(misty.members.list()).rejects.toMatchObject({ code: "unsupported" });
    misty.close();
  });

  it("follows the theme and the route as Misty changes them", async () => {
    const { host, misty } = open();
    const themes: unknown[] = [];
    const stop = misty.onTheme((theme) => themes.push(theme.mode));
    await settle();
    const light = { mode: "light", tokens: {}, fonts: { sans: "Inter", mono: "Mono" } };
    host.emit("theme", light);
    host.emit("route", { path: "/docs", params: { id: "1" } });
    await settle();
    expect(misty.theme()).toEqual(light);
    expect(misty.route()).toEqual({ path: "/docs", params: { id: "1" } });
    expect(themes).toEqual(["light"]);
    stop();
    host.emit("theme", { ...light, mode: "dark" });
    await settle();
    expect(themes).toEqual(["light"]);
    misty.close();
  });

  it("puts the theme on the page's root when there is a document", async () => {
    const properties = new Map<string, string>();
    const head: unknown[] = [];
    const style = { id: "", textContent: "", remove: vi.fn() };
    const root = { style: { setProperty: (name: string, value: string) => properties.set(name, value) }, dataset: {} as Record<string, string> };
    let mounted: typeof style | null = null;
    vi.stubGlobal("document", {
      documentElement: root,
      head: { appendChild: (node: typeof style) => (head.push(node), (mounted = node)) },
      getElementById: () => mounted,
      createElement: () => style,
    });
    const host = fakeHost();
    const misty = createMisty(
      host.channel,
      helloContext({ theme: { mode: "light", tokens: { "--a": "1" }, fonts: { sans: "S", mono: "M", css: "@font-face{}" } } }),
    );
    expect(properties.get("--a")).toBe("1");
    expect(properties.get("--font-sans")).toBe("S");
    expect(root.dataset.mistyTheme).toBe("light");
    expect(head).toHaveLength(1);
    await settle();
    host.emit("theme", { mode: "dark", tokens: {}, fonts: { sans: "S", mono: "M" } });
    await settle();
    expect(root.dataset.mistyTheme).toBe("dark");
    expect(style.remove).toHaveBeenCalled();
    misty.close();
  });

  it("hears presence, voice channels, the call and agent control", async () => {
    const { host, misty } = open();
    const heard: unknown[] = [];
    misty.members.presence((value) => heard.push(["presence", value]));
    misty.calls.channels((value) => heard.push(["channels", value]));
    misty.calls.current((value) => heard.push(["call", value]));
    misty.agents.control((value) => heard.push(["agent", value]));
    const stopWatching = misty.files.watch((change) => heard.push(["files", change]), { folder: "docs" });
    await settle();
    host.emit("members.presence", [{ user_id: "bo", state: "online", working: false }]);
    host.emit("calls.channels", []);
    host.emit("calls.current", { channel_id: null, mic_on: false });
    host.emit("agents.control", { agent: null, driver: "person" });
    host.emit("files.watch", { kind: "removed", id: "f1" });
    await settle();
    expect(heard.map(([kind]) => kind)).toEqual(["presence", "channels", "call", "agent", "files"]);
    expect(host.subscribed("files.watch")[0].params).toEqual({ folder: "docs" });
    stopWatching();
    await settle();
    expect(host.subscribed("files.watch")).toHaveLength(0);
    misty.close();
  });

  it("shares one live value per topic, and fails it when Misty stops sending", async () => {
    const { host, misty } = open();
    const presence = misty.live.presence();
    expect(misty.live.presence()).toBe(presence);
    const statuses: string[] = [];
    presence.subscribe((value) => statuses.push(value.status));
    misty.live.voiceChannels().subscribe(() => undefined);
    misty.live.call().subscribe(() => undefined);
    const agent = misty.live.agent();
    agent.subscribe(() => undefined);
    await settle();
    host.emit("members.presence", [{ user_id: "bo", state: "online", working: true }]);
    await settle();
    expect(presence.get().value).toEqual([{ user_id: "bo", state: "online", working: true }]);
    expect(statuses).toEqual(["waiting", "ready"]);
    host.end("agents.control");
    await settle();
    expect(agent.get()).toMatchObject({ status: "failed", error: { code: "closed" } });
    misty.close();
  });

  it("lists a folder's files live, applying what changed while it listed", async () => {
    let page = 0;
    const { host, misty } = open({
      "files.list": () => {
        page += 1;
        if (page === 1) {
          host.emit("files.watch", { kind: "added", file: file("f3", "c.txt") });
          return { files: [file("f2", "b.txt")], next_cursor: "next" };
        }
        return { files: [file("f1", "a.txt")] };
      },
    });
    const files = misty.live.files({ folder: "docs", accept: ["text/plain"] });
    expect(misty.live.files({ folder: "docs", accept: ["text/plain"] })).toBe(files);
    const names: string[][] = [];
    files.subscribe((value) => value.value && names.push(value.value.map((each) => each.name)));
    await settle(8);
    expect(names.at(-1)).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(host.requests("files.list")[1]).toEqual({ folder: "docs", accept: ["text/plain"], cursor: "next" });
    host.emit("files.watch", { kind: "removed", id: "f2" });
    host.emit("files.watch", { kind: "changed", file: file("f1", "z.txt") });
    await settle();
    expect(names.at(-1)).toEqual(["c.txt", "z.txt"]);
    misty.close();
  });

  it("watches the default folder when none is named", async () => {
    const { host, misty } = open({ "files.list": () => ({ files: [] }) });
    misty.live.files().subscribe(() => undefined);
    await settle();
    expect(host.subscribed("files.watch")[0].params).toEqual({ default_folder: true });
    misty.close();
  });

  it("fails a live file list when listing fails or Misty stops watching", async () => {
    const { MistyError } = await import("./errors.js");
    const { misty } = open({
      "files.list": () => {
        throw new MistyError("permission_denied", "No files.");
      },
    });
    const listed = misty.live.files();
    listed.subscribe(() => undefined);
    await settle();
    expect(listed.get().error).toMatchObject({ code: "permission_denied" });
    misty.close();

    const other = open({ "files.list": () => new Promise(() => {}) });
    const watched = other.misty.live.files({ folder: "x" });
    watched.subscribe(() => undefined);
    await settle();
    other.host.end("files.watch", { code: "not_found", message: "Folder gone." });
    await settle();
    expect(watched.get().error).toMatchObject({ code: "not_found" });
    other.misty.close();
  });

  it("gives up listing files that change faster than it can list them", async () => {
    let host: FakeHost;
    const opened = open({
      "files.list": () => {
        for (let index = 0; index < 1_001; index += 1) host.emit("files.watch", { kind: "removed", id: `f${index}` });
        return new Promise((resolve) => setTimeout(() => resolve({ files: [] }), 30));
      },
    });
    host = opened.host;
    const busy = opened.misty.live.files();
    busy.subscribe(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(busy.get().error).toMatchObject({ code: "internal", message: "These files changed too often to list." });
    opened.misty.close();
  });

  it("refuses to open a file as a live document on a Misty without room syncing", () => {
    const { misty } = open();
    expect(() => misty.room.forFile("f1")).toThrow(expect.objectContaining({ code: "unsupported" }));
    expect(() => misty.room("doc", { file: "f1" })).toThrow(expect.objectContaining({ code: "unsupported" }));
    misty.close();
  });

  it("passes MCP messages through its frame transport", async () => {
    const { host, misty } = open();
    const transport = misty.mcpTransport();
    const heard: unknown[] = [];
    const errors: Error[] = [];
    let closes = 0;
    transport.onmessage = (message) => heard.push(message);
    transport.onerror = (error) => errors.push(error);
    transport.onclose = () => (closes += 1);
    await transport.start();
    await expect(transport.start()).rejects.toThrow("already started");
    await transport.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    host.sendMcp({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
    host.sendMcp("not json-rpc");
    await settle();
    expect(host.mcp).toEqual([{ jsonrpc: "2.0", id: 1, method: "tools/list" }]);
    expect(heard).toEqual([{ jsonrpc: "2.0", id: 1, result: { tools: [] } }]);
    expect(errors[0].message).toContain("not JSON-RPC");
    misty.close();
    expect(closes).toBe(1);
    await expect(transport.send({})).rejects.toThrow("closed");
    await transport.close();
    expect(closes).toBe(2);
  });

  it("speaks protocol one when Misty says no version", () => {
    const host = fakeHost();
    const misty: Misty = createMisty(host.channel, { ...helloContext(), protocol: undefined }, { applyTheme: false });
    expect(misty.protocol).toBe(1);
    misty.close();
  });
});
