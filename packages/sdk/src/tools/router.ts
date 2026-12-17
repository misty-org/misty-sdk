import { decodeToolInput } from "./structured_input.js";
import type { JsonSchema, ToolResult } from "../standard.js";
import type { AgentCaller } from "../types.js";

export type ActionSafety = "read" | "write" | "admin" | "destructive";

export interface DomainAction<TCtx = unknown> {
  name: string;
  summary: string;
  /** Compact argument hint shown inline on the domain tool description, e.g. "(document, text)". */
  signature?: string;
  inputSchema: JsonSchema;
  readOnly?: boolean;
  /** Explicit safety tier used by host approval gates. Defaults to "read" when readOnly is true, else "write". */
  safety?: ActionSafety;
  execute(input: Record<string, unknown>, ctx: TCtx): Promise<ToolResult> | ToolResult;
}

export interface DomainSpec<TCtx = unknown> {
  name: string;
  description: string;
  actions: readonly DomainAction<TCtx>[];
}

export interface DomainToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  actionSafety?: Record<string, ActionSafety>;
}

export interface ToolsListOptions {
  readOnlyOnly?: boolean;
}

export interface DomainRouter<TCtx = unknown> {
  readonly domains: readonly DomainSpec<TCtx>[];
  tools(options?: ToolsListOptions): DomainToolDefinition[];
  has(name: string): boolean;
  safetyOf(domain: string, action: string): ActionSafety | undefined;
  call(name: string, input: Record<string, unknown>, ctx: TCtx): Promise<ToolResult>;
}

export interface BaseToolContext {
  spaceId: string;
  agent: AgentCaller | null;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  truncated: boolean;
  nextOffset?: number;
}

export function paginate<T>(
  all: readonly T[],
  options?: { limit?: unknown; offset?: unknown; defaultLimit?: number; maxLimit?: number },
): PaginatedResult<T> {
  const maxLimit = options?.maxLimit ?? 200;
  const defaultLimit = options?.defaultLimit ?? 50;
  const rawLimit = typeof options?.limit === "number" && Number.isFinite(options.limit) ? Math.floor(options.limit) : defaultLimit;
  const limit = Math.max(1, Math.min(maxLimit, rawLimit));
  const rawOffset = typeof options?.offset === "number" && Number.isFinite(options.offset) ? Math.floor(options.offset) : 0;
  const offset = Math.max(0, rawOffset);
  const items = all.slice(offset, offset + limit);
  const truncated = offset + items.length < all.length;
  return {
    items,
    total: all.length,
    offset,
    limit,
    truncated,
    ...(truncated ? { nextOffset: offset + items.length } : {}),
  };
}

export function textResult(text: string, isError?: boolean): ToolResult {
  return {
    content: [{ type: "text", text }],
    ...(isError ? { isError: true } : {}),
  };
}

export function jsonResult(value: unknown): ToolResult {
  return textResult(JSON.stringify(value, null, 2));
}

export function actionSafetyOf<TCtx>(action: DomainAction<TCtx>): ActionSafety {
  if (action.safety) return action.safety;
  return action.readOnly ? "read" : "write";
}

function matchesSchemaType(value: unknown, expected: string | string[]): boolean {
  const types = Array.isArray(expected) ? expected : [expected];
  for (const t of types) {
    if (t === "null" && value === null) return true;
    if (t === "array" && Array.isArray(value)) return true;
    if (t === "object" && typeof value === "object" && value !== null && !Array.isArray(value)) return true;
    if (t === "integer" && typeof value === "number" && Number.isInteger(value)) return true;
    if (t === "number" && typeof value === "number" && Number.isFinite(value)) return true;
    if (t === "string" && typeof value === "string") return true;
    if (t === "boolean" && typeof value === "boolean") return true;
  }
  return false;
}

