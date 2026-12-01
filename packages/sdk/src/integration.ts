import { agentsIn } from "./agents.js";
import type { Misty } from "./client.js";
import type { Unsubscribe } from "./connection.js";
import { safely } from "./errors.js";
import { registerTool } from "./page_tools.js";
import type { PageTool, PageToolAnnotations, PageToolOptions, PointTarget } from "./page_tools.js";
import type { FileRoom, FileRoomOptions } from "./room.js";
import type { AgentCaller } from "./types.js";

export interface IntegrationCall {
  readonly signal: AbortSignal;
  readonly agent: AgentCaller | null;
  readonly room: FileRoom | null;
  act(where: PointTarget | null, doing?: string): Promise<void>;
}

export interface IntegrationTool<Input extends object = Record<string, unknown>> {
  name: string;
  title?: string;
  description: string;
  inputSchema: object;
  outputSchema?: object;
  annotations?: PageToolAnnotations;
  phrase?: string;
  execute(input: Input, call: IntegrationCall): unknown;
}

export type OpenFileHost = Pick<Misty, "room" | "route" | "onRoute" | "supports" | "permissions">;

export interface OpenFileOptions<Binding extends { destroy(): void }> extends FileRoomOptions {
  file?: string;
  bind(room: FileRoom): Binding | Promise<Binding>;
}

export interface OpenFileBinding<Binding> {
  readonly live: boolean;
  readonly room: FileRoom | null;
  readonly binding: Binding | null;
  readonly ready: Promise<void>;
  destroy(): void;
}

export interface IntegrationLive<Binding extends { destroy(): void } = { destroy(): void }> extends OpenFileOptions<Binding> {
  misty: OpenFileHost;
}

export interface IntegrationOptions<App, Binding extends { destroy(): void } = { destroy(): void }> {
  ready: () => Promise<App>;
  tools: (app: App) => IntegrationTool<never>[];
  live?: (app: App) => IntegrationLive<Binding> | null | Promise<IntegrationLive<Binding> | null>;
}

export interface Integration<Binding = { destroy(): void }> {
  readonly ready: Promise<void>;
  readonly live: OpenFileBinding<Binding> | null;
  stop(): void;
}

const TARGET = 24;
const SHORTEST_MS = 160;
const LONGEST_MS = 720;

const at = new Map<string, { x: number; y: number }>();

function spotOf(where: PointTarget | null): { x: number; y: number } | null {
  if (!where || typeof window === "undefined") return null;
  const box =
    typeof (where as Element).getBoundingClientRect === "function"
      ? (where as Element).getBoundingClientRect()
      : (where as { left?: number; width?: number; top?: number; height?: number });
  if (typeof box.left === "number" && typeof box.width === "number" && typeof box.top === "number" && typeof box.height === "number") {
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }
  const point = where as { x?: number; y?: number };
  if (typeof point.x === "number" && typeof point.y === "number") {
    return { x: point.x * window.innerWidth, y: point.y * window.innerHeight };
  }
  return null;
}

function travelMs(distance: number): number {
  if (!(distance >= 1)) return 0;
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  return Math.min(LONGEST_MS, Math.max(SHORTEST_MS, 140 + 120 * Math.log2(distance / TARGET + 1)));
}

function seen(): boolean {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => {
      signal.removeEventListener("abort", stopped);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const stopped = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("The agent stopped this call.", "AbortError"));
    };
    signal.addEventListener("abort", stopped, { once: true });
  });
}

function callOf(options: PageToolOptions, room: () => FileRoom | null): IntegrationCall {
  const agent = options.agent ?? null;
  const key = agent?.id ?? "";
  return {
    signal: options.signal,
    agent,
    get room() {
      return room();
    },
    async act(where, doing) {
      options.point?.(where, doing);
      const spot = spotOf(where);
      if (!spot || !seen() || options.fast) {
        if (spot) at.set(key, spot);
        return;
      }
      const from = at.get(key);
      at.set(key, spot);
      await wait(from ? travelMs(Math.hypot(spot.x - from.x, spot.y - from.y)) : SHORTEST_MS, options.signal);
    },
  };
}

