import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageTool } from "../page_tools.js";
import { provideTable, TABLE_SPECS } from "./index.js";

afterEach(() => vi.unstubAllGlobals());

describe("provideTable", () => {
  it("registers the table verbs over the app's cells", async () => {
    const registered: PageTool<never>[] = [];
    vi.stubGlobal("document", { modelContext: { registerTool: async (tool: PageTool<never>) => void registered.push(tool) } });
    const cells: (string | number | boolean | null)[][] = [["Name", "Total"], ["Ana", 3]];
    await provideTable({
      read: ({ range }) => ({ sheet: "Sheet1", sheets: ["Sheet1"], range: range ?? "A1:B2", values: cells, formulas: [[null, null], [null, "=1+2"]] }),
      write: ({ range, values }) => {
        cells[2] = values[0]!;
        return { range };
      },
      add: ({ rows }) => ({ ok: !!rows }),
      remove: ({ columns }) => ({ ok: !!columns }),
    });
    expect(registered.map((tool) => tool.name)).toEqual(["table_read", "table_write", "table_add", "table_remove"]);
    const [read, write, add, remove] = registered as unknown as PageTool<Record<string, unknown>>[];
    const signal = new AbortController().signal;
    expect(await read!.execute({}, { signal })).toMatchObject({ range: "A1:B2", formulas: [[null, null], [null, "=1+2"]] });
    expect(await write!.execute({ range: "A3:B3", values: [["Bo", 4]] }, { signal })).toEqual({ range: "A3:B3" });
    expect(cells[2]).toEqual(["Bo", 4]);
    expect(await add!.execute({ rows: { at: 2, count: 1 } }, { signal })).toEqual({ ok: true });
    expect(await remove!.execute({ rows: { at: 2, count: 1 } }, { signal })).toEqual({ ok: false });
    expect(write!.inputSchema).toEqual(TABLE_SPECS.write.inputSchema);
    expect(remove!.annotations).toMatchObject({ destructiveHint: true });
    expect(add!.phrase).toBe("Added rows or columns");
  });
});
