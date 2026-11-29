import type { Misty } from "./client.js";
import type { FrameTransport, McpMessage } from "./mcp.js";
import type { Theme } from "./types.js";

export const MCP_APPS_EXTENSION = "io.modelcontextprotocol/ui";
export const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";
export const MCP_APPS_PROTOCOL_VERSION = "2026-01-26";

export type McpAppVisibility = "model" | "app";
export type McpAppDisplayMode = "inline" | "fullscreen" | "pip";

export interface McpAppCsp {
  connectDomains?: string[];
  resourceDomains?: string[];
  frameDomains?: string[];
  baseUriDomains?: string[];
}

export interface McpAppPermissions {
  camera?: object;
  microphone?: object;
  geolocation?: object;
  clipboardWrite?: object;
}

export interface McpAppResourceMeta {
  csp?: McpAppCsp;
  permissions?: McpAppPermissions;
  domain?: string;
  prefersBorder?: boolean;
}

export interface McpAppTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface McpContent {
  type: string;
  [key: string]: unknown;
}

export interface McpCallToolResult {
  content?: McpContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface McpResourceContents {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
  _meta?: Record<string, unknown>;
}

export interface McpReadResourceResult {
  contents: McpResourceContents[];
  [key: string]: unknown;
}

export interface McpAppsServer {
  callTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<McpCallToolResult>;
  readResource(params: { uri: string }): Promise<McpReadResourceResult>;
}

export interface McpAppResource {
  uri: string;
  html: string;
  meta: McpAppResourceMeta;
}

export interface McpAppContainerDimensions {
  height?: number;
  maxHeight?: number;
  width?: number;
  maxWidth?: number;
}

export interface McpAppHostContext {
  toolInfo?: { id?: string | number; tool: McpAppTool };
  theme?: "light" | "dark";
  styles?: { variables?: Record<string, string | undefined>; css?: { fonts?: string } };
  displayMode?: McpAppDisplayMode;
  availableDisplayModes?: McpAppDisplayMode[];
  containerDimensions?: McpAppContainerDimensions;
  locale?: string;
  timeZone?: string;
  userAgent?: string;
  platform?: "web" | "desktop" | "mobile";
  deviceCapabilities?: { touch?: boolean; hover?: boolean };
  safeAreaInsets?: { top: number; right: number; bottom: number; left: number };
  [key: string]: unknown;
}

export interface McpAppMessage {
  role: string;
  content: unknown;
}

export interface McpAppModelContext {
  content?: McpContent[];
  structuredContent?: Record<string, unknown>;
}

export interface McpAppLog {
  level?: string;
  logger?: string;
  data?: unknown;
}

export interface McpAppOptions {
  container: HTMLElement;
  server: McpAppsServer;
  resource: McpAppResource;
  tool?: McpAppTool;
  toolInput?: Record<string, unknown>;
  toolResult?: McpCallToolResult;
  title?: string;
  sandbox?: { url: string };
  grant?: McpAppPermissions;
  hostInfo?: { name: string; version: string };
  hostContext?: McpAppHostContext;
  allowTool?: (name: string) => boolean | Promise<boolean>;
  onOpenLink?: (url: string) => void | Promise<void>;
  onMessage?: (message: McpAppMessage) => void | Promise<void>;
  onModelContext?: (context: McpAppModelContext) => void | Promise<void>;
  onDisplayMode?: (mode: McpAppDisplayMode) => McpAppDisplayMode | Promise<McpAppDisplayMode>;
  onLog?: (entry: McpAppLog) => void;
  onSize?: (size: { width?: number; height?: number }) => void;
  onError?: (error: Error) => void;
}

export interface McpAppView {
  readonly frame: HTMLIFrameElement;
  readonly ready: Promise<void>;
  toolInput(args: Record<string, unknown>): void;
  toolInputPartial(args: Record<string, unknown>): void;
  toolResult(result: McpCallToolResult): void;
  toolCancelled(reason?: string): void;
  setHostContext(change: Partial<McpAppHostContext>): void;
  close(reason?: string): Promise<void>;
}

const NOT_FOUND = -32601;
const INVALID = -32602;
const FAILED = -32000;
const TEARDOWN_WAIT_MS = 3000;
const PROXY_READY = "ui/notifications/sandbox-proxy-ready";
const RESOURCE_READY = "ui/notifications/sandbox-resource-ready";

const permissionFeatures: Record<keyof McpAppPermissions, string> = {
  camera: "camera",
  microphone: "microphone",
  geolocation: "geolocation",
  clipboardWrite: "clipboard-write",
};

class McpAppError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

export function toolUiResource(tool: { _meta?: Record<string, unknown> } | undefined): string | undefined {
  const meta = record(tool?._meta);
  const nested = record(meta?.ui)?.resourceUri;
  const uri = typeof nested === "string" ? nested : meta?.["ui/resourceUri"];
  return typeof uri === "string" && uri.startsWith("ui://") ? uri : undefined;
}

export function toolVisibility(tool: { _meta?: Record<string, unknown> } | undefined): McpAppVisibility[] {
  const listed = record(record(tool?._meta)?.ui)?.visibility;
  if (!Array.isArray(listed)) return ["model", "app"];
  return listed.filter((item): item is McpAppVisibility => item === "model" || item === "app");
}

export const visibleToModel = (tool: { _meta?: Record<string, unknown> } | undefined): boolean =>
  toolVisibility(tool).includes("model");

export const callableByApp = (tool: { _meta?: Record<string, unknown> } | undefined): boolean =>
  toolVisibility(tool).includes("app");

export function mcpAppsCapability(): { extensions: Record<string, { mimeTypes: string[] }> } {
  return { extensions: { [MCP_APPS_EXTENSION]: { mimeTypes: [MCP_APP_MIME_TYPE] } } };
}

const sameMime = (value: string | undefined) =>
  (value ?? "").replace(/\s+/g, "").toLowerCase() === MCP_APP_MIME_TYPE;

function decodeBase64(text: string): string {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder().decode(bytes);
}

export function mcpAppResourceOf(uri: string, read: McpReadResourceResult): McpAppResource {
  if (!uri.startsWith("ui://")) throw new Error(`${uri} is not a ui:// resource.`);
  const contents = Array.isArray(read?.contents) ? read.contents : [];
  const content = contents.find((item) => item?.uri === uri) ?? contents[0];
  if (!content) throw new Error(`The server returned nothing for ${uri}.`);
  if (!sameMime(content.mimeType)) throw new Error(`${uri} is not an MCP App (${content.mimeType ?? "no type"}).`);
  const html =
    typeof content.text === "string"
      ? content.text
      : typeof content.blob === "string"
        ? decodeBase64(content.blob)
        : undefined;
  if (html === undefined) throw new Error(`${uri} has no HTML.`);
  const meta = (record(record(content._meta)?.ui) ?? {}) as McpAppResourceMeta;
  return { uri, html, meta };
}

export async function readMcpAppResource(
  server: Pick<McpAppsServer, "readResource">,
  uri: string,
): Promise<McpAppResource> {
  return mcpAppResourceOf(uri, await server.readResource({ uri }));
}

const sourcePattern = /^[a-z][a-z0-9+.-]*:\/\/[a-z0-9*.-]+(?::(?:\d{1,5}|\*))?(?:\/[^\s;,'"]*)?$/i;

const sources = (domains: string[] | undefined): string[] =>
  (Array.isArray(domains) ? domains : []).filter(
    (domain): domain is string => typeof domain === "string" && sourcePattern.test(domain),
  );

export function mcpAppCsp(csp?: McpAppCsp): string {
  const resources = sources(csp?.resourceDomains).join(" ");
  const connect = sources(csp?.connectDomains).join(" ") || "'none'";
  const frames = sources(csp?.frameDomains).join(" ") || "'none'";
  const base = sources(csp?.baseUriDomains).join(" ") || "'self'";
  const and = resources ? ` ${resources}` : "";
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline'${and}`,
    `style-src 'self' 'unsafe-inline'${and}`,
    `img-src 'self' data:${and}`,
    `font-src 'self' data:${and}`,
    `media-src 'self' data:${and}`,
    `connect-src ${connect}`,
    `frame-src ${frames}`,
    `base-uri ${base}`,
    "object-src 'none'",
  ].join("; ");
}

export function grantedPermissions(
  declared: McpAppPermissions | undefined,
  grant: McpAppPermissions | undefined,
): McpAppPermissions {
  const granted: McpAppPermissions = {};
  for (const key of Object.keys(permissionFeatures) as (keyof McpAppPermissions)[]) {
    if (declared?.[key] && grant?.[key]) granted[key] = {};
  }
  return granted;
}

export function mcpAppAllow(permissions: McpAppPermissions | undefined): string {
  return (Object.keys(permissionFeatures) as (keyof McpAppPermissions)[])
    .filter((key) => permissions?.[key])
    .map((key) => permissionFeatures[key])
    .join("; ");
}

function withPolicy(html: string, policy: string): string {
  const tag = `<meta http-equiv="Content-Security-Policy" content="${policy.replace(/"/g, "&quot;")}">`;
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const root = /<html(\s[^>]*)?>/i.exec(html);
  if (root) return `${html.slice(0, root.index + root[0].length)}<head>${tag}</head>${html.slice(root.index + root[0].length)}`;
  return tag + html;
}

function failureOf(error: unknown): { code: number; message: string } {
  if (error instanceof McpAppError) return { code: error.code, message: error.message };
  const message = record(error)?.message;
  return { code: FAILED, message: typeof message === "string" ? message : String(error) };
}

const errorOf = (cause: unknown): Error => (cause instanceof Error ? cause : new Error(failureOf(cause).message));

const webLink = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:";
  } catch {
    return false;
  }
};

