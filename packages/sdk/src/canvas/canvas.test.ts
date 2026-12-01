import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageTool } from "../page_tools.js";
import { CANVAS_SPECS, colorsOf, provideCanvas, TONE_INK } from "./index.js";

function pageWithTools() {
  const registered: PageTool<never>[] = [];
  vi.stubGlobal("document", {
    modelContext: { registerTool: async (tool: PageTool<never>) => void registered.push(tool) },
  });
  return registered;
}

const options = { signal: new AbortController().signal, agent: { id: "ag", name: "Scout" } };

afterEach(() => vi.unstubAllGlobals());

describe("provideCanvas", () => {
  it("registers every canvas verb an app gives, under canvas_ names, with the agent passed through", async () => {
    const registered = pageWithTools();
    const shapes = new Map<string, Record<string, unknown>>([["r1", { id: "r1", type: "rectangle" }]]);
    const added: unknown[] = [];
    await provideCanvas({
      read: () => ({ objects: [...shapes.values()] as never, selection: [] }),
      add: ({ objects }, { agent }) => {
        added.push(agent);
        const ids = objects.map((object, index) => object.id ?? `n${index}`);
        objects.forEach((object, index) => shapes.set(ids[index]!, { ...object, id: ids[index] }));
        return { ids };
      },
      change: ({ changes }) => ({ changed: changes.map((change) => change.id) }),
      remove: ({ ids }) => ({ removed: ids.filter((id) => shapes.delete(id)) }),
      undo: () => ({ undone: true }),
    });
    expect(registered.map((tool) => tool.name)).toEqual(["canvas_read", "canvas_add", "canvas_change", "canvas_remove", "canvas_undo"]);
    const tool = (name: string) => registered.find((each) => each.name === name) as unknown as PageTool<Record<string, unknown>>;
    expect(await tool("canvas_add").execute({ objects: [{ type: "ellipse" }, { id: "c", type: "connector", from: "n0", to: "r1" }] }, options)).toEqual({
      ids: ["n0", "c"],
    });
    expect(added).toEqual([{ id: "ag", name: "Scout" }]);
    expect(await tool("canvas_remove").execute({ ids: ["r1", "gone"] }, options)).toEqual({ removed: ["r1"] });
    expect(tool("canvas_remove").annotations).toMatchObject({ destructiveHint: true });
    expect(tool("canvas_read").inputSchema).toEqual(CANVAS_SPECS.read.inputSchema);
    expect(tool("canvas_change").outputSchema).toEqual(CANVAS_SPECS.change.outputSchema);
  });

  it("gives each person a colour from their avatar's tone, grey for nobody", () => {
    expect(colorsOf("purple")).toEqual({ color: "#d3b3c9", colorLight: "#d3b3c955" });
    expect(colorsOf(null).color).toBe("#d5c9b8");
    expect(TONE_INK).toBe("#3c3836");
  });

  it("refuses a verb only another category has", async () => {
    pageWithTools();
    await expect(provideCanvas({ read: () => ({ objects: [] }), write: () => ({}) } as never)).rejects.toThrow(
      "canvas has no write",
    );
  });
});
