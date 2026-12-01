import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry } from "./file_store.js";
import { contentFloor } from "./file_room_renames.js";
import {
  FILE_META,
  FakeProvider,
  changer,
  leftAlone,
  loadInto,
  of,
  openFileSession,
  save,
  writer,
} from "./file_room_fakes.fixture.js";

const drive = vi.hoisted(() => ({
  entry: null as Record<string, unknown> | null,
  lookup: undefined as (() => Promise<void>) | undefined,
  read: null as unknown as (...args: unknown[]) => Promise<ArrayBuffer>,
  write: null as unknown as (...args: unknown[]) => Promise<unknown>,
  changed: new Set<(changed: unknown) => void>(),
}));

const api = vi.hoisted(() => ({
  versions: null as Record<string, unknown> | null,
  asked: [] as string[],
}));

const providers: FakeProvider[] = [];

const open = () => openFileSession({ drive, providers, api });

const changed = changer(drive);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("crypto", webcrypto);
  providers.length = 0;
  drive.changed.clear();
  drive.lookup = undefined;
  api.versions = null;
  api.asked = [];
  drive.entry = {
    id: "file-1",
    name: "a.bin",
    path: "/a.bin",
    kind: "file",
    version: 5,
    size: 3,
    mtime_ms: 100,
    state: "downloaded",
    content_version: 4,
  };
  drive.read = vi.fn(async () => new Uint8Array([1, 2, 3]).buffer);
  drive.write = vi.fn(async () => ({ ...drive.entry }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("content floor", () => {
  const at = (version: number, content: number | undefined, state = "downloaded") =>
    ({ id: "file-1", kind: "file", name: "a.bin", path: "/a.bin", version, size: 3, state, content_version: content }) as unknown as FileEntry;

  it("knows every version whose content is the room's, and leaves older drives to the fallback", () => {
    const state = { base: 5, entry: at(6, 4), fallback: 9 };
    const contents = contentFloor({ base: () => state.base, entry: () => state.entry, fallback: { known: () => state.fallback } });
    expect(contents.known()).toBe(6);
    state.entry = at(7, 7);
    expect(contents.known()).toBe(6);
    state.entry = at(8, 4, "uploading");
    expect(contents.known()).toBe(6);
    state.entry = at(8, undefined);
    expect(contents.known()).toBe(9);
    expect(contents.note(at(9, undefined))).toBe(false);
    expect(contents.note(at(9, 5))).toBe(true);
    state.entry = at(9, 5);
    expect(contents.known()).toBe(9);
    expect(contents.same(at(10, 5), 5)).toBe(true);
    expect(contents.same(at(10, 6), 5)).toBe(false);
    expect(contents.same(at(10, 5, "uploading"), 5)).toBe(false);
    expect(contents.same(at(10, undefined), 5)).toBe(false);
  });
});

describe("file room outside changes by content version", () => {
  it("takes a change whose content version didn't move for a rename, even when its time moved", async () => {
    const { session, provider, events, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    changed({ ...drive.entry, version: 6, name: "b.bin", path: "/b.bin", mtime_ms: 300 });
    changed({ ...drive.entry, version: 7, name: "b.bin", path: "/b.bin", mtime_ms: 300 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(leftAlone(provider)).toBe(true);
    expect(provider.sent.some((message) => message.renamed !== undefined)).toBe(false);
    expect(of(events, "problem")).toHaveLength(0);
    session.close();
  });

  it("takes a same-sized change that kept its time for an outside change once its content version moved", async () => {
    const { session, provider, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    changed({ ...drive.entry, version: 6, content_version: 6 });
    expect(provider.sent).toContainEqual({ type: "file_reload", version: 6 });
    expect(provider.sent.some((message) => message.renamed !== undefined)).toBe(false);
    session.close();
  });

  it("takes a rename that also changed the content for an outside change", async () => {
    const { session, provider, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    changed({ ...drive.entry, version: 6, content_version: 6, name: "b.bin", path: "/b.bin" });
    expect(provider.sent).toContainEqual({ type: "file_reload", version: 6 });
    session.close();
  });

  it("takes a rename made before the room opened for a rename once the room knows its base", async () => {
    drive.entry = { ...drive.entry!, version: 6, content_version: 5, name: "b.bin", path: "/b.bin" };
    const { session, provider, events, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    changed({ ...drive.entry, version: 7 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(leftAlone(provider)).toBe(true);
    expect(of(events, "problem")).toHaveLength(0);
    session.close();
  });

  it("keeps a save still uploading waiting through a rename whose content didn't move, then confirms it", async () => {
    const opened = await open();
    const { session, provider, events, doc } = opened;
    provider.say(writer(5));
    loadInto(doc, 5);
    drive.write = vi.fn(async () => ({ ...drive.entry, size: 1, mtime_ms: 200, state: "uploading" }));
    await save(opened, 2);
    const renamed = { ...drive.entry, name: "b.bin", path: "/b.bin", mtime_ms: 300 };
    changed({ ...renamed, version: 6 });
    expect(doc.getMap(FILE_META).get("saved")).toBeUndefined();
    changed({ ...renamed, version: 7, size: 1, mtime_ms: 200, content_version: 7 });
    expect(doc.getMap(FILE_META).get("saved")).toBe(7);
    changed({ ...renamed, version: 8, size: 1, mtime_ms: 200, content_version: 7, name: "c.bin", path: "/c.bin" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(leftAlone(provider)).toBe(true);
    expect(of(events, "problem")).toHaveLength(0);
    session.close();
  });

  it("takes an outside edit that kept its size and time during an uploading save for an outside change", async () => {
    const opened = await open();
    const { session, provider, doc } = opened;
    provider.say(writer(5));
    loadInto(doc, 5);
    drive.write = vi.fn(async () => ({ ...drive.entry, size: 1, mtime_ms: 200, state: "uploading" }));
    await save(opened, 2);
    changed({ ...drive.entry, version: 6, content_version: 6 });
    expect(doc.getMap(FILE_META).get("saved")).toBeUndefined();
    expect(leftAlone(provider)).toBe(false);
    session.close();
  });
});

describe("file room content mode", () => {
  const modes = (provider: FakeProvider) => provider.sent.filter((message) => message.type === "file_mode");

  it("tells the room once per link that it reads content versions", async () => {
    const { session, provider, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    provider.say(writer(5));
    expect(modes(provider)).toEqual([{ type: "file_mode", content: true }]);
    provider.disconnect();
    provider.up();
    provider.say(writer(5));
    expect(modes(provider)).toHaveLength(2);
    session.close();
  });

  it("says nothing of content mode when the drive gives no content versions", async () => {
    drive.entry = { ...drive.entry!, content_version: undefined };
    const { session, provider, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    expect(modes(provider)).toHaveLength(0);
    session.close();
  });
});

describe("file room content versions read from the server", () => {
  const before = (entry: Record<string, unknown>) => ({ ...drive.entry!, content_version: undefined, ...entry });

  it("reads a file's content version from the server when the drive's row predates it, so an earlier rename isn't an outside change", async () => {
    drive.entry = before({ version: 6, name: "b.bin", path: "/b.bin" });
    api.versions = { id: "file-1", version: 6, content_version: 5 };
    const { session, provider, events, doc } = await open();
    expect(api.asked).toEqual(["/spaces/space-1/drive/items/file-1"]);
    provider.say(writer(5));
    loadInto(doc, 5);
    api.versions = { id: "file-1", version: 7, content_version: 5 };
    changed(before({ version: 7, name: "b.bin", path: "/b.bin" }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.asked).toHaveLength(2);
    expect(leftAlone(provider)).toBe(true);
    expect(of(events, "problem")).toHaveLength(0);
    expect(provider.sent).toContainEqual({ type: "file_mode", content: true });
    session.close();
  });

  it("catches an outside edit on such a file that kept its size and time, which looks like a rename", async () => {
    drive.entry = before({ version: 5 });
    api.versions = { id: "file-1", version: 5, content_version: 4 };
    const { session, provider, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    api.versions = { id: "file-1", version: 6, content_version: 6 };
    changed(before({ version: 6 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.sent).toContainEqual({ type: "file_reload", version: 6 });
    session.close();
  });

  it("asks again only when the version moves past what the server said", async () => {
    drive.entry = before({ version: 5 });
    api.versions = { id: "file-1", version: 6, content_version: 4 };
    const { session, provider, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    changed(before({ version: 6, name: "b.bin", path: "/b.bin" }));
    expect(api.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(leftAlone(provider)).toBe(true);
    session.close();
  });

  it("falls back to telling renames apart by their look when the server can't say", async () => {
    drive.entry = before({ version: 5 });
    const { session, provider, events, doc } = await open();
    provider.say(writer(5));
    loadInto(doc, 5);
    changed(before({ version: 6, name: "b.bin", path: "/b.bin" }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.asked).toHaveLength(1);
    expect(leftAlone(provider)).toBe(true);
    expect(of(events, "problem")).toHaveLength(0);
    expect(provider.sent.some((message) => message.type === "file_mode")).toBe(false);
    session.close();
  });
});
