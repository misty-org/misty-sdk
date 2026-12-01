import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { createMisty } from "./client.js";
import type { Misty } from "./client.js";
import { MistyError } from "./errors.js";
import type { FileRoomSession } from "./file_room_session.js";
import { helloContext, settle } from "./host_fakes.fixture.js";
import { FIRST_OFFERS } from "./protocol.js";
import type { Frame, RoomEvent } from "./protocol.js";
import { BRIDGE_CALLS, createRoomBridge, isFileRoomId, isRoomId } from "./room_bridge.js";
import type { BridgeRoom, RoomBridge, RoomBridgeOptions, RoomSourceOptions } from "./room_bridge.js";

const ana = { user_id: "ana", name: "Ana", tone: "blue" };

const quiet = (awareness: Awareness) =>
  clearInterval((awareness as unknown as { _checkInterval: ReturnType<typeof setInterval> })._checkInterval);

function serverRoom(accepts = true) {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  quiet(awareness);
  awareness.setLocalState(null);
  let sync!: () => void;
  const synced = new Promise<void>((resolve) => (sync = resolve));
  let lostWith: MistyError | null = null;
  const lost = new Set<() => void>();
  const connections = new Set<(connected: boolean) => void>();
  const problems = new Set<(problem: MistyError) => void>();
  const optionListeners = new Set<(message: Record<string, unknown>) => void>();
  const options: Record<string, unknown>[] = [];
  const resent: number[][] = [];
  const state = { closed: false };
  const listen = <T>(set: Set<T>) => (listener: T) => {
    set.add(listener);
    return () => set.delete(listener);
  };
  const room: BridgeRoom = {
    doc,
    awareness,
    synced,
    lost: () => lostWith,
    onLost: listen(lost),
    onConnection: listen(connections),
    onProblem: listen(problems),
    onOption: listen(optionListeners),
    sendOption: (message) => {
      options.push(message);
      return accepts;
    },
    resend: (clients) => resent.push(clients),
    close: () => {
      state.closed = true;
    },
  };
  return {
    room,
    sync,
    options,
    resent,
    state,
    lose(error: MistyError) {
      lostWith = error;
      for (const listener of [...lost]) listener();
    },
    connection(connected: boolean) {
      for (const listener of [...connections]) listener(connected);
    },
    problem(problem: MistyError) {
      for (const listener of [...problems]) listener(problem);
    },
    option(message: Record<string, unknown>) {
      for (const listener of [...optionListeners]) listener(message);
    },
  };
}

type ServerRoom = ReturnType<typeof serverRoom>;

const presence = (entries: [number, number, unknown][]) => {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, entries.length);
  for (const [client, clock, state] of entries) {
    encoding.writeVarUint(encoder, client);
    encoding.writeVarUint(encoder, clock);
    encoding.writeVarString(encoder, JSON.stringify(state));
  }
  return encoding.toUint8Array(encoder);
};

const step1 = (doc: Y.Doc) => {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep1(encoder, doc);
  return encoding.toUint8Array(encoder);
};

const updateMessage = (update: Uint8Array) => {
  const encoder = encoding.createEncoder();
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
};

const opened: Misty[] = [];

afterEach(() => {
  for (const misty of opened.splice(0)) misty.close();
  vi.useRealTimers();
});

