import { describe, expect, it, vi } from "vitest";
import { createDirectSpaceClients } from "../api_client.js";
import { createMistyToolRouter } from "./domains.js";

function setup() {
  const files = [
    { owner_handle: "alice", name: "Plan.md", content: "Alice's copy" },
    { owner_handle: "", name: "Plan.md", content: "Space copy" },
  ];
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ files, file: files[0] }));
  const clients = createDirectSpaceClients({ server: "https://misty.invalid", fetch, spaceId: "team" });
  const router = createMistyToolRouter();
  const context = { spaceId: "team", clients, agent: { id: "local", name: "Codex" } };
  const call = (action: string, args: Record<string, unknown> = {}) =>
    router.call("memory", { action, channelId: "general", ...args }, context);
  return { fetch, router, context, call };
}

describe("channel memory", () => {
  it.each(["channel_", ""])("keeps %s actions scoped to the right channel and owner", async (prefix) => {
    const { call, fetch } = setup();
    const endpoint = "https://misty.invalid/v1/spaces/team/conversations/general/memory";
    const target = { owner: "Alice", name: "Plan.md" };
    expect((await call(prefix + "list")).isError).toBeUndefined();
    expect((await call(prefix + "read", target)).content[0]?.text).toContain("Alice's copy");
    const shared = await call(prefix + "read", { name: "plan.md", scope: "space" });
    expect(shared.content[0]?.text).toContain("Space copy");
    expect((await call(prefix + "write", { ...target, content: "Draft", expectedVersion: 2 })).isError).toBeUndefined();
    expect(fetch.mock.calls[3]?.[0]).toBe(endpoint);
    expect(fetch.mock.calls[3]?.[1]?.method).toBe("PUT");
    expect(JSON.parse(String(fetch.mock.calls[3]?.[1]?.body))).toEqual({
      agent_name: "Codex",
      owner_handle: "alice",
      name: "Plan.md",
      content: "Draft",
      expected_version: 2,
    });
    expect((await call(prefix + "delete", target)).isError).toBeUndefined();
    expect(fetch).toHaveBeenLastCalledWith(endpoint + "?owner=alice&name=Plan.md", expect.objectContaining({ method: "DELETE" }));
  });

  it("rejects incomplete identifiers and mixed topic/file arguments before contacting the server", async () => {
    const { call, fetch } = setup();
    for (const channelId of [null, " ", ".", "..", "x/y", "x\\y"]) {
      expect((await call("channel_list", { channelId })).isError).toBe(true);
    }
    const file = { name: "Plan.md", content: "data" };
    expect((await call("channel_write", { ...file, title: "private", body: "note" })).isError).toBe(true);
    expect((await call("write", { ...file, scope: "agent" })).isError).toBe(true);
    expect((await call("channel_write", { ...file, owner: "alice", scope: "space" })).isError).toBe(true);
    expect((await call("channel_delete", { ...file, scope: "user" })).isError).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("exposes file schemas, preserves deletion safeguards and filters mutations in Plan mode", async () => {
    const { router, context } = setup();
    for (const prefix of ["channel_", ""]) {
      expect(router.safetyOf("memory", prefix + "write")).toBe("write");
      expect(router.safetyOf("memory", prefix + "delete")).toBe("destructive");
    }
    const readOnly = router.tools({ readOnlyOnly: true }).find((tool) => tool.name === "memory");
    expect(readOnly?.actionSafety).toEqual({ list: "read", read: "read", channel_list: "read", channel_read: "read" });
    const schema = await router.call("help", { domain: "memory", action: "channel_write" }, context);
    expect(JSON.parse(schema.content[0]!.text).inputSchema.required).toEqual(["channelId", "name", "content"]);
  });
});