function validateInput(schema: JsonSchema, input: Record<string, unknown>): string[] {
  const issues: string[] = [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (input[field] === undefined || input[field] === null) {
      issues.push(`missing required field "${field}"`);
    }
  }
  const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  for (const [key, propSchema] of Object.entries(properties)) {
    const val = input[key];
    if (val === undefined) continue;
    const expectedType = propSchema?.type as string | string[] | undefined;
    if (expectedType && !matchesSchemaType(val, expectedType)) {
      const label = Array.isArray(expectedType) ? expectedType.join("|") : expectedType;
      issues.push(`field "${key}" expected ${label}, got ${val === null ? "null" : Array.isArray(val) ? "array" : typeof val}`);
      continue;
    }
    if (Array.isArray(val)) {
      const items = propSchema.items as JsonSchema | undefined;
      if (typeof propSchema.minItems === "number" && val.length < propSchema.minItems) {
        issues.push(`field "${key}" requires at least ${propSchema.minItems} item(s)`);
      }
      if (typeof items?.type === "string") {
        const type = items.type;
        const index = val.findIndex((item) => !matchesSchemaType(item, type));
        if (index !== -1) issues.push(`field "${key}[${index}]" expected ${type}`);
      }
    }
    if (Array.isArray(propSchema?.enum) && !propSchema.enum.includes(val)) {
      issues.push(`field "${key}" must be one of [${propSchema.enum.join(", ")}]`);
    }
  }
  return issues;
}

// Only advertise structured fields shared unambiguously across the selected actions.
// Required keys and constraints still belong to the individual action schema.
function structuredProperties<TCtx>(actions: readonly DomainAction<TCtx>[]): JsonSchema {
  const fields = new Map<string, JsonSchema | null>();
  for (const action of actions) {
    for (const [key, schema] of Object.entries((action.inputSchema.properties ?? {}) as Record<string, JsonSchema>)) {
      const previous = fields.get(key);
      if (schema?.type !== "array" && schema?.type !== "object") fields.set(key, null);
      else if (previous === undefined) fields.set(key, schema);
      else if (previous?.type !== schema.type) fields.set(key, null);
      else if (previous !== schema) fields.set(key, { type: schema.type });
    }
  }
  return Object.fromEntries([...fields].filter(([, schema]) => schema !== null));
}

function formatActionSummary<TCtx>(action: DomainAction<TCtx>): string {
  return action.signature ? `${action.name}${action.signature}` : action.name;
}