function mistyOver(bridge: RoomBridge) {
  const { port1, port2 } = new MessageChannel();
  const stops = new Map<number, () => void>();
  port2.onmessage = (event) => {
    const frame = event.data as Frame;
    if (frame.t === "req") {
      const call = bridge.calls[frame.method as (typeof BRIDGE_CALLS)[number]];
      Promise.resolve()
        .then(() => call(frame.params as Record<string, unknown>))
        .then(
          (result) => port2.postMessage({ t: "res", id: frame.id, ok: true, result }),
          (error: MistyError) =>
            port2.postMessage({ t: "res", id: frame.id, ok: false, error: { code: error.code ?? "internal", message: error.message } }),
        );
    } else if (frame.t === "sub" && frame.topic === "room") {
      const end = (error?: MistyError) =>
        port2.postMessage({ t: "end", id: frame.id, ...(error ? { error: { code: error.code, message: error.message } } : {}) });
      try {
        stops.set(
          frame.id,
          bridge.subscribe(frame.params as Record<string, unknown>, (data) => port2.postMessage({ t: "evt", id: frame.id, data }), end),
        );
      } catch (error) {
        end(error as MistyError);
      }
    } else if (frame.t === "unsub") {
      stops.get(frame.id)?.();
    }
  };
  const misty = createMisty(
    port1,
    helloContext({
      offers: { calls: [...FIRST_OFFERS.calls, ...BRIDGE_CALLS], topics: [...FIRST_OFFERS.topics, "room.options"] },
    }),
    { applyTheme: false },
  );
  opened.push(misty);
  return misty;
}

function hosted(extra: Partial<RoomBridgeOptions> = {}) {
  const rooms: ServerRoom[] = [];
  const asked: [string, RoomSourceOptions][] = [];
  const bridge = createRoomBridge({
    identity: () => ana,
    source: (id, options) => {
      asked.push([id, options]);
      const made = serverRoom();
      rooms.push(made);
      made.sync();
      return made.room;
    },
    ...extra,
  });
  return { bridge, rooms, asked, misty: mistyOver(bridge) };
}

describe("an app's room hosted through the room bridge", () => {
  it("joins the room Misty holds and edits it both ways", async () => {
    const { misty, rooms, asked } = hosted();
    const room = misty.room("deck");
    await room.synced;
    const server = rooms[0];
    expect(asked[0][0]).toBe("deck");
    expect(asked[0][1]).toMatchObject({ gc: true });
    room.doc.getText("title").insert(0, "Launch");
    await vi.waitFor(() => expect(server.room.doc.getText("title").toString()).toBe("Launch"));
    const remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(server.room.doc));
    remote.getText("title").insert(6, " day");
    Y.applyUpdate(server.room.doc, Y.encodeStateAsUpdate(remote), "server");
    await vi.waitFor(() => expect(room.doc.getText("title").toString()).toBe("Launch day"));
    room.destroy();
  });

  it("stamps the app's presence with who is using it, and shows everyone else's", async () => {
    const { misty, rooms } = hosted();
    const room = misty.room("deck");
    await room.synced;
    const server = rooms[0];
    room.awareness.setLocalStateField("cursor", 3);
    await vi.waitFor(() =>
      expect(server.room.awareness.getStates().get(room.awareness.clientID)).toEqual({ cursor: 3, misty: ana }),
    );
    const other = new Awareness(new Y.Doc());
    quiet(other);
    other.setLocalState({ cursor: 9, misty: { user_id: "bo", name: "Bo", tone: "green" } });
    applyAwarenessUpdate(server.room.awareness, encodeAwarenessUpdate(other, [other.clientID]), "server");
    await vi.waitFor(() => expect(room.awareness.getStates().get(other.clientID)).toMatchObject({ cursor: 9 }));
    expect(room.identity(other.clientID)).toMatchObject({ user_id: "bo", name: "Bo" });
    room.destroy();
    await vi.waitFor(() => expect(server.state.closed).toBe(true));
    expect(server.room.awareness.getStates().has(room.awareness.clientID)).toBe(false);
  });

  it("tells the app when the room is lost, has a problem or loses its link", async () => {
    const { misty, rooms } = hosted();
    const room = misty.room("deck");
    await room.synced;
    const server = rooms[0];
    room.awareness.setLocalStateField("cursor", 1);
    await vi.waitFor(() => expect(server.room.awareness.getStates().has(room.awareness.clientID)).toBe(true));
    const errors: string[] = [];
    room.onError((error) => errors.push(error.code));
    server.problem(new MistyError("too_large_warning", "Nearly full."));
    server.problem(new MistyError("internal", "Not for apps."));
    await vi.waitFor(() => expect(errors).toEqual(["too_large_warning"]));
    const links: boolean[] = [];
    room.onConnection((connected) => links.push(connected));
    server.connection(false);
    await vi.waitFor(() => expect(room.connected).toBe(false));
    server.connection(true);
    await vi.waitFor(() => expect(room.connected).toBe(true));
    expect(server.resent).toEqual([[room.awareness.clientID]]);
    expect(links).toEqual([false, true]);
    const lost: string[] = [];
    room.onLost((error) => lost.push(error.code));
    server.lose(new MistyError("not_found", "The room was deleted."));
    await vi.waitFor(() => expect(lost).toEqual(["not_found"]));
    expect(server.state.closed).toBe(true);
    room.destroy();
  });
});

