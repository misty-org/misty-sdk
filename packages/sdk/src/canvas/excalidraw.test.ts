import { afterEach, describe, expect, it, vi } from "vitest";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import type { Room } from "../room.js";
import type { Identity } from "../types.js";
import { bindExcalidraw } from "./index.js";
import type { ExcalidrawApiLike, ExcalidrawLibrary } from "./index.js";

interface Shape {
  id: string;
  version: number;
  x?: number;
}

interface Image {
  id: string;
  dataURL: string;
}

const NEVER = Symbol("never");

class FakeApi implements ExcalidrawApiLike<Shape, Image> {
  scene: Shape[] = [];
  collaborators: Map<string, Record<string, unknown>> | null = null;
  files: Image[] = [];
  updates = 0;

  getSceneElementsIncludingDeleted() {
    return this.scene;
  }

  getAppState() {
    return { viewBackgroundColor: "#fff" };
  }

  updateScene(scene: never) {
    const given = scene as { elements?: Shape[]; captureUpdate?: unknown; collaborators?: Map<string, Record<string, unknown>> };
    this.updates += 1;
    if (given.elements) {
      expect(given.captureUpdate).toBe(NEVER);
      this.scene = given.elements;
    }
    if (given.collaborators) this.collaborators = given.collaborators;
  }

  addFiles(files: Image[]) {
    this.files.push(...files);
  }
}

const library: ExcalidrawLibrary = {
  restoreElements: (elements: never) => (elements as Shape[]).map((element) => ({ ...element })),
  reconcileElements: (local: never, remote: never) => {
    const merged = new Map((local as Shape[]).map((element) => [element.id, element]));
    for (const element of remote as Shape[]) {
      const known = merged.get(element.id);
      if (!known || known.version < element.version) merged.set(element.id, element);
    }
    return [...merged.values()];
  },
  CaptureUpdateAction: { NEVER },
};

const quiet = (awareness: Awareness) =>
  clearInterval((awareness as unknown as { _checkInterval: ReturnType<typeof setInterval> })._checkInterval);

function board() {
  const people = new Map<number, Identity>();
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  quiet(awareness);
  const room = { id: "rm", doc, awareness, identity: (clientId: number) => people.get(clientId) ?? null } as unknown as Room;
  const otherDoc = new Y.Doc();
  const otherAwareness = new Awareness(otherDoc);
  quiet(otherAwareness);
  otherDoc.on("update", (update: Uint8Array) => Y.applyUpdate(doc, update, "remote"));
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "remote") Y.applyUpdate(otherDoc, update, "remote");
  });
  const share = () => applyAwarenessUpdate(awareness, encodeAwarenessUpdate(otherAwareness, [otherDoc.clientID]), "remote");
  return {
    room,
    people,
    other: { doc: otherDoc, awareness: otherAwareness, elements: otherDoc.getMap<Shape>("elements"), files: otherDoc.getMap<Image>("files") },
    share,
  };
}

const nothingSelected = { selectedElementIds: {} };

afterEach(() => vi.useRealTimers());

