import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageTool } from "../page_tools.js";
import { provideText, TEXT_SPECS } from "./index.js";

interface Registered {
  tool: PageTool<never>;
  signal: AbortSignal | undefined;
}

function pageWithTools() {
  const registered: Registered[] = [];
  vi.stubGlobal("document", {
    modelContext: {
      registerTool: async (tool: PageTool<never>, options?: { signal?: AbortSignal }) => {
        registered.push({ tool, signal: options?.signal });
      },
    },
  });
  return registered;
}

const options = () => ({ signal: new AbortController().signal });

afterEach(() => vi.unstubAllGlobals());

describe("provideText", () => {
  it("registers the text verbs under the category's names with the standard's schemas", async () => {
    const registered = pageWithTools();
    let document = "Hello";
    await provideText({
      read: () => ({ text: document, format: "plain", selection: null }),
      write: ({ text }) => {
        document = text;
        return { length: text.length };
      },
    });
    expect(registered.map(({ tool }) => tool.name)).toEqual(["text_read", "text_write"]);
    const [read, write] = registered.map(({ tool }) => tool as unknown as PageTool<Record<string, unknown>>);
    expect(read.inputSchema).toEqual(TEXT_SPECS.read.inputSchema);
    expect(read.annotations).toEqual({ readOnlyHint: true });
    expect(write.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true });
    expect(write.phrase).toBe("Wrote the text");
    expect(await write.execute({ text: "Bye now" }, options())).toEqual({ length: 7 });
    expect(await read.execute({}, options())).toEqual({ text: "Bye now", format: "plain", selection: null });
  });

  it("lets a verb given as an object replace the standard's fields, keeping the rest", async () => {
    const registered = pageWithTools();
    await provideText({
      read: () => ({ text: "" }),
      replace: { description: "Replace one exact run of Markdown.", execute: () => ({ replaced: 1 }) },
      undo: { title: undefined, execute: () => ({ undone: false }) },
    });
    const replace = registered.find(({ tool }) => tool.name === "text_replace")!.tool;
    expect(replace.description).toBe("Replace one exact run of Markdown.");
    expect(replace.title).toBe(TEXT_SPECS.replace.title);
    expect(replace.inputSchema).toEqual(TEXT_SPECS.replace.inputSchema);
    const undo = registered.find(({ tool }) => tool.name === "text_undo")!.tool;
    expect(undo.title).toBe("Undo my change");
  });

  it("registers the app's own tools after its category's and takes them all away when asked", async () => {
    const registered = pageWithTools();
    const exportTool = { name: "export_pdf", description: "Export as PDF.", execute: () => ({ ok: true }) };
    const remove = await provideText({ read: () => ({ text: "" }) }, [exportTool as PageTool<never>]);
    expect(registered.map(({ tool }) => tool.name)).toEqual(["text_read", "export_pdf"]);
    expect(registered.every(({ signal }) => signal && !signal.aborted)).toBe(true);
    remove();
    expect(registered.every(({ signal }) => signal?.aborted)).toBe(true);
    remove();
  });

  it("refuses a verb the text category doesn't have", async () => {
    const registered = pageWithTools();
    await expect(
      provideText({ read: () => ({ text: "" }), add: () => ({}) } as never),
    ).rejects.toThrow("text has no add; its tools are read, write, replace, undo.");
    expect(registered).toEqual([]);
  });

  it("does nothing on a page with no model context to register with", async () => {
    vi.stubGlobal("document", {});
    const remove = await provideText({ read: () => ({ text: "" }) });
    expect(() => remove()).not.toThrow();
  });
});