function direct(extra: Partial<RoomBridgeOptions> = {}, behave: { held?: boolean; accepts?: boolean } = {}) {
  const rooms: ServerRoom[] = [];
  const asked: [string, RoomSourceOptions][] = [];
  const bridge = createRoomBridge({
    identity: ana,
    source: (id, options) => {
      asked.push([id, options]);
      const made = serverRoom(behave.accepts ?? true);
      rooms.push(made);
      if (!behave.held) made.sync();
      return made.room;
    },
    ...extra,
  });
  const join = (params: Record<string, unknown>) => {
    const events: RoomEvent[] = [];
    const ends: (MistyError | undefined)[] = [];
    const leave = bridge.subscribe(params, (event) => events.push(event), (error) => ends.push(error));
    return { events, ends, leave };
  };
  return { bridge, rooms, asked, join };
}

describe("createRoomBridge", () => {
  it("knows a room id and a file id when it sees one", () => {
    expect(isRoomId("deck-1:v2")).toBe(true);
    expect(isRoomId("..")).toBe(false);
    expect(isRoomId("a/b")).toBe(false);
    expect(isFileRoomId("f".repeat(200))).toBe(true);
    expect(isFileRoomId("f".repeat(201))).toBe(false);
  });

  it("refuses rooms it can't open and calls before the app joins", async () => {
    const { bridge, join } = direct();
    expect(() => join({ id: "a/b" })).toThrow(expect.objectContaining({ code: "invalid" }));
    expect(() => join({ id: "file/f1" })).toThrow(expect.objectContaining({ code: "invalid" }));
    expect(() => join({ file: "f1" })).toThrow(expect.objectContaining({ code: "unsupported" }));
    expect(() => join({ file: "../x" })).toThrow(expect.objectContaining({ code: "invalid" }));
    expect(() => join({ file: 7 })).toThrow(expect.objectContaining({ code: "invalid" }));
    join({ id: "deck" });
    expect(() => join({ id: "deck" })).toThrow(expect.objectContaining({ code: "conflict" }));
    await expect(bridge.calls["room.update"]({ id: "notes", update: new Uint8Array() })).rejects.toMatchObject({
      message: "Join the room first.",
    });
    await expect(bridge.calls["room.update"]({ id: 4 })).rejects.toMatchObject({ message: "That isn't a room id." });
    await expect(bridge.calls["room.update"]({ id: "deck", update: "bytes" })).rejects.toMatchObject({
      message: "The update is missing.",
    });
    await expect(bridge.calls["room.sync"]({ id: "deck" })).rejects.toMatchObject({ message: "The sync message is missing." });
    await expect(bridge.calls["room.serialized"]({ id: "deck", request: 1 })).rejects.toMatchObject({
      message: "That room isn't a file.",
    });
  });

  it("opens a room with the app's options and sends its whole state once synced", async () => {
    const { asked, rooms, join } = direct({}, { held: true });
    const joined = join({ id: "deck", gc: false, options: { key: "deck-key", history: true, text: null } });
    join({ id: "notes", options: ["no"] });
    await settle(1);
    expect(asked[0]).toEqual(["deck", { gc: false, history: true, key: "deck-key", signal: expect.any(AbortSignal) }]);
    expect(asked[1]).toEqual(["notes", { gc: true, signal: expect.any(AbortSignal) }]);
    rooms[0].room.doc.getText("t").insert(0, "hi");
    rooms[0].sync();
    await settle(1);
    expect(joined.events[0].type).toBe("sync");
    const copy = new Y.Doc();
    Y.applyUpdate(copy, (joined.events[0] as { update: Uint8Array }).update);
    expect(copy.getText("t").toString()).toBe("hi");
    rooms[0].room.doc.getText("t").insert(2, "!");
    expect(joined.events.at(-1)).toMatchObject({ type: "sync" });
  });

  it("answers a syncing app's sync messages", async () => {
    const { bridge, rooms, join } = direct();
    const joined = join({ id: "deck", sync: true });
    await settle(1);
    expect(joined.events[0].type).toBe("message");
    const app = new Y.Doc();
    app.getText("t").insert(0, "from app");
    const answer = (await bridge.calls["room.sync"]({ id: "deck", message: step1(app) })) as { messages: Uint8Array[] };
    expect(answer.messages).toHaveLength(2);
    const reply = decoding.createDecoder(answer.messages[0]);
    expect(decoding.readVarUint(reply)).toBe(syncProtocol.messageYjsSyncStep2);
    await bridge.calls["room.sync"]({
      id: "deck",
      message: updateMessage(Y.encodeStateAsUpdate(app)).buffer as ArrayBuffer,
    });
    expect(rooms[0].room.doc.getText("t").toString()).toBe("from app");
    rooms[0].connection(true);
    expect(joined.events.slice(-2).map((event) => event.type)).toEqual(["message", "connection"]);
  });

  it("holds an app's changes until its room opens, then applies them", async () => {
    let give!: (room: BridgeRoom) => void;
    const server = serverRoom();
    const bridge = createRoomBridge({ identity: ana, source: () => new Promise((resolve) => (give = resolve)) });
    bridge.subscribe({ id: "deck" }, () => undefined, () => undefined);
    const app = new Y.Doc();
    app.getText("t").insert(0, "early");
    await bridge.calls["room.update"]({ id: "deck", update: Y.encodeStateAsUpdate(app) });
    await bridge.calls["room.awareness"]({ id: "deck", update: presence([[901, 1, { cursor: 1 }]]) });
    give(server.room);
    await settle(1);
    expect(server.room.doc.getText("t").toString()).toBe("early");
    expect(server.room.awareness.getStates().get(901)).toEqual({ cursor: 1, misty: ana });
  });

  it("closes a room that opens after the app already left", async () => {
    let give!: (room: BridgeRoom) => void;
    const server = serverRoom();
    const bridge = createRoomBridge({ identity: ana, source: () => new Promise((resolve) => (give = resolve)) });
    const leave = bridge.subscribe({ id: "deck" }, () => undefined, () => undefined);
    leave();
    leave();
    give(server.room);
    await settle(1);
    expect(server.state.closed).toBe(true);
    await expect(bridge.calls["room.update"]({ id: "deck", update: new Uint8Array() })).rejects.toMatchObject({
      message: "Join the room first.",
    });
  });

  it("ends the app's room with why it couldn't open", async () => {
    const ending = async (error: unknown) => {
      const bridge = createRoomBridge({
        identity: ana,
        source: async () => {
          throw error;
        },
      });
      const ends: (MistyError | undefined)[] = [];
      bridge.subscribe({ id: "deck" }, () => undefined, (end) => ends.push(end));
      await settle(1);
      return ends[0];
    };
    expect(await ending(new Error("socket hang up"))).toMatchObject({
      code: "internal",
      message: "The room couldn't be opened. Check your connection and try again.",
    });
    expect(await ending({ code: "permission_denied", message: "No access." })).toMatchObject({
      code: "permission_denied",
      message: "No access.",
    });
    expect(await ending(new MistyError("not_found", "No such room."))).toMatchObject({ code: "not_found" });
  });

  it("ends at once a room that is already lost when it opens", async () => {
    const server = serverRoom();
    server.lose(new MistyError("permission_denied", "Removed."));
    const bridge = createRoomBridge({ identity: ana, source: () => server.room });
    const ends: (MistyError | undefined)[] = [];
    bridge.subscribe({ id: "deck" }, () => undefined, (end) => ends.push(end));
    await settle(1);
    expect(ends).toEqual([expect.objectContaining({ code: "permission_denied" })]);
    expect(server.state.closed).toBe(true);
  });

  it("says a room that hasn't connected has stalled, and stops saying so once it is too large", async () => {
    vi.useFakeTimers();
    const { rooms, join } = direct({}, { held: true });
    const joined = join({ id: "deck" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(joined.events).toEqual([{ type: "problem", code: "stalled", message: expect.any(String) }]);
    rooms[0].sync();
    await vi.advanceTimersByTimeAsync(0);
    rooms[0].connection(false);
    rooms[0].problem(new MistyError("too_large", "Too big."));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(joined.events.map((event) => event.type)).toEqual(["problem", "sync", "connection", "problem"]);
    rooms[0].connection(true);
    expect(joined.events.at(-1)).toEqual({ type: "connection", connected: true });
    joined.leave();
    rooms[0].connection(false);
    expect(joined.events.at(-1)).toEqual({ type: "connection", connected: true });
  });

  it("passes an app's own room messages through, but never the file's", async () => {
    const { bridge, rooms, join } = direct();
    const joined = join({ id: "deck" });
    await settle(1);
    await bridge.calls["room.option"]({ id: "deck", message: { option: "history", type: "list" } });
    expect(rooms[0].options).toEqual([{ option: "history", type: "list" }]);
    await expect(bridge.calls["room.option"]({ id: "deck", message: "x" })).rejects.toMatchObject({
      message: "The option message is missing.",
    });
    await expect(bridge.calls["room.option"]({ id: "deck", message: { option: "file" } })).rejects.toMatchObject({
      code: "invalid",
    });
    rooms[0].option({ option: "history", versions: [] });
    expect(joined.events.at(-1)).toEqual({ type: "option", message: { option: "history", versions: [] } });

    const offline = direct({}, { accepts: false });
    offline.join({ id: "deck" });
    await expect(offline.bridge.calls["room.option"]({ id: "deck", message: { option: "history" } })).rejects.toMatchObject({
      code: "closed",
    });
  });

  it("lets an app's agent show up under the agent's own name, while it is allowed", async () => {
    let allowed = [{ id: "ag1", name: "Scout" }];
    const { bridge, rooms, join } = direct({ agents: () => allowed });
    join({ id: "deck" });
    await settle(1);
    const server = rooms[0].room;
    await bridge.calls["room.awareness"]({
      id: "deck",
      update: presence([
        [501, 1, { agent: "ag1", cursor: 2 }],
        [502, 1, { agent: "ag9" }],
        [503, 1, { cursor: 4 }],
      ]),
    });
    expect(server.awareness.getStates().get(501)).toEqual({
      agent: "ag1",
      cursor: 2,
      misty: { ...ana, agent: { id: "ag1", name: "Scout" } },
    });
    expect(server.awareness.getStates().has(502)).toBe(false);
    await bridge.calls["room.awareness"]({ id: "deck", update: presence([[503, 2, { agent: "" }]]) });
    expect(server.awareness.getStates().has(503)).toBe(false);
    allowed = [];
    bridge.agentsChanged();
    expect(server.awareness.getStates().has(501)).toBe(false);
    bridge.agentsChanged();
    await bridge.calls["room.awareness"]({ id: "deck", update: presence([[503, 3, null]]) });
    expect(server.awareness.getStates().has(503)).toBe(false);
  });

  it("never lets an app speak for someone else's presence or more than its share", async () => {
    const { bridge, rooms, join } = direct();
    const joined = join({ id: "deck" });
    await settle(1);
    const server = rooms[0].room;
    const other = new Awareness(new Y.Doc());
    quiet(other);
    other.setLocalState({ cursor: 1 });
    applyAwarenessUpdate(server.awareness, encodeAwarenessUpdate(other, [other.clientID]), "server");
    expect(joined.events.at(-1)?.type).toBe("awareness");
    await bridge.calls["room.awareness"]({
      id: "deck",
      update: presence([
        [other.clientID, 5, { cursor: 99 }],
        [server.awareness.clientID, 5, { cursor: 99 }],
        [700, 1, null],
      ]),
    });
    expect(server.awareness.getStates().get(other.clientID)).toEqual({ cursor: 1 });
    expect(server.awareness.getStates().has(700)).toBe(false);
    const many = Array.from({ length: 20 }, (_, index): [number, number, unknown] => [800 + index, 1, { n: index }]);
    await bridge.calls["room.awareness"]({ id: "deck", update: presence(many) });
    expect([...server.awareness.getStates().keys()].filter((client) => client >= 800 && client < 820)).toHaveLength(16);
  });

  it("forgets the app's old presence after it leaves and joins again", async () => {
    const { bridge, rooms, join } = direct();
    const first = join({ id: "deck" });
    await settle(1);
    await bridge.calls["room.awareness"]({ id: "deck", update: presence([[601, 1, { cursor: 1 }]]) });
    expect(rooms[0].room.awareness.getStates().has(601)).toBe(true);
    first.leave();
    expect(rooms[0].room.awareness.getStates().has(601)).toBe(false);
    join({ id: "deck" });
    await settle(1);
    await bridge.calls["room.awareness"]({ id: "deck", update: presence([[601, 2, { cursor: 2 }]]) });
    expect(rooms[1].room.awareness.getStates().has(601)).toBe(false);
  });

  it("opens a file through the file opener, admitting only what the file allows", async () => {
    const server = serverRoom();
    server.sync();
    const admitted: number[] = [];
    const serialized: unknown[][] = [];
    const session: FileRoomSession = {
      room: server.room,
      started: vi.fn(),
      admit: (update) => {
        admitted.push(update.length);
        return false;
      },
      serialized: async (request, data) => {
        serialized.push([request, [...data]]);
      },
      serializeFailed: (request, message) => {
        serialized.push([request, message]);
      },
      close: vi.fn(),
    };
    const files = vi.fn(async () => session);
    const bridge = createRoomBridge({ identity: ana, source: () => server.room, files });
    const leave = bridge.subscribe(
      { file: "f1", sync: true, options: { text: "body" } },
      () => undefined,
      () => undefined,
    );
    expect(() => bridge.subscribe({ file: "f1" }, () => undefined, () => undefined)).toThrow(
      expect.objectContaining({ code: "conflict" }),
    );
    await settle(1);
    expect(files).toHaveBeenCalledWith("f1", { gc: true, text: "body", signal: expect.any(AbortSignal) }, expect.any(Function), expect.any(Function));
    expect(session.started).toHaveBeenCalled();
    const app = new Y.Doc();
    app.getText("body").insert(0, "x");
    await bridge.calls["room.update"]({ id: "file/f1", update: Y.encodeStateAsUpdate(app) });
    await expect(
      bridge.calls["room.sync"]({ id: "file/f1", message: updateMessage(Y.encodeStateAsUpdate(app)) }),
    ).resolves.toEqual({ messages: [] });
    expect(admitted).toHaveLength(2);
    expect(server.room.doc.getText("body").toString()).toBe("");
    await bridge.calls["room.serialized"]({ id: "file/f1", request: 3, data: new Uint8Array([1, 2]) });
    await bridge.calls["room.serialized"]({ id: "file/f1", request: 4, error: "Couldn't save." });
    await expect(bridge.calls["room.serialized"]({ id: "file/f1", request: 1.5 })).rejects.toMatchObject({
      message: "The request is missing.",
    });
    await expect(bridge.calls["room.serialized"]({ id: "file/f1", request: 5 })).rejects.toMatchObject({
      message: "The file's bytes is missing.",
    });
    expect(serialized).toEqual([
      [3, [1, 2]],
      [4, "Couldn't save."],
    ]);
    leave();
    expect(session.close).toHaveBeenCalled();
    expect(server.state.closed).toBe(false);
  });
});
