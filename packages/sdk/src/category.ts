import { registerTool } from "./page_tools.js";
import type { PageTool, PageToolAnnotations, PageToolOptions } from "./page_tools.js";
import type { JsonSchema } from "./standard.js";

export const CATEGORIES = [
  "tools",
  "text",
  "canvas",
  "scene",
  "image",
  "timeline",
  "pages",
  "table",
  "slides",
  "notebook",
  "records",
  "map",
] as const;

export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_VERBS = {
  tools: [],
  text: ["read", "write", "replace", "undo"],
  canvas: ["read", "add", "change", "remove", "undo"],
  scene: ["read", "add", "change", "remove", "undo"],
  image: ["read", "add", "change", "remove", "undo"],
  timeline: ["read", "write", "add", "change", "remove", "undo"],
  pages: ["read", "text", "find", "go", "annotate", "fill"],
  table: ["read", "write", "add", "remove", "undo"],
  slides: ["read", "add", "change", "remove", "undo"],
  notebook: [],
  records: [],
  map: [],
} as const satisfies Record<Category, readonly string[]>;

export type CategoryVerb<C extends Category> = (typeof CATEGORY_VERBS)[C][number];

export type Without<T, K extends PropertyKey> = { [P in keyof T as P extends K ? never : P]: T[P] };

export type CategoryTool<Input extends object = never> = Omit<PageTool<Input>, "name">;

export type CategoryTools<C extends Category> = { read: CategoryTool } & {
  [V in Exclude<CategoryVerb<C>, "read">]?: CategoryTool;
};

export interface VerbSpec {
  title: string;
  description: string;
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
  annotations: PageToolAnnotations;
  phrase: string;
}

export type VerbSpecs<C extends Category> = Record<CategoryVerb<C>, VerbSpec>;

export type Execute<Input extends object, Output> = (input: Input, options: PageToolOptions) => Output | Promise<Output>;

export type Verb<Input extends object, Output> =
  | Execute<Input, Output>
  | (Partial<Omit<CategoryTool<Input>, "execute">> & { execute: Execute<Input, Output> });

export interface Undone {
  undone: boolean;
}

export const NO_INPUT: JsonSchema = { type: "object", properties: {}, additionalProperties: false };

export const UNDO_OUTPUT: JsonSchema = {
  type: "object",
  properties: { undone: { type: "boolean", description: "Whether there was a change of yours to take back." } },
  required: ["undone"],
};

export const READS: PageToolAnnotations = { readOnlyHint: true };

export const CHANGES: PageToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export const REMOVES: PageToolAnnotations = { ...CHANGES, destructiveHint: true };

export function idsInput(description: string): JsonSchema {
  return {
    type: "object",
    properties: { ids: { type: "array", items: { type: "string" }, minItems: 1, description } },
    required: ["ids"],
    additionalProperties: false,
  };
}

export function idsOutput(field: string, description: string): JsonSchema {
  return {
    type: "object",
    properties: { [field]: { type: "array", items: { type: "string" }, description } },
    required: [field],
  };
}

export function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}

export function categoryToolName<C extends Category>(category: C, verb: CategoryVerb<C>): string {
  return `${category}_${verb}`;
}

function defined<T extends object>(given: T): Partial<T> {
  return Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) as Partial<T>;
}

export function verbTools<C extends Category>(
  specs: VerbSpecs<C>,
  verbs: { [V in CategoryVerb<C>]?: Verb<never, unknown> },
): CategoryTools<C> {
  const tools: Record<string, CategoryTool> = {};
  for (const [verb, given] of Object.entries(verbs as Record<string, Verb<never, unknown> | undefined>)) {
    if (!given) continue;
    const spec = (specs as Record<string, VerbSpec>)[verb]!;
    tools[verb] =
      typeof given === "function" ? { ...spec, execute: given } : { ...spec, ...defined(given), execute: given.execute };
  }
  return tools as CategoryTools<C>;
}

export async function provideCategory<C extends Category>(
  category: C,
  tools: CategoryTools<C>,
  own: PageTool<never>[] = [],
): Promise<() => void> {
  const verbs = CATEGORY_VERBS[category] as readonly string[];
  const named: PageTool<never>[] = [];
  for (const [verb, tool] of Object.entries(tools as Record<string, CategoryTool | undefined>)) {
    if (!tool) continue;
    if (!verbs.includes(verb)) throw new Error(`${category} has no ${verb}; its tools are ${verbs.join(", ")}.`);
    named.push({ ...tool, name: `${category}_${verb}` });
  }
  const removers: (() => void)[] = [];
  for (const tool of [...named, ...own]) removers.push(await registerTool(tool));
  return () => {
    for (const remove of removers.splice(0)) remove();
  };
}
