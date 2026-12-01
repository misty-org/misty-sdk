import { CHANGES, NO_INPUT, provideCategory, READS, UNDO_OUTPUT, verbTools } from "../category.js";
import type { Undone, Verb, VerbSpecs } from "../category.js";
import type { PageTool } from "../page_tools.js";

export interface TextSelection {
  from: number;
  to: number;
}

export interface TextRead {
  text: string;
  format?: "plain" | "markdown";
  selection?: TextSelection | null;
}

export interface TextWriteInput {
  text: string;
}

export interface TextReplaceInput {
  find: string;
  replace: string;
}

export interface TextTools {
  read: Verb<Record<string, never>, TextRead>;
  write?: Verb<TextWriteInput, { length: number }>;
  replace?: Verb<TextReplaceInput, { replaced: number }>;
  undo?: Verb<Record<string, never>, Undone>;
}

export const TEXT_SPECS: VerbSpecs<"text"> = {
  read: {
    title: "Read the text",
    description:
      "Read the whole document as text (Markdown for a rich document), with where the person's selection is. Read it before changing it.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        format: { type: "string", enum: ["plain", "markdown"] },
        selection: {
          type: ["object", "null"],
          properties: { from: { type: "number" }, to: { type: "number" } },
          description: "The selection as character offsets, or null when nothing is selected.",
        },
      },
      required: ["text"],
    },
    annotations: READS,
    phrase: "Read the text",
  },
  write: {
    title: "Write the text",
    description:
      "Replace the whole document with new text (Markdown for a rich document). For a small change use replace instead, so others' edits at the same time are kept.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "The whole new document." } },
      required: ["text"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { length: { type: "number", description: "How many characters the document now has." } },
      required: ["length"],
    },
    annotations: { ...CHANGES, idempotentHint: true },
    phrase: "Wrote the text",
  },
  replace: {
    title: "Replace text",
    description:
      "Replace one exact piece of the document with new text, leaving the rest and others' edits alone. find must appear exactly once.",
    inputSchema: {
      type: "object",
      properties: {
        find: { type: "string", minLength: 1, description: "The exact text to replace, appearing once." },
        replace: { type: "string", description: "What to put in its place." },
      },
      required: ["find", "replace"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { replaced: { type: "number", description: "How many places were replaced." } },
      required: ["replaced"],
    },
    annotations: CHANGES,
    phrase: "Changed the text",
  },
  undo: {
    title: "Undo my change",
    description: "Take back your own last change to the text, leaving everyone else's.",
    inputSchema: NO_INPUT,
    outputSchema: UNDO_OUTPUT,
    annotations: CHANGES,
    phrase: "Took back my change",
  },
};

export function provideText(tools: TextTools, own: PageTool<never>[] = []): Promise<() => void> {
  return provideCategory("text", verbTools(TEXT_SPECS, tools), own);
}

export { bindMonacoModel } from "./monaco.js";
export type {
  MonacoCodeEditor,
  MonacoModelBinding,
  MonacoModelOptions,
  MonacoNamespace,
  MonacoTextModel,
} from "./monaco.js";
