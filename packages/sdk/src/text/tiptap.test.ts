import { getSchema } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { joinAsAgent } from "../agents.js";
import { connect } from "../client.js";
import { memoryServer } from "../memory_server.fixture.js";
import {
  RichTextEditRejected,
  richTextMarkdown,
  setRichTextMarkdown,
  typeIntoRichText,
  type RichTextKit,
} from "./tiptap.js";

const extensions = [StarterKit];
const markdown = new MarkdownManager({ extensions });
const kit: RichTextKit = {
  schema: getSchema(extensions),
  parse: (source) => markdown.parse(source),
  serialize: (json) => markdown.serialize(json),
};
const FIELD = "content";
const fast = { every: 0, steps: 4, chars: 3 };
const scout = { id: "ag_1", name: "Scout" };
const user = { name: "Scout", color: "#b9c4f5" };

async function roomPair(key = "doc") {
  const server = memoryServer();
  const one = await connect({ transport: server.transport, space: "sp_1" });
  const other = await connect({ transport: server.transport, space: "sp_1" });
  const room = one.room(key);
  const watcher = other.room(key);
  await Promise.all([room.synced, watcher.synced]);
  const close = () => {
    room.destroy();
    watcher.destroy();
    one.close();
    other.close();
  };
  return { room, watcher, close };
}

const fragmentOf = (doc: Y.Doc) => doc.getXmlFragment(FIELD);

function typist(room: { doc: Y.Doc; awareness: import("y-protocols/awareness").Awareness }) {
  const agent = joinAsAgent(room, scout, { scope: (doc) => doc.getXmlFragment(FIELD) });
  return { agent, typing: typeIntoRichText(agent, { field: FIELD, kit, user, pace: fast, linger: 0 }) };
}

describe("rich text as Markdown", () => {
  it("loads Markdown into the fragment and reads it back", () => {
    const doc = new Y.Doc();
    setRichTextMarkdown(fragmentOf(doc), "# Plan\n\nShip the **beta**.\n\n- one\n- two", kit);
    const out = richTextMarkdown(fragmentOf(doc), kit);
    expect(out).toContain("# Plan");
    expect(out).toContain("**beta**");
    expect(out).toContain("- one");
  });

  it("changes only what differs when the whole document is set again", () => {
    const doc = new Y.Doc();
    setRichTextMarkdown(fragmentOf(doc), "First\n\nSecond", kit);
    const firstBlock = fragmentOf(doc).get(0);
    setRichTextMarkdown(fragmentOf(doc), "First\n\nSecond, changed", kit);
    expect(fragmentOf(doc).get(0)).toBe(firstBlock);
    expect(richTextMarkdown(fragmentOf(doc), kit)).toContain("Second, changed");
  });
});

