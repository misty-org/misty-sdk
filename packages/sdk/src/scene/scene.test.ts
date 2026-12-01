import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageTool } from "../page_tools.js";
import { provideScene, SCENE_SPECS } from "./index.js";

afterEach(() => vi.unstubAllGlobals());

describe("provideScene", () => {
  it("registers the scene verbs with the standard's schemas and the app's own tools", async () => {
    const registered: PageTool<never>[] = [];
    vi.stubGlobal("document", { modelContext: { registerTool: async (tool: PageTool<never>) => void registered.push(tool) } });
    const objects = [{ id: "box", type: "box", position: [0, 1, 0] as [number, number, number], children: [] }];
    const render = { name: "render", description: "Render a still.", execute: () => ({ url: "data:" }) } as PageTool<never>;
    await provideScene(
      {
        read: () => ({ objects, selection: ["box"] }),
        change: { phrase: "Moved {id}", execute: ({ changes }) => ({ changed: changes.map((change) => change.id) }) },
      },
      [render],
    );
    expect(registered.map((tool) => tool.name)).toEqual(["scene_read", "scene_change", "render"]);
    const [read, change] = registered as unknown as PageTool<Record<string, unknown>>[];
    expect(await read!.execute({}, { signal: new AbortController().signal })).toEqual({ objects, selection: ["box"] });
    expect(change!.phrase).toBe("Moved {id}");
    expect(change!.inputSchema).toEqual(SCENE_SPECS.change.inputSchema);
    expect(await change!.execute({ changes: [{ id: "box", scale: [2, 2, 2] }] }, { signal: new AbortController().signal })).toEqual({
      changed: ["box"],
    });
  });

  it("refuses a verb the scene category doesn't have", async () => {
    vi.stubGlobal("document", { modelContext: { registerTool: async () => undefined } });
    await expect(provideScene({ read: () => ({ objects: [] }), fill: () => ({}) } as never)).rejects.toThrow("scene has no fill");
  });
});
