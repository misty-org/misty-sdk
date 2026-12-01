import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { Misty } from "./client.js";
import { freeFileName, openDocument } from "./document.js";
import type { DocumentOptions } from "./document.js";
import { FILE_META } from "./room.js";
import type { FileRoom } from "./room.js";
import type { FileChange, FileRef, SaveOptions } from "./types.js";

const ref = (id: string, name: string, updated_at = "t1", folder?: string): FileRef => ({
  id,
  name,
  mime: "text/vnd.mermaid",
  size: 1,
  updated_at,
  ...(folder ? { folder } : {}),
});

interface Space {
  files: FileRef[];
  saved: SaveOptions[];
  downloads: string[];
  watchers: Set<(change: FileChange) => void>;
  watchOptions: unknown[];
  rooms: FakeFileRoom[];
  fail?: { save?: boolean; list?: boolean };
}

interface FakeFileRoom {
  doc: Y.Doc;
  file: FileRef | null;
  ready: Promise<void>;
  destroy: ReturnType<typeof vi.fn>;
  onFile(listener: (file: FileRef) => void): () => void;
  fileListeners: Set<(file: FileRef) => void>;
}

function fakeMisty(options: { file?: string; live?: boolean; pages?: FileRef[][]; roomFile?: FileRef | null; loaded?: boolean } = {}) {
  const space: Space = { files: [], saved: [], downloads: [], watchers: new Set(), watchOptions: [], rooms: [] };
  let version = 0;
  const pages = options.pages ?? [[]];
  const misty = {
    route: () => ({ path: "/", params: options.file ? { file: options.file } : {} }),
    supports: (name: string) => name === "room.sync" && options.live === true,
    permissions: ["rooms", "files"],
    files: {
      list: vi.fn(async ({ cursor }: { cursor?: string } = {}) => {
        if (space.fail?.list) throw new Error("offline");
        const index = cursor ? Number(cursor) : 0;
        return { files: pages[index] ?? [], ...(index + 1 < pages.length ? { next_cursor: String(index + 1) } : {}) };
      }),
      save: vi.fn(async (save: SaveOptions) => {
        if (space.fail?.save) throw new Error("disk full");
        space.saved.push(save);
        version += 1;
        return ref(space.saved.length === 1 && !options.file ? "new" : (options.file ?? "new"), save.name, `saved-${version}`, save.folder);
      }),
      download: vi.fn(async (fileId: string) => {
        space.downloads.push(fileId);
        return { file: ref(fileId, "Diagram.mmd", "t1", "docs"), data: new TextEncoder().encode(`data:${space.downloads.length}`).buffer };
      }),
      watch: vi.fn((listener: (change: FileChange) => void, watch?: unknown) => {
        space.watchers.add(listener);
        space.watchOptions.push(watch);
        return () => space.watchers.delete(listener);
      }),
    },
    room: {
      forFile: vi.fn((fileId: string) => {
        const doc = new Y.Doc();
        if (options.loaded !== false) doc.getMap(FILE_META).set("loaded", 1);
        const fileListeners = new Set<(file: FileRef) => void>();
        const room: FakeFileRoom = {
          doc,
          file: options.roomFile === undefined ? ref(fileId, "Diagram.mmd") : options.roomFile,
          ready: Promise.resolve(),
          destroy: vi.fn(),
          fileListeners,
          onFile: (listener) => {
            fileListeners.add(listener);
            return () => fileListeners.delete(listener);
          },
        };
        space.rooms.push(room);
        return room as unknown as FileRoom;
      }),
    },
  } as unknown as Misty;
  const change = (next: FileChange) => {
    for (const listener of [...space.watchers]) listener(next);
  };
  return { misty, space, change };
}

const docOptions = (over: Partial<DocumentOptions> = {}): DocumentOptions & { shown: string[]; lived: FileRoom[] } => {
  const shown: string[] = [];
  const lived: FileRoom[] = [];
  return {
    extension: ".mmd",
    mime: "text/vnd.mermaid",
    name: "Diagram",
    load: vi.fn(),
    serialize: vi.fn(() => "graph"),
    current: vi.fn(() => "graph TD"),
    show: (data) => {
      shown.push(new TextDecoder().decode(data));
    },
    live: (room) => {
      lived.push(room);
    },
    saveAfterMs: 50,
    ...over,
    shown,
    lived,
  };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.useRealTimers());