interface Wire {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

export function mountMcpApp(options: McpAppOptions): McpAppView {
  const { container, server, resource } = options;
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const frame = doc.createElement("iframe");
  const proxied = options.sandbox?.url;
  const proxyUrl = proxied ? new URL(proxied, win.location.href) : undefined;
  const target = proxyUrl ? `${proxyUrl.protocol}//${proxyUrl.host}` : "*";
  const granted = grantedPermissions(resource.meta.permissions, options.grant);
  const allow = mcpAppAllow(granted);
  let context: McpAppHostContext = {
    displayMode: "inline",
    availableDisplayModes: ["inline"],
    ...options.hostContext,
    ...(options.tool && !options.hostContext?.toolInfo ? { toolInfo: { tool: options.tool } } : {}),
  };
  let answered = false;
  let initialized = false;
  let closed = false;
  let sentResource = false;
  let inputSent = false;
  let nextId = 1;
  const queue: Wire[] = [];
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let markReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });

  frame.title = options.title ?? resource.uri;
  frame.style.display = "block";
  frame.style.width = "100%";
  frame.style.border = "0";
  frame.style.background = "transparent";
  if (proxied) {
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  } else {
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    if (allow) frame.setAttribute("allow", allow);
  }

  const fixedHeight = () => context.containerDimensions?.height;
  const applyDimensions = () => {
    const fixed = fixedHeight();
    if (fixed !== undefined) frame.style.height = `${fixed}px`;
    const most = context.containerDimensions?.maxHeight;
    frame.style.maxHeight = most !== undefined ? `${most}px` : "";
  };
  applyDimensions();

  const post = (message: Wire) => {
    if (closed) return;
    frame.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, target);
  };
  const notify = (method: string, params: unknown) => {
    if (closed) return;
    if (initialized) post({ method, params });
    else queue.push({ method, params });
  };
  const request = (method: string, params: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      post({ id, method, params });
    });

  const hostCapabilities = () => ({
    serverTools: {},
    serverResources: {},
    logging: {},
    ...(options.onOpenLink ? { openLinks: {} } : {}),
    sandbox: { permissions: granted, csp: resource.meta.csp ?? {} },
  });

  const optional = async <T>(handler: ((value: T) => unknown) | undefined, value: T) => {
    if (!handler) throw new McpAppError(NOT_FOUND, "Misty doesn't offer this here.");
    await handler(value);
    return {};
  };

  const handle = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    switch (method) {
      case "ui/initialize":
        answered = true;
        return {
          protocolVersion: MCP_APPS_PROTOCOL_VERSION,
          hostCapabilities: hostCapabilities(),
          hostInfo: options.hostInfo ?? { name: "Misty", version: "1" },
          hostContext: context,
        };
      case "ping":
        return {};
      case "tools/call": {
        const name = params.name;
        if (typeof name !== "string" || !name) throw new McpAppError(INVALID, "A tool call needs the tool's name.");
        if (options.allowTool && !(await options.allowTool(name)))
          throw new McpAppError(FAILED, `This view can't call ${name}.`);
        return server.callTool({ name, arguments: record(params.arguments) ?? {} });
      }
      case "resources/read": {
        const uri = params.uri;
        if (typeof uri !== "string" || !uri) throw new McpAppError(INVALID, "A read needs the resource's uri.");
        return server.readResource({ uri });
      }
      case "ui/open-link": {
        const url = params.url;
        if (!webLink(url)) throw new McpAppError(INVALID, "That link can't be opened.");
        return optional(options.onOpenLink, url);
      }
      case "ui/message":
        return optional(options.onMessage, { role: String(params.role ?? "user"), content: params.content });
      case "ui/update-model-context":
        return optional(options.onModelContext, params as McpAppModelContext);
      case "ui/request-display-mode": {
        const asked = params.mode;
        if (asked !== "inline" && asked !== "fullscreen" && asked !== "pip")
          throw new McpAppError(INVALID, "That display mode doesn't exist.");
        const mode = options.onDisplayMode ? await options.onDisplayMode(asked) : (context.displayMode ?? "inline");
        if (mode !== context.displayMode) view.setHostContext({ displayMode: mode });
        return { mode };
      }
      default:
        throw new McpAppError(NOT_FOUND, `${method} isn't supported.`);
    }
  };

  const answer = async (id: unknown, method: string, params: Record<string, unknown>) => {
    try {
      post({ id, result: await handle(method, params) });
    } catch (cause) {
      post({ id, error: failureOf(cause) });
    }
  };

  const sized = (params: Record<string, unknown>) => {
    const height = typeof params.height === "number" && Number.isFinite(params.height) ? params.height : undefined;
    const width = typeof params.width === "number" && Number.isFinite(params.width) ? params.width : undefined;
    if (height !== undefined && fixedHeight() === undefined) frame.style.height = `${Math.max(0, Math.ceil(height))}px`;
    options.onSize?.({ ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}) });
  };

  const heard = (method: string, params: Record<string, unknown>) => {
    switch (method) {
      case "ui/notifications/initialized":
        if (initialized) return;
        initialized = true;
        for (const message of queue.splice(0)) post(message);
        markReady();
        return;
      case "ui/notifications/size-changed":
        sized(params);
        return;
      case "notifications/message":
        options.onLog?.(params as McpAppLog);
        return;
      default:
        return;
    }
  };

  const settle = (message: Wire) => {
    if (typeof message.id !== "number") return;
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.error !== undefined) waiting.reject(new Error(failureOf(message.error).message));
    else waiting.resolve(message.result);
  };

  const listener = (event: MessageEvent) => {
    if (closed || event.source !== frame.contentWindow) return;
    if (proxied && event.origin !== target) return;
    const message = record(event.data) as Wire | undefined;
    if (!message || message.jsonrpc !== "2.0") return;
    if (typeof message.method === "string") {
      const params = record(message.params) ?? {};
      if (message.method === PROXY_READY) {
        if (!proxied || sentResource) return;
        sentResource = true;
        post({
          method: RESOURCE_READY,
          params: { html: resource.html, csp: resource.meta.csp ?? {}, permissions: granted },
        });
        return;
      }
      if (message.method.startsWith("ui/notifications/sandbox-")) return;
      if (message.id !== undefined && message.id !== null) void answer(message.id, message.method, params);
      else {
        try {
          heard(message.method, params);
        } catch (cause) {
          options.onError?.(errorOf(cause));
        }
      }
      return;
    }
    settle(message);
  };
  win.addEventListener("message", listener);

  const view: McpAppView = {
    frame,
    ready,
    toolInput(args) {
      inputSent = true;
      notify("ui/notifications/tool-input", { arguments: args });
    },
    toolInputPartial(args) {
      if (inputSent) return;
      notify("ui/notifications/tool-input-partial", { arguments: args });
    },
    toolResult(result) {
      if (!inputSent) view.toolInput({});
      notify("ui/notifications/tool-result", result);
    },
    toolCancelled(reason) {
      notify("ui/notifications/tool-cancelled", { reason: reason ?? "" });
    },
    setHostContext(change) {
      context = { ...context, ...change };
      applyDimensions();
      if (answered) notify("ui/notifications/host-context-changed", change);
    },
    async close(reason) {
      if (closed) return;
      if (initialized) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          request("ui/resource-teardown", { reason: reason ?? "" }).catch(() => undefined),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, TEARDOWN_WAIT_MS);
          }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
      }
      closed = true;
      win.removeEventListener("message", listener);
      for (const waiting of pending.values()) waiting.reject(new Error("The view closed."));
      pending.clear();
      queue.length = 0;
      frame.remove();
    },
  };

  if (options.toolInput) view.toolInput(options.toolInput);
  if (options.toolResult) view.toolResult(options.toolResult);
  if (proxied) frame.src = proxied;
  else frame.srcdoc = withPolicy(resource.html, mcpAppCsp(resource.meta.csp));
  container.appendChild(frame);
  return view;
}

