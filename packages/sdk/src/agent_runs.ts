import { MistyError } from "./errors.js";

export type AgentDecisionState = "pending" | "answered" | "delivered" | "expired" | "revoked" | "unknown_outcome";
export type AgentDecisionOutcome = "allow_once" | "allow_thread" | "allow_always" | "deny" | "cancel" | "input";
export type AgentRequestKind =
  | "command" | "file-read" | "file-change" | "mcp-elicitation" | "permission" | "input" | "plan" | "unknown";

export interface AgentRequestState {
  requestId: string;
  decisionId: string;
  kind: AgentRequestKind;
  state: AgentDecisionState;
  /** Server deadline for this state. Refresh the page at expiry to check the authoritative result. */
  expiresAtMs?: number;
  /** Delivery receipt only. Never includes a note, input answer or provider payload. */
  outcome?: AgentDecisionOutcome;
}

export interface AgentRun {
  id: string;
  seq: number;
  threadId: string;
  invocationId: string;
  messageId: string;
  state: "running" | "waiting" | "completed" | "failed" | "canceled" | "unsupported";
  /** Current content for a result, or the server's failure text. */
  content: string;
  /** Only the initiator sees decisions. A delivered decision is distinct from a completed run. */
  requests: AgentRequestState[];
}

export interface AgentRunQueueEntry {
  id: string;
  state: "queued" | "refused";
  reason: string | null;
  targetDeviceId: string | null;
  hostOnly?: boolean;
}

export interface AgentRunPage {
  turns: AgentRun[];
  queue: AgentRunQueueEntry[];
  /** Pass as before to continue. Counts all transcript rows, including comments. */
  nextBefore: number | null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function decisionState(value: unknown): value is AgentDecisionState {
  return value === "pending" || value === "answered" || value === "delivered" || value === "expired"
    || value === "revoked" || value === "unknown_outcome";
}

function decisionOutcome(value: unknown): value is AgentDecisionOutcome {
  return value === "allow_once" || value === "allow_thread" || value === "allow_always"
    || value === "deny" || value === "cancel" || value === "input";
}

function requestKind(item: Record<string, unknown>): AgentRequestKind {
  if (item.type === "input_request") return "input";
  if (item.type === "proposed_plan") return "plan";
  if (item.type !== "approval_request") return "unknown";
  switch (item.kind) {
    case "command":
    case "file-read":
    case "file-change":
    case "mcp-elicitation":
    case "permission":
      return item.kind;
    default:
      return "unknown";
  }
}

/** Project a server message without exposing tool payloads, decision contents or client-supplied authority. */
export function agentRunFromMessage(message: unknown): AgentRun | null {
  const row = record(message);
  if (row.kind !== "agent" || !text(row.thread_id) || !text(row.id) || !Number.isSafeInteger(row.seq)) return null;
  const body = record(row.body);
  const assistant = record(body.message);
  const items = new Map<string, Record<string, unknown>>();
  const waiting = new Set<string>();
  for (const raw of Array.isArray(body.items) ? body.items : []) {
    const item = record(raw);
    const plan = item.type === "proposed_plan";
    if (!plan && item.type !== "approval_request" && item.type !== "input_request") continue;
    const review = record(item.review);
    const id = text(plan ? review.requestId : item.requestId);
    if (!id) continue;
    items.set(id, item);
    if ((plan ? review.state : item.status) === "waiting") waiting.add(id);
  }
  const requests: AgentRequestState[] = [];
  for (const raw of Array.isArray(row.answer_statuses) ? row.answer_statuses : []) {
    const status = record(raw);
    const id = text(status.request_id);
    if (!id || !text(status.decision_id) || !text(status.invocation_id) || !text(status.message_id)
        || status.thread_id !== row.thread_id || status.invocation_id !== body.invocationId
        || status.message_id !== row.reply_to || !text(status.by_user_id)
        || status.by_user_id !== row.sender_user_id || !decisionState(status.state)) continue;
    // An earlier delivered answer must not hide a different pending question
    // on the same turn. Readers may not receive any private receipts at all.
    if (status.state !== "pending") waiting.delete(id);
    requests.push({
      requestId: id, decisionId: text(status.decision_id),
      kind: requestKind(items.get(id) ?? {}), state: status.state,
      ...(Number.isSafeInteger(status.expires_at_ms) && Number(status.expires_at_ms) > 0
        ? { expiresAtMs: Number(status.expires_at_ms) } : {}),
      ...(status.state === "delivered" && decisionOutcome(status.outcome) ? { outcome: status.outcome } : {}),
    });
  }
  const terminal = assistant.state;
  const state = body.done === true
    ? terminal === "completed" || terminal === "failed" || terminal === "canceled" ? terminal : "unsupported"
    : body.done !== false ? "unsupported"
    : waiting.size || requests.some((r) => r.state === "pending") ? "waiting" : "running";
  return {
    id: text(row.id), seq: Number(row.seq), threadId: text(row.thread_id),
    invocationId: text(body.invocationId), messageId: text(row.reply_to), state,
    content: text(assistant.content), requests,
  };
}

export async function readAgentRunPage(
  request: (path: string) => Promise<unknown>,
  spacePath: string, conversation: string, thread: string,
  options: { before?: number; limit?: number } = {},
): Promise<AgentRunPage> {
  const { before, limit = 20 } = options;
  if ([conversation, thread].some((s) => !s.trim() || s === "." || s === "..")
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || (before !== undefined && (!Number.isSafeInteger(before) || before < 1))) {
    throw new MistyError("invalid", "Check the conversation, thread and page boundaries.");
  }
  const path = spacePath + "/conversations/" + encodeURIComponent(conversation) + "/agent-threads/" + encodeURIComponent(thread);
  const [messages, entries] = await Promise.all([
    request(path + "/messages?limit=" + limit + (before ? "&before=" + before : "")).then((r) => record(r).messages),
    request(path + "/queue").then((r) => record(r).entries),
  ]);
  if (!Array.isArray(messages) || !Array.isArray(entries)
      || [...messages, ...entries].some((r) => record(r).thread_id !== thread)) {
    throw new MistyError("invalid", "The server returned an invalid thread page.");
  }
  const turns = messages.map(agentRunFromMessage).filter((row) => row !== null);
  const last = record(messages.at(-1)).seq;
  return {
    turns,
    queue: entries.map((raw) => {
      const entry = record(raw);
      const reason = text(entry.refused) || null;
      return {
        id: text(entry.id), state: reason ? "refused" : "queued", reason,
        targetDeviceId: text(entry.target_device_id) || null,
        ...(typeof entry.host_only === "boolean" ? { hostOnly: entry.host_only } : {}),
      };
    }),
    nextBefore: messages.length === limit && Number.isSafeInteger(last) && Number(last) > 1 ? Number(last) : null,
  };
}
