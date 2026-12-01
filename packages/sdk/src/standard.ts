import type { Category } from "./category.js";

export const STANDARD_VERSION = "1.0.0";
export const APP_TOOLS = {
  list: "apps_list",
  tools: "app_tools",
  call: "app_call",
} as const;
export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}
export interface ToolSpec {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: ToolAnnotations;
  phrase?: string;
}

export type JsonSchema = { [key: string]: unknown };

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };
export interface ToolResult {
  content: ContentPart[];
  structuredContent?: { [key: string]: unknown };
  isError?: boolean;
}
export interface AppSummary {
  id: string;
  name: string;
  description: string;
  open: boolean;
  in_space: boolean;
  category?: Category;
}
export interface AppToolList {
  app: string;
  category?: Category;
  brief?: string;
  tools: ToolSpec[];
}
export function toolError(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}
export function toolResult(structured: { [key: string]: unknown }): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(structured) }], structuredContent: structured };
}

export const APP_TOOL_SCHEMAS = {
  apps_list: {
    description:
      "List the apps installed on this computer that agents can use, apps open now or in this Space first, each with what it is for and the category of document it works on (text, canvas, scene, image, timeline, pages, table, or tools for an app with no shared document). Find the app for the job here, then list its tools with app_tools.",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Words to look for in the apps' names and what they are for." },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        apps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              name: { type: "string" },
              description: { type: "string" },
              open: { type: "boolean" },
              in_space: { type: "boolean" },
              category: { type: "string" },
            },
            required: ["id", "name", "description", "open", "in_space"],
          },
        },
      },
      required: ["apps"],
    },
    annotations: { readOnlyHint: true },
  },
  app_tools: {
    description:
      "List one app's own tools, with their input schemas and a short brief on the app. Only these tools act on that app; call one with app_call. Apps of one category name their document tools alike, the category then a verb (canvas_read, canvas_add, canvas_change, canvas_remove, canvas_undo); read the document with the category's _read tool first.",
    inputSchema: {
      type: "object",
      properties: { app: { type: "string", description: "The app's id from apps_list." } },
      required: ["app"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        app: { type: "string" },
        category: { type: "string" },
        brief: { type: "string" },
        tools: { type: "array", items: { type: "object" } },
      },
      required: ["app", "tools"],
    },
    annotations: { readOnlyHint: true },
  },
  app_call: {
    description:
      "Call one of an app's tools. If the app isn't open, Misty opens it in a tab of its own, in the background, and the call goes through once it is ready; the person can watch it there.",
    inputSchema: {
      type: "object",
      properties: {
        app: { type: "string", description: "The app's id from apps_list." },
        tool: { type: "string", description: "The tool's name from app_tools." },
        input: { type: "object", description: "The tool's input, matching its input schema." },
      },
      required: ["app", "tool"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
  },
} as const;

type Problems = string[];

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function fits(type: unknown, actual: string): boolean {
  const types = Array.isArray(type) ? type : [type];
  return types.some((one) => one === actual || (one === "number" && actual === "integer"));
}

function check(schema: JsonSchema, value: unknown, at: string, problems: Problems) {
  const where = at || "the input";
  const actual = typeOf(value);
  if (schema.type !== undefined && !fits(schema.type, actual)) {
    problems.push(`${where} should be ${Array.isArray(schema.type) ? schema.type.join(" or ") : schema.type}, not ${actual}.`);
    return;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((option) => option === value)) {
    problems.push(`${where} should be one of ${schema.enum.map((option) => JSON.stringify(option)).join(", ")}.`);
  }
  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) problems.push(`${where} is too short.`);
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) problems.push(`${where} is too long.`);
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) problems.push(`${where} should be at least ${schema.minimum}.`);
    if (typeof schema.maximum === "number" && value > schema.maximum) problems.push(`${where} should be at most ${schema.maximum}.`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) problems.push(`${where} needs at least ${schema.minItems} items.`);
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) problems.push(`${where} takes at most ${schema.maxItems} items.`);
    const items = schema.items;
    if (items && typeof items === "object" && !Array.isArray(items)) {
      value.forEach((item, index) => check(items as JsonSchema, item, `${where}[${index}]`, problems));
    }
  }
  if (actual === "object") {
    const object = value as { [key: string]: unknown };
    const properties = (schema.properties ?? {}) as { [key: string]: JsonSchema };
    for (const name of Array.isArray(schema.required) ? (schema.required as string[]) : []) {
      if (object[name] === undefined || object[name] === null) problems.push(`${at ? `${at}.` : ""}${name} is missing.`);
    }
    for (const [name, field] of Object.entries(object)) {
      const own = properties[name];
      if (own) check(own, field, at ? `${at}.${name}` : name, problems);
      else if (schema.additionalProperties === false) problems.push(`${at ? `${at}.` : ""}${name} isn't something this tool takes.`);
    }
  }
}
export function inputProblems(schema: JsonSchema | undefined, value: unknown): string[] {
  const problems: Problems = [];
  if (schema && typeof schema === "object") check(schema, value ?? {}, "", problems);
  return problems;
}
export function stepLine(tool: Pick<ToolSpec, "name" | "title" | "phrase">, input: { [key: string]: unknown }): string {
  if (tool.phrase) {
    const filled = tool.phrase.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, key: string) => {
      const value = input[key];
      if (typeof value === "boolean") return value ? "on" : "off";
      return value === undefined || value === null || typeof value === "object" ? whole : String(value);
    });
    if (!/\{[A-Za-z0-9_]+\}/.test(filled)) return filled;
  }
  if (tool.title) return tool.title;
  const words = tool.name.replace(/[_.-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
