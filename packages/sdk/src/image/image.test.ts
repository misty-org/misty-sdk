import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageTool } from "../page_tools.js";
import { IMAGE_SPECS, provideImage } from "./index.js";

afterEach(() => vi.unstubAllGlobals());

describe("provideImage", () => {
  it("registers the image verbs, an object verb replacing only what it gives", async () => {
    const registered: PageTool<never>[] = [];
    vi.stubGlobal("document", { modelContext: { registerTool: async (tool: PageTool<never>) => void registered.push(tool) } });
    const layers = [{ id: "bg", name: "Background", visible: true, opacity: 1 }];
    const remove = await provideImage({
      read: () => ({ width: 640, height: 480, layers }),
      add: ({ layers: given }) => ({ ids: given.map((_, index) => `l${index}`) }),
      remove: { description: "Remove layers, never the background.", execute: ({ ids }) => ({ removed: ids.filter((id) => id !== "bg") }) },
      undo: () => ({ undone: false }),
    });
    expect(registered.map((tool) => tool.name)).toEqual(["image_read", "image_add", "image_remove", "image_undo"]);
    const byName = (name: string) => registered.find((tool) => tool.name === name) as unknown as PageTool<Record<string, unknown>>;
    const signal = new AbortController().signal;
    expect(await byName("image_read").execute({}, { signal })).toEqual({ width: 640, height: 480, layers });
    expect(await byName("image_add").execute({ layers: [{ kind: "text" }, { kind: "pixels", at: 0 }] }, { signal })).toEqual({ ids: ["l0", "l1"] });
    expect(byName("image_remove").description).toBe("Remove layers, never the background.");
    expect(byName("image_remove").annotations).toEqual(IMAGE_SPECS.remove.annotations);
    expect(await byName("image_remove").execute({ ids: ["bg", "l0"] }, { signal })).toEqual({ removed: ["l0"] });
    expect(await byName("image_undo").execute({}, { signal })).toEqual({ undone: false });
    remove();
  });
});
