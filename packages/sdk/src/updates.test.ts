import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { agentsIn, joinAsAgent } from "./agents.js";
import { connect } from "./client.js";
import { memoryServer } from "./memory_server.fixture.js";
import { UPDATES, updatesIn } from "./updates.js";
import type { AppUpdate } from "./updates.js";

const ana = { user_id: "ana", name: "Ana", tone: null };

async function two(key = "poll") {
  const server = memoryServer();
  const one = await connect({ transport: server.transport, space: "sp_1", identity: ana });
  const other = await connect({ transport: server.transport, space: "sp_1", identity: ana });
  const mine = one.updates<{ option: string }>(key);
  const theirs = other.updates<{ option: string }>(key);
  await Promise.all([mine.synced, theirs.synced]);
  return { server, one, other, mine, theirs };
}

describe("live updates", () => {
  it("sends each update to everyone in the room, the sender included, with who sent it", async () => {
    const { one, other, mine, theirs } = await two();
    const heardHere: AppUpdate<{ option: string }>[] = [];
    const heardThere: AppUpdate<{ option: string }>[] = [];
    mine.onUpdate((update) => heardHere.push(update));
    theirs.onUpdate((update) => heardThere.push(update));
    mine.send({ option: "Tacos" });
    await vi.waitFor(() => expect(heardThere).toHaveLength(1));
    expect(heardHere).toHaveLength(1);
    expect(heardThere[0]).toMatchObject({ payload: { option: "Tacos" }, from: { user_id: "ana", name: "Ana" } });
    expect(heardThere[0]!.at).toBeGreaterThan(0);
    expect(theirs.history().map((update) => update.payload.option)).toEqual(["Tacos"]);
    mine.destroy();
    theirs.destroy();
    one.close();
    other.close();
  });

  it("gives someone who opens later the whole history", async () => {
    const server = memoryServer();
    const first = await connect({ transport: server.transport, space: "sp_1" });
    const votes = first.updates<number>("count");
    await votes.synced;
    votes.send(1);
    votes.send(2);
    const later = await connect({ transport: server.transport, space: "sp_1" });
    const caught = later.updates<number>("count");
    await caught.synced;
    await vi.waitFor(() => expect(caught.history().map((update) => update.payload)).toEqual([1, 2]));
    votes.destroy();
    caught.destroy();
    first.close();
    later.close();
  });

  it("hands each listener a copy of the payload", async () => {
    const { mine, theirs, one, other } = await two();
    const payload = { option: "Soup" };
    mine.send(payload);
    payload.option = "Changed";
    const kept = mine.history()[0]!;
    expect(kept.payload).toEqual({ option: "Soup" });
    kept.payload.option = "Mutated";
    expect(mine.history()[0]!.payload).toEqual({ option: "Soup" });
    mine.destroy();
    theirs.destroy();
    one.close();
    other.close();
  });

  it("refuses an update that isn't JSON or is too large", async () => {
    const { mine, theirs, one, other } = await two();
    expect(() => mine.send(undefined as never)).toThrow(expect.objectContaining({ code: "invalid" }));
    const looped: Record<string, unknown> = {};
    looped.self = looped;
    expect(() => mine.send(looped as never)).toThrow(expect.objectContaining({ code: "invalid" }));
    expect(() => mine.send({ option: "x".repeat(130 * 1024) })).toThrow(expect.objectContaining({ code: "too_large" }));
    expect(mine.history()).toEqual([]);
    mine.destroy();
    theirs.destroy();
    one.close();
    other.close();
  });

  it("carries the agent that sent an update, and leaves the room for it when closed", async () => {
    const { mine, theirs, one, other } = await two();
    const heard: AppUpdate<{ option: string }>[] = [];
    theirs.onUpdate((update) => heard.push(update));
    mine.send({ option: "Pizza" }, { agent: { id: "ag_1", name: "Scout" } });
    mine.send({ option: "Pasta" }, { agent: { id: "ag_1", name: "Scout" } });
    await vi.waitFor(() => expect(heard).toHaveLength(2));
    expect(heard[0]!.from).toEqual({ user_id: "ana", name: "Scout", agent: { id: "ag_1", name: "Scout" } });
    expect(agentsIn(mine.room)).toHaveLength(1);
    mine.destroy();
    expect(agentsIn(mine.room)).toHaveLength(0);
    theirs.destroy();
    one.close();
    other.close();
  });

  it("stops listening and refuses to send once destroyed", async () => {
    const { mine, theirs, one, other } = await two();
    const heard: unknown[] = [];
    const stop = theirs.onUpdate((update) => heard.push(update));
    stop();
    mine.send({ option: "A" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heard).toEqual([]);
    mine.destroy();
    mine.destroy();
    expect(() => mine.send({ option: "B" })).toThrow(expect.objectContaining({ code: "closed" }));
    expect(mine.onUpdate(() => undefined)).toBeTypeOf("function");
    theirs.destroy();
    one.close();
    other.close();
  });
});

describe("updates in a room the app already holds", () => {
  it("reads updates under their own name, skips entries that aren't updates and keeps the room open", async () => {
    const server = memoryServer();
    const misty = await connect({ transport: server.transport, space: "sp_1" });
    const room = misty.room("board");
    await room.synced;
    const log = updatesIn<string>(room, { name: "log" });
    const heard: AppUpdate<string>[] = [];
    log.onUpdate((update) => heard.push(update));
    room.doc.getArray("log").push([
      "plain",
      [1],
      { nothing: true },
      { payload: "hi", from: { user_id: "bo", name: "Bo", agent: { id: "a2" } }, at: 5 },
      { payload: null, from: { user_id: 3 } },
    ]);
    expect(heard).toEqual([
      { payload: "hi", from: { user_id: "bo", name: "Bo", agent: { id: "a2", name: "Agent" } }, at: 5 },
      { payload: null, from: null, at: 0 },
    ]);
    expect(log.history()).toHaveLength(2);
    expect(room.doc.getArray(UPDATES).length).toBe(0);
    log.destroy();
    room.doc.getText("t").insert(0, "still open");
    expect(room.doc.getText("t").toString()).toBe("still open");
    room.destroy();
    misty.close();
  });

  it("keeps an agent that joined before the updates when they close", async () => {
    const server = memoryServer();
    const misty = await connect({ transport: server.transport, space: "sp_1" });
    const room = misty.room("board");
    await room.synced;
    const agent = joinAsAgent(room, { id: "ag_1", name: "Scout" });
    const log = updatesIn<number>(room);
    log.send(1, { agent: { id: "ag_1", name: "Scout" } });
    expect(agent.doc.getArray(UPDATES).length).toBe(1);
    log.destroy();
    expect(agentsIn(room)).toEqual([agent]);
    agent.destroy();
    room.destroy();
    misty.close();
  });

  it("sends with no sender when the room doesn't know who this is", () => {
    const doc = new Y.Doc();
    const room = { doc, synced: Promise.resolve(), identity: () => null, destroy: vi.fn() };
    const log = updatesIn<number>(room as never);
    log.send(7);
    expect(log.history()).toEqual([{ payload: 7, from: null, at: expect.any(Number) }]);
    log.destroy();
    expect(room.destroy).not.toHaveBeenCalled();
  });
});