export function createDomainRouter<TCtx = BaseToolContext>(domains: readonly DomainSpec<TCtx>[]): DomainRouter<TCtx> {
  const byName = new Map<string, DomainSpec<TCtx>>();
  const actionIndex = new Map<string, Map<string, DomainAction<TCtx>>>();
  for (const domain of domains) {
    byName.set(domain.name, domain);
    const map = new Map<string, DomainAction<TCtx>>();
    for (const action of domain.actions) map.set(action.name, action);
    actionIndex.set(domain.name, map);
  }

  const buildHelpDefinition = (activeDomains: readonly DomainSpec<TCtx>[]): DomainToolDefinition => ({
    name: "help",
    description:
      "Inspect available Misty domains, their actions, safety tiers, and exact input schemas. Common actions can be called directly using the hints in each domain's description; call help for complex parameters.",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", enum: activeDomains.map((d) => d.name), description: "Domain name to inspect." },
        action: { type: "string", description: "Optional action name within the domain to inspect its full schema." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  });

  const buildDomainDefinitions = (options?: ToolsListOptions): DomainToolDefinition[] => {
    const readOnlyOnly = options?.readOnlyOnly === true;
    const defs: DomainToolDefinition[] = [];
    const activeDomains: DomainSpec<TCtx>[] = [];

    for (const domain of domains) {
      const actions = readOnlyOnly
        ? domain.actions.filter((a) => actionSafetyOf(a) === "read")
        : domain.actions;
      if (actions.length === 0) continue;
      activeDomains.push({ ...domain, actions });

      const safetyMap: Record<string, ActionSafety> = {};
      let allReadOnly = true;
      let anyDestructive = false;
      for (const a of actions) {
        const s = actionSafetyOf(a);
        safetyMap[a.name] = s;
        if (s !== "read") allReadOnly = false;
        if (s === "destructive") anyDestructive = true;
      }

      const hints = actions.map(formatActionSummary).join(", ");
      defs.push({
        name: domain.name,
        description: `${domain.description} Actions: ${hints}. Call help({ domain: "${domain.name}", action }) for exact schema.`,
        inputSchema: {
          type: "object",
          properties: {
            ...structuredProperties(actions),
            action: {
              type: "string",
              enum: actions.map((a) => a.name),
              description: "The action to perform in this domain.",
            },
          },
          required: ["action"],
          additionalProperties: true,
        },
        annotations: {
          readOnlyHint: allReadOnly,
          ...(anyDestructive ? { destructiveHint: true } : {}),
        },
        actionSafety: safetyMap,
      });
    }

    return [buildHelpDefinition(activeDomains), ...defs];
  };

  const handleHelp = (input: Record<string, unknown>): ToolResult => {
    const domainName = typeof input.domain === "string" ? input.domain.trim() : "";
    const actionName = typeof input.action === "string" ? input.action.trim() : "";
    if (!domainName) {
      return jsonResult({
        domains: domains.map((d) => ({
          name: d.name,
          description: d.description,
          actions: d.actions.map((a) => a.name),
        })),
      });
    }
    const domain = byName.get(domainName);
    if (!domain) {
      return textResult(`Unknown domain "${domainName}". Available domains: ${domains.map((d) => d.name).join(", ")}.`, true);
    }
    if (!actionName) {
      return jsonResult({
        domain: domain.name,
        description: domain.description,
        actions: domain.actions.map((a) => ({
          name: a.name,
          summary: a.summary,
          ...(a.signature ? { signature: a.signature } : {}),
          readOnly: actionSafetyOf(a) === "read",
          safety: actionSafetyOf(a),
          required: Array.isArray(a.inputSchema.required) ? a.inputSchema.required : [],
        })),
      });
    }
    const action = actionIndex.get(domainName)?.get(actionName);
    if (!action) {
      return textResult(
        `Unknown action "${actionName}" in domain "${domainName}". Available actions: ${domain.actions.map((a) => a.name).join(", ")}.`,
        true,
      );
    }
    return jsonResult({
      domain: domain.name,
      action: action.name,
      summary: action.summary,
      ...(action.signature ? { signature: action.signature } : {}),
      readOnly: actionSafetyOf(action) === "read",
      safety: actionSafetyOf(action),
      inputSchema: action.inputSchema,
    });
  };

  return {
    domains,
    tools: (options) => buildDomainDefinitions(options),
    has: (name) => name === "help" || byName.has(name),
    safetyOf: (domain, action) => {
      const found = actionIndex.get(domain)?.get(action);
      return found ? actionSafetyOf(found) : undefined;
    },
    async call(name, input, ctx) {
      if (name === "help") return handleHelp(input);
      const actions = actionIndex.get(name);
      if (!actions) {
        return textResult(`Unknown tool "${name}". Call help() to list available domains.`, true);
      }
      const actionName = typeof input.action === "string" ? input.action.trim() : "";
      const action = actions.get(actionName);
      if (!action) {
        const available = [...actions.values()].map(formatActionSummary).join(", ");
        return textResult(
          `Unknown or missing action "${actionName}" for "${name}". Available actions: ${available}.`,
          true,
        );
      }
      let issues: string[];
      try {
        input = decodeToolInput(input, action.inputSchema);
        issues = validateInput(action.inputSchema, input);
      } catch (error) {
        issues = [error instanceof Error ? error.message : String(error)];
      }
      if (issues.length > 0) {
        return textResult(
          `Invalid input for ${name}.${actionName}: ${issues.join("; ")}.\nExpected schema: ${JSON.stringify(action.inputSchema)}`,
          true,
        );
      }
      try {
        return await action.execute(input, ctx);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return textResult(message, true);
      }
    },
  };
}
