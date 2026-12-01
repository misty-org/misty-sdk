import { CATEGORIES, isCategory } from "./category.js";
import type { Category } from "./category.js";
import type { ToolSpec } from "./standard.js";
import type { Permission } from "./types.js";

export type McpKind = "frame" | "integration" | "mcp-apps";

export interface NetworkHost {
  host: string;
  paid?: boolean;
}

export interface AppManifest {
  id: string;
  name: string;
  version: string;
  logo: string;
  entry: string;
  opens?: string[];
  permissions: Permission[];
  category?: Category;
  mcp?: McpKind;
  integration?: string;
  collab?: "room" | "integration";
  own_origin?: boolean;
  inline_scripts?: boolean;
  eval_scripts?: boolean;
  shim?: boolean;
  license?: string;
  platforms?: ("macos" | "windows" | "linux")[];
  network?: NetworkHost[];
  server?: boolean;
  brief?: string;
  tools?: ToolSpec[];
}

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const MAX_BRIEF = 2000;
const MAX_TOOLS = 128;

export function manifestProblems(manifest: Partial<AppManifest>): string[] {
  const problems: string[] = [];
  const need = (ok: boolean, text: string) => {
    if (!ok) problems.push(text);
  };
  need(typeof manifest.id === "string" && ID.test(manifest.id), "id must be lowercase letters, digits and dashes");
  need(typeof manifest.name === "string" && manifest.name.length > 0 && manifest.name.length <= 64, "name must be 1 to 64 characters");
  need(typeof manifest.entry === "string" && manifest.entry.length > 0, "entry must name the page that opens");
  need(Array.isArray(manifest.permissions), "permissions must be a list");
  need(isCategory(manifest.category), `category must be one of ${CATEGORIES.join(", ")}`);
  if (manifest.mcp !== undefined) need(["frame", "integration", "mcp-apps"].includes(manifest.mcp), "mcp must be frame, integration or mcp-apps");
  if (manifest.mcp === "integration") need(typeof manifest.integration === "string" && manifest.integration.startsWith("misty/"), "an integration lives under misty/");
  if (manifest.brief !== undefined) need(typeof manifest.brief === "string" && manifest.brief.length <= MAX_BRIEF, `brief must be at most ${MAX_BRIEF} characters`);
  if (manifest.tools !== undefined) {
    need(Array.isArray(manifest.tools) && manifest.tools.length <= MAX_TOOLS, `tools must be a list of at most ${MAX_TOOLS}`);
    const seen = new Set<string>();
    for (const tool of Array.isArray(manifest.tools) ? manifest.tools : []) {
      need(typeof tool?.name === "string" && TOOL_NAME.test(tool.name), `tool ${String(tool?.name)} needs a name of letters, digits, _, - or .`);
      need(!seen.has(tool?.name), `tool ${String(tool?.name)} is listed twice`);
      seen.add(tool?.name);
      need(typeof tool?.description === "string" && tool.description.length > 0, `tool ${String(tool?.name)} needs a description`);
      need(!!tool?.inputSchema && typeof tool.inputSchema === "object" && tool.inputSchema.type === "object", `tool ${String(tool?.name)} needs an object inputSchema`);
      if (tool?.phrase !== undefined) need(typeof tool.phrase === "string" && tool.phrase.length <= 120, `tool ${String(tool?.name)}'s phrase must be one short line`);
    }
  }
  return problems;
}