export const MCP_APP_VIEW_PATH = "/__misty/mcp-view";

const VIEW_ID = "misty-view:";
const MOST_PAGES = 10;

export interface McpAppPageOptions {
  container?: HTMLElement;
  resource?: string;
  title?: string;
  grant?: McpAppPermissions;
  onError?: (error: Error) => void;
}

export interface McpAppPage {
  readonly transport: FrameTransport;
  readonly view: Promise<McpAppView | null>;
  close(): Promise<void>;
}

export function themeContext(theme: Theme): Pick<McpAppHostContext, "theme" | "styles"> {
  const token = (name: string) => theme.tokens[name] || undefined;
  return {
    theme: theme.mode,
    styles: {
      variables: {
        "--color-background-primary": token("--misty-theme-bg"),
        "--color-background-secondary": token("--misty-theme-card"),
        "--color-text-primary": token("--misty-theme-text"),
        "--color-text-secondary": token("--misty-theme-text-muted"),
        "--color-text-danger": token("--misty-theme-danger"),
        "--color-border-primary": token("--misty-theme-border"),
        "--color-border-secondary": token("--misty-theme-border-strong"),
        "--font-sans": theme.fonts.sans,
        "--font-mono": theme.fonts.mono,
      },
      ...(theme.fonts.css ? { css: { fonts: theme.fonts.css } } : {}),
    },
  };
}

