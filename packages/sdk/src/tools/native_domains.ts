import type { ToolResult } from "../standard.js";
import { textResult, type ActionSafety, type DomainAction, type DomainSpec } from "./router.js";
import type { MistyToolContext } from "./domains.js";

export const NATIVE_DOMAIN_NAMES = [
  "files",
  "apps",
  "integrations",
  "worktree",
  "preview",
  "device",
  "theme",
  "forge",
  "orchestration",
] as const;

export type NativeDomainName = (typeof NATIVE_DOMAIN_NAMES)[number];

export type NativeDomainHandler = (
  action: string,
  input: Record<string, unknown>,
  ctx: MistyToolContext,
) => Promise<ToolResult> | ToolResult;

type PropMap = Record<string, unknown>;

function nativeAction(
  domain: NativeDomainName,
  name: string,
  summary: string,
  safety: ActionSafety,
  properties: PropMap = {},
  required: string[] = [],
  signature?: string,
): DomainAction<MistyToolContext> {
  return {
    name,
    summary,
    ...(signature ? { signature } : {}),
    ...(safety === "read" ? { readOnly: true } : {}),
    safety,
    inputSchema: { type: "object", properties, required, additionalProperties: true },
    async execute(input, ctx) {
      const handler = ctx.native?.[domain];
      if (!handler) {
        return textResult(`The ${domain} host handler is not connected in this session.`, true);
      }
      return handler(name, input, ctx);
    },
  };
}

const pathProp = { type: "string", description: "Workspace-relative or absolute file path." };
const repoProp = { type: "string", description: "Optional repository folder path." };

const ORCHESTRATION_READ_ACTIONS = new Set([
  "run-current",
  "run-list",
  "run-show",
  "task-list",
  "gate-list",
  "dispatch-show",
  "brief",
  "worker-show",
  "worker-read",
  "worker-list",
  "request-show",
  "inbox",
]);

const ORCHESTRATION_DESTRUCTIVE_ACTIONS = new Set(["reset", "worker-stop", "worker-abandon"]);

const ORCHESTRATION_ACTION_SPECS: ReadonlyArray<readonly [string, string, PropMap, string[]]> = [
  ["run-create", "Create a new orchestration run.", { name: { type: "string" }, goal: { type: "string" } }, []],
  ["run-use", "Select an active orchestration run.", { runId: { type: "string" } }, ["runId"]],
  ["run-current", "Inspect the active orchestration run.", {}, []],
  ["run-list", "List orchestration runs in this thread.", {}, []],
  ["run-show", "Show full state for an orchestration run.", { runId: { type: "string" } }, []],
  ["task-create", "Create an orchestration task with optional dependencies.", { title: { type: "string" }, deps: { type: "array", items: { type: "string" } } }, ["title"]],
  ["task-list", "List orchestration tasks.", { status: { type: "string" } }, []],
  ["task-update", "Update an orchestration task status or metadata.", { taskId: { type: "string" }, status: { type: "string" } }, ["taskId"]],
  ["gate-create", "Create an approval or verification gate.", { title: { type: "string" }, taskId: { type: "string" } }, ["title"]],
  ["gate-resolve", "Resolve an open orchestration gate.", { gateId: { type: "string" }, decision: { type: "string" } }, ["gateId"]],
  ["gate-list", "List orchestration gates.", { status: { type: "string" } }, []],
  ["dispatch", "Dispatch a task to a worker.", { taskId: { type: "string" }, workerId: { type: "string" } }, ["taskId"]],
  ["worker-start", "Start a supervised worker checkout.", { taskId: { type: "string" }, engine: { type: "string" } }, []],
  ["dispatch-show", "Show dispatch details.", { dispatchId: { type: "string" } }, []],
  ["brief", "Read a concise orchestration briefing.", {}, []],
  ["worker-show", "Show worker status and details.", { workerId: { type: "string" } }, ["workerId"]],
  ["worker-read", "Read recent worker output.", { workerId: { type: "string" }, limit: { type: "number" } }, ["workerId"]],
  ["worker-list", "List active and completed workers.", {}, []],
  ["worker-stop", "Stop a running worker.", { workerId: { type: "string" } }, ["workerId"]],
  ["worker-keep-open", "Keep a worker checkout open after completion.", { workerId: { type: "string" } }, ["workerId"]],
  ["worker-retain", "Retain a worker worktree for review.", { workerId: { type: "string" } }, ["workerId"]],
  ["worker-release", "Release a retained worker worktree.", { workerId: { type: "string" } }, ["workerId"]],
  ["worker-abandon", "Abandon and discard a worker checkout.", { workerId: { type: "string" } }, ["workerId"]],
  ["approve", "Approve a pending worker request.", { requestId: { type: "string" } }, ["requestId"]],
  ["deny", "Deny a pending worker request.", { requestId: { type: "string" }, reason: { type: "string" } }, ["requestId"]],
  ["request-show", "Inspect a pending worker request.", { requestId: { type: "string" } }, ["requestId"]],
  ["send", "Send a private message to a worker.", { workerId: { type: "string" }, message: { type: "string" } }, ["workerId", "message"]],
  ["ask", "Ask a worker a question and wait for a reply.", { workerId: { type: "string" }, question: { type: "string" } }, ["workerId", "question"]],
  ["reply", "Reply to a worker message.", { messageId: { type: "string" }, message: { type: "string" } }, ["messageId", "message"]],
  ["inbox", "Read private orchestration inbox messages.", { limit: { type: "number" } }, []],
  ["check", "Run health and consistency checks on the run.", {}, []],
  ["reset", "Reset orchestration state for this thread.", { confirm: { type: "boolean" } }, []],
];

