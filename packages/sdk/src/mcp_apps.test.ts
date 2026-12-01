import { afterEach, describe, expect, it, vi } from "vitest";
import { pair } from "./connection_pair.fixture.js";
import { createFrameTransport } from "./mcp.js";
import type { FrameTransport, McpMessage } from "./mcp.js";
import {
  MCP_APP_MIME_TYPE,
  MCP_APP_VIEW_PATH,
  MCP_APPS_EXTENSION,
  MCP_APPS_PROTOCOL_VERSION,
  callableByApp,
  connectMcpAppServer,
  grantedPermissions,
  hostMcpAppPage,
  httpMcpServer,
  mcpAppAllow,
  mcpAppCsp,
  mcpAppResourceOf,
  mcpAppsCapability,
  mountMcpApp,
  readMcpAppResource,
  themeContext,
  toolUiResource,
  toolVisibility,
  visibleToModel,
} from "./mcp_apps.js";
import type { McpAppOptions, McpAppResource, McpAppsServer } from "./mcp_apps.js";
import type { Theme } from "./types.js";

type Sent = { message: Record<string, unknown>; target: string };

interface FakeFrame {
  title: string;
  style: Record<string, string>;
  attributes: Record<string, string>;
  src: string;
  srcdoc: string;
  removed: boolean;
  sent: Sent[];
  contentWindow: { postMessage(message: unknown, target: string): void };
  setAttribute(name: string, value: string): void;
  remove(): void;
}

