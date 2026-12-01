import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import type { Room } from "../room.js";
import type { Identity } from "../types.js";
import { bindMonacoModel } from "./index.js";
import type { MonacoCodeEditor, MonacoTextModel } from "./index.js";

interface Position {
  lineNumber: number;
  column: number;
}

class FakeRange {
  constructor(
    readonly startLineNumber: number,
    readonly startColumn: number,
    readonly endLineNumber: number,
    readonly endColumn: number,
  ) {}
}

type ContentListener = (event: { changes: { rangeOffset: number; rangeLength: number; text: string }[] }) => void;

class FakeModel implements MonacoTextModel {
  value: string;
  eol = -1;
  pushes = 0;
  decorations: { range: unknown; options: Record<string, unknown> }[] = [];
  private nextDecoration = 0;
  private listeners = new Set<ContentListener>();

  constructor(value = "") {
    this.value = value;
  }

  getValue() {
    return this.value;
  }

  setEOL(eol: number) {
    this.eol = eol;
  }

  getFullModelRange() {
    return new FakeRange(1, 1, ...this.end());
  }

  getPositionAt(offset: number): Position {
    const before = this.value.slice(0, Math.max(0, Math.min(offset, this.value.length))).split("\n");
    return { lineNumber: before.length, column: before.at(-1)!.length + 1 };
  }

  getOffsetAt(position: Position) {
    const lines = this.value.split("\n");
    let offset = 0;
    for (let line = 1; line < position.lineNumber; line += 1) offset += lines[line - 1]!.length + 1;
    return offset + position.column - 1;
  }

  pushEditOperations(_before: unknown[], edits: { range: unknown; text: string }[]) {
    this.pushes += 1;
    return this.applyEdits(edits);
  }

  applyEdits(edits: { range: unknown; text: string }[]) {
    for (const edit of edits) {
      const range = edit.range as FakeRange;
      const from = this.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn });
      const to = this.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn });
      this.replace(from, to - from, edit.text);
    }
    return null;
  }

  deltaDecorations(old: string[], next: { range: unknown; options: Record<string, unknown> }[]) {
    expect(old).toHaveLength(this.decorations.length);
    this.decorations = next;
    return next.map(() => `d${(this.nextDecoration += 1)}`);
  }

  onDidChangeContent(listener: ContentListener) {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  type(offset: number, length: number, text: string) {
    this.replace(offset, length, text);
  }

  get listening() {
    return this.listeners.size;
  }

  private replace(offset: number, length: number, text: string) {
    this.value = this.value.slice(0, offset) + text + this.value.slice(offset + length);
    for (const listener of [...this.listeners]) listener({ changes: [{ rangeOffset: offset, rangeLength: length, text }] });
  }

  private end(): [number, number] {
    const position = this.getPositionAt(this.value.length);
    return [position.lineNumber, position.column];
  }
}

class FakeEditor implements MonacoCodeEditor {
  selection: { from: Position; to: Position } | null = null;
  current: unknown;
  private cursor = new Set<() => void>();
  private models = new Set<() => void>();

  constructor(model: unknown) {
    this.current = model;
  }

  getModel() {
    return this.current;
  }

  getSelection() {
    const selection = this.selection;
    return selection ? { getStartPosition: () => selection.from, getEndPosition: () => selection.to } : null;
  }

  onDidChangeCursorSelection(listener: () => void) {
    this.cursor.add(listener);
    return { dispose: () => this.cursor.delete(listener) };
  }

  onDidChangeModel(listener: () => void) {
    this.models.add(listener);
    return { dispose: () => this.models.delete(listener) };
  }

  select(from: Position, to: Position) {
    this.selection = { from, to };
    for (const listener of [...this.cursor]) listener();
  }

  swap(model: unknown) {
    this.current = model;
    for (const listener of [...this.models]) listener();
  }

  get listening() {
    return this.cursor.size + this.models.size;
  }
}

class FakeStyle {
  id = "";
  textContent = "";
  constructor(private readonly sheet: FakeDocument) {}
  remove() {
    this.sheet.styles.delete(this.id);
  }
}

class FakeDocument {
  styles = new Map<string, FakeStyle>();
  head = { appendChild: (style: FakeStyle) => this.styles.set(style.id, style) };
  getElementById(id: string) {
    return this.styles.get(id) ?? null;
  }
  createElement() {
    return new FakeStyle(this);
  }
}

const quiet = (awareness: Awareness) =>
  clearInterval((awareness as unknown as { _checkInterval: ReturnType<typeof setInterval> })._checkInterval);

