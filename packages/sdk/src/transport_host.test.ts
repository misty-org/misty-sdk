import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createMisty } from "./client.js";
import type { Misty } from "./client.js";
import { Connection } from "./connection.js";
import { fakeHost, helloContext, settle } from "./host_fakes.fixture.js";
import type { FakeHost } from "./host_fakes.fixture.js";
import { memoryServer } from "./memory_server.fixture.js";
import { FIRST_OFFERS } from "./protocol.js";
import type { Frame, RoomWireOptions, WireError } from "./protocol.js";
import { CLOSE_CODES, type TransportConnection } from "./transport.js";
import { hostTransport } from "./transport_host.js";

type Server = ReturnType<typeof memoryServer>;

const offers = {
  calls: [...FIRST_OFFERS.calls, "room.frame", "room.read", "room.change"],
  topics: [...FIRST_OFFERS.topics, "room.frames"],
};

const opened: Misty[] = [];

afterEach(() => {
  for (const misty of opened.splice(0)) misty.close();
});

function framesHost(server: Server) {
  const conns = new Map<string, TransportConnection>();
  const bySub = new Map<number, TransportConnection>();
  const changes: { key: string; options?: RoomWireOptions }[] = [];
  const host: FakeHost = fakeHost({
    "room.frame": (params) => {
      const { conn, frame, message } = params as { conn: string; frame?: Uint8Array; message?: Record<string, unknown> };
      const link = conns.get(conn);
      if (!link) throw new Error("no such connection");
      if (frame) link.sendBinary(frame);
      else if (message) link.sendText(message);
      return null;
    },
    "room.read": (params) => {
      const { key, as } = params as { key: string; as?: string };
      const room = server.rooms.get(key);
      if (!room) return null;
      return as === "json" ? { json: room.doc.toJSON() } : { update: Y.encodeStateAsUpdate(room.doc) };
    },
    "room.change": (params) => {
      const { key, update, options } = params as { key: string; update: Uint8Array; options?: RoomWireOptions };
      Y.applyUpdate(server.roomFor(key).doc, update);
      changes.push({ key, ...(options ? { options } : {}) });
      return null;
    },
  });
  const forward = host.port.onmessage!;
  host.port.onmessage = (event) => {
    forward.call(host.port, event);
    const frame = event.data as Frame;
    if (frame.t === "sub" && frame.topic === "room.frames") {
      const params = frame.params as { key: string; options?: RoomWireOptions };
      const post = (data: unknown) => host.port.postMessage({ t: "evt", id: frame.id, data });
      const conn = `c${frame.id}`;
      const link = server.transport.open(
        { space: "space-1", key: params.key, options: params.options ?? {} },
        {
          opened: (said) => post({ type: "opened", conn, opened: said }),
          binary: (bytes) => post({ type: "binary", frame: bytes }),
          text: (message) => post({ type: "text", message }),
          closed: (code, reason) => post({ type: "closed", code, reason }),
        },
      );
      conns.set(conn, link);
      bySub.set(frame.id, link);
    } else if (frame.t === "unsub") {
      bySub.get(frame.id)?.close();
    }
  };
  const misty = createMisty(host.channel, helloContext({ offers }), { applyTheme: false });
  opened.push(misty);
  return { host, misty, changes };
}

