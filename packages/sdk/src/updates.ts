import type * as Y from "yjs";
import { agentsIn, joinAsAgent } from "./agents.js";
import type { AgentInRoom } from "./agents.js";
import type { Unsubscribe } from "./connection.js";
import { MistyError, safely } from "./errors.js";
import type { Room } from "./room.js";
import type { RoomOpener } from "./rooms.js";
import type { AgentCaller } from "./types.js";

export const UPDATES = "updates";

const MAX_UPDATE_BYTES = 128 * 1024;

export interface UpdateSender {
  user_id: string;
  name: string;
  agent?: AgentCaller;
}

export interface AppUpdate<T = unknown> {
  payload: T;
  from: UpdateSender | null;
  at: number;
}

export interface UpdatesOptions {
  name?: string;
}

export interface SendUpdateOptions {
  agent?: AgentCaller | null;
}

export interface Updates<T = unknown> {
  readonly room: Room;
  readonly synced: Promise<void>;
  send(payload: T, options?: SendUpdateOptions): void;
  onUpdate(listener: (update: AppUpdate<T>) => void): Unsubscribe;
  history(): AppUpdate<T>[];
  destroy(): void;
}

const encoder = new TextEncoder();

function jsonOf(payload: unknown): unknown {
  let text: string | undefined;
  try {
    text = JSON.stringify(payload);
  } catch {
    text = undefined;
  }
  if (text === undefined) throw new MistyError("invalid", "An update is a JSON value.");
  if (encoder.encode(text).length > MAX_UPDATE_BYTES)
    throw new MistyError("too_large", `An update is at most ${MAX_UPDATE_BYTES / 1024} KB of JSON.`);
  return JSON.parse(text) as unknown;
}

function senderOf(value: unknown): UpdateSender | null {
  if (typeof value !== "object" || value === null) return null;
  const { user_id, name, agent } = value as Record<string, unknown>;
  if (typeof user_id !== "string" || typeof name !== "string") return null;
  const sender: UpdateSender = { user_id, name };
  if (typeof agent === "object" && agent !== null) {
    const { id, name: agentName } = agent as Record<string, unknown>;
    if (typeof id === "string" && id)
      sender.agent = { id, name: typeof agentName === "string" && agentName ? agentName : "Agent" };
  }
  return sender;
}

function updateOf<T>(value: unknown): AppUpdate<T> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!("payload" in record)) return null;
  return {
    payload: JSON.parse(JSON.stringify(record.payload ?? null)) as T,
    from: senderOf(record.from),
    at: typeof record.at === "number" ? record.at : 0,
  };
}

function over<T>(room: Room, options: UpdatesOptions, owned: boolean): Updates<T> {
  const name = options.name ?? UPDATES;
  const list = room.doc.getArray<unknown>(name);
  const listeners = new Set<(update: AppUpdate<T>) => void>();
  const joinedHere = new Set<AgentInRoom>();
  let destroyed = false;

  const observer = (event: Y.YArrayEvent<unknown>) => {
    if (!listeners.size) return;
    const arrived: AppUpdate<T>[] = [];
    for (const part of event.changes.delta) {
      if (!Array.isArray(part.insert)) continue;
      for (const value of part.insert) {
        const update = updateOf<T>(value);
        if (update) arrived.push(update);
      }
    }
    for (const update of arrived) for (const listener of [...listeners]) safely(() => listener(update));
  };
  list.observe(observer);

  const agentHandle = (agent: AgentCaller): AgentInRoom => {
    const known = agentsIn(room).some((joined) => joined.agent.id === agent.id);
    const handle = joinAsAgent(room, agent);
    if (!known) joinedHere.add(handle);
    return handle;
  };

  return {
    room,
    synced: room.synced,
    send(payload, sendOptions = {}) {
      if (destroyed) throw new MistyError("closed", "These updates are closed.");
      const me = room.identity(room.doc.clientID);
      const agent = sendOptions.agent ?? null;
      const from: UpdateSender | null = agent
        ? { user_id: me?.user_id ?? "", name: agent.name, agent: { id: agent.id, name: agent.name } }
        : me
          ? { user_id: me.user_id, name: me.name }
          : null;
      const entry = { payload: jsonOf(payload), from, at: Date.now() };
      if (!agent) {
        list.push([entry]);
        return;
      }
      agentHandle(agent).transact((doc) => doc.getArray<unknown>(name).push([entry]));
    },
    onUpdate(listener) {
      if (destroyed) return () => undefined;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    history() {
      const updates: AppUpdate<T>[] = [];
      for (const value of list.toArray()) {
        const update = updateOf<T>(value);
        if (update) updates.push(update);
      }
      return updates;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      list.unobserve(observer);
      listeners.clear();
      for (const handle of joinedHere) handle.destroy();
      joinedHere.clear();
      if (owned) room.destroy();
    },
  };
}

export function updatesIn<T = unknown>(room: Room, options: UpdatesOptions = {}): Updates<T> {
  return over<T>(room, options, false);
}

export function openUpdates<T = unknown>(
  rooms: { room: RoomOpener },
  key: string,
  options: UpdatesOptions = {},
): Updates<T> {
  return over<T>(rooms.room(key), options, true);
}