describe("an agent typing in a document", () => {
  it("replaces a passage for everyone, under its own origin and cursor", async () => {
    const { room, watcher, close } = await roomPair();
    setRichTextMarkdown(fragmentOf(room.doc), "Send invites in batches of 200, every Tuesday.", kit);
    await vi.waitFor(() => expect(fragmentOf(watcher.doc).length).toBe(1));
    const { agent, typing } = typist(room);
    const origins = new Set<unknown>();
    room.doc.on("afterTransaction", (transaction: Y.Transaction) => origins.add(transaction.origin));
    expect(await typing.replace("200", "250")).toBe(1);
    expect(origins).toContain(agent.origin);
    await vi.waitFor(() => expect(richTextMarkdown(fragmentOf(watcher.doc), kit)).toContain("batches of 250, every"));
    const state = [...watcher.awareness.getStates().values()].find((value) => value.user?.name === "Scout");
    expect(state?.cursor?.anchor).toBeTruthy();
    await typing.leave();
    agent.destroy();
    close();
  });

  it("finds a passage across blocks and quoted as Markdown", async () => {
    const { room, close } = await roomPair();
    setRichTextMarkdown(fragmentOf(room.doc), "End of one.\n\nStart of **two** here.", kit);
    const { agent, typing } = typist(room);
    expect(await typing.replace("one.\n\nStart", "one, then start")).toBe(1);
    expect(richTextMarkdown(fragmentOf(room.doc), kit)).toContain("End of one, then start of **two** here.");
    expect(await typing.replace("of **two** here", "of three")).toBe(1);
    expect(richTextMarkdown(fragmentOf(room.doc), kit)).toContain("start of three.");
    agent.destroy();
    close();
  });

  it("types inline Markdown with its marks", async () => {
    const { room, close } = await roomPair();
    setRichTextMarkdown(fragmentOf(room.doc), "The plan is ready.", kit);
    const { agent, typing } = typist(room);
    await typing.replace("ready", "**ready** to [share](https://misty.example)");
    const out = richTextMarkdown(fragmentOf(room.doc), kit);
    expect(out).toContain("**ready**");
    expect(out).toContain("[share](https://misty.example)");
    agent.destroy();
    close();
  });

  it("appends every kind of block", async () => {
    const { room, close } = await roomPair();
    setRichTextMarkdown(fragmentOf(room.doc), "", kit);
    const { agent, typing } = typist(room);
    await typing.append("## Next\n\nA *short* line.\n\n- first\n- second\n\n```\ncode\n```");
    const out = richTextMarkdown(fragmentOf(room.doc), kit);
    expect(out.startsWith("## Next")).toBe(true);
    expect(out).toContain("A *short* line.");
    expect(out).toContain("- first");
    expect(out).toContain("code");
    agent.destroy();
    close();
  });

  it("refuses a passage that isn't there or appears more than once", async () => {
    const { room, close } = await roomPair();
    setRichTextMarkdown(fragmentOf(room.doc), "one two one", kit);
    const { agent, typing } = typist(room);
    await expect(typing.replace("three", "x")).rejects.toMatchObject({ code: "not_found" });
    await expect(typing.replace("one", "x")).rejects.toBeInstanceOf(RichTextEditRejected);
    expect(await typing.replace("one", "1", { all: true })).toBe(2);
    expect(richTextMarkdown(fragmentOf(room.doc), kit)).toContain("1 two 1");
    agent.destroy();
    close();
  });

  it("undoes only its own edits, and a person's undo never takes them back", async () => {
    const { room, close } = await roomPair();
    setRichTextMarkdown(fragmentOf(room.doc), "Alpha beta.", kit);
    const mine = Symbol("person");
    const personUndo = new Y.UndoManager(fragmentOf(room.doc), { trackedOrigins: new Set([mine]) });
    setRichTextMarkdown(fragmentOf(room.doc), "Alpha beta gamma.", kit, mine);
    const { agent, typing } = typist(room);
    await typing.replace("Alpha", "Omega");
    personUndo.undo();
    expect(richTextMarkdown(fragmentOf(room.doc), kit)).toContain("Omega beta.");
    while (typing.undo());
    expect(richTextMarkdown(fragmentOf(room.doc), kit)).toContain("Alpha beta.");
    agent.destroy();
    close();
  });

  it("keeps a person's typing that lands while it types", async () => {
    const { room, watcher, close } = await roomPair();
    setRichTextMarkdown(fragmentOf(room.doc), "Intro.\n\nBody text.", kit);
    await vi.waitFor(() => expect(fragmentOf(watcher.doc).length).toBe(2));
    const { agent } = typist(room);
    const slow = typeIntoRichText(agent, { field: FIELD, kit, user, pace: { every: 2, steps: 20, chars: 1 }, linger: 0 });
    const typing = slow.replace("Body text", "A much longer body that takes a while to type");
    const first = fragmentOf(watcher.doc).get(0) as Y.XmlElement;
    (first.get(0) as Y.XmlText).insert(0, "New ");
    await typing;
    await vi.waitFor(() => {
      const left = richTextMarkdown(fragmentOf(room.doc), kit);
      const right = richTextMarkdown(fragmentOf(watcher.doc), kit);
      expect(left).toBe(right);
      expect(left).toContain("New Intro.");
      expect(left).toContain("A much longer body that takes a while to type.");
    });
    agent.destroy();
    close();
  });
});
