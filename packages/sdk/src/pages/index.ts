import { CHANGES, NO_INPUT, provideCategory, READS, verbTools } from "../category.js";
import type { Verb, VerbSpecs } from "../category.js";
import type { PageTool } from "../page_tools.js";

export interface PageField {
  name: string;
  kind: string;
  page: number;
  value?: string | boolean | null;
}

export interface PagesRead {
  pages: number;
  page?: number;
  title?: string | null;
  fields?: PageField[];
  [field: string]: unknown;
}

export interface PagesTextInput {
  page: number;
  through?: number;
}

export interface PagesFindInput {
  text: string;
}

export interface PagesGoInput {
  page: number;
}

export interface PagesAnnotateInput {
  page: number;
  kind: "highlight" | "note" | "ink" | "text";
  text?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface PagesFillInput {
  fields: Record<string, string | boolean>;
}

export interface PagesTools {
  read: Verb<Record<string, never>, PagesRead>;
  text?: Verb<PagesTextInput, { pages: { page: number; text: string }[] }>;
  find?: Verb<PagesFindInput, { matches: { page: number; line: string }[] }>;
  go?: Verb<PagesGoInput, { page: number }>;
  annotate?: Verb<PagesAnnotateInput, { id: string }>;
  fill?: Verb<PagesFillInput, { filled: string[] }>;
}

const PAGE = { type: "number", minimum: 1, description: "A page number, from 1." };

export const PAGES_SPECS: VerbSpecs<"pages"> = {
  read: {
    title: "Read the document",
    description:
      "Read the open document: its title, how many pages it has, the page in view, and its form fields with their pages and values.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      properties: {
        pages: { type: "number" },
        page: { type: "number" },
        title: { type: ["string", "null"] },
        fields: {
          type: "array",
          items: {
            type: "object",
            properties: { name: { type: "string" }, kind: { type: "string" }, page: { type: "number" }, value: {} },
            required: ["name", "kind", "page"],
          },
        },
      },
      required: ["pages"],
    },
    annotations: READS,
    phrase: "Read the document",
  },
  text: {
    title: "Read pages",
    description: "Read the text of a page, or of a run of pages up to through (20 at most).",
    inputSchema: {
      type: "object",
      properties: { page: PAGE, through: { ...PAGE, description: "The last page to read; page alone when left out." } },
      required: ["page"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        pages: {
          type: "array",
          items: { type: "object", properties: { page: { type: "number" }, text: { type: "string" } }, required: ["page", "text"] },
        },
      },
      required: ["pages"],
    },
    annotations: READS,
    phrase: "Read pages",
  },
  find: {
    title: "Find in the document",
    description: "Find the pages a phrase is on, with the line around each, case not mattering.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", minLength: 1, description: "The text to find." } },
      required: ["text"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        matches: {
          type: "array",
          items: { type: "object", properties: { page: { type: "number" }, line: { type: "string" } }, required: ["page", "line"] },
        },
      },
      required: ["matches"],
    },
    annotations: READS,
    phrase: "Searched the document",
  },
  go: {
    title: "Go to a page",
    description: "Show a page.",
    inputSchema: { type: "object", properties: { page: PAGE }, required: ["page"], additionalProperties: false },
    outputSchema: { type: "object", properties: { page: { type: "number" } }, required: ["page"] },
    annotations: { ...CHANGES, idempotentHint: true },
    phrase: "Went to page {page}",
  },
  annotate: {
    title: "Annotate a page",
    description:
      "Add an annotation to a page: a highlight, a note, ink or text, placed by x, y, width and height as fractions of the page from its top left.",
    inputSchema: {
      type: "object",
      properties: {
        page: PAGE,
        kind: { type: "string", enum: ["highlight", "note", "ink", "text"] },
        text: { type: "string", description: "A note's or a text annotation's words." },
        x: { type: "number", minimum: 0, maximum: 1 },
        y: { type: "number", minimum: 0, maximum: 1 },
        width: { type: "number", minimum: 0, maximum: 1 },
        height: { type: "number", minimum: 0, maximum: 1 },
      },
      required: ["page", "kind"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: CHANGES,
    phrase: "Annotated page {page}",
  },
  fill: {
    title: "Fill the form",
    description: "Fill form fields by name, as read lists them: text for a text field, true or false for a checkbox.",
    inputSchema: {
      type: "object",
      properties: {
        fields: {
          type: "object",
          additionalProperties: { type: ["string", "boolean"] },
          description: "Each field's name and its value.",
        },
      },
      required: ["fields"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { filled: { type: "array", items: { type: "string" } } },
      required: ["filled"],
    },
    annotations: CHANGES,
    phrase: "Filled the form",
  },
};

export function providePages(tools: PagesTools, own: PageTool<never>[] = []): Promise<() => void> {
  return provideCategory("pages", verbTools(PAGES_SPECS, tools), own);
}

export { pdfFind, pdfPageNumber, pdfPageText, pdfText } from "./pdfjs.js";
export type { PdfDocumentLike, PdfMatch, PdfPageLike, PdfPageText, PdfTextItem } from "./pdfjs.js";
