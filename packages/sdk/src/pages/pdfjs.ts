export interface PdfTextItem {
  str?: string;
  hasEOL?: boolean;
}

export interface PdfPageLike {
  getTextContent(): Promise<{ items: PdfTextItem[] }>;
}

export interface PdfDocumentLike {
  numPages: number;
  getPage(number: number): Promise<PdfPageLike>;
}

export interface PdfPageText {
  page: number;
  text: string;
}

export interface PdfMatch {
  page: number;
  line: string;
}

const MOST_PAGES = 20;
const MOST_MATCHES = 50;
const LINE_CHARS = 300;

export function pdfPageNumber(pdf: PdfDocumentLike, value: unknown): number {
  const number = Math.floor(Number(value));
  if (!number || number < 1 || number > pdf.numPages) throw new Error(`This PDF has pages 1 to ${pdf.numPages}.`);
  return number;
}

export async function pdfPageText(pdf: PdfDocumentLike, number: number): Promise<string> {
  const page = await pdf.getPage(number);
  const content = await page.getTextContent();
  return content.items.map((item) => (item.str || "") + (item.hasEOL ? "\n" : "")).join("");
}

export async function pdfText(
  pdf: PdfDocumentLike,
  page: unknown,
  through?: unknown,
  most = MOST_PAGES,
): Promise<{ pages: PdfPageText[] }> {
  const first = pdfPageNumber(pdf, page);
  let last = through === undefined ? first : pdfPageNumber(pdf, through);
  if (last < first) throw new Error("through is before page. Give a through that is page or later.");
  last = Math.min(last, first + most - 1);
  const numbers = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  return { pages: await Promise.all(numbers.map(async (at) => ({ page: at, text: await pdfPageText(pdf, at) }))) };
}

export async function pdfFind(pdf: PdfDocumentLike, text: unknown, most = MOST_MATCHES): Promise<{ matches: PdfMatch[] }> {
  const wanted = typeof text === "string" ? text.toLowerCase() : "";
  if (!wanted) throw new Error("Say what text to find, in text.");
  const matches: PdfMatch[] = [];
  for (let at = 1; at <= pdf.numPages && matches.length < most; at++) {
    for (const line of (await pdfPageText(pdf, at)).split("\n")) {
      if (matches.length >= most) break;
      if (line.toLowerCase().includes(wanted)) matches.push({ page: at, line: line.trim().slice(0, LINE_CHARS) });
    }
  }
  return { matches };
}