export function whenGlobal<T>(name: string, test: (value: unknown) => boolean = (value) => value != null): Promise<T> {
  const target = globalThis as unknown as Record<string, unknown>;
  if (test(target[name])) return Promise.resolve(target[name] as T);
  return new Promise((resolve) => {
    let held = target[name];
    Object.defineProperty(target, name, {
      configurable: true,
      enumerable: true,
      get: () => held,
      set(value) {
        held = value;
        if (!test(value)) return;
        Object.defineProperty(target, name, { configurable: true, enumerable: true, writable: true, value });
        resolve(value as T);
      },
    });
  });
}

export function bindOpenFile<Binding extends { destroy(): void }>(
  misty: OpenFileHost,
  options: OpenFileOptions<Binding>,
): OpenFileBinding<Binding> {
  const { file: named, bind, ...roomOptions } = options;
  const live = misty.supports("room.sync") && misty.permissions.includes("rooms");
  let holding: FileRoom | null = null;
  let binding: Binding | null = null;
  let opened: string | null = null;
  let ready: Promise<void> = Promise.resolve();
  let generation = 0;
  let destroyed = false;

  const leave = () => {
    generation += 1;
    const room = holding;
    const held = binding;
    holding = null;
    binding = null;
    opened = null;
    if (held) safely(() => held.destroy());
    if (!room) return;
    for (const agent of agentsIn(room)) safely(() => agent.destroy());
    room.destroy();
  };

  const open = (fileId: string | null) => {
    if (destroyed || fileId === opened) return;
    leave();
    if (!live || !fileId) {
      ready = Promise.resolve();
      return;
    }
    const mine = generation;
    let room: FileRoom;
    try {
      room = misty.room.forFile(fileId, roomOptions);
    } catch (error) {
      ready = Promise.reject(error);
      ready.catch(() => undefined);
      return;
    }
    holding = room;
    opened = fileId;
    ready = (async () => {
      try {
        await room.ready;
        if (mine !== generation) return;
        const made = await bind(room);
        if (mine !== generation) {
          made.destroy();
          return;
        }
        binding = made;
      } catch (error) {
        if (mine === generation) leave();
        throw error;
      }
    })();
    ready.catch(() => undefined);
  };

  const stopRoute: Unsubscribe | null = named ? null : misty.onRoute((route) => open(route.params.file || null));
  open(named ?? (misty.route().params.file || null));

  return {
    live,
    get room() {
      return binding ? holding : null;
    },
    get binding() {
      return binding;
    },
    get ready() {
      return ready;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopRoute?.();
      leave();
    },
  };
}

export function defineIntegration<App, Binding extends { destroy(): void } = { destroy(): void }>(
  options: IntegrationOptions<App, Binding>,
): Integration<Binding> {
  const removers: (() => void)[] = [];
  let stopped = false;
  let bound: OpenFileBinding<Binding> | null = null;
  const roomNow = () => bound?.room ?? null;
  const ready = options.ready().then(async (app) => {
    for (const tool of options.tools(app)) {
      if (stopped) return;
      const page: PageTool<never> = {
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        annotations: tool.annotations,
        phrase: tool.phrase,
        execute: (input, pageOptions) => tool.execute(input, callOf(pageOptions, roomNow)),
      };
      removers.push(await registerTool(page));
    }
    if (stopped || !options.live) return;
    const live = await options.live(app);
    if (!live || stopped) return;
    const { misty, ...fileOptions } = live;
    bound = bindOpenFile(misty, fileOptions);
  });
  return {
    ready,
    get live() {
      return bound;
    },
    stop() {
      stopped = true;
      for (const remove of removers.splice(0)) remove();
      bound?.destroy();
      bound = null;
    },
  };
}
