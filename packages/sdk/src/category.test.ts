import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHANGES,
  NO_INPUT,
  READS,
  REMOVES,
  categoryToolName,
  idsInput,
  idsOutput,
  isCategory,
  provideCategory,
  verbTools,
} from "./category.js";
import type { VerbSpec, VerbSpecs } from "./category.js";
import type { PageTool } from "./page_tools.js";

const registered: { tool: PageTool<never>; signal?: AbortSignal }[] = [];

const withModelContext = () =>
  vi.stubGlobal("document", {
    modelContext: {
      registerTool: async (tool: PageTool<never>, options?: { signal?: AbortSignal }) => {
        registered.push({ tool, signal: options?.signal });
      },
    },
  });

afterEach(() => {
  registered.length = 0;
  vi.unstubAllGlobals();
});

const spec = (title: string): VerbSpec => ({
  title,
  description: `${title} the board.`,
  inputSchema: NO_INPUT,
  outputSchema: { type: "object" },
  annotations: READS,
  phrase: title,
});

describe("categories", () => {
  it("knows its categories and names their tools", () => {
    expect(isCategory("canvas")).toBe(true);
    expect(isCategory("map")).toBe(true);
    expect(isCategory("spreadsheet")).toBe(false);
    expect(isCategory(3)).toBe(false);
    expect(categoryToolName("canvas", "add")).toBe("canvas_add");
    expect(categoryToolName("pages", "annotate")).toBe("pages_annotate");
  });

  it("builds the schemas a verb takes ids with", () => {
    expect(idsInput("The objects to remove.")).toEqual({
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" }, minItems: 1, description: "The objects to remove." } },
      required: ["ids"],
      additionalProperties: false,
    });
    expect(idsOutput("removed", "What went.")).toEqual({
      type: "object",
      properties: { removed: { type: "array", items: { type: "string" }, description: "What went." } },
      required: ["removed"],
    });
    expect(REMOVES).toEqual({ ...CHANGES, destructiveHint: true });
  });

  it("gives each verb its standard fields, letting an app's own fields take their place", () => {
    const specs = {
      read: spec("Read"),
      add: spec("Add"),
      change: spec("Change"),
      remove: spec("Remove"),
      undo: spec("Undo"),
    } satisfies VerbSpecs<"canvas">;
    const read = () => ({ objects: [] });
    const add = () => ({ ids: ["a"] });
    const tools = verbTools<"canvas">(specs, {
      read,
      add: { execute: add, description: "Add cells with their XML.", title: undefined },
      remove: undefined,
    });
    expect(tools.read).toEqual({ ...specs.read, execute: read });
    expect(tools.add).toEqual({ ...specs.add, description: "Add cells with their XML.", execute: add });
    expect(Object.keys(tools)).toEqual(["read", "add"]);
  });
});

describe("provideCategory", () => {
  it("registers each verb under its category's name, then the app's own tools, and takes them all back", async () => {
    withModelContext();
    const own: PageTool<never> = { name: "export_png", description: "Export.", execute: () => "png" };
    const remove = await provideCategory(
      "canvas",
      {
        read: { description: "Read.", execute: () => ({ objects: [] }) },
        add: { description: "Add.", execute: () => ({ ids: [] }) },
        undo: undefined,
      },
      [own],
    );
    expect(registered.map(({ tool }) => tool.name)).toEqual(["canvas_read", "canvas_add", "export_png"]);
    expect(registered.every(({ signal }) => signal && !signal.aborted)).toBe(true);
    remove();
    expect(registered.every(({ signal }) => signal?.aborted)).toBe(true);
    remove();
  });

  it("refuses a verb its category doesn't have, naming the ones it has", async () => {
    withModelContext();
    await expect(
      provideCategory("text", {
        read: { description: "Read.", execute: () => "" },
        draw: { description: "Draw.", execute: () => "" },
      } as never),
    ).rejects.toThrow("text has no draw; its tools are read, write, replace, undo.");
    expect(registered).toEqual([]);
  });

  it("registers nothing where the page has no model context", async () => {
    const remove = await provideCategory("table", { read: { description: "Read.", execute: () => ({}) } });
    expect(registered).toEqual([]);
    expect(() => remove()).not.toThrow();
    vi.stubGlobal("document", { modelContext: { registerTool: "no" } });
    await provideCategory("table", { read: { description: "Read.", execute: () => ({}) } });
    expect(registered).toEqual([]);
  });
});