function withUiCapability(message: Record<string, unknown>): Record<string, unknown> {
  const params = record(message.params) ?? {};
  const capabilities = record(params.capabilities) ?? {};
  const extensions = record(capabilities.extensions) ?? {};
  return {
    ...message,
    params: {
      ...params,
      capabilities: {
        ...capabilities,
        extensions: { ...extensions, [MCP_APPS_EXTENSION]: { mimeTypes: [MCP_APP_MIME_TYPE] } },
      },
    },
  };
}

export function hostMcpAppPage(
  misty: Pick<Misty, "mcpTransport" | "theme" | "onTheme">,
  options: McpAppPageOptions = {},
): McpAppPage {
  const upstream = misty.mcpTransport();
  const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const starting = new Set<unknown>();
  const calls = new Map<unknown, { name: string; arguments: Record<string, unknown> }>();
  const tools = new Map<string, McpAppTool>();
  let nextId = 1;
  let closed = false;
  let shown: string | undefined;
  let mounted: McpAppView | undefined;
  let stopTheme: (() => void) | undefined;
  let stopSize: (() => void) | undefined;
  let markReady: () => void = () => undefined;
  const serverReady = new Promise<void>((resolve) => {
    markReady = resolve;
  });

  const linksShown = (name: string) => shown !== undefined && toolUiResource(tools.get(name)) === shown;

  const transport: FrameTransport = {
    async start() {
      upstream.onmessage = fromMisty;
      upstream.onclose = () => transport.onclose?.();
      upstream.onerror = (error) => transport.onerror?.(error);
      await upstream.start();
    },
    async send(message) {
      const body = record(message);
      if (body && body.method === undefined && body.id !== undefined) {
        if (typeof body.id === "string" && body.id.startsWith(VIEW_ID)) {
          settle(body);
          return;
        }
        answered(body);
      }
      if (body?.method === "notifications/tools/list_changed") void refreshTools().catch(() => undefined);
      await upstream.send(message);
    },
    async close() {
      await upstream.close();
    },
  };

  function fromMisty(message: McpMessage) {
    let body = record(message);
    if (body && typeof body.method === "string" && body.id !== undefined) {
      if (body.method === "initialize") {
        starting.add(body.id);
        body = withUiCapability(body);
      } else if (body.method === "tools/call") {
        const params = record(body.params) ?? {};
        const name = typeof params.name === "string" ? params.name : "";
        const args = record(params.arguments) ?? {};
        calls.set(body.id, { name, arguments: args });
        if (linksShown(name)) mounted?.toolInput(args);
      }
    }
    transport.onmessage?.(body ?? message);
  }

  function answered(body: Record<string, unknown>) {
    if (starting.delete(body.id) && body.result !== undefined) markReady();
    const call = calls.get(body.id);
    if (!call) return;
    calls.delete(body.id);
    if (!linksShown(call.name)) return;
    if (body.error !== undefined) mounted?.toolCancelled(failureOf(body.error).message);
    else mounted?.toolResult((record(body.result) ?? {}) as McpCallToolResult);
  }

  function settle(body: Record<string, unknown>) {
    const waiting = pending.get(body.id as string);
    if (!waiting) return;
    pending.delete(body.id as string);
    if (body.error !== undefined) waiting.reject(new Error(failureOf(body.error).message));
    else waiting.resolve(body.result);
  }

  function request(method: string, params: unknown): Promise<unknown> {
    if (closed) return Promise.reject(new Error("The app closed."));
    return new Promise((resolve, reject) => {
      const id = `${VIEW_ID}${nextId++}`;
      pending.set(id, { resolve, reject });
      transport.onmessage?.({ jsonrpc: "2.0", id, method, params });
    });
  }

  async function refreshTools() {
    await serverReady;
    let cursor: string | undefined;
    const listed: McpAppTool[] = [];
    for (let page = 0; page < MOST_PAGES; page += 1) {
      const result = record(await request("tools/list", cursor ? { cursor } : {})) ?? {};
      for (const tool of Array.isArray(result.tools) ? result.tools : []) {
        const found = record(tool);
        if (found && typeof found.name === "string") listed.push(found as McpAppTool);
      }
      cursor = typeof result.nextCursor === "string" ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    tools.clear();
    for (const tool of listed) tools.set(tool.name, tool);
    return listed;
  }

  async function firstResource(): Promise<string | undefined> {
    const result = record(await request("resources/list", {}).catch(() => ({}))) ?? {};
    for (const item of Array.isArray(result.resources) ? result.resources : []) {
      const found = record(item);
      const uri = found?.uri;
      const mime = found?.mimeType;
      if (typeof uri === "string" && uri.startsWith("ui://") && typeof mime === "string" && sameMime(mime)) return uri;
    }
    return undefined;
  }

  const view = (async (): Promise<McpAppView | null> => {
    const listed = await refreshTools();
    const uri = options.resource ?? listed.map(toolUiResource).find((item) => item !== undefined) ?? (await firstResource());
    if (!uri || closed) return null;
    const resource = mcpAppResourceOf(uri, (await request("resources/read", { uri })) as McpReadResourceResult);
    if (closed) return null;
    shown = uri;
    const tool = listed.find((item) => toolUiResource(item) === uri);
    const container = options.container ?? document.body;
    const whole = container === document.body;
    if (whole) {
      document.documentElement.style.height = "100%";
      document.body.style.margin = "0";
      document.body.style.height = "100%";
      document.body.style.overflow = "hidden";
    }
    const size = () =>
      whole
        ? { width: window.innerWidth, height: window.innerHeight }
        : { width: container.clientWidth, height: container.clientHeight };
    const csp = encodeURIComponent(JSON.stringify(resource.meta.csp ?? {}));
    mounted = mountMcpApp({
      container,
      server: {
        callTool: (params) => request("tools/call", params) as Promise<McpCallToolResult>,
        readResource: (params) => request("resources/read", params) as Promise<McpReadResourceResult>,
      },
      resource,
      ...(tool ? { tool } : {}),
      title: options.title ?? tool?.title ?? tool?.name ?? uri,
      sandbox: { url: new URL(`${MCP_APP_VIEW_PATH}?csp=${csp}`, window.location.href).href },
      ...(options.grant ? { grant: options.grant } : {}),
      hostInfo: { name: "Misty", version: "1" },
      hostContext: {
        ...themeContext(misty.theme()),
        platform: "desktop",
        locale: navigator.language,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        containerDimensions: size(),
      },
      allowTool: (name) => {
        const known = tools.get(name);
        return known !== undefined && callableByApp(known);
      },
      onOpenLink: (url) => {
        window.open(url, "_blank", "noopener,noreferrer");
      },
      ...(options.onError ? { onError: options.onError } : {}),
    });
    stopTheme = misty.onTheme((theme) => mounted?.setHostContext(themeContext(theme)));
    const resized = () => mounted?.setHostContext({ containerDimensions: size() });
    if (whole) {
      window.addEventListener("resize", resized);
      stopSize = () => window.removeEventListener("resize", resized);
    } else {
      const observer = new ResizeObserver(resized);
      observer.observe(container);
      stopSize = () => observer.disconnect();
    }
    return mounted;
  })();
  view.catch((cause: unknown) => options.onError?.(errorOf(cause)));

  return {
    transport,
    view,
    async close() {
      if (closed) return;
      closed = true;
      stopTheme?.();
      stopSize?.();
      for (const waiting of pending.values()) waiting.reject(new Error("The app closed."));
      pending.clear();
      await mounted?.close("The app closed.");
    },
  };
}

export function httpMcpServer(url: string | URL): FrameTransport {
  const address = new URL(url);
  let session: string | undefined;
  let closed = false;
  const streams = new Set<AbortController>();

  const deliver = (body: unknown) => {
    for (const message of Array.isArray(body) ? body : [body]) {
      if (message && typeof message === "object") transport.onmessage?.(message as McpMessage);
    }
  };

  async function readEvents(response: Response, stop: AbortController) {
    const reader = response.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let buffered = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffered += decoder.decode(value, { stream: true }).replace(/\r\n?/g, "\n");
        let end = buffered.indexOf("\n\n");
        while (end >= 0) {
          const event = buffered.slice(0, end);
          buffered = buffered.slice(end + 2);
          const data = event
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).replace(/^ /, ""))
            .join("\n");
          if (data) {
            try {
              deliver(JSON.parse(data));
            } catch {
              transport.onerror?.(new Error("The app's MCP server sent an event that isn't JSON."));
            }
          }
          end = buffered.indexOf("\n\n");
        }
      }
    } finally {
      streams.delete(stop);
    }
  }

  const transport: FrameTransport = {
    async start() {},
    async send(message) {
      if (closed) throw new Error("The app's MCP server connection is closed.");
      const stop = new AbortController();
      streams.add(stop);
      const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      };
      if (session) headers["mcp-session-id"] = session;
      let response: Response;
      try {
        response = await fetch(address, { method: "POST", headers, body: JSON.stringify(message), signal: stop.signal });
      } catch (error) {
        streams.delete(stop);
        throw error instanceof Error ? error : new Error(String(error));
      }
      session = response.headers.get("mcp-session-id") ?? session;
      if (!response.ok) {
        streams.delete(stop);
        throw new Error(`The app's MCP server answered ${response.status}.`);
      }
      const kind = response.headers.get("content-type") ?? "";
      if (kind.includes("text/event-stream")) {
        void readEvents(response, stop).catch((error: unknown) => {
          if (!closed) transport.onerror?.(error instanceof Error ? error : new Error(String(error)));
        });
        return;
      }
      streams.delete(stop);
      if (kind.includes("application/json")) deliver(await response.json());
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const stop of streams) stop.abort();
      streams.clear();
      if (session) {
        await fetch(address, { method: "DELETE", headers: { "mcp-session-id": session } }).catch(() => undefined);
      }
      transport.onclose?.();
    },
  };
  return transport;
}

export async function connectMcpAppServer(page: McpAppPage, server: FrameTransport): Promise<() => Promise<void>> {
  page.transport.onmessage = (message) => {
    void server.send(message).catch((error: unknown) => page.transport.onerror?.(error instanceof Error ? error : new Error(String(error))));
  };
  server.onmessage = (message) => {
    void page.transport.send(message);
  };
  server.onclose = () => void page.close();
  page.transport.onclose = () => void server.close();
  await server.start();
  await page.transport.start();
  return async () => {
    await server.close();
    await page.close();
  };
}
