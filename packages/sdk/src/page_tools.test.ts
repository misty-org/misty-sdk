import { afterEach, describe, expect, it, vi } from "vitest";
import { FILE_FORMAT, fileInput, filesInput, registerTool } from "./tools/index.js";
import type { PageTool } from "./tools/index.js";

afterEach(() => vi.unstubAllGlobals());

const tool: PageTool = { name: "add_card", description: "Adds a card.", execute: () => "added" };

describe("registerTool", () => {
  it("does nothing on a page with no WebMCP, and outside a browser", async () => {
    const remove = await registerTool(tool);
    expect(() => remove()).not.toThrow();
    vi.stubGlobal("document", {});
    expect(await registerTool(tool)).toBeTypeOf("function");
    vi.stubGlobal("document", { modelContext: { registerTool: "not a function" } });
    expect(await registerTool(tool)).toBeTypeOf("function");
  });

  it("registers the tool with the page's model context and takes it back when removed", async () => {
    const registered: { tool: PageTool; signal?: AbortSignal }[] = [];
    vi.stubGlobal("document", {
      modelContext: {
        registerTool: async (given: PageTool, options?: { signal?: AbortSignal }) => {
          registered.push({ tool: given, signal: options?.signal });
        },
      },
    });
    const remove = await registerTool(tool);
    expect(registered[0]!.tool).toBe(tool);
    expect(registered[0]!.signal!.aborted).toBe(false);
    remove();
    expect(registered[0]!.signal!.aborted).toBe(true);
  });

  it("passes on the page's refusal to register", async () => {
    vi.stubGlobal("document", {
      modelContext: {
        registerTool: async () => {
          throw new Error("A tool named add_card is already registered.");
        },
      },
    });
    await expect(registerTool(tool)).rejects.toThrow("already registered");
  });
});

describe("file inputs", () => {
  it("marks an input as a Space file, or a list of them", () => {
    expect(fileInput("The file to open.")).toEqual({
      type: "string",
      format: FILE_FORMAT,
      description: "The file to open.",
    });
    expect(filesInput("The files to merge.")).toEqual({
      type: "array",
      items: { type: "string", format: FILE_FORMAT },
      description: "The files to merge.",
    });
  });
});

it("decodes declared arrays and objects for registered page tools without changing their caller", async () => {
  let registered: PageTool;
  vi.stubGlobal("document", {
    modelContext: {
      registerTool: async (page: PageTool) => {
        registered = page;
      },
    },
  });
  const execute = vi.fn();
  await registerTool({
    ...tool,
    execute,
    inputSchema: { type: "object", properties: { ids: { type: "array" }, patch: { type: "object" } } },
  });
  const options = { signal: new AbortController().signal };
  const input = Object.freeze({ ids: '["a"]', patch: '{"title":"[]"}' });
  registered!.execute(input, options);
  expect(execute).toHaveBeenCalledWith({ ids: ["a"], patch: { title: "[]" } }, options);
  expect(() => registered!.execute({ ids: "{}" }, options)).toThrow("expected array");
  expect(execute).toHaveBeenCalledTimes(1);
});
