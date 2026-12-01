import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageTool } from "../page_tools.js";
import { PAGES_SPECS, pdfFind, pdfPageNumber, pdfPageText, pdfText, providePages } from "./index.js";
import type { PdfDocumentLike } from "./index.js";

function pdf(pages: string[][]): PdfDocumentLike & { asked: number[] } {
  const asked: number[] = [];
  return {
    asked,
    numPages: pages.length,
    getPage: async (number) => {
      asked.push(number);
      const lines = pages[number - 1]!;
      return {
        getTextContent: async () => ({
          items: lines.flatMap((line, index) => [
            { str: line, hasEOL: index < lines.length - 1 },
            ...(index === 0 ? [{}] : []),
          ]),
        }),
      };
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("providePages", () => {
  it("registers the pages verbs over a PDF, its step lines naming the page", async () => {
    const registered: PageTool<never>[] = [];
    vi.stubGlobal("document", { modelContext: { registerTool: async (tool: PageTool<never>) => void registered.push(tool) } });
    const document = pdf([["Invoice", "Total 40"], ["Terms"]]);
    let current = 1;
    await providePages({
      read: () => ({ pages: document.numPages, page: current, title: "Invoice", fields: [{ name: "paid", kind: "checkbox", page: 1, value: false }] }),
      text: ({ page, through }) => pdfText(document, page, through),
      find: ({ text }) => pdfFind(document, text),
      go: ({ page }) => ({ page: (current = pdfPageNumber(document, page)) }),
      annotate: () => ({ id: "note-1" }),
      fill: ({ fields }) => ({ filled: Object.keys(fields) }),
    });
    expect(registered.map((tool) => tool.name)).toEqual(["pages_read", "pages_text", "pages_find", "pages_go", "pages_annotate", "pages_fill"]);
    const byName = (name: string) => registered.find((tool) => tool.name === name) as unknown as PageTool<Record<string, unknown>>;
    const signal = new AbortController().signal;
    expect(await byName("pages_text").execute({ page: 1, through: 2 }, { signal })).toEqual({
      pages: [
        { page: 1, text: "Invoice\nTotal 40" },
        { page: 2, text: "Terms" },
      ],
    });
    expect(await byName("pages_go").execute({ page: 2 }, { signal })).toEqual({ page: 2 });
    expect(await byName("pages_read").execute({}, { signal })).toMatchObject({ page: 2, pages: 2 });
    expect(byName("pages_go").phrase).toBe("Went to page {page}");
    expect(byName("pages_annotate").inputSchema).toEqual(PAGES_SPECS.annotate.inputSchema);
    expect(await byName("pages_fill").execute({ fields: { paid: true } }, { signal })).toEqual({ filled: ["paid"] });
  });
});

describe("reading a PDF.js document", () => {
  it("reads a page's text with its line ends", async () => {
    expect(await pdfPageText(pdf([["a", "b", "c"]]), 1)).toBe("a\nb\nc");
  });

  it("checks page numbers, flooring a fraction", () => {
    const document = pdf([["1"], ["2"], ["3"]]);
    expect(pdfPageNumber(document, 2.9)).toBe(2);
    expect(pdfPageNumber(document, "3")).toBe(3);
    for (const wrong of [0, 4, -1, "x", undefined]) expect(() => pdfPageNumber(document, wrong)).toThrow("This PDF has pages 1 to 3.");
  });

  it("reads a run of pages, one page when through is left out, and no more than it may", async () => {
    const document = pdf(Array.from({ length: 30 }, (_, index) => [`page ${index + 1}`]));
    expect(await pdfText(document, 4)).toEqual({ pages: [{ page: 4, text: "page 4" }] });
    const many = await pdfText(document, 1, 30);
    expect(many.pages).toHaveLength(20);
    expect(many.pages.at(-1)).toEqual({ page: 20, text: "page 20" });
    expect((await pdfText(document, 5, 9, 2)).pages.map((page) => page.page)).toEqual([5, 6]);
    await expect(pdfText(document, 5, 3)).rejects.toThrow("through is before page");
    await expect(pdfText(document, 31)).rejects.toThrow("This PDF has pages 1 to 30.");
  });

  it("finds the lines a phrase is on, case not mattering, trimmed and cut short", async () => {
    const long = `  The total is due ${"x".repeat(400)}`;
    const document = pdf([["Invoice", "TOTAL 40"], ["nothing"], [long]]);
    const { matches } = await pdfFind(document, "total");
    expect(matches).toEqual([
      { page: 1, line: "TOTAL 40" },
      { page: 3, line: long.trim().slice(0, 300) },
    ]);
    expect(matches[1]!.line).toHaveLength(300);
  });

  it("stops at the most matches it may give, reading no further pages", async () => {
    const document = pdf([["a1", "a2", "a3"], ["a4"]]);
    expect((await pdfFind(document, "A", 2)).matches).toEqual([
      { page: 1, line: "a1" },
      { page: 1, line: "a2" },
    ]);
    expect(document.asked).toEqual([1]);
  });

  it("asks for something to find", async () => {
    const document = pdf([["a"]]);
    await expect(pdfFind(document, "")).rejects.toThrow("Say what text to find, in text.");
    await expect(pdfFind(document, 4)).rejects.toThrow("Say what text to find");
  });
});