describe("freeFileName", () => {
  it("takes the base name when it is free and numbers it otherwise, across every page", async () => {
    const { misty } = fakeMisty({ pages: [[ref("1", "diagram.mmd")], [ref("2", "Diagram 2.mmd")]] });
    await expect(freeFileName(misty, "Diagram", ".mmd", "docs")).resolves.toBe("Diagram 3.mmd");
    expect(misty.files.list).toHaveBeenCalledWith({ accept: [".mmd"], cursor: "1", folder: "docs" });
    const empty = fakeMisty();
    await expect(freeFileName(empty.misty, "Diagram", ".mmd")).resolves.toBe("Diagram.mmd");
  });
});

describe("openDocument", () => {
  it("opens the route's file as a live document once its content has loaded", async () => {
    const { misty, space } = fakeMisty({ file: "f1", live: true });
    const options = docOptions({ opening: vi.fn() });
    const opened = openDocument(misty, options);
    const files: FileRef[] = [];
    opened.onFile((file) => files.push(file));
    expect(opened.live).toBe(true);
    await opened.ready;
    expect(misty.room.forFile).toHaveBeenCalledWith("f1", { load: options.load, serialize: options.serialize });
    expect(options.opening).toHaveBeenCalledWith(space.rooms[0]);
    expect(options.lived).toEqual([space.rooms[0]]);
    expect(opened.room).toBe(space.rooms[0]);
    expect(opened.file).toMatchObject({ id: "f1" });
    space.rooms[0]!.fileListeners.forEach((listener) => listener(ref("f1", "Renamed.mmd")));
    expect(files.at(-1)).toMatchObject({ name: "Renamed.mmd" });
    opened.destroy();
    opened.destroy();
    expect(space.rooms[0]!.destroy).toHaveBeenCalledOnce();
    expect(space.rooms[0]!.fileListeners.size).toBe(0);
  });

  it("waits for the writer to load the file into the room before going live", async () => {
    const { misty, space } = fakeMisty({ file: "f1", live: true, loaded: false, roomFile: null });
    const options = docOptions();
    const opened = openDocument(misty, options);
    let done = false;
    void opened.ready.then(() => (done = true));
    await flush();
    expect(done).toBe(false);
    space.rooms[0]!.doc.getMap(FILE_META).set("other", 1);
    await flush();
    expect(done).toBe(false);
    space.rooms[0]!.doc.getMap(FILE_META).set("loaded", 2);
    await opened.ready;
    expect(options.lived).toHaveLength(1);
    expect(opened.file).toBeNull();
    opened.destroy();
  });

  it("downloads and shows the file where live rooms aren't available, saving each edit after a pause", async () => {
    vi.useFakeTimers();
    const { misty, space } = fakeMisty({ file: "f1", live: false });
    const options = docOptions();
    const opened = openDocument(misty, options);
    await opened.ready;
    expect(opened.live).toBe(false);
    expect(options.shown).toEqual(["data:1"]);
    expect(space.watchOptions).toEqual([{ folder: "docs" }]);
    opened.changed();
    opened.changed();
    await vi.advanceTimersByTimeAsync(49);
    expect(space.saved).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(space.saved).toHaveLength(1));
    expect(space.saved[0]).toMatchObject({ name: "Diagram.mmd", mime: "text/vnd.mermaid", folder: "docs" });
    expect(new TextDecoder().decode(space.saved[0]!.data as Uint8Array)).toBe("graph TD");
    await vi.waitFor(() => expect(opened.file?.updated_at).toBe("saved-1"));
    opened.destroy();
    expect(space.watchers.size).toBe(0);
    opened.changed();
  });

  it("shows someone else's save of the file, but not its own or one landing mid-edit", async () => {
    vi.useFakeTimers();
    const { misty, space, change } = fakeMisty({ file: "f1" });
    const options = docOptions();
    const opened = openDocument(misty, options);
    await opened.ready;
    change({ kind: "changed", file: ref("other", "Other.mmd", "t9") });
    change({ kind: "removed", id: "f1" });
    change({ kind: "changed", file: ref("f1", "Diagram.mmd", "t1") });
    await vi.advanceTimersByTimeAsync(0);
    expect(space.downloads).toEqual(["f1"]);
    change({ kind: "changed", file: ref("f1", "Diagram.mmd", "t2") });
    await vi.waitFor(() => expect(options.shown).toEqual(["data:1", "data:2"]));
    opened.changed();
    change({ kind: "changed", file: ref("f1", "Diagram.mmd", "t3") });
    await vi.advanceTimersByTimeAsync(0);
    expect(space.downloads).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => expect(space.saved).toHaveLength(1));
    change({ kind: "changed", file: ref("f1", "Diagram.mmd", "saved-1") });
    await vi.advanceTimersByTimeAsync(0);
    expect(space.downloads).toHaveLength(2);
    opened.destroy();
  });

  it("keeps the file as it was when a save fails, and tries again on the next edit", async () => {
    vi.useFakeTimers();
    const { misty, space } = fakeMisty({ file: "f1" });
    const opened = openDocument(misty, docOptions());
    await opened.ready;
    space.fail = { save: true };
    opened.changed();
    await vi.advanceTimersByTimeAsync(60);
    expect(opened.file?.updated_at).toBe("t1");
    space.fail = {};
    opened.changed();
    await vi.advanceTimersByTimeAsync(60);
    await vi.waitFor(() => expect(space.saved).toHaveLength(1));
    opened.destroy();
  });

  it("starts blank and saves under a free name on the first edit, then opens what it saved", async () => {
    const { misty, space } = fakeMisty({ live: true, pages: [[ref("x", "Diagram.mmd")]] });
    const options = docOptions();
    const opened = openDocument(misty, options);
    await opened.ready;
    expect(opened.file).toBeNull();
    opened.changed();
    opened.changed();
    await vi.waitFor(() => expect(options.lived).toHaveLength(1));
    expect(space.saved).toHaveLength(1);
    expect(space.saved[0]).toMatchObject({ name: "Diagram 2.mmd", mime: "text/vnd.mermaid" });
    expect(misty.room.forFile).toHaveBeenCalledWith("new", expect.anything());
    opened.destroy();
  });

  it("opens a blank document's first save plainly where live rooms aren't available", async () => {
    const { misty, space } = fakeMisty({ live: false });
    const options = docOptions({ liveRooms: false });
    const opened = openDocument(misty, options);
    opened.changed();
    await vi.waitFor(() => expect(options.shown).toHaveLength(1));
    expect(space.downloads).toEqual(["new"]);
    opened.destroy();
  });

  it("tries the first save again on the next edit when it failed", async () => {
    const { misty, space } = fakeMisty();
    const options = docOptions();
    const opened = openDocument(misty, options);
    space.fail = { list: true };
    opened.changed();
    await flush();
    expect(space.saved).toHaveLength(0);
    space.fail = {};
    opened.changed();
    await vi.waitFor(() => expect(space.saved).toHaveLength(1));
    opened.destroy();
  });

  it("doesn't open what it saved once destroyed", async () => {
    const { misty, space } = fakeMisty();
    const options = docOptions();
    const opened = openDocument(misty, options);
    opened.changed();
    opened.destroy();
    await vi.waitFor(() => expect(space.saved).toHaveLength(1));
    await flush();
    expect(opened.file).toBeNull();
    expect(space.downloads).toEqual([]);
  });

  it("fails its ready when the file can't be downloaded", async () => {
    const { misty } = fakeMisty({ file: "f1" });
    (misty.files.download as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("not found"));
    const opened = openDocument(misty, docOptions());
    await expect(opened.ready).rejects.toThrow("not found");
    opened.destroy();
  });
});
