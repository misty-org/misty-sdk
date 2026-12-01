import { CHANGES, NO_INPUT, provideCategory, READS, REMOVES, UNDO_OUTPUT, verbTools } from "../category.js";
import type { Undone, Verb, VerbSpecs } from "../category.js";
import type { PageTool } from "../page_tools.js";
import type { JsonSchema } from "../standard.js";

export type TableValue = string | number | boolean | null;

export interface TableReadInput {
  sheet?: string;
  range?: string;
}

export interface TableRead {
  sheet?: string;
  sheets?: string[];
  range: string;
  values: TableValue[][];
  formulas?: (string | null)[][];
}

export interface TableWriteInput {
  sheet?: string;
  range: string;
  values: TableValue[][];
}

export interface TableLinesInput {
  sheet?: string;
  rows?: { at: number; count: number };
  columns?: { at: number; count: number };
}

export interface TableTools {
  read: Verb<TableReadInput, TableRead>;
  write?: Verb<TableWriteInput, { range: string }>;
  add?: Verb<TableLinesInput, { ok: boolean }>;
  remove?: Verb<TableLinesInput, { ok: boolean }>;
  undo?: Verb<Record<string, never>, Undone>;
}

const SHEET: JsonSchema = { type: "string", description: "A sheet's name; the open one when left out." };

const VALUE: JsonSchema = { type: ["string", "number", "boolean", "null"] };

const LINES = (verb: string): JsonSchema => ({
  type: "object",
  properties: {
    at: { type: "number", minimum: 1, description: `Where to ${verb}, from 1.` },
    count: { type: "number", minimum: 1 },
  },
  required: ["at", "count"],
});

const LINES_INPUT = (verb: string): JsonSchema => ({
  type: "object",
  properties: { sheet: SHEET, rows: LINES(verb), columns: LINES(verb) },
  additionalProperties: false,
});

const OK: JsonSchema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] };

export const TABLE_SPECS: VerbSpecs<"table"> = {
  read: {
    title: "Read the table",
    description:
      "Read a range of cells (such as A1:D20; the used range when left out) as rows of values, with each cell's formula where it has one, and the sheets there are.",
    inputSchema: {
      type: "object",
      properties: { sheet: SHEET, range: { type: "string", description: "A range such as A1:D20." } },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        sheet: { type: "string" },
        sheets: { type: "array", items: { type: "string" } },
        range: { type: "string" },
        values: { type: "array", items: { type: "array", items: VALUE } },
        formulas: { type: "array", items: { type: "array", items: { type: ["string", "null"] } } },
      },
      required: ["range", "values"],
    },
    annotations: READS,
    phrase: "Read the table",
  },
  write: {
    title: "Write cells",
    description: "Write rows of values into cells, from the range's top left cell; a value starting with = is a formula.",
    inputSchema: {
      type: "object",
      properties: {
        sheet: SHEET,
        range: { type: "string", description: "Where to write, such as B2 or B2:D4." },
        values: { type: "array", items: { type: "array", items: VALUE }, minItems: 1 },
      },
      required: ["range", "values"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { range: { type: "string" } }, required: ["range"] },
    annotations: CHANGES,
    phrase: "Wrote cells",
  },
  add: {
    title: "Add rows or columns",
    description: "Add empty rows or columns before a row or column number.",
    inputSchema: LINES_INPUT("add them"),
    outputSchema: OK,
    annotations: CHANGES,
    phrase: "Added rows or columns",
  },
  remove: {
    title: "Remove rows or columns",
    description: "Remove rows or columns, starting at a row or column number.",
    inputSchema: LINES_INPUT("start removing"),
    outputSchema: OK,
    annotations: REMOVES,
    phrase: "Removed rows or columns",
  },
  undo: {
    title: "Undo my change",
    description: "Take back your own last change to the table, leaving everyone else's.",
    inputSchema: NO_INPUT,
    outputSchema: UNDO_OUTPUT,
    annotations: CHANGES,
    phrase: "Took back my change",
  },
};

export function provideTable(tools: TableTools, own: PageTool<never>[] = []): Promise<() => void> {
  return provideCategory("table", verbTools(TABLE_SPECS, tools), own);
}