describe("bindExcalidraw", () => {
  it("starts the board from what the room holds, files included", () => {
    const { room, other } = board();
    other.elements.set("a", { id: "a", version: 2 });
    other.files.set("img", { id: "img", dataURL: "data:" });
    const api = new FakeApi();
    const binding = bindExcalidraw(room, { api, excalidraw: library });
    expect(api.scene).toEqual([{ id: "a", version: 2 }]);
    expect(api.files).toEqual([{ id: "img", dataURL: "data:" }]);
    expect(binding.empty).toBe(false);
    binding.destroy();
  });

  it("is empty on a new board and lays out no scene for it", () => {
    const { room } = board();
    const api = new FakeApi();
    const binding = bindExcalidraw(room, { api, excalidraw: library });
    expect(binding.empty).toBe(true);
    expect(api.scene).toEqual([]);
    expect(api.collaborators).toEqual(new Map());
    binding.destroy();
  });

  it("sends only the elements that changed, and the files that are new", () => {
    const { room, other } = board();
    const api = new FakeApi();
    const binding = bindExcalidraw(room, { api, excalidraw: library });
    binding.local([{ id: "a", version: 1, x: 0 }], nothingSelected, { img: { id: "img", dataURL: "data:1" } });
    expect(other.elements.get("a")).toEqual({ id: "a", version: 1, x: 0 });
    expect(other.files.get("img")).toEqual({ id: "img", dataURL: "data:1" });
    const updates: Uint8Array[] = [];
    room.doc.on("update", (update: Uint8Array) => updates.push(update));
    binding.local([{ id: "a", version: 1, x: 0 }], nothingSelected, { img: { id: "img", dataURL: "data:1" } });
    expect(updates).toEqual([]);
    binding.local([{ id: "a", version: 2, x: 5 }], nothingSelected, {});
    expect(other.elements.get("a")).toEqual({ id: "a", version: 2, x: 5 });
    expect(binding.empty).toBe(false);
    binding.destroy();
  });

  it("never writes an element over a newer one already stored in the room", () => {
    const { room, other } = board();
    const first = bindExcalidraw(room, { api: new FakeApi(), excalidraw: library });
    const second = bindExcalidraw(room, { api: new FakeApi(), excalidraw: library });
    first.local([{ id: "a", version: 5, x: 9 }], nothingSelected, {});
    second.local([{ id: "a", version: 4, x: 1 }], nothingSelected, {});
    expect(other.elements.get("a")).toEqual({ id: "a", version: 5, x: 9 });
    first.destroy();
    second.destroy();
  });

  it("merges others' elements and files into the scene and tells the app", () => {
    const { room, other } = board();
    const api = new FakeApi();
    const onRemote = vi.fn();
    const binding = bindExcalidraw(room, { api, excalidraw: library }, { onRemote });
    binding.local([{ id: "a", version: 1 }], nothingSelected, {});
    expect(onRemote).not.toHaveBeenCalled();
    other.elements.set("b", { id: "b", version: 1 });
    other.elements.set("a", { id: "a", version: 3, x: 7 });
    other.files.set("img", { id: "img", dataURL: "data:" });
    expect(api.scene).toEqual(expect.arrayContaining([{ id: "b", version: 1 }, { id: "a", version: 3, x: 7 }]));
    expect(api.files).toEqual([{ id: "img", dataURL: "data:" }]);
    expect(onRemote).toHaveBeenCalledTimes(2);
    binding.local([{ id: "a", version: 3, x: 7 }], nothingSelected, {});
    expect(other.elements.get("a")).toEqual({ id: "a", version: 3, x: 7 });
    other.elements.delete("b");
    expect(onRemote).toHaveBeenCalledTimes(3);
    binding.destroy();
  });

  it("shows each collaborator by Misty's identity, with their pointer and selection", () => {
    const { room, other, people, share } = board();
    people.set(other.doc.clientID, { user_id: "bo", name: "Bo", tone: "red" });
    const api = new FakeApi();
    const binding = bindExcalidraw(room, { api, excalidraw: library });
    other.awareness.setLocalState({ pointer: { x: 1, y: 2, tool: "pointer" }, button: "down", selected: { a: true } });
    share();
    expect(api.collaborators!.get(String(other.doc.clientID))).toEqual({
      id: "bo",
      username: "Bo",
      color: { background: "#eab7ab", stroke: "#3c3836" },
      pointer: { x: 1, y: 2, tool: "pointer" },
      button: "down",
      selectedElementIds: { a: true },
    });
    other.awareness.setLocalState({ presence: { pointer: { x: 3, y: 4, tool: "laser" } } });
    share();
    expect(api.collaborators!.get(String(other.doc.clientID))).toMatchObject({ pointer: { x: 3, y: 4, tool: "laser" } });
    binding.destroy();
  });

  it("shows someone Misty can't name by their client id, in grey", () => {
    const { room, other, share } = board();
    const api = new FakeApi();
    const binding = bindExcalidraw(room, { api, excalidraw: library });
    other.awareness.setLocalState({});
    share();
    expect(api.collaborators!.get(String(other.doc.clientID))).toMatchObject({
      id: String(other.doc.clientID),
      username: null,
      color: { background: "#d5c9b8" },
    });
    binding.destroy();
  });

  it("shares the person's selection only when it changes, and skips redrawing for their own awareness", () => {
    const { room } = board();
    const api = new FakeApi();
    const binding = bindExcalidraw(room, { api, excalidraw: library });
    const drawn = api.updates;
    const changes: unknown[] = [];
    room.awareness.on("change", () => changes.push(1));
    binding.local([], { selectedElementIds: { a: true } }, {});
    expect((room.awareness.getLocalState() as Record<string, unknown>).selected).toEqual({ a: true });
    binding.local([], { selectedElementIds: { a: true } }, {});
    expect(changes).toHaveLength(1);
    binding.local([], { selectedElementIds: { b: true } }, {});
    expect((room.awareness.getLocalState() as Record<string, unknown>).selected).toEqual({ b: true });
    expect(api.updates).toBe(drawn);
    binding.destroy();
  });

  it("sends the pointer at most every 40ms, with the button at once", () => {
    vi.useFakeTimers();
    const { room } = board();
    const binding = bindExcalidraw(room, { api: new FakeApi(), excalidraw: library });
    const mine = () => room.awareness.getLocalState() as Record<string, unknown>;
    binding.pointer({ x: 1, y: 1, tool: "pointer" }, "down");
    binding.pointer({ x: 2, y: 2, tool: "pointer" }, "down");
    expect(mine().button).toBe("down");
    expect(mine().pointer).toBeUndefined();
    vi.advanceTimersByTime(40);
    expect(mine().pointer).toEqual({ x: 2, y: 2, tool: "pointer" });
    binding.pointer({ x: 3, y: 3, tool: "pointer" }, "up");
    expect(mine().button).toBe("up");
    binding.destroy();
    vi.advanceTimersByTime(40);
    expect(mine().pointer).toEqual({ x: 2, y: 2, tool: "pointer" });
  });

  it("ignores the room and the app once destroyed", () => {
    const { room, other, share } = board();
    const api = new FakeApi();
    const binding = bindExcalidraw(room, { api, excalidraw: library });
    binding.destroy();
    const drawn = api.updates;
    other.elements.set("a", { id: "a", version: 1 });
    other.awareness.setLocalState({ button: "down" });
    share();
    binding.local([{ id: "z", version: 1 }], { selectedElementIds: { z: true } }, {});
    binding.pointer({ x: 0, y: 0, tool: "pointer" }, "down");
    expect(api.updates).toBe(drawn);
    expect(room.doc.getMap("elements").has("z")).toBe(false);
    expect((room.awareness.getLocalState() as Record<string, unknown>).button).toBeUndefined();
  });
});