export function createNativeDomains(): DomainSpec<MistyToolContext>[] {
  const files: DomainSpec<MistyToolContext> = {
    name: "files",
    description: "Files on this device: list, search, read, write, move, copy, archive, and version history.",
    actions: [
      nativeAction("files", "list", "List entries in a directory.", "read", { path: pathProp }, [], "(path?)"),
      nativeAction("files", "search", "Search files by name.", "read", { query: { type: "string" }, path: pathProp }, ["query"]),
      nativeAction("files", "info", "Read file summary metadata.", "read", { path: pathProp }, ["path"]),
      nativeAction("files", "stat", "Inspect file stat details.", "read", { path: pathProp }, ["path"]),
      nativeAction("files", "read", "Read file contents.", "read", { path: pathProp, startLine: { type: "number" }, endLine: { type: "number" } }, ["path"], "(path)"),
      nativeAction("files", "glob", "Find files matching a glob pattern.", "read", { pattern: { type: "string" }, path: pathProp }, ["pattern"]),
      nativeAction("files", "grep", "Search file contents with a pattern.", "read", { pattern: { type: "string" }, path: pathProp }, ["pattern"]),
      nativeAction("files", "search_content", "Search text content across files.", "read", { query: { type: "string" }, path: pathProp }, ["query"]),
      nativeAction("files", "reveal", "Reveal a file in the system file manager.", "write", { path: pathProp }, ["path"]),
      nativeAction("files", "create_folder", "Create a new directory.", "write", { path: pathProp }, ["path"]),
      nativeAction("files", "rename", "Rename a file or folder.", "write", { path: pathProp, newName: { type: "string" } }, ["path", "newName"]),
      nativeAction("files", "move", "Move a file or folder.", "write", { from: pathProp, to: pathProp }, ["from", "to"]),
      nativeAction("files", "copy", "Copy a file or folder.", "write", { from: pathProp, to: pathProp }, ["from", "to"]),
      nativeAction("files", "write", "Write text content to a file.", "write", { path: pathProp, content: { type: "string" } }, ["path", "content"]),
      nativeAction("files", "history", "Read local file version history.", "read", { path: pathProp }, ["path"]),
      nativeAction("files", "restore", "Restore a file from version history.", "write", { path: pathProp, versionId: { type: "string" } }, ["path", "versionId"]),
      nativeAction("files", "trash", "Move a file or folder to Trash.", "destructive", { path: pathProp }, ["path"]),
      nativeAction("files", "tag", "Add or update file tags.", "write", { path: pathProp, tags: { type: "array", items: { type: "string" } } }, ["path", "tags"]),
      nativeAction("files", "zip", "Create a zip archive from files.", "write", { paths: { type: "array", items: { type: "string" } }, destination: pathProp }, ["paths", "destination"]),
      nativeAction("files", "extract", "Extract a zip archive.", "write", { path: pathProp, destination: pathProp }, ["path", "destination"]),
      nativeAction("files", "delete", "Permanently delete a file or folder.", "destructive", { path: pathProp }, ["path"]),
    ],
  };

  const apps: DomainSpec<MistyToolContext> = {
    name: "apps",
    description: "Discover and call tools on third-party apps installed inside Misty.",
    actions: [
      nativeAction("apps", "list", "List installed third-party apps.", "read"),
      nativeAction("apps", "tools", "Inspect tools offered by an installed app.", "read", { appId: { type: "string" } }, ["appId"]),
      nativeAction("apps", "call", "Invoke a tool on an installed app.", "write", { appId: { type: "string" }, tool: { type: "string" }, arguments: { type: "object" } }, ["appId", "tool"]),
    ],
  };

  const integrations: DomainSpec<MistyToolContext> = {
    name: "integrations",
    description: "Search, inspect, connect, and execute tools on user-connected external apps.",
    actions: [
      nativeAction("integrations", "search", "Search available external integrations.", "read", { query: { type: "string" } }),
      nativeAction("integrations", "schemas", "Read tool schemas for a connected integration.", "read", { integration: { type: "string" } }, ["integration"]),
      nativeAction("integrations", "connected", "List connected external integrations.", "read"),
      nativeAction("integrations", "connect", "Start or verify an external integration connection.", "admin", { integration: { type: "string" } }, ["integration"]),
      nativeAction("integrations", "execute", "Execute an action on a connected external integration.", "admin", { integration: { type: "string" }, tool: { type: "string" }, arguments: { type: "object" } }, ["integration", "tool"]),
    ],
  };

  const worktree: DomainSpec<MistyToolContext> = {
    name: "worktree",
    description: "Manage Git worktrees with automatic misty.json setup, copy/symlink, and settle lifecycle hooks.",
    actions: [
      nativeAction("worktree", "list", "List worktrees for a repository.", "read", { folder: repoProp }),
      nativeAction("worktree", "status", "Inspect git status for a worktree.", "read", { folder: repoProp }),
      nativeAction("worktree", "create", "Create a new Git worktree.", "write", { folder: repoProp, branch: { type: "string" }, base: { type: "string" } }, ["branch"]),
      nativeAction("worktree", "settle", "Run settle hooks and finalize a worktree.", "admin", { folder: repoProp }),
      nativeAction("worktree", "remove", "Remove a Git worktree.", "destructive", { folder: repoProp }, ["folder"]),
    ],
  };

  const preview: DomainSpec<MistyToolContext> = {
    name: "preview",
    description: "Open, inspect, reload, and manage live web previews for running dev servers.",
    actions: [
      nativeAction("preview", "list", "List active live web previews.", "read"),
      nativeAction("preview", "open", "Open a URL in a live web preview.", "write", { url: { type: "string" }, title: { type: "string" } }, ["url"]),
      nativeAction("preview", "reload", "Reload an open web preview.", "write", { id: { type: "string" } }),
      nativeAction("preview", "close", "Close an open web preview.", "write", { id: { type: "string" } }, ["id"]),
      nativeAction("preview", "logs", "Read console and network logs from a preview.", "read", { id: { type: "string" }, limit: { type: "number" } }),
    ],
  };

  const device: DomainSpec<MistyToolContext> = {
    name: "device",
    description: "Discover and control local mobile simulators and emulators (iOS Simulator / Android ADB).",
    actions: [
      nativeAction("device", "list", "List available local simulators and emulators.", "read"),
      nativeAction("device", "boot", "Boot a simulator or emulator device.", "write", { deviceId: { type: "string" } }, ["deviceId"]),
      nativeAction("device", "open_url", "Open a URL inside a running simulator or emulator.", "write", { deviceId: { type: "string" }, url: { type: "string" } }, ["deviceId", "url"]),
      nativeAction("device", "screenshot", "Capture a screenshot from a running simulator or emulator.", "read", { deviceId: { type: "string" } }, ["deviceId"]),
    ],
  };

  const theme: DomainSpec<MistyToolContext> = {
    name: "theme",
    description: "Inspect and switch the Misty desktop appearance theme.",
    actions: [
      nativeAction("theme", "get", "Read the active Misty appearance theme.", "read"),
      nativeAction("theme", "list", "List available appearance themes.", "read"),
      nativeAction("theme", "set", "Switch the Misty appearance theme.", "write", { theme: { type: "string" } }, ["theme"]),
    ],
  };

  const forge: DomainSpec<MistyToolContext> = {
    name: "forge",
    description: "List, read, create, review, and merge Git forge issues and pull requests in the working repository.",
    actions: [
      nativeAction("forge", "issue_list", "List repository issues.", "read", { folder: repoProp, state: { type: "string" } }),
      nativeAction("forge", "issue_get", "Read details for a repository issue.", "read", { folder: repoProp, number: { type: "number" } }, ["number"]),
      nativeAction("forge", "issue_create", "Create a repository issue.", "admin", { folder: repoProp, title: { type: "string" }, body: { type: "string" } }, ["title"]),
      nativeAction("forge", "issue_comment", "Comment on a repository issue.", "write", { folder: repoProp, number: { type: "number" }, body: { type: "string" } }, ["number", "body"]),
      nativeAction("forge", "pr_list", "List repository pull requests.", "read", { folder: repoProp, state: { type: "string" } }),
      nativeAction("forge", "pr_get", "Read details for a pull request.", "read", { folder: repoProp, number: { type: "number" } }, ["number"]),
      nativeAction("forge", "pr_create", "Create a pull request.", "admin", { folder: repoProp, title: { type: "string" }, body: { type: "string" }, base: { type: "string" } }, ["title"]),
      nativeAction("forge", "pr_review", "Submit a pull request review.", "admin", { folder: repoProp, number: { type: "number" }, event: { type: "string" }, body: { type: "string" } }, ["number", "event"]),
      nativeAction("forge", "pr_merge", "Merge a pull request.", "destructive", { folder: repoProp, number: { type: "number" }, method: { type: "string" } }, ["number"]),
    ],
  };

  const orchestration: DomainSpec<MistyToolContext> = {
    name: "orchestration",
    description: "Coordinate local workers in this thread. Use run-create, task-create with deps, dispatch and worker-show.",
    actions: ORCHESTRATION_ACTION_SPECS.map(([name, summary, properties, required]) => {
      const safety: ActionSafety = ORCHESTRATION_DESTRUCTIVE_ACTIONS.has(name)
        ? "destructive"
        : ORCHESTRATION_READ_ACTIONS.has(name)
          ? "read"
          : "write";
      return nativeAction("orchestration", name, summary, safety, properties, required);
    }),
  };

  return [files, apps, integrations, worktree, preview, device, theme, forge, orchestration];
}
