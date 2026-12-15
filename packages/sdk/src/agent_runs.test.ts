import { describe, expect, it } from "vitest";
import { agentRunFromMessage } from "./agent_runs.js";
import { createDirectSpaceClients } from "./api_client.js";

const receipt = {
  decision_id: "d", by_user_id: "john", thread_id: "th", invocation_id: "inv",
  message_id: "msg", request_id: "req", state: "pending", decision: "private",
};
const body = {
  done: false, invocationId: "inv", message: { state: "streaming" },
  items: [{ requestId: "req", type: "approval_request", kind: "file-change", status: "waiting", input: "private" }],
};
const row = {
  id: "turn", kind: "agent", thread_id: "th", seq: 7, sender_user_id: "john",
  reply_to: "msg", answer_statuses: [receipt], body,
};

describe("authorized agent runs", () => {
  it("shows waiting to a reader without manufacturing control or leaking internal data", () => {
    expect(agentRunFromMessage({ ...row, kind: "comment" })).toBeNull();
    expect(agentRunFromMessage({ ...row, answer_statuses: undefined })).toMatchObject({ state: "waiting", requests: [] });
    for (const changed of [{ thread_id: "x" }, { message_id: "x" }, { by_user_id: "leo" }, { invocation_id: "previous" }]) {
      expect(agentRunFromMessage({ ...row, answer_statuses: [{ ...receipt, ...changed }] })?.requests).toEqual([]);
    }
    const turn = agentRunFromMessage(row);
    expect(turn?.requests).toEqual([{ requestId: "req", decisionId: "d", state: "pending", kind: "file-change" }]);
    expect(JSON.stringify(turn)).not.toContain("private");
  });

  it("keeps input, plans, command and file requests and receipt states distinct from the final outcome", () => {
    for (const state of ["answered", "delivered", "expired", "revoked", "unknown_outcome"]) {
      const result = agentRunFromMessage({ ...row, answer_statuses: [{ ...receipt, state }] });
      expect(result?.requests[0]?.state).toBe(state);
      expect(result?.state).not.toBe("completed");
    }
    for (const [kind, item] of [
      ["command", { type: "approval_request", kind: "command", requestId: "req" }],
      ["input", { type: "input_request", requestId: "req" }],
      ["plan", { type: "proposed_plan", review: { state: "waiting", requestId: "req" } }],
    ] as const) {
      expect(agentRunFromMessage({ ...row, body: { ...body, items: [item] } })?.requests[0]?.kind).toBe(kind);
    }
    for (const state of ["completed", "canceled", "failed"]) {
      expect(agentRunFromMessage({ ...row, body: { ...body, done: true, message: { state, content: "outcome" } } }))
        .toMatchObject({ state, content: "outcome" });
    }
  });

  it("keeps a second question waiting while projecting only delivered outcomes and deadlines", () => {
    const sent = { ...receipt, state: "delivered", expires_at_ms: 123456, outcome: "deny", note: "private" };
    const messages = { ...body, items: [...body.items, { type: "input_request", requestId: "q", status: "waiting" }] };
    const run = agentRunFromMessage({ ...row, body: messages, answer_statuses: [sent] });
    expect(run?.state).toBe("waiting");
    expect(run?.requests).toEqual([{
      requestId: "req", decisionId: "d", state: "delivered", kind: "file-change", outcome: "deny", expiresAtMs: 123456,
    }]);
    expect(JSON.stringify(run)).not.toContain("private");
    expect(agentRunFromMessage({ ...row, answer_statuses: [sent] })?.state).toBe("running");
    for (const invalid of [{ state: "expired" }, { state: "pending" }, { outcome: "private" }]) {
      const result = agentRunFromMessage({ ...row, answer_statuses: [{ ...sent, ...invalid, expires_at_ms: -1 }] });
      expect(result?.requests[0]).not.toHaveProperty("outcome");
      expect(result?.requests[0]).not.toHaveProperty("expiresAtMs");
    }
  });

  it("returns no partial page if either endpoint loses access", async () => {
    for (const denyQueue of [true, false]) {
      const { agents } = createDirectSpaceClients({
        server: "https://api.example.test", spaceId: "space", token: async () => "fixture",
        fetch: async (input) => {
          const queue = String(input).endsWith("/queue");
          if (queue === denyQueue) return Response.json({ code: "forbidden" }, { status: 403 });
          return Response.json(queue ? { entries: [] } : { messages: [row] });
        },
      });
      await expect(agents!.runPage("channel", "th")).rejects.toMatchObject({ code: "permission_denied" });
    }
  });

  it("reads a server page with per-request authorization and preserves cursors across comments", async () => {
    const signed: string[] = [];
    const { agents } = createDirectSpaceClients({
      server: "https://api.example.test", spaceId: "space", token: async () => "token",
      headers: ({ method, url }) => {
        signed.push(method + " " + url);
        return { Authorization: "DPoP fixture" };
      },
      fetch: async (input, init) => {
        expect(new Headers(init?.headers).get("Authorization")).toBe("DPoP fixture");
        return Response.json(String(input).endsWith("/queue")
          ? { entries: [{ thread_id: "th", id: "queue", refused: "remote_control_off", target_device_id: "studio", host_only: true }] }
          : { messages: [row, { id: "comment", seq: 6, thread_id: "th", kind: "comment" }] });
      },
    });
    const page = await agents!.runPage("a/b", "th", { before: 8, limit: 2 });
    expect(signed).toContain("GET https://api.example.test/v1/spaces/space/conversations/a%2Fb/agent-threads/th/messages?limit=2&before=8");
    expect(page.nextBefore).toBe(6);
    expect(page.turns).toHaveLength(1);
    expect(page.queue).toEqual([{ id: "queue", reason: "remote_control_off", state: "refused", targetDeviceId: "studio", hostOnly: true }]);
    await expect(agents!.runPage("a", "different")).rejects.toMatchObject({ code: "invalid" });
    await expect(agents!.runPage("a", "th", { limit: 0 })).rejects.toMatchObject({ code: "invalid" });
  });
});