function pairOfRooms() {
  const people = new Map<number, Identity>();
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  quiet(awareness);
  const room = {
    id: "rm",
    doc,
    awareness,
    identity: (clientId: number) => people.get(clientId) ?? null,
  } as unknown as Room;
  const otherDoc = new Y.Doc();
  const otherAwareness = new Awareness(otherDoc);
  quiet(otherAwareness);
  people.set(otherDoc.clientID, { user_id: "bo", name: "Bo\nB", tone: "green" });
  otherDoc.on("update", (update: Uint8Array) => Y.applyUpdate(doc, update, "remote"));
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "remote") Y.applyUpdate(otherDoc, update, "remote");
  });
  const shareAwareness = () =>
    applyAwarenessUpdate(awareness, encodeAwarenessUpdate(otherAwareness, [otherDoc.clientID]), "remote");
  return { room, people, other: { doc: otherDoc, awareness: otherAwareness, text: otherDoc.getText("text") }, shareAwareness };
}

let page: FakeDocument;

beforeEach(() => {
  page = new FakeDocument();
  vi.stubGlobal("document", page);
});

afterEach(() => vi.unstubAllGlobals());

describe("bindMonacoModel", () => {
  it("fills the model with the room's text, in LF line endings, as one undoable edit", () => {
    const { room } = pairOfRooms();
    room.doc.getText("text").insert(0, "one\ntwo");
    const model = new FakeModel("stale");
    const editor = new FakeEditor(model);
    const binding = bindMonacoModel(room, { editor, model, monaco: { Range: FakeRange } });
    expect(model.getValue()).toBe("one\ntwo");
    expect(model.eol).toBe(0);
    expect(model.pushes).toBe(1);
    expect(binding.text).toBe(room.doc.getText("text"));
    binding.destroy();
  });

  it("leaves a model that already matches the room alone", () => {
    const { room } = pairOfRooms();
    room.doc.getText("text").insert(0, "same");
    const model = new FakeModel("same");
    const binding = bindMonacoModel(room, { editor: new FakeEditor(model), model, monaco: { Range: FakeRange } });
    expect(model.pushes).toBe(0);
    binding.destroy();
  });

  it("sends what the person types to the room, with CRLF made LF", () => {
    const { room, other } = pairOfRooms();
    const model = new FakeModel("");
    const binding = bindMonacoModel(room, { editor: new FakeEditor(model), model, monaco: { Range: FakeRange } });
    model.type(0, 0, "hello\r\nworld");
    expect(other.text.toString()).toBe("hello\nworld");
    model.type(0, 5, "");
    expect(other.text.toString()).toBe("\nworld");
    model.type(1, 5, "earth");
    expect(other.text.toString()).toBe("\nearth");
    binding.destroy();
  });

  it("applies others' edits to the model without echoing them back to the room", () => {
    const { room, other } = pairOfRooms();
    const model = new FakeModel("");
    const binding = bindMonacoModel(room, { editor: new FakeEditor(model), model, monaco: { Range: FakeRange } });
    const sent: Uint8Array[] = [];
    room.doc.on("update", (update: Uint8Array, origin: unknown) => origin !== "remote" && sent.push(update));
    other.text.insert(0, "abc\ndef");
    expect(model.getValue()).toBe("abc\ndef");
    other.text.delete(1, 4);
    expect(model.getValue()).toBe("aef");
    other.text.insert(3, "!");
    expect(model.getValue()).toBe("aef!");
    expect(sent).toEqual([]);
    binding.destroy();
  });

  it("binds a Y.Text the app names instead of the room's own text", () => {
    const { room } = pairOfRooms();
    const notes = room.doc.getText("notes");
    notes.insert(0, "notes");
    const model = new FakeModel("");
    const binding = bindMonacoModel(room, { editor: new FakeEditor(model), model, monaco: { Range: FakeRange } }, { text: notes });
    expect(model.getValue()).toBe("notes");
    model.type(5, 0, "!");
    expect(notes.toString()).toBe("notes!");
    expect(room.doc.getText("text").toString()).toBe("");
    binding.destroy();
  });

  it("shares the person's selection while their editor shows this model, and clears it when it doesn't", () => {
    const { room } = pairOfRooms();
    room.doc.getText("text").insert(0, "hello world");
    const model = new FakeModel("");
    const editor = new FakeEditor(model);
    const binding = bindMonacoModel(room, { editor, model, monaco: { Range: FakeRange } });
    const mine = () => (room.awareness.getLocalState() as Record<string, unknown>).selection as Record<string, unknown> | null;
    expect(mine()).toBeNull();
    editor.select({ lineNumber: 1, column: 1 }, { lineNumber: 1, column: 6 });
    const shared = mine()!;
    const at = (position: unknown) =>
      Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(position), room.doc)!.index;
    expect(at(shared.anchor)).toBe(0);
    expect(at(shared.head)).toBe(5);
    editor.swap(new FakeModel("other"));
    expect(mine()).toBeNull();
    binding.destroy();
  });

  it("draws each other person's selection and caret in their colour, named after them", () => {
    const { room, other, shareAwareness } = pairOfRooms();
    const model = new FakeModel("");
    const binding = bindMonacoModel(room, { editor: new FakeEditor(model), model, monaco: { Range: FakeRange } });
    other.text.insert(0, "hello world");
    other.awareness.setLocalStateField("selection", {
      anchor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(other.text, 6)),
      head: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(other.text, 11)),
    });
    shareAwareness();
    const id = other.doc.clientID;
    expect(model.decorations.map((decoration) => decoration.options)).toEqual([
      { className: `misty-peer-${id}` },
      { beforeContentClassName: `misty-peer-head-${id}` },
    ]);
    expect(model.decorations[0]!.range).toEqual(new FakeRange(1, 7, 1, 12));
    const css = page.getElementById("misty-monaco-model-peers")?.textContent ?? "";
    expect(css).toContain(`.misty-peer-${id}{background-color:#c5cf8e55}`);
    expect(css).toContain(`border-left:2px solid #c5cf8e`);
    expect(css).toContain(`content:"Bo B"`);
    binding.destroy();
    expect(model.decorations).toEqual([]);
    expect(page.getElementById("misty-monaco-model-peers")).toBeNull();
  });

  it("draws a caret alone for a collapsed selection, and reads one kept under presence", () => {
    const { room, other, shareAwareness } = pairOfRooms();
    const model = new FakeModel("");
    const binding = bindMonacoModel(room, { editor: new FakeEditor(model), model, monaco: { Range: FakeRange } }, { styleId: "peers" });
    other.text.insert(0, "abc");
    const at = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(other.text, 2));
    other.awareness.setLocalStateField("presence", { selection: { anchor: at, head: at } });
    shareAwareness();
    expect(model.decorations).toEqual([
      { range: new FakeRange(1, 3, 1, 3), options: { beforeContentClassName: `misty-peer-head-${other.doc.clientID}` } },
    ]);
    expect(page.getElementById("peers")).not.toBeNull();
    binding.destroy();
  });

  it("draws nobody Misty can't name, nor a selection in another text", () => {
    const { room, other, people, shareAwareness } = pairOfRooms();
    const model = new FakeModel("");
    const binding = bindMonacoModel(room, { editor: new FakeEditor(model), model, monaco: { Range: FakeRange } });
    const elsewhere = other.doc.getText("title");
    elsewhere.insert(0, "Title");
    other.awareness.setLocalStateField("selection", {
      anchor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(elsewhere, 0)),
      head: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(elsewhere, 2)),
    });
    shareAwareness();
    expect(model.decorations).toEqual([]);
    other.awareness.setLocalStateField("selection", { anchor: null, head: null });
    shareAwareness();
    expect(model.decorations).toEqual([]);
    people.delete(other.doc.clientID);
    other.text.insert(0, "x");
    other.awareness.setLocalStateField("selection", {
      anchor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(other.text, 0)),
      head: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(other.text, 1)),
    });
    shareAwareness();
    expect(model.decorations).toEqual([]);
    expect(page.getElementById("misty-monaco-model-peers")!.textContent).toBe("");
    binding.destroy();
  });

  it("stops following the room, the model and the editor once destroyed", () => {
    const { room, other } = pairOfRooms();
    const model = new FakeModel("");
    const editor = new FakeEditor(model);
    const binding = bindMonacoModel(room, { editor, model, monaco: { Range: FakeRange } });
    editor.select({ lineNumber: 1, column: 1 }, { lineNumber: 1, column: 1 });
    binding.destroy();
    expect(model.listening).toBe(0);
    expect(editor.listening).toBe(0);
    expect((room.awareness.getLocalState() as Record<string, unknown>).selection).toBeNull();
    other.text.insert(0, "late");
    expect(model.getValue()).toBe("");
  });
});