const tick = async (rounds = 3) => {
  for (let round = 0; round < rounds; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

function fakeDom(href = "https://app.example/index.html") {
  const listeners = new Set<(event: unknown) => void>();
  const frames: FakeFrame[] = [];
  const win = {
    location: { href },
    innerWidth: 800,
    innerHeight: 600,
    open: vi.fn(),
    addEventListener(type: string, listener: (event: unknown) => void) {
      if (type === "message") listeners.add(listener);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      if (type === "message") listeners.delete(listener);
    },
  };
  const makeFrame = (): FakeFrame => {
    const frame: FakeFrame = {
      title: "",
      style: {},
      attributes: {},
      src: "",
      srcdoc: "",
      removed: false,
      sent: [],
      contentWindow: { postMessage: (message, target) => frame.sent.push({ message: message as Record<string, unknown>, target }) },
      setAttribute(name, value) {
        frame.attributes[name] = value;
      },
      remove() {
        frame.removed = true;
      },
    };
    frames.push(frame);
    return frame;
  };
  const doc = { defaultView: win, createElement: makeFrame };
  const children: unknown[] = [];
  const container = {
    ownerDocument: doc,
    clientWidth: 320,
    clientHeight: 240,
    appendChild: (child: unknown) => children.push(child),
  } as unknown as HTMLElement;
  const say = (frame: FakeFrame, data: unknown, origin = "null", source: unknown = frame.contentWindow) => {
    for (const listener of [...listeners]) listener({ source, origin, data });
  };
  return { win, doc, container, children, frames, listeners, say };
}

const resource = (over: Partial<McpAppResource> = {}): McpAppResource => ({
  uri: "ui://weather/view",
  html: "<html><head><title>W</title></head><body>Hi</body></html>",
  meta: {},
  ...over,
});

const server = (over: Partial<McpAppsServer> = {}): McpAppsServer => ({
  callTool: vi.fn(async (params) => ({ content: [{ type: "text", text: `ran ${params.name}` }] })),
  readResource: vi.fn(async ({ uri }) => ({ contents: [{ uri, text: "data" }] })),
  ...over,
});

function mount(over: Partial<McpAppOptions> = {}) {
  const dom = fakeDom();
  const view = mountMcpApp({ container: dom.container, server: server(), resource: resource(), ...over });
  const frame = dom.frames[0];
  let id = 100;
  const ask = async (method: string, params?: unknown) => {
    const asked = id++;
    dom.say(frame, { jsonrpc: "2.0", id: asked, method, params });
    await tick();
    return frame.sent.find((each) => each.message.id === asked)?.message;
  };
  const tell = (method: string, params?: unknown) => dom.say(frame, { jsonrpc: "2.0", method, params });
  const methods = () => frame.sent.map((each) => each.message.method).filter(Boolean);
  return { dom, view, frame, ask, tell, methods };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("MCP Apps helpers", () => {
  it("finds a tool's ui:// resource in either place servers put it", () => {
    expect(toolUiResource({ _meta: { ui: { resourceUri: "ui://a/view" } } })).toBe("ui://a/view");
    expect(toolUiResource({ _meta: { "ui/resourceUri": "ui://b/view" } })).toBe("ui://b/view");
    expect(toolUiResource({ _meta: { ui: { resourceUri: "https://evil/view" } } })).toBeUndefined();
    expect(toolUiResource({})).toBeUndefined();
    expect(toolUiResource(undefined)).toBeUndefined();
  });

  it("says who may see and call a tool, both by default", () => {
    expect(toolVisibility({})).toEqual(["model", "app"]);
    expect(toolVisibility({ _meta: { ui: { visibility: ["app", "robot"] } } })).toEqual(["app"]);
    expect(visibleToModel({ _meta: { ui: { visibility: ["app"] } } })).toBe(false);
    expect(callableByApp({ _meta: { ui: { visibility: ["app"] } } })).toBe(true);
    expect(callableByApp({ _meta: { ui: { visibility: ["model"] } } })).toBe(false);
    expect(visibleToModel(undefined)).toBe(true);
  });

  it("tells a server this host shows MCP Apps", () => {
    expect(mcpAppsCapability()).toEqual({ extensions: { [MCP_APPS_EXTENSION]: { mimeTypes: [MCP_APP_MIME_TYPE] } } });
  });

  it("reads a resource's HTML and its ui meta, from text or base64", async () => {
    const uri = "ui://w/view";
    const meta = { ui: { csp: { connectDomains: ["https://api.example"] }, prefersBorder: true } };
    expect(
      mcpAppResourceOf(uri, { contents: [{ uri, mimeType: "text/html; profile=mcp-app", text: "<p>Hi</p>", _meta: meta }] }),
    ).toEqual({ uri, html: "<p>Hi</p>", meta: meta.ui });
    const blob = Buffer.from("<p>é</p>").toString("base64");
    expect(mcpAppResourceOf(uri, { contents: [{ uri: "ui://other", mimeType: MCP_APP_MIME_TYPE, blob }] }).html).toBe(
      "<p>é</p>",
    );
    const read = vi.fn(async () => ({ contents: [{ uri, mimeType: MCP_APP_MIME_TYPE, text: "x" }] }));
    await expect(readMcpAppResource({ readResource: read }, uri)).resolves.toMatchObject({ html: "x", meta: {} });
    expect(read).toHaveBeenCalledWith({ uri });
  });

  it("refuses what isn't an MCP App page", () => {
    expect(() => mcpAppResourceOf("https://x", { contents: [] })).toThrow("is not a ui:// resource");
    expect(() => mcpAppResourceOf("ui://x", { contents: [] })).toThrow("returned nothing");
    expect(() => mcpAppResourceOf("ui://x", {} as never)).toThrow("returned nothing");
    expect(() => mcpAppResourceOf("ui://x", { contents: [{ uri: "ui://x", mimeType: "text/html", text: "" }] })).toThrow(
      "is not an MCP App (text/html)",
    );
    expect(() => mcpAppResourceOf("ui://x", { contents: [{ uri: "ui://x", text: "" }] })).toThrow("(no type)");
    expect(() => mcpAppResourceOf("ui://x", { contents: [{ uri: "ui://x", mimeType: MCP_APP_MIME_TYPE }] })).toThrow(
      "has no HTML",
    );
  });

  it("writes the spec's strict policy, adding only well-formed declared origins", () => {
    const strict = mcpAppCsp();
    expect(strict).toContain("default-src 'none'");
    expect(strict).toContain("connect-src 'none'");
    expect(strict).toContain("frame-src 'none'");
    expect(strict).toContain("base-uri 'self'");
    expect(strict).toContain("script-src 'self' 'unsafe-inline';");
    const open = mcpAppCsp({
      resourceDomains: ["https://cdn.example", "javascript:alert(1)", "https://x; script-src *", 5 as never],
      connectDomains: ["wss://live.example:443"],
      frameDomains: ["https://*.maps.example"],
      baseUriDomains: ["https://base.example/path"],
    });
    expect(open).toContain("script-src 'self' 'unsafe-inline' https://cdn.example;");
    expect(open).toContain("img-src 'self' data: https://cdn.example");
    expect(open).toContain("connect-src wss://live.example:443");
    expect(open).toContain("frame-src https://*.maps.example");
    expect(open).toContain("base-uri https://base.example/path");
    expect(open).not.toContain("javascript");
    expect(open).not.toContain("script-src *");
  });

  it("grants only permissions both declared and granted, as the frame's allow", () => {
    const granted = grantedPermissions({ camera: {}, microphone: {}, clipboardWrite: {} }, { camera: {}, geolocation: {}, clipboardWrite: {} });
    expect(granted).toEqual({ camera: {}, clipboardWrite: {} });
    expect(mcpAppAllow(granted)).toBe("camera; clipboard-write");
    expect(mcpAppAllow(undefined)).toBe("");
    expect(grantedPermissions(undefined, { camera: {} })).toEqual({});
  });

  it("turns Misty's theme into MCP Apps' theme and styles", () => {
    const theme: Theme = {
      mode: "light",
      tokens: { "--misty-theme-bg": "#fff", "--misty-theme-text": "#111", "--misty-theme-card": "" },
      fonts: { sans: "Inter", mono: "Mono", css: "@font-face{}" },
    };
    const context = themeContext(theme);
    expect(context.theme).toBe("light");
    expect(context.styles?.variables).toMatchObject({
      "--color-background-primary": "#fff",
      "--color-text-primary": "#111",
      "--color-background-secondary": undefined,
      "--font-sans": "Inter",
    });
    expect(context.styles?.css).toEqual({ fonts: "@font-face{}" });
    expect(themeContext({ ...theme, fonts: { sans: "a", mono: "b" } }).styles?.css).toBeUndefined();
  });
});

describe("mountMcpApp", () => {
  it("draws a sandboxed frame with the resource's policy at the top of its head", () => {
    const { dom, frame } = mount({ resource: resource({ meta: { permissions: { camera: {} } } }), grant: { camera: {} } });
    expect(dom.children).toEqual([frame]);
    expect(frame.attributes.sandbox).toBe("allow-scripts allow-forms");
    expect(frame.attributes.allow).toBe("camera");
    expect(frame.title).toBe("ui://weather/view");
    expect(frame.srcdoc.startsWith('<html><head><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(frame.srcdoc).toContain("default-src 'none'");
    expect(frame.style.width).toBe("100%");
  });

  it("puts the policy in a head of its own when the page has none", () => {
    const withHtml = mount({ resource: resource({ html: "<html lang=en><body>x</body></html>" }) });
    expect(withHtml.frame.srcdoc).toMatch(/^<html lang=en><head><meta http-equiv="Content-Security-Policy"[^>]*><\/head><body>/);
    const bare = mount({ resource: resource({ html: "<p>x</p>" }), title: "Weather" });
    expect(bare.frame.srcdoc).toMatch(/^<meta http-equiv="Content-Security-Policy"[^>]*><p>x<\/p>$/);
    expect(bare.frame.title).toBe("Weather");
    expect(bare.frame.attributes.allow).toBeUndefined();
  });

  it("answers ui/initialize with its capabilities and context, then sends what waited once initialized", async () => {
    const tool = { name: "get_weather" };
    const { view, frame, ask, tell, methods } = mount({
      tool,
      toolInput: { location: "Lisbon" },
      toolResult: { content: [{ type: "text", text: "Sunny" }] },
      hostContext: { theme: "dark", containerDimensions: { maxHeight: 540 } },
      onOpenLink: () => undefined,
      resource: resource({ meta: { csp: { connectDomains: ["https://api.example"] } } }),
    });
    expect(frame.style.maxHeight).toBe("540px");
    const reply = await ask("ui/initialize", { protocolVersion: MCP_APPS_PROTOCOL_VERSION });
    expect(reply).toMatchObject({
      jsonrpc: "2.0",
      result: {
        protocolVersion: MCP_APPS_PROTOCOL_VERSION,
        hostInfo: { name: "Misty", version: "1" },
        hostCapabilities: {
          serverTools: {},
          serverResources: {},
          openLinks: {},
          sandbox: { permissions: {}, csp: { connectDomains: ["https://api.example"] } },
        },
        hostContext: { theme: "dark", displayMode: "inline", availableDisplayModes: ["inline"], toolInfo: { tool } },
      },
    });
    expect(methods()).toEqual([]);
    tell("ui/notifications/initialized");
    tell("ui/notifications/initialized");
    await view.ready;
    expect(methods()).toEqual(["ui/notifications/tool-input", "ui/notifications/tool-result"]);
    expect(frame.sent[1].message.params).toEqual({ arguments: { location: "Lisbon" } });
    expect(frame.sent[1].target).toBe("*");
    view.toolCancelled();
    view.toolCancelled("Stopped");
    expect(frame.sent.slice(-2).map((each) => each.message.params)).toEqual([{ reason: "" }, { reason: "Stopped" }]);
  });

  it("sends a partial input only until the full one, and an empty input before a bare result", async () => {
    const { view, tell, methods, frame } = mount();
    tell("ui/notifications/initialized");
    await view.ready;
    view.toolInputPartial({ loc: "Lis" });
    view.toolResult({ content: [] });
    view.toolInputPartial({ loc: "Lisbon" });
    expect(methods()).toEqual([
      "ui/notifications/tool-input-partial",
      "ui/notifications/tool-input",
      "ui/notifications/tool-result",
    ]);
    expect(frame.sent[1].message.params).toEqual({ arguments: {} });
  });

  it("answers ping and passes tool calls and reads to the server", async () => {
    const calls = server();
    const { ask } = mount({ server: calls });
    expect(await ask("ping")).toMatchObject({ result: {} });
    expect(await ask("tools/call", { name: "get_weather", arguments: { location: "Porto" } })).toMatchObject({
      result: { content: [{ type: "text", text: "ran get_weather" }] },
    });
    expect(calls.callTool).toHaveBeenCalledWith({ name: "get_weather", arguments: { location: "Porto" } });
    await ask("tools/call", { name: "refresh", arguments: [1] });
    expect(calls.callTool).toHaveBeenLastCalledWith({ name: "refresh", arguments: {} });
    expect(await ask("resources/read", { uri: "ui://weather/data" })).toMatchObject({
      result: { contents: [{ uri: "ui://weather/data", text: "data" }] },
    });
  });

  it("refuses malformed calls, tools the host keeps from the view, and unknown methods", async () => {
    const allowTool = vi.fn(async (name: string) => name !== "delete_all");
    const { ask } = mount({ allowTool });
    expect(await ask("tools/call", {})).toMatchObject({ error: { code: -32602 } });
    expect(await ask("tools/call", { name: "delete_all" })).toMatchObject({
      error: { code: -32000, message: "This view can't call delete_all." },
    });
    expect(await ask("resources/read", { uri: "" })).toMatchObject({ error: { code: -32602 } });
    expect(await ask("sampling/createMessage", {})).toMatchObject({
      error: { code: -32601, message: "sampling/createMessage isn't supported." },
    });
  });

  it("passes on the server's failures as JSON-RPC errors", async () => {
    const { ask } = mount({
      server: server({
        callTool: async () => {
          throw new Error("Weather service down");
        },
        readResource: async () => {
          throw "gone";
        },
      }),
    });
    expect(await ask("tools/call", { name: "get_weather" })).toMatchObject({
      error: { code: -32000, message: "Weather service down" },
    });
    expect(await ask("resources/read", { uri: "ui://x" })).toMatchObject({ error: { code: -32000, message: "gone" } });
  });

  it("opens only web links, through the host, and says when the host offers none", async () => {
    const opened: string[] = [];
    const host = mount({ onOpenLink: (url) => void opened.push(url) });
    expect(await host.ask("ui/open-link", { url: "https://example.com/a" })).toMatchObject({ result: {} });
    expect(await host.ask("ui/open-link", { url: "mailto:a@b.c" })).toMatchObject({ result: {} });
    expect(await host.ask("ui/open-link", { url: "javascript:alert(1)" })).toMatchObject({ error: { code: -32602 } });
    expect(await host.ask("ui/open-link", { url: "not a url" })).toMatchObject({ error: { code: -32602 } });
    expect(await host.ask("ui/open-link", { url: 5 })).toMatchObject({ error: { code: -32602 } });
    expect(opened).toEqual(["https://example.com/a", "mailto:a@b.c"]);
    const none = mount();
    expect(await none.ask("ui/open-link", { url: "https://example.com" })).toMatchObject({
      error: { code: -32601, message: "Misty doesn't offer this here." },
    });
    expect(await none.ask("ui/message", { content: [] })).toMatchObject({ error: { code: -32601 } });
    expect(await none.ask("ui/update-model-context", {})).toMatchObject({ error: { code: -32601 } });
  });

  it("hands messages and model context to the host", async () => {
    const onMessage = vi.fn();
    const onModelContext = vi.fn();
    const { ask } = mount({ onMessage, onModelContext });
    await ask("ui/message", { content: [{ type: "text", text: "Plan my trip" }] });
    await ask("ui/message", { role: "assistant", content: "x" });
    expect(onMessage.mock.calls.map(([message]) => message)).toEqual([
      { role: "user", content: [{ type: "text", text: "Plan my trip" }] },
      { role: "assistant", content: "x" },
    ]);
    expect(await ask("ui/update-model-context", { structuredContent: { city: "Lisbon" } })).toMatchObject({ result: {} });
    expect(onModelContext).toHaveBeenCalledWith({ structuredContent: { city: "Lisbon" } });
  });

  it("changes display mode as the host decides, telling the view of the change", async () => {
    const { ask, tell, view, frame } = mount({
      hostContext: { availableDisplayModes: ["inline", "fullscreen"] },
      onDisplayMode: async (mode) => (mode === "pip" ? "inline" : mode),
    });
    await ask("ui/initialize", {});
    tell("ui/notifications/initialized");
    await view.ready;
    expect(await ask("ui/request-display-mode", { mode: "fullscreen" })).toMatchObject({ result: { mode: "fullscreen" } });
    expect(frame.sent.find((each) => each.message.method === "ui/notifications/host-context-changed")?.message.params).toEqual({
      displayMode: "fullscreen",
    });
    expect(await ask("ui/request-display-mode", { mode: "pip" })).toMatchObject({ result: { mode: "inline" } });
    expect(await ask("ui/request-display-mode", { mode: "huge" })).toMatchObject({ error: { code: -32602 } });
    const fixed = mount();
    expect(await fixed.ask("ui/request-display-mode", { mode: "fullscreen" })).toMatchObject({ result: { mode: "inline" } });
  });

  it("sizes the frame to the view, up to a fixed height the host sets", () => {
    const onSize = vi.fn();
    const { frame, tell, view } = mount({ onSize });
    tell("ui/notifications/size-changed", { height: 120.2, width: 300 });
    expect(frame.style.height).toBe("121px");
    expect(onSize).toHaveBeenLastCalledWith({ width: 300, height: 120.2 });
    tell("ui/notifications/size-changed", { height: -5 });
    expect(frame.style.height).toBe("0px");
    tell("ui/notifications/size-changed", { height: Number.NaN, width: "wide" });
    expect(onSize).toHaveBeenLastCalledWith({});
    view.setHostContext({ containerDimensions: { height: 400 } });
    expect(frame.style.height).toBe("400px");
    expect(frame.style.maxHeight).toBe("");
    tell("ui/notifications/size-changed", { height: 50 });
    expect(frame.style.height).toBe("400px");
  });

  it("logs the view's messages, and reports a host handler that throws", () => {
    const onLog = vi.fn();
    const onError = vi.fn();
    const { tell } = mount({
      onLog,
      onError,
      onSize: () => {
        throw "size broke";
      },
    });
    tell("notifications/message", { level: "info", data: "hello" });
    expect(onLog).toHaveBeenCalledWith({ level: "info", data: "hello" });
    tell("ui/notifications/size-changed", { height: 10 });
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(onError.mock.calls[0][0].message).toBe("size broke");
    tell("ui/notifications/something-new", {});
  });

  it("only tells the view of host context changes once it asked to initialize", async () => {
    const { view, ask, tell, methods } = mount();
    view.setHostContext({ theme: "light" });
    tell("ui/notifications/initialized");
    await view.ready;
    expect(methods()).toEqual([]);
    const reply = await ask("ui/initialize", {});
    expect(reply).toMatchObject({ result: { hostContext: { theme: "light" } } });
    view.setHostContext({ theme: "dark" });
    expect(methods()).toEqual(["ui/notifications/host-context-changed"]);
  });

  it("ignores messages from other windows, other protocols and stray answers", async () => {
    const onLog = vi.fn();
    const { dom, frame, tell } = mount({ onLog });
    dom.say(frame, { jsonrpc: "2.0", method: "notifications/message", params: {} }, "null", {});
    dom.say(frame, { method: "notifications/message", params: {} });
    dom.say(frame, "text");
    dom.say(frame, { jsonrpc: "2.0", id: 999, result: {} });
    dom.say(frame, { jsonrpc: "2.0", id: "x", result: {} });
    tell("ui/notifications/sandbox-proxy-ready");
    tell("ui/notifications/sandbox-anything");
    await tick();
    expect(onLog).not.toHaveBeenCalled();
    expect(frame.sent).toEqual([]);
  });

  it("asks the view to tear down on close, then removes the frame and stops listening", async () => {
    const { view, frame, tell, dom } = mount();
    tell("ui/notifications/initialized");
    await view.ready;
    const closing = view.close("Done");
    await tick(1);
    const teardown = frame.sent.find((each) => each.message.method === "ui/resource-teardown")!.message;
    expect(teardown.params).toEqual({ reason: "Done" });
    dom.say(frame, { jsonrpc: "2.0", id: teardown.id, result: {} });
    await closing;
    expect(frame.removed).toBe(true);
    expect(dom.listeners.size).toBe(0);
    view.toolInput({});
    view.setHostContext({ theme: "light" });
    expect(frame.sent).toHaveLength(1);
    await view.close();
  });

  it("closes after a moment when the view never answers its teardown, or refuses it", async () => {
    vi.useFakeTimers();
    const slow = mount();
    slow.tell("ui/notifications/initialized");
    await slow.view.ready;
    const closing = slow.view.close();
    await vi.advanceTimersByTimeAsync(3000);
    await closing;
    expect(slow.frame.removed).toBe(true);
    vi.useRealTimers();

    const refusing = mount();
    refusing.tell("ui/notifications/initialized");
    await refusing.view.ready;
    const ending = refusing.view.close();
    await tick(1);
    const asked = refusing.frame.sent.at(-1)!.message;
    refusing.dom.say(refusing.frame, { jsonrpc: "2.0", id: asked.id, error: { code: -1, message: "no" } });
    await ending;
    expect(refusing.frame.removed).toBe(true);
  });

  it("removes a view that never initialized at once", async () => {
    const { view, frame } = mount();
    await view.close();
    expect(frame.removed).toBe(true);
    expect(frame.sent).toEqual([]);
  });

  it("runs the page through a sandbox proxy on another origin, handing it the HTML once", async () => {
    const { dom, frame, view, ask } = mount({
      sandbox: { url: "https://sandbox.example/proxy.html" },
      resource: resource({ meta: { csp: { connectDomains: ["https://api.example"] }, permissions: { camera: {} } } }),
      grant: { camera: {} },
    });
    expect(frame.src).toBe("https://sandbox.example/proxy.html");
    expect(frame.srcdoc).toBe("");
    expect(frame.attributes.sandbox).toBe("allow-scripts allow-same-origin allow-forms");
    expect(frame.attributes.allow).toBeUndefined();
    dom.say(frame, { jsonrpc: "2.0", method: "ui/notifications/sandbox-proxy-ready" }, "https://elsewhere.example");
    expect(frame.sent).toEqual([]);
    const ready = { jsonrpc: "2.0", method: "ui/notifications/sandbox-proxy-ready" };
    dom.say(frame, ready, "https://sandbox.example");
    dom.say(frame, ready, "https://sandbox.example");
    expect(frame.sent).toEqual([
      {
        target: "https://sandbox.example",
        message: {
          jsonrpc: "2.0",
          method: "ui/notifications/sandbox-resource-ready",
          params: { html: resource().html, csp: { connectDomains: ["https://api.example"] }, permissions: { camera: {} } },
        },
      },
    ]);
    dom.say(frame, { jsonrpc: "2.0", method: "ui/notifications/initialized" }, "https://sandbox.example");
    await view.ready;
    expect(await ask("ping")).toBeUndefined();
  });
});

function fakeMisty(theme: Theme = { mode: "dark", tokens: {}, fonts: { sans: "Inter", mono: "Mono" } }) {
  const themes = new Set<(theme: Theme) => void>();
  const upstream: FrameTransport & { sent: McpMessage[]; started: number; closed: number } = {
    sent: [],
    started: 0,
    closed: 0,
    async start() {
      upstream.started += 1;
    },
    async send(message) {
      upstream.sent.push(message);
    },
    async close() {
      upstream.closed += 1;
      upstream.onclose?.();
    },
  };
  return {
    upstream,
    setTheme(next: Theme) {
      for (const listener of themes) listener(next);
    },
    misty: {
      mcpTransport: () => upstream,
      theme: () => theme,
      onTheme(listener: (theme: Theme) => void) {
        themes.add(listener);
        return () => themes.delete(listener);
      },
    },
  };
}

type ServerHandler = (params: Record<string, unknown>) => unknown;

function fakeServer(handlers: Record<string, ServerHandler>) {
  const heard: Record<string, unknown>[] = [];
  const transport: FrameTransport & { started: boolean; closed: boolean } = {
    started: false,
    closed: false,
    async start() {
      transport.started = true;
    },
    async send(message) {
      const body = message as Record<string, unknown>;
      heard.push(body);
      if (typeof body.method !== "string" || body.id === undefined) return;
      const handler = handlers[body.method];
      setTimeout(() => {
        try {
          if (!handler) throw new Error(`No ${body.method}`);
          transport.onmessage?.({ jsonrpc: "2.0", id: body.id, result: handler((body.params ?? {}) as Record<string, unknown>) });
        } catch (error) {
          transport.onmessage?.({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: (error as Error).message } });
        }
      }, 0);
    },
    async close() {
      transport.closed = true;
    },
  };
  return { transport, heard };
}

const UI = "ui://weather/view";
const weatherTool = { name: "get_weather", title: "Weather", _meta: { ui: { resourceUri: UI } } };
const appOnly = { name: "refresh", _meta: { ui: { visibility: ["app"] } } };
const modelOnly = { name: "secret", _meta: { ui: { visibility: ["model"] } } };

function pageDom() {
  const dom = fakeDom("https://app-1.misty.local/index.html");
  const observed: unknown[] = [];
  let disconnected = 0;
  const body = { style: {} as Record<string, string>, ownerDocument: dom.doc, appendChild: dom.container.appendChild, clientWidth: 0, clientHeight: 0 };
  const documentElement = { style: {} as Record<string, string> };
  vi.stubGlobal("window", dom.win);
  vi.stubGlobal("document", { body, documentElement, defaultView: dom.win, createElement: dom.doc.createElement });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(readonly callback: () => void) {}
      observe(target: unknown) {
        observed.push(target);
      }
      disconnect() {
        disconnected += 1;
      }
    },
  );
  return { dom, body, documentElement, observed, disconnects: () => disconnected };
}

const viewHtml = { contents: [{ uri: UI, mimeType: MCP_APP_MIME_TYPE, text: "<p>Weather</p>", _meta: { ui: { csp: { connectDomains: ["https://api.example"] } } } }] };

async function startPage(handlers: Record<string, ServerHandler>, options: Parameters<typeof hostMcpAppPage>[1] = {}) {
  const misty = fakeMisty();
  const page = hostMcpAppPage(misty.misty, options);
  const mcp = fakeServer(handlers);
  const stop = await connectMcpAppServer(page, mcp.transport);
  misty.upstream.onmessage?.({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: { roots: {} } } });
  await tick();
  return { misty, page, mcp, stop };
}

describe("hostMcpAppPage", () => {
  it("tells Misty's initialize the page shows MCP Apps, then draws the view a tool links in a proxied frame", async () => {
    const { dom, observed } = pageDom();
    const container = dom.container;
    const { misty, page, mcp } = await startPage(
      {
        initialize: () => ({ protocolVersion: "2025-06-18", capabilities: {} }),
        "tools/list": () => ({ tools: [weatherTool, appOnly, modelOnly, { title: "nameless" }, "junk"] }),
        "resources/read": () => viewHtml,
      },
      { container },
    );
    expect(misty.upstream.started).toBe(1);
    expect(mcp.transport.started).toBe(true);
    expect(mcp.heard[0]).toMatchObject({
      method: "initialize",
      params: { capabilities: { roots: {}, extensions: { [MCP_APPS_EXTENSION]: { mimeTypes: [MCP_APP_MIME_TYPE] } } } },
    });
    expect(misty.upstream.sent[0]).toMatchObject({ id: 1, result: { protocolVersion: "2025-06-18" } });
    const view = await page.view;
    expect(view).not.toBeNull();
    const frame = dom.frames[0];
    expect(frame.title).toBe("Weather");
    expect(frame.src.startsWith(`https://app-1.misty.local${MCP_APP_VIEW_PATH}?csp=`)).toBe(true);
    expect(decodeURIComponent(frame.src.split("csp=")[1])).toBe(JSON.stringify({ connectDomains: ["https://api.example"] }));
    expect(observed).toEqual([container]);
    expect(misty.upstream.sent.some((message) => String((message as { id?: unknown }).id).startsWith("misty-view:"))).toBe(false);
    await page.close();
  });

  it("lets the view call only app-callable tools of the page's server, and read its resources", async () => {
    const { dom } = pageDom();
    const { page } = await startPage(
      {
        initialize: () => ({}),
        "tools/list": () => ({ tools: [weatherTool, appOnly, modelOnly] }),
        "resources/read": (params) => (params.uri === UI ? viewHtml : { contents: [{ uri: params.uri, text: "data" }] }),
        "tools/call": (params) => ({ content: [{ type: "text", text: `ran ${String(params.name)}` }] }),
      },
      { container: dom.container },
    );
    await page.view;
    const frame = dom.frames[0];
    const origin = "https://app-1.misty.local";
    const ask = async (id: number, method: string, params: unknown) => {
      dom.say(frame, { jsonrpc: "2.0", id, method, params }, origin);
      await tick(6);
      return frame.sent.find((each) => each.message.id === id)?.message;
    };
    expect(await ask(1, "tools/call", { name: "refresh" })).toMatchObject({ result: { content: [{ text: "ran refresh" }] } });
    expect(await ask(2, "tools/call", { name: "secret" })).toMatchObject({ error: { message: "This view can't call secret." } });
    expect(await ask(3, "tools/call", { name: "unknown" })).toMatchObject({ error: { code: -32000 } });
    expect(await ask(4, "resources/read", { uri: "ui://weather/data" })).toMatchObject({ result: { contents: [{ text: "data" }] } });
    await page.close();
  });

  it("shows an agent's call of the linked tool in the view: input, then result or cancellation", async () => {
    const { dom } = pageDom();
    const { misty, page } = await startPage(
      { initialize: () => ({}), "tools/list": () => ({ tools: [weatherTool, appOnly] }), "resources/read": () => viewHtml },
      { container: dom.container },
    );
    await page.view;
    const frame = dom.frames[0];
    dom.say(frame, { jsonrpc: "2.0", method: "ui/notifications/initialized" }, "https://app-1.misty.local");
    page.transport.onmessage = vi.fn();
    misty.upstream.onmessage?.({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "get_weather", arguments: { city: "Faro" } } });
    misty.upstream.onmessage?.({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "refresh" } });
    misty.upstream.onmessage?.({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "get_weather" } });
    await page.transport.send({ jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: "Sun" }] } });
    await page.transport.send({ jsonrpc: "2.0", id: 8, result: {} });
    await page.transport.send({ jsonrpc: "2.0", id: 9, error: { code: -1, message: "Cancelled by the agent" } });
    const told = frame.sent.filter((each) => typeof each.message.method === "string").map((each) => [each.message.method, each.message.params]);
    expect(told).toEqual([
      ["ui/notifications/tool-input", { arguments: { city: "Faro" } }],
      ["ui/notifications/tool-input", { arguments: {} }],
      ["ui/notifications/tool-result", { content: [{ type: "text", text: "Sun" }] }],
      ["ui/notifications/tool-cancelled", { reason: "Cancelled by the agent" }],
    ]);
    expect(misty.upstream.sent.map((message) => (message as { id?: unknown }).id)).toEqual([1, 7, 8, 9]);
    const closing = page.close();
    await tick(1);
    const teardown = frame.sent.at(-1)!.message;
    expect(teardown).toMatchObject({ method: "ui/resource-teardown", params: { reason: "The app closed." } });
    dom.say(frame, { jsonrpc: "2.0", id: teardown.id, result: {} }, "https://app-1.misty.local");
    await closing;
    expect(frame.removed).toBe(true);
  });

  it("follows Misty's theme and the container's size", async () => {
    const { dom } = pageDom();
    const holder = dom.container;
    const misty = fakeMisty();
    const page = hostMcpAppPage(misty.misty, { container: holder });
    const mcp = fakeServer({ initialize: () => ({}), "tools/list": () => ({ tools: [weatherTool] }), "resources/read": () => viewHtml });
    await connectMcpAppServer(page, mcp.transport);
    misty.upstream.onmessage?.({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    await page.view;
    const frame = dom.frames[0];
    const origin = "https://app-1.misty.local";
    dom.say(frame, { jsonrpc: "2.0", id: 1, method: "ui/initialize", params: {} }, origin);
    await tick();
    expect(frame.sent[0].message.result).toMatchObject({
      hostContext: { theme: "dark", platform: "desktop", containerDimensions: { width: 320, height: 240 } },
    });
    dom.say(frame, { jsonrpc: "2.0", method: "ui/notifications/initialized" }, origin);
    misty.setTheme({ mode: "light", tokens: { "--misty-theme-bg": "white" }, fonts: { sans: "S", mono: "M" } });
    expect(frame.sent.at(-1)!.message).toMatchObject({
      method: "ui/notifications/host-context-changed",
      params: { theme: "light", styles: { variables: { "--color-background-primary": "white" } } },
    });
    const closing = page.close();
    await tick(1);
    const teardown = frame.sent.at(-1)!.message;
    dom.say(frame, { jsonrpc: "2.0", id: teardown.id, error: { code: -32601, message: "no teardown" } }, origin);
    await closing;
    expect(frame.removed).toBe(true);
  });

  it("fills the page when no container is given, and opens links in a new window", async () => {
    const { dom, body, documentElement } = pageDom();
    const { page } = await startPage({
      initialize: () => ({}),
      "tools/list": () => ({ tools: [weatherTool] }),
      "resources/read": () => viewHtml,
    });
    await page.view;
    expect(body.style).toMatchObject({ margin: "0", height: "100%", overflow: "hidden" });
    expect(documentElement.style.height).toBe("100%");
    const frame = dom.frames[0];
    const origin = "https://app-1.misty.local";
    dom.say(frame, { jsonrpc: "2.0", id: 1, method: "ui/open-link", params: { url: "https://example.com" } }, origin);
    await tick();
    expect(dom.win.open).toHaveBeenCalledWith("https://example.com", "_blank", "noopener,noreferrer");
    dom.say(frame, { jsonrpc: "2.0", id: 2, method: "ui/initialize", params: {} }, origin);
    await tick();
    expect(frame.sent.at(-1)!.message.result).toMatchObject({ hostContext: { containerDimensions: { width: 800, height: 600 } } });
    await page.close();
    expect(frame.removed).toBe(true);
  });

  it("pages through the tool list and refreshes it when the server says it changed", async () => {
    pageDom();
    let listed = 0;
    const { page, mcp } = await startPage(
      {
        initialize: () => ({}),
        "tools/list": (params) => {
          listed += 1;
          return params.cursor ? { tools: [weatherTool] } : { tools: [appOnly], nextCursor: "2" };
        },
        "resources/read": () => viewHtml,
      },
      { container: fakeDom().container },
    );
    expect(await page.view).not.toBeNull();
    expect(listed).toBe(2);
    mcp.transport.onmessage?.({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    await tick(6);
    expect(listed).toBe(4);
    await page.close();
  });

  it("falls back to the named resource, or the first ui:// resource listed", async () => {
    pageDom();
    const reads: unknown[] = [];
    const named = await startPage(
      {
        initialize: () => ({}),
        "tools/list": () => ({ tools: [] }),
        "resources/read": (params) => (reads.push(params.uri), { contents: [{ uri: params.uri, mimeType: MCP_APP_MIME_TYPE, text: "x" }] }),
      },
      { container: fakeDom().container, resource: "ui://chosen", title: "Chosen" },
    );
    expect(await named.page.view).not.toBeNull();
    expect(reads).toEqual(["ui://chosen"]);
    await named.page.close();

    const listed = await startPage(
      {
        initialize: () => ({}),
        "tools/list": () => ({ tools: [] }),
        "resources/list": () => ({
          resources: [
            { uri: "https://no", mimeType: MCP_APP_MIME_TYPE },
            { uri: "ui://plain", mimeType: "text/html" },
            "junk",
            { uri: "ui://found", mimeType: MCP_APP_MIME_TYPE },
          ],
        }),
        "resources/read": (params) => (reads.push(params.uri), { contents: [{ uri: params.uri, mimeType: MCP_APP_MIME_TYPE, text: "x" }] }),
      },
      { container: fakeDom().container },
    );
    expect(await listed.page.view).not.toBeNull();
    expect(reads.at(-1)).toBe("ui://found");
    await listed.page.close();
  });

  it("shows no view when the server links no UI, and reports a resource that isn't one", async () => {
    pageDom();
    const none = await startPage({ initialize: () => ({}), "tools/list": () => ({ tools: [appOnly] }) }, { container: fakeDom().container });
    await expect(none.page.view).resolves.toBeNull();
    await none.page.close();

    const onError = vi.fn();
    const broken = await startPage(
      {
        initialize: () => ({}),
        "tools/list": () => ({ tools: [weatherTool] }),
        "resources/read": () => ({ contents: [{ uri: UI, mimeType: "text/plain", text: "x" }] }),
      },
      { container: fakeDom().container, onError },
    );
    await expect(broken.page.view).rejects.toThrow("is not an MCP App");
    expect(onError.mock.calls[0][0].message).toContain("is not an MCP App");
  });

  it("stops what it waits for when the page closes before the view is drawn", async () => {
    pageDom();
    const misty = fakeMisty();
    const onError = vi.fn();
    const page = hostMcpAppPage(misty.misty, { container: fakeDom().container, onError });
    page.transport.onmessage = vi.fn();
    await page.transport.start();
    misty.upstream.onmessage?.({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    await page.transport.send({ jsonrpc: "2.0", id: 1, result: {} });
    await tick();
    await page.close();
    await page.close();
    await expect(page.view).rejects.toThrow("The app closed.");
    expect(onError).toHaveBeenCalled();
  });

  it("passes the upstream's errors and close on, and ends both sides together", async () => {
    pageDom();
    const { misty, page, mcp, stop } = await startPage({ initialize: () => ({}), "tools/list": () => ({ tools: [] }) }, { container: fakeDom().container });
    const errors: Error[] = [];
    page.transport.onerror = (error) => errors.push(error);
    misty.upstream.onerror?.(new Error("frame broke"));
    expect(errors.map((error) => error.message)).toEqual(["frame broke"]);
    mcp.transport.onmessage?.({ jsonrpc: "2.0", method: "notifications/message", params: {} });
    await tick();
    expect(misty.upstream.sent.at(-1)).toMatchObject({ method: "notifications/message" });
    misty.upstream.onclose?.();
    expect(mcp.transport.closed).toBe(true);
    await stop();
    await page.transport.close();
    expect(misty.upstream.closed).toBe(1);
  });

  it("reports a message the server can't take", async () => {
    pageDom();
    const misty = fakeMisty();
    const page = hostMcpAppPage(misty.misty, { container: fakeDom().container });
    const failing: FrameTransport = {
      start: async () => undefined,
      send: async () => {
        throw "refused";
      },
      close: async () => undefined,
    };
    await connectMcpAppServer(page, failing);
    const errors: Error[] = [];
    page.transport.onerror = (error) => errors.push(error);
    misty.upstream.onmessage?.({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    misty.upstream.onmessage?.("not an object" as never);
    await tick();
    expect(errors.map((error) => error.message)).toEqual(["refused", "refused"]);
    await page.close();
  });
});

const sse = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });

describe("httpMcpServer", () => {
  it("posts each message as JSON and passes on JSON answers, keeping the session id", async () => {
    const asked: { method: string; headers: Record<string, string>; body?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, init: RequestInit) => {
        asked.push({ method: String(init.method), headers: init.headers as Record<string, string>, body: init.body as string });
        if (init.method === "DELETE") return new Response(null, { status: 204 });
        if (asked.length === 1)
          return Response.json([{ jsonrpc: "2.0", id: 1, result: {} }, 5], { headers: { "mcp-session-id": "s1" } });
        return new Response(null, { status: 202 });
      }),
    );
    const server = httpMcpServer("http://127.0.0.1:4321/mcp");
    const heard: unknown[] = [];
    let closes = 0;
    server.onmessage = (message) => heard.push(message);
    server.onclose = () => (closes += 1);
    await server.start();
    await server.send({ jsonrpc: "2.0", id: 1, method: "initialize" });
    await server.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(heard).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
    expect(asked[0].headers).toMatchObject({ "content-type": "application/json", accept: "application/json, text/event-stream" });
    expect(asked[0].headers["mcp-session-id"]).toBeUndefined();
    expect(asked[1].headers["mcp-session-id"]).toBe("s1");
    expect(JSON.parse(asked[0].body!)).toEqual({ jsonrpc: "2.0", id: 1, method: "initialize" });
    await server.close();
    await server.close();
    expect(asked.at(-1)).toMatchObject({ method: "DELETE", headers: { "mcp-session-id": "s1" } });
    expect(closes).toBe(1);
    await expect(server.send({})).rejects.toThrow("connection is closed");
  });

  it("reads an event-stream answer event by event, reporting one that isn't JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          sse([
            'event: message\r\ndata: {"jsonrpc":"2.0","id":1,\r\ndata: "result":{"a":1}}\r\n\r\n',
            ": keepalive\n\n",
            "data: not json\n\n",
            'data:{"jsonrpc":"2.0","method":"notifications/progress"}\n\n',
          ]),
          { headers: { "content-type": "text/event-stream" } },
        ),
      ),
    );
    const server = httpMcpServer(new URL("http://127.0.0.1:4321/mcp"));
    const heard: unknown[] = [];
    const errors: Error[] = [];
    server.onmessage = (message) => heard.push(message);
    server.onerror = (error) => errors.push(error);
    await server.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    await tick();
    expect(heard).toEqual([
      { jsonrpc: "2.0", id: 1, result: { a: 1 } },
      { jsonrpc: "2.0", method: "notifications/progress" },
    ]);
    expect(errors.map((error) => error.message)).toEqual(["The app's MCP server sent an event that isn't JSON."]);
    await server.close();
  });

  it("fails a send the server refuses or can't be reached for", async () => {
    const fetcher = vi.fn(async () => new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", fetcher);
    const server = httpMcpServer("http://127.0.0.1:4321/mcp");
    await expect(server.send({})).rejects.toThrow("The app's MCP server answered 500.");
    fetcher.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(server.send({})).rejects.toThrow("fetch failed");
    fetcher.mockRejectedValueOnce("offline");
    await expect(server.send({})).rejects.toThrow("offline");
    fetcher.mockResolvedValueOnce(new Response("plain", { headers: { "content-type": "text/plain" } }));
    await expect(server.send({})).resolves.toBeUndefined();
    await server.close();
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("aborts open event streams when it closes, without reporting them", async () => {
    let aborted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, init: RequestInit) => {
        init.signal?.addEventListener("abort", () => (aborted = true));
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            init.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
          },
        });
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      }),
    );
    const server = httpMcpServer("http://127.0.0.1:4321/mcp");
    const errors: Error[] = [];
    server.onerror = (error) => errors.push(error);
    await server.send({ jsonrpc: "2.0", id: 1, method: "tools/call" });
    await server.close();
    await tick();
    expect(aborted).toBe(true);
    expect(errors).toEqual([]);
  });

  it("reports a stream that breaks while open", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new Error("connection reset"));
          },
        });
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      }),
    );
    const server = httpMcpServer("http://127.0.0.1:4321/mcp");
    const errors: Error[] = [];
    server.onerror = (error) => errors.push(error);
    await server.send({});
    await tick();
    expect(errors.map((error) => error.message)).toEqual(["connection reset"]);
  });
});

describe("the frame transport", () => {
  it("carries MCP messages over the connection and closes with it", async () => {
    const { connection, host, received, wait } = pair();
    const transport = createFrameTransport(connection);
    const heard: unknown[] = [];
    const closes: number[] = [];
    transport.onmessage = (message) => heard.push(message);
    transport.onclose = () => closes.push(1);
    await transport.start();
    await transport.send({ jsonrpc: "2.0", id: 1, method: "ping" });
    host.postMessage({ t: "mcp", message: { jsonrpc: "2.0", id: 1, result: {} } });
    await wait();
    expect(received).toEqual([{ t: "mcp", message: { jsonrpc: "2.0", id: 1, method: "ping" } }]);
    expect(heard).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
    await transport.close();
    host.postMessage({ t: "mcp", message: { jsonrpc: "2.0", id: 2, result: {} } });
    await wait();
    expect(heard).toHaveLength(1);
    expect(closes).toEqual([1]);
    connection.close();
    expect(closes).toEqual([1]);
  });
});