describe("rooms through Misty's room frames", () => {
  it("lets two apps in one Space edit the same room live", async () => {
    const server = memoryServer();
    const first = framesHost(server);
    const second = framesHost(server);
    const left = first.misty.room("decks/launch");
    const right = second.misty.room("decks/launch");
    await left.synced;
    await right.synced;
    left.doc.getText("title").insert(0, "Launch");
    await settle(6);
    expect(right.doc.getText("title").toString()).toBe("Launch");
    right.doc.getText("title").insert(6, " day");
    await settle(6);
    expect(left.doc.getText("title").toString()).toBe("Launch day");
    expect(server.rooms.get("decks/launch")!.doc.getText("title").toString()).toBe("Launch day");
    expect(first.host.subscribed("room.frames")[0].params).toEqual({ key: "decks/launch", options: {} });
    left.destroy();
    right.destroy();
  });

  it("closes the server's side when the app leaves the room", async () => {
    const server = memoryServer();
    const { host, misty } = framesHost(server);
    const room = misty.room("notes/today");
    await room.synced;
    await settle(4);
    expect(server.rooms.get("notes/today")!.peers.size).toBe(1);
    room.destroy();
    await settle(6);
    expect(host.unsubs).toHaveLength(1);
    expect(server.rooms.get("notes/today")!.peers.size).toBe(0);
  });

  it("says the room is lost when the server refuses the person", async () => {
    const server = memoryServer({ admit: () => CLOSE_CODES.forbidden });
    const { misty } = framesHost(server);
    const room = misty.room("secret/plans");
    const lost: string[] = [];
    room.onLost((error) => lost.push(error.code));
    await expect(room.synced).rejects.toMatchObject({ code: "permission_denied" });
    expect(lost).toEqual(["permission_denied"]);
    room.destroy();
  });

  it("reads and changes a room without joining it", async () => {
    const server = memoryServer();
    server.roomFor("tally").doc.getMap("votes").set("tacos", 2);
    const { misty, changes } = framesHost(server);
    const doc = await misty.read("tally");
    expect(doc?.getMap("votes").get("tacos")).toBe(2);
    await expect(misty.read("tally", { as: "json" })).resolves.toEqual({ votes: { tacos: 2 } });
    await expect(misty.read("nothing")).resolves.toBeNull();
    await misty.change("tally", (next) => next.getMap("votes").set("pizza", 1), { gc: false });
    expect(server.rooms.get("tally")!.doc.getMap("votes").toJSON()).toEqual({ tacos: 2, pizza: 1 });
    expect(changes).toEqual([{ key: "tally", options: { gc: false } }]);
    await misty.change("tally", () => undefined);
    expect(changes).toHaveLength(1);
  });
});

