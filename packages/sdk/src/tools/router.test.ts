import { describe, expect, it, vi } from "vitest";
import { createMistyToolRouter, type MistyToolContext } from "./domains.js";
import { paginate, textResult } from "./router.js";

describe("Misty domain router", () => {
  it("exposes 11 unprefixed top-level tools (help + 10 SDK domains) and supports progressive help discovery", async () => {
    const router = createMistyToolRouter();
    const names = router.tools().map((t) => t.name);
    expect(names).toEqual([
      "help",
      "docs",
      "sheets",
      "slides",
      "canvas",
      "whiteboard",
      "spaces",
      "library",
      "projects",
      "agents",
      "memory",
      "app",
    ]);

    const ctx: MistyToolContext = { spaceId: "sp_1", agent: { id: "ag_1", name: "Claude" } };
    const overview = await router.call("help", {}, ctx);
    expect(overview.isError).toBeUndefined();
    expect(overview.content[0]?.text).toContain('"name": "docs"');
    expect(overview.content[0]?.text).toContain('"name": "library"');

    const docsActions = await router.call("help", { domain: "docs" }, ctx);
    expect(docsActions.content[0]?.text).toContain('"name": "replace"');
    expect(docsActions.content[0]?.text).toContain('"safety":');

    const replaceSchema = await router.call("help", { domain: "docs", action: "replace" }, ctx);
    expect(replaceSchema.content[0]?.text).toContain('"find"');
  });

  it("filters to read-only actions when readOnlyOnly is enabled (Plan mode)", () => {
    const router = createMistyToolRouter();
    const readOnlyTools = router.tools({ readOnlyOnly: true });
    const spacesTool = readOnlyTools.find((t) => t.name === "spaces");
    expect(spacesTool).toBeDefined();
    const actionEnum = ((spacesTool?.inputSchema.properties as Record<string, { enum?: string[] }>)?.action?.enum) ?? [];
    expect(actionEnum).toContain("info");
    expect(actionEnum).toContain("messages_read");
    expect(actionEnum).not.toContain("delete");
    expect(actionEnum).not.toContain("message_send");
    expect(spacesTool?.annotations?.readOnlyHint).toBe(true);
  });

  it("reports per-action safety tiers accurately", () => {
    const router = createMistyToolRouter();
    expect(router.safetyOf("spaces", "info")).toBe("read");
    expect(router.safetyOf("spaces", "delete")).toBe("destructive");
    expect(router.safetyOf("spaces", "role_manage")).toBe("admin");
    expect(router.safetyOf("docs", "insert")).toBe("write");
    expect(router.safetyOf("library", "delete")).toBe("destructive");
  });

  it("self-corrects when required parameters are missing or have wrong types", async () => {
    const router = createMistyToolRouter();
    const ctx: MistyToolContext = { spaceId: "sp_1", agent: { id: "ag_1", name: "Codex" } };
    const missing = await router.call("docs", { action: "replace", document: "Spec.docx" }, ctx);
    expect(missing.isError).toBe(true);
    expect(missing.content[0]?.text).toContain("missing required field");
    expect(missing.content[0]?.text).toContain("find");

    const badType = await router.call("sheets", { action: "insert_rows", sheet: "Q4.xlsx", at: "not-a-number" }, ctx);
    expect(badType.isError).toBe(true);
    expect(badType.content[0]?.text).toContain("expected number");
  });

  it("saves local agent output to the Space Library via library.save", async () => {
    const router = createMistyToolRouter();
    const create = vi.fn(async (input: { name: string; bytes: Uint8Array }) => ({
      id: "art_new",
      space_id: "sp_1",
      name: input.name,
      mime: "text/plain",
      size: input.bytes.byteLength,
      version_count: 1,
    }));
    const ctx: MistyToolContext = {
      spaceId: "sp_1",
      agent: { id: "ag_1", name: "Antigravity" },
      readLocalFile: async () => new TextEncoder().encode("generated output"),
      clients: {
        artifacts: {
          list: async () => [],
          get: async () => {
            throw new Error("unused");
          },
          content: async () => new Uint8Array(),
          create,
          saveVersion: async () => {
            throw new Error("unused");
          },
          rename: async () => {
            throw new Error("unused");
          },
          remove: async () => undefined,
          listVersions: async () => [],
          restoreVersion: async () => {
            throw new Error("unused");
          },
          deleteVersion: async () => undefined,
          setVisibility: async () => undefined,
          usage: async () => ({}),
        },
        projects: {} as NonNullable<MistyToolContext["clients"]>["projects"],
        spaces: {} as NonNullable<MistyToolContext["clients"]>["spaces"],
      },
    };

    const res = await router.call("library", { action: "save", name: "summary.txt", path: "/tmp/summary.txt" }, ctx);
    expect(res.isError).toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(res.content[0]?.text).toContain('"id": "art_new"');
  });

  it("routes editor actions to connected handlers with agent identity", async () => {
    const router = createMistyToolRouter();
    const docsHandler = vi.fn(() => textResult("Updated Spec.docx"));
    const ctx: MistyToolContext = {
      spaceId: "sp_1",
      agent: { id: "ag_grok", name: "Grok" },
      editors: { docs: docsHandler },
    };
    const res = await router.call("docs", { action: "insert", document: "Spec.docx", text: "Hello" }, ctx);
    expect(res.isError).toBeUndefined();
    expect(docsHandler).toHaveBeenCalledWith("insert", { action: "insert", document: "Spec.docx", text: "Hello" }, ctx);
  });

  it("paginates large arrays cleanly with truncation metadata", () => {
    const items = Array.from({ length: 120 }, (_, i) => i);
    const page1 = paginate(items, { limit: 50, offset: 0 });
    expect(page1.items.length).toBe(50);
    expect(page1.total).toBe(120);
    expect(page1.truncated).toBe(true);
    expect(page1.nextOffset).toBe(50);

    const page3 = paginate(items, { limit: 50, offset: 100 });
    expect(page3.items.length).toBe(20);
    expect(page3.truncated).toBe(false);
    expect(page3.nextOffset).toBeUndefined();
  });

  it("saves Space memories only through the orchestrator", async () => {
    const router = createMistyToolRouter();
    const input = { action: "memory_save", title: "Voice", content: "Ana prefers short answers" };
    const other = await router.call("agents", input, { spaceId: "sp_1", agent: null });
    expect(other.isError).toBe(true);

    const saveMemory = vi.fn(async () => ({ id: "memory_1" }));
    const saved = await router.call("agents", input, {
      spaceId: "sp_1",
      agent: null,
      orchestrator: { startRun: vi.fn(), runStatus: vi.fn(), runRead: vi.fn(), saveMemory },
    });
    expect(saved.isError).toBeUndefined();
    expect(saveMemory).toHaveBeenCalledWith({
      spaceId: "sp_1",
      title: "Voice",
      content: "Ana prefers short answers",
      category: undefined,
    });
  });
});
