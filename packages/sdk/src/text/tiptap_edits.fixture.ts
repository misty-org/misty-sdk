import { getSchema } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import type { Node as PMNode } from "prosemirror-model";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { joinAsAgent } from "../agents.js";
import { stopOutdatedCheck } from "../room_client.js";
import { between, pick, type ConvergencePeer, type EditGenerator, type Random } from "../convergence.fixture.js";
import {
  changeRichText,
  RichTextEditRejected,
  richTextMarkdown,
  setRichTextMarkdown,
  typeIntoRichText,
  type RichTextKit,
} from "./tiptap.js";

const extensions = [StarterKit];
const manager = new MarkdownManager({ extensions });
export const richTextKit: RichTextKit = {
  schema: getSchema(extensions),
  parse: (source) => manager.parse(source),
  serialize: (json) => manager.serialize(json),
};
export const RICH_TEXT_FIELD = "content";
const kit = richTextKit;
const FIELD = RICH_TEXT_FIELD;
const WORDS = ["launch", "plan", "beta", "agent", "Misty", "ship", "invite", "team", "draft", "review"];

const fragmentOf = (doc: Y.Doc) => doc.getXmlFragment(FIELD);

function textPositions(doc: PMNode): number[] {
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    for (let at = 0; at <= node.content.size; at += 1) positions.push(pos + 1 + at);
    return false;
  });
  return positions;
}

function textblocks(doc: PMNode): { pos: number; node: PMNode }[] {
  const blocks: { pos: number; node: PMNode }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    blocks.push({ pos, node });
    return false;
  });
  return blocks;
}

const pmOf = (doc: Y.Doc) => yXmlFragmentToProseMirrorRootNode(fragmentOf(doc), kit.schema);

const awarenesses = new WeakMap<Y.Doc, Awareness>();
const awarenessOf = (doc: Y.Doc) => {
  let found = awarenesses.get(doc);
  if (!found) {
    found = new Awareness(doc);
    stopOutdatedCheck(found);
    awarenesses.set(doc, found);
  }
  return found;
};

function personEdit(peer: ConvergencePeer, random: Random) {
  const fragment = fragmentOf(peer.doc);
  const kind = random();
  changeRichText(fragment, kit.schema, (tr) => {
    const doc = tr.doc;
    const blocks = textblocks(doc);
    const positions = textPositions(doc);
    if (!positions.length) return;
    if (kind < 0.35) {
      const at = pick(random, positions);
      tr.insert(at, kit.schema.text(`${pick(random, WORDS)} `, tr.doc.resolve(at).marks()));
    } else if (kind < 0.5) {
      const block = pick(random, blocks);
      if (block.node.content.size < 2) return;
      const from = block.pos + 1 + between(random, 0, block.node.content.size - 1);
      const to = Math.min(block.pos + 1 + block.node.content.size, from + between(random, 1, 6));
      tr.delete(from, to);
    } else if (kind < 0.62) {
      const block = pick(random, blocks);
      if (block.node.content.size < 2) return;
      const from = block.pos + 1 + between(random, 0, block.node.content.size - 1);
      const to = Math.min(block.pos + 1 + block.node.content.size, from + between(random, 1, 8));
      const mark = pick(random, [kit.schema.marks.bold!, kit.schema.marks.italic!, kit.schema.marks.code!]);
      if (random() < 0.5) tr.addMark(from, to, mark.create());
      else tr.removeMark(from, to, mark);
    } else if (kind < 0.74) {
      const block = pick(random, blocks);
      if (block.node.type.name === "codeBlock") return;
      tr.split(block.pos + 1 + between(random, 0, block.node.content.size));
    } else if (kind < 0.84) {
      if (blocks.length < 2) return;
      const index = between(random, 0, blocks.length - 2);
      const first = blocks[index]!;
      const second = blocks[index + 1]!;
      const end = first.pos + first.node.nodeSize;
      if (second.pos !== end) return;
      tr.join(end);
    } else {
      const block = pick(random, blocks);
      const type =
        random() < 0.5
          ? kit.schema.nodes.heading!.create({ level: between(random, 1, 3) })
          : kit.schema.nodes.paragraph!.create();
      if (block.node.type === type.type && block.node.attrs.level === type.attrs.level) return;
      if (block.node.type.name === "codeBlock") return;
      tr.setBlockType(block.pos, block.pos + block.node.nodeSize, type.type, type.attrs);
    }
  });
}

async function agentEdit(peer: ConvergencePeer, random: Random) {
  const host = { doc: peer.doc, awareness: awarenessOf(peer.doc) };
  const agent = joinAsAgent(host, { id: `ag_${peer.index}`, name: `Agent ${peer.index}` }, {
    scope: (doc) => doc.getXmlFragment(FIELD),
  });
  const typist = typeIntoRichText(agent, {
    field: FIELD,
    kit,
    user: { name: `Agent ${peer.index}`, color: "#b9c4f5" },
    pace: { every: 0, steps: 3, chars: 2 },
    linger: 0,
  });
  const kind = random();
  try {
    if (kind < 0.45) {
      const text = pmOf(peer.doc).textContent;
      const word = WORDS.find((candidate) => text.includes(candidate));
      if (word) await typist.replace(word, random() < 0.5 ? `**${pick(random, WORDS)}**` : pick(random, WORDS), { all: true });
    } else if (kind < 0.8) {
      await typist.append(random() < 0.5 ? `${pick(random, WORDS)} and ${pick(random, WORDS)}` : `- ${pick(random, WORDS)}\n- ${pick(random, WORDS)}`);
    } else if (kind < 0.9) {
      typist.undo();
    } else {
      typist.write(`# ${pick(random, WORDS)}\n\n${richTextMarkdown(fragmentOf(peer.doc), kit).split("\n\n").slice(1).join("\n\n")}`);
    }
  } catch (cause) {
    if (!(cause instanceof RichTextEditRejected)) throw cause;
  } finally {
    await typist.leave();
  }
}

export const richTextEdits: EditGenerator = {
  name: "rich text",
  setup(doc) {
    setRichTextMarkdown(fragmentOf(doc), "# Launch plan\n\nShip the beta to the team.\n\n- draft the invite\n- review with Misty", kit);
  },
  async edit(peer, random) {
    if (random() < 0.75) personEdit(peer, random);
    else await agentEdit(peer, random);
  },
  snapshot(doc) {
    return { xml: fragmentOf(doc).toJSON(), markdown: richTextMarkdown(fragmentOf(doc), kit) };
  },
  check(doc) {
    pmOf(doc).descendants((node) => {
      if (!node.type.validContent(node.content)) throw new Error(`${node.type.name} holds content it can't: ${node.content}`);
      return true;
    });
  },
};