describe("hostTransport", () => {
  const request = { space: "space-1", key: "deck", options: { gc: false } };
  const said = { room: "rm_deck", role: "edit", options: {}, seats: 4, max_bytes: 10, identity: { kind: "person", id: "ana", name: "Ana" } };

  const connectionTo = (handlers: Record<string, (params: unknown) => unknown> = {}) => {
    const host = fakeHost(handlers);
    const connection = new Connection(host.channel);
    const events: unknown[][] = [];
    const sink = {
      opened: (value: unknown) => events.push(["opened", value]),
      binary: (frame: Uint8Array) => events.push(["binary", [...frame]]),
      text: (message: unknown) => events.push(["text", message]),
      closed: (code: number, reason: string) => events.push(["closed", code, reason]),
    };
    return { host, connection, events, sink };
  };

  it("opens a room's frames, passes them both ways and stops on close", async () => {
    const { host, connection, events, sink } = connectionTo({ "room.frame": () => null });
    const transport = hostTransport(connection);
    expect(transport.request).toBeDefined();
    const link = transport.open(request, sink);
    link.sendBinary(new Uint8Array([9]));
    await settle();
    expect(host.subscribed("room.frames")[0].params).toEqual({ key: "deck", options: { gc: false } });
    host.emit("room.frames", { type: "opened", conn: "c1", opened: { nope: true } });
    host.emit("room.frames", { type: "opened", conn: "c1", opened: said });
    host.emit("room.frames", { type: "opened", conn: "c2", opened: said });
    host.emit("room.frames", { type: "binary", frame: new Uint8Array([1, 2]) });
    host.emit("room.frames", { type: "text", message: { type: "file_writer" } });
    host.emit("room.frames", { type: "mystery" });
    await settle();
    link.sendBinary(new Uint8Array([3]));
    link.sendText({ type: "hello" });
    await settle();
    expect(events.map((event) => event[0])).toEqual(["opened", "binary", "text"]);
    expect(events[0][1]).toMatchObject({ room: "rm_deck", role: "edit", identity: { id: "ana" } });
    expect(events[1][1]).toEqual([1, 2]);
    expect(host.requests("room.frame")).toEqual([
      { conn: "c1", frame: new Uint8Array([3]) },
      { conn: "c1", message: { type: "hello" } },
    ]);
    link.close();
    link.close();
    await settle();
    expect(host.unsubs).toHaveLength(1);
    host.emit("room.frames", { type: "binary", frame: new Uint8Array([4]) });
    await settle();
    expect(events).toHaveLength(3);
    connection.close();
  });

  it("reports a close the server sends once, and sends nothing after it", async () => {
    const { host, connection, events, sink } = connectionTo({ "room.frame": () => null });
    const link = hostTransport(connection, false).open(request, sink);
    await settle();
    host.emit("room.frames", { type: "opened", conn: "c1", opened: said });
    host.emit("room.frames", { type: "closed", code: 4011, reason: "gone" });
    host.emit("room.frames", { type: "closed", code: 4004, reason: "again" });
    await settle();
    link.sendText({ type: "late" });
    await settle();
    expect(events.filter((event) => event[0] === "closed")).toEqual([["closed", 4011, "gone"]]);
    expect(host.requests("room.frame")).toEqual([]);
    connection.close();
  });

  it("closes the link when Misty can't take a frame", async () => {
    const { host, connection, events, sink } = connectionTo({
      "room.frame": () => {
        throw new Error("no");
      },
    });
    const link = hostTransport(connection).open(request, sink);
    await settle();
    host.emit("room.frames", { type: "opened", conn: "c1", opened: said });
    await settle();
    link.sendBinary(new Uint8Array([1]));
    await settle();
    expect(events.at(-1)).toEqual(["closed", 1006, ""]);
    connection.close();
  });

  const ending = async (error?: WireError) => {
    const { host, connection, events, sink } = connectionTo();
    hostTransport(connection).open(request, sink);
    await settle();
    host.end("room.frames", error);
    await settle();
    connection.close();
    return events.at(-1);
  };

  it("turns Misty ending the frames into the matching close code", async () => {
    expect(await ending()).toEqual(["closed", 1000, ""]);
    expect(await ending({ code: "permission_denied", message: "no" })).toEqual(["closed", 4003, "no"]);
    expect(await ending({ code: "not_found", message: "gone" })).toEqual(["closed", 4004, "gone"]);
    expect(await ending({ code: "conflict", message: "options" })).toEqual(["closed", 4006, "options"]);
    expect(await ending({ code: "too_large", message: "big" })).toEqual(["closed", 4008, "big"]);
    expect(await ending({ code: "invalid", message: "bad" })).toEqual(["closed", 4000, "bad"]);
    expect(await ending({ code: "internal", message: "oops" })).toEqual(["closed", 1006, "oops"]);
  });

  it("reports a closed connection as soon as it opens", async () => {
    const { connection, events, sink } = connectionTo();
    connection.close();
    const link = hostTransport(connection).open(request, sink);
    await settle();
    expect(events).toEqual([["closed", 1006, "The connection to Misty is closed."]]);
    link.close();
  });

  it("reads and writes a room's state through Misty", async () => {
    const answers: unknown[] = [null, { json: { a: 1 } }, {}, {}, { update: new Uint8Array([1, 2]) }];
    const { host, connection } = connectionTo({ "room.read": () => answers.shift(), "room.change": () => null });
    const requests = hostTransport(connection).request!;
    await expect(requests.read({ space: "s", key: "k", as: "update" })).resolves.toBeNull();
    await expect(requests.read({ space: "s", key: "k", as: "json" })).resolves.toEqual({ a: 1 });
    await expect(requests.read({ space: "s", key: "k", as: "json" })).resolves.toEqual({});
    await expect(requests.read({ space: "s", key: "k", as: "update" })).resolves.toBeNull();
    await expect(requests.read({ space: "s", key: "k", as: "update" })).resolves.toEqual(new Uint8Array([1, 2]));
    await requests.write({ space: "s", key: "k", update: new Uint8Array([5]) });
    await requests.write({ space: "s", key: "k", update: new Uint8Array([6]), options: { history: true } });
    expect(host.requests("room.change")).toEqual([
      { key: "k", update: new Uint8Array([5]) },
      { key: "k", update: new Uint8Array([6]), options: { history: true } },
    ]);
    connection.close();
  });
});
