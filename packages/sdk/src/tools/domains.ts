import type { DirectSpaceClients } from "../api_client.js";
import type { ToolResult } from "../standard.js";
import {
  createDomainRouter,
  jsonResult,
  paginate,
  textResult,
  type ActionSafety,
  type BaseToolContext,
  type DomainAction,
  type DomainRouter,
  type DomainSpec,
} from "./router.js";
import {
  createNativeDomains,
  NATIVE_DOMAIN_NAMES,
  type NativeDomainHandler,
  type NativeDomainName,
} from "./native_domains.js";

export { createNativeDomains, NATIVE_DOMAIN_NAMES, type NativeDomainHandler, type NativeDomainName };

export type EditorDomainName = "docs" | "sheets" | "slides" | "canvas" | "whiteboard";

export interface EditorHandler {
  (action: string, input: Record<string, unknown>, ctx: MistyToolContext): Promise<ToolResult> | ToolResult;
}

export interface AppControlHost {
  openArtifact(spaceId: string, artifactId: string, kind?: EditorDomainName): Promise<unknown> | unknown;
  openChannel(spaceId: string, channelId: string): Promise<unknown> | unknown;
  openProject(spaceId: string, projectId: string): Promise<unknown> | unknown;
  navigate?(route: string, newTab?: boolean): Promise<unknown> | unknown;
  listTabs(): Promise<unknown> | unknown;
  focusTab(tabId: string): Promise<unknown> | unknown;
  closeTab(tabId: string): Promise<unknown> | unknown;
  splitPane?(paneId: string, direction: "horizontal" | "vertical"): Promise<unknown> | unknown;
  resizeSplit?(splitId: string, ratio: number): Promise<unknown> | unknown;
  notify(message: string, tone?: "info" | "success" | "warning" | "error"): Promise<unknown> | unknown;
  uiState(): Promise<unknown> | unknown;
  getSettings?(section?: string): Promise<unknown> | unknown;
  updateSettings?(patch: Record<string, unknown>): Promise<unknown> | unknown;
  setStatus?(status: { text?: string; emoji?: string; presence?: string }): Promise<unknown> | unknown;
}

export interface OrchestratorRunHost {
  channelDevices?(input: { spaceId: string; channelId: string }): Promise<{
    default?: string;
    devices: Array<{ id: string; name: string; owner: string; ready: boolean; reason?: string }>;
  }>;
  startRun(input: {
    spaceId: string;
    channelId: string;
    prompt: string;
    threadId?: string;
    threadTitle?: string;
    deviceId?: string;
    requestedBy?: string;
  }): Promise<unknown>;
  runStatus(input: { spaceId: string; channelId: string; threadId: string }): Promise<unknown>;
  runRead(input: { spaceId: string; channelId: string; threadId: string; limit?: number }): Promise<unknown>;
}

export interface MistyToolContext extends BaseToolContext {
  /** Host-only. Stage a private suggestion for a human to review and send in Team. */
  draftMessage?: (channelId: string, body: string) => Promise<void>;
  clients?: DirectSpaceClients;
  editors?: Partial<Record<EditorDomainName, EditorHandler>>;
  native?: Partial<Record<NativeDomainName, NativeDomainHandler>>;
  app?: AppControlHost;
  orchestrator?: OrchestratorRunHost;
  readLocalFile?: (path: string) => Promise<Uint8Array>;
}

const str = (input: Record<string, unknown>, key: string): string => String(input[key] ?? "").trim();
const optStr = (input: Record<string, unknown>, key: string): string | undefined =>
  typeof input[key] === "string" && input[key].trim() ? input[key].trim() : undefined;

function requireClients(ctx: MistyToolContext): DirectSpaceClients {
  if (!ctx.clients) throw new Error("No Misty server connection is configured for this tool call.");
  return ctx.clients;
}

function editorAction(
  domain: EditorDomainName,
  name: string,
  summary: string,
  properties: Record<string, unknown>,
  required: string[] = [],
  options: { readOnly?: boolean; safety?: ActionSafety; signature?: string } = {},
): DomainAction<MistyToolContext> {
  return {
    name,
    summary,
    ...(options.signature ? { signature: options.signature } : {}),
    ...(options.readOnly ? { readOnly: true } : {}),
    ...(options.safety ? { safety: options.safety } : {}),
    inputSchema: { type: "object", properties, required, additionalProperties: true },
    async execute(input, ctx) {
      const handler = ctx.editors?.[domain];
      if (!handler) {
        return textResult(`The ${domain} live editor handler is not connected in this session.`, true);
      }
      return handler(name, input, ctx);
    },
  };
}

const docProp = { type: "string", description: "Document name or artifact id." };
const paginationProps = {
  limit: { type: "number", description: "Max items to return (default 50, max 200)." },
  offset: { type: "number", description: "Pagination offset (default 0)." },
};

export function createMistyDomains(): DomainSpec<MistyToolContext>[] {
  const docs: DomainSpec<MistyToolContext> = {
    name: "docs",
    description: "Live collaborative Docs (.docx/.odt/.rtf) editor.",
    actions: [
      editorAction("docs", "list", "List Docs artifacts in this Space.", paginationProps, [], { readOnly: true }),
      editorAction("docs", "create", "Create a new .docx document in the Library.", { name: { type: "string" }, projectId: { type: "string" } }, ["name"], { signature: "(name)" }),
      editorAction("docs", "read", "Read a document's markdown, outline, stats, comments, and revisions.", { document: docProp }, ["document"], { readOnly: true, signature: "(document)" }),
      editorAction("docs", "find", "Search for text matches in a document.", { document: docProp, query: { type: "string" } }, ["document", "query"], { readOnly: true, signature: "(document, query)" }),
      editorAction("docs", "insert", "Insert text or structured content live into a document.", { document: docProp, text: { type: "string" }, at: { type: "string", description: "Optional node id to jump to before inserting." } }, ["document", "text"], { signature: "(document, text)" }),
      editorAction("docs", "replace", "Replace matching text in a document live.", { document: docProp, find: { type: "string" }, replace: { type: "string" }, all: { type: "boolean" } }, ["document", "find", "replace"], { signature: "(document, find, replace)" }),
      editorAction("docs", "suggest", "Propose a tracked-change suggestion in a document.", { document: docProp, find: { type: "string" }, replace: { type: "string" } }, ["document", "find", "replace"]),
      editorAction("docs", "revision_decide", "Accept or reject one or all tracked-change revisions.", { document: docProp, accept: { type: "boolean" }, revisionId: { type: "string" } }, ["document", "accept"]),
      editorAction("docs", "comment_add", "Add a comment on a document passage.", { document: docProp, body: { type: "string" }, quote: { type: "string" } }, ["document", "body"]),
      editorAction("docs", "comment_resolve", "Resolve or unresolve a document comment.", { document: docProp, commentId: { type: "string" }, resolved: { type: "boolean" } }, ["document", "commentId"]),
      editorAction("docs", "comment_delete", "Delete a document comment.", { document: docProp, commentId: { type: "string" } }, ["document", "commentId"], { safety: "destructive" }),
      editorAction(
        "docs",
        "format",
        "Declaratively apply text or paragraph formatting (style, font, size, color, highlight, bold, italic, underline, strike, alignment, list, spacing, indent, clear).",
        {
          document: docProp,
          style: { type: "string" },
          font: { type: "string" },
          size: { type: "number" },
          color: { type: "string" },
          highlight: { type: "string" },
          bold: { type: "boolean" },
          italic: { type: "boolean" },
          underline: { type: "boolean" },
          strike: { type: "boolean" },
          alignment: { type: "string", enum: ["left", "center", "right", "justify"] },
          list: { type: "string", enum: ["bullet", "ordered", "none"] },
          lineSpacing: { type: "number" },
          clear: { type: "boolean" },
        },
        ["document"],
      ),
      editorAction("docs", "table_insert", "Insert a table into the document.", { document: docProp, rows: { type: "number" }, cols: { type: "number" } }, ["document", "rows", "cols"]),
      editorAction(
        "docs",
        "table_edit",
        "Modify the current table (insert/delete row or column, distribute, delete table).",
        {
          document: docProp,
          op: { type: "string", enum: ["insert_row_above", "insert_row_below", "insert_col_left", "insert_col_right", "delete_row", "delete_col", "distribute_rows", "distribute_cols", "delete_table"] },
        },
        ["document", "op"],
      ),
      editorAction("docs", "insert_break", "Insert a page break or section break.", { document: docProp, kind: { type: "string", enum: ["page", "section"] } }, ["document"]),
      editorAction("docs", "insert_hyperlink", "Insert a hyperlink.", { document: docProp, url: { type: "string" }, text: { type: "string" } }, ["document", "url"]),
      editorAction("docs", "insert_toc", "Insert a table of contents.", { document: docProp }, ["document"]),
      editorAction("docs", "insert_note", "Insert a footnote or endnote.", { document: docProp, kind: { type: "string", enum: ["footnote", "endnote"] }, text: { type: "string" } }, ["document", "text"]),
      editorAction("docs", "insert_image", "Insert an image (base64 PNG/JPEG) into the document.", { document: docProp, base64: { type: "string" }, width: { type: "number" }, height: { type: "number" } }, ["document", "base64"]),
      editorAction("docs", "insert_textbox", "Insert a text box into the document.", { document: docProp, text: { type: "string" } }, ["document"]),
      editorAction("docs", "page_setup", "Update page margins, size, orientation, or page color.", { document: docProp, orientation: { type: "string", enum: ["portrait", "landscape"] }, pageColor: { type: "string" }, margins: { type: "object" } }, ["document"]),
      editorAction("docs", "set_header_footer", "Set header or footer running content.", { document: docProp, kind: { type: "string", enum: ["header", "footer"] }, text: { type: "string" } }, ["document", "kind", "text"]),
      editorAction("docs", "export", "Export a document to pdf, md, odt, rtf, or htm and optionally save it to the Library.", { document: docProp, format: { type: "string", enum: ["pdf", "md", "odt", "rtf", "htm", "docx"] }, saveName: { type: "string" } }, ["document", "format"], { readOnly: true }),
      editorAction("docs", "undo", "Undo this agent's last edit in the document.", { document: docProp }, ["document"]),
      editorAction("docs", "redo", "Redo this agent's last undone edit in the document.", { document: docProp }, ["document"]),
    ],
  };

  const sheets: DomainSpec<MistyToolContext> = {
    name: "sheets",
    description: "Live collaborative Sheets (.xlsx/.ods/.csv) spreadsheet editor.",
    actions: [
      editorAction("sheets", "list", "List Sheets artifacts in this Space.", paginationProps, [], { readOnly: true }),
      editorAction("sheets", "create", "Create a new .xlsx spreadsheet in the Library.", { name: { type: "string" }, projectId: { type: "string" } }, ["name"], { signature: "(name)" }),
      editorAction(
        "sheets",
        "read",
        "Read worksheet tabs, cells, formulas, evaluated values, charts, tables, and comments (paginated).",
        { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, ...paginationProps },
        ["sheet"],
        { readOnly: true, signature: "(sheet, tab?, range?)" },
      ),
      editorAction("sheets", "find", "Search for text or values across cells.", { sheet: docProp, query: { type: "string" }, tab: { type: "string" } }, ["sheet", "query"], { readOnly: true }),
      editorAction("sheets", "set_cells", "Batch-write values or formulas to cells live (e.g. { A1: 'Total', B1: '=SUM(B2:B10)' }).", { sheet: docProp, tab: { type: "string" }, cells: { type: "object" } }, ["sheet", "cells"], { signature: "(sheet, cells)" }),
      editorAction("sheets", "clear_range", "Clear values/formats in a cell range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" } }, ["sheet", "range"]),
      editorAction("sheets", "copy_range", "Copy a range to a destination cell/range.", { sheet: docProp, tab: { type: "string" }, from: { type: "string" }, to: { type: "string" } }, ["sheet", "from", "to"]),
      editorAction("sheets", "replace", "Find and replace text across a sheet.", { sheet: docProp, tab: { type: "string" }, find: { type: "string" }, replace: { type: "string" } }, ["sheet", "find", "replace"]),
      editorAction("sheets", "insert_rows", "Insert rows into a sheet.", { sheet: docProp, tab: { type: "string" }, at: { type: "number" }, count: { type: "number" } }, ["sheet", "at"]),
      editorAction("sheets", "delete_rows", "Delete rows from a sheet.", { sheet: docProp, tab: { type: "string" }, at: { type: "number" }, count: { type: "number" } }, ["sheet", "at"], { safety: "destructive" }),
      editorAction("sheets", "insert_cols", "Insert columns into a sheet.", { sheet: docProp, tab: { type: "string" }, at: { type: "number" }, count: { type: "number" } }, ["sheet", "at"]),
      editorAction("sheets", "delete_cols", "Delete columns from a sheet.", { sheet: docProp, tab: { type: "string" }, at: { type: "number" }, count: { type: "number" } }, ["sheet", "at"], { safety: "destructive" }),
      editorAction("sheets", "sheet_add", "Add a new worksheet tab.", { sheet: docProp, title: { type: "string" } }, ["sheet", "title"]),
      editorAction("sheets", "sheet_rename", "Rename a worksheet tab.", { sheet: docProp, tab: { type: "string" }, title: { type: "string" } }, ["sheet", "tab", "title"]),
      editorAction("sheets", "sheet_delete", "Delete a worksheet tab.", { sheet: docProp, tab: { type: "string" } }, ["sheet", "tab"], { safety: "destructive" }),
      editorAction("sheets", "sheet_duplicate", "Duplicate a worksheet tab.", { sheet: docProp, tab: { type: "string" }, title: { type: "string" } }, ["sheet", "tab"]),
      editorAction("sheets", "sheet_move", "Move a worksheet tab to a new index.", { sheet: docProp, tab: { type: "string" }, toIndex: { type: "number" } }, ["sheet", "tab", "toIndex"]),
      editorAction("sheets", "format", "Apply cell formatting, borders, alignment, or number format to a range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, style: { type: "object" } }, ["sheet", "range", "style"]),
      editorAction("sheets", "merge", "Merge or unmerge a cell range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, unmerge: { type: "boolean" } }, ["sheet", "range"]),
      editorAction("sheets", "freeze", "Freeze top rows and/or left columns.", { sheet: docProp, tab: { type: "string" }, rows: { type: "number" }, cols: { type: "number" } }, ["sheet"]),
      editorAction("sheets", "resize", "Resize row height, column width, or auto-fit.", { sheet: docProp, tab: { type: "string" }, row: { type: "number" }, col: { type: "number" }, size: { type: "number" }, autoFit: { type: "boolean" } }, ["sheet"]),
      editorAction("sheets", "sort", "Sort a range by column index.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, col: { type: "number" }, ascending: { type: "boolean" }, hasHeader: { type: "boolean" } }, ["sheet", "range"]),
      editorAction("sheets", "filter", "Toggle auto-filter or clear filters on a range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, clear: { type: "boolean" } }, ["sheet"]),
      editorAction("sheets", "remove_duplicates", "Remove duplicate rows in a range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" } }, ["sheet", "range"]),
      editorAction("sheets", "table_create", "Create a formatted Excel table over a range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, name: { type: "string" } }, ["sheet", "range"]),
      editorAction("sheets", "table_delete", "Delete a table by id or name.", { sheet: docProp, tab: { type: "string" }, tableId: { type: "number" } }, ["sheet", "tableId"], { safety: "destructive" }),
      editorAction("sheets", "chart_create", "Create a chart (column, bar, line, area, pie, doughnut, scatter) from a range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, kind: { type: "string" }, title: { type: "string" } }, ["sheet", "range", "kind"]),
      editorAction("sheets", "chart_update", "Update a chart's title, kind, or series.", { sheet: docProp, tab: { type: "string" }, chartId: { type: "number" }, title: { type: "string" }, kind: { type: "string" } }, ["sheet", "chartId"]),
      editorAction("sheets", "chart_delete", "Delete a chart.", { sheet: docProp, tab: { type: "string" }, chartId: { type: "number" } }, ["sheet", "chartId"], { safety: "destructive" }),
      editorAction("sheets", "conditional_format", "Add or clear conditional formatting rules on a range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, rule: { type: "object" }, clear: { type: "boolean" } }, ["sheet", "range"]),
      editorAction("sheets", "data_validation", "Set or clear data validation on a range.", { sheet: docProp, tab: { type: "string" }, range: { type: "string" }, validation: { type: "object" }, clear: { type: "boolean" } }, ["sheet", "range"]),
      editorAction("sheets", "named_range", "Define or delete a named range.", { sheet: docProp, name: { type: "string" }, formula: { type: "string" }, remove: { type: "boolean" } }, ["sheet", "name"]),
      editorAction("sheets", "comment_set", "Add, reply to, resolve, or delete a cell comment.", { sheet: docProp, tab: { type: "string" }, cell: { type: "string" }, text: { type: "string" }, op: { type: "string", enum: ["set", "reply", "resolve", "delete"] } }, ["sheet", "cell"]),
      editorAction("sheets", "recalculate", "Force full formula recalculation.", { sheet: docProp }, ["sheet"]),
      editorAction("sheets", "export", "Export spreadsheet to xlsx, csv, tsv, ods, or pdf.", { sheet: docProp, format: { type: "string", enum: ["xlsx", "csv", "tsv", "ods", "pdf"] }, saveName: { type: "string" } }, ["sheet", "format"], { readOnly: true }),
      editorAction("sheets", "undo", "Undo this agent's last edit in the spreadsheet.", { sheet: docProp }, ["sheet"]),
      editorAction("sheets", "redo", "Redo this agent's last undone edit in the spreadsheet.", { sheet: docProp }, ["sheet"]),
    ],
  };

  const slides: DomainSpec<MistyToolContext> = {
    name: "slides",
    description: "Live collaborative Slides (.pptx) presentation editor.",
    actions: [
      editorAction("slides", "list", "List Slides artifacts in this Space.", paginationProps, [], { readOnly: true }),
      editorAction("slides", "create", "Create a new .pptx presentation in the Library.", { name: { type: "string" }, projectId: { type: "string" } }, ["name"], { signature: "(name)" }),
      editorAction("slides", "read", "Read deck outline, slides, shapes, tables, charts, speaker notes, and comments.", { deck: docProp, slide: { type: "number" } }, ["deck"], { readOnly: true, signature: "(deck, slide?)" }),
      editorAction("slides", "find_text", "Find text across all slides in a deck.", { deck: docProp, query: { type: "string" } }, ["deck", "query"], { readOnly: true }),
      editorAction("slides", "slide_add", "Add a new slide to the deck.", { deck: docProp, layout: { type: "number" }, title: { type: "string" } }, ["deck"], { signature: "(deck, title?)" }),
      editorAction("slides", "slide_duplicate", "Duplicate a slide by index.", { deck: docProp, slide: { type: "number" } }, ["deck", "slide"]),
      editorAction("slides", "slide_move", "Move a slide to a new index.", { deck: docProp, slide: { type: "number" }, to: { type: "number" } }, ["deck", "slide", "to"]),
      editorAction("slides", "slide_delete", "Delete a slide by index.", { deck: docProp, slide: { type: "number" } }, ["deck", "slide"], { safety: "destructive" }),
      editorAction("slides", "slide_layout", "Change a slide's layout ordinal.", { deck: docProp, slide: { type: "number" }, layout: { type: "number" } }, ["deck", "slide", "layout"]),
      editorAction("slides", "slide_background", "Set a slide's solid or gradient background.", { deck: docProp, slide: { type: "number" }, color: { type: "string" } }, ["deck", "slide", "color"]),
      editorAction("slides", "apply_theme", "Apply a built-in theme by index.", { deck: docProp, theme: { type: "number" } }, ["deck", "theme"]),
      editorAction("slides", "shape_add", "Add a shape or text box to a slide.", { deck: docProp, slide: { type: "number" }, kind: { type: "string" }, text: { type: "string" }, x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } }, ["deck", "slide"], { signature: "(deck, slide, kind?, text?)" }),
      editorAction(
        "slides",
        "shape_update",
        "Declaratively update a shape's position/size, fill, outline, style, link, or alt text.",
        { deck: docProp, slide: { type: "number" }, shapeId: { type: "string" }, x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" }, rotation: { type: "number" }, fill: { type: "string" }, outline: { type: "string" }, link: { type: "string" }, altText: { type: "string" } },
        ["deck", "slide", "shapeId"],
      ),
      editorAction("slides", "shape_delete", "Delete one or more shapes from a slide.", { deck: docProp, slide: { type: "number" }, shapeIds: { type: "array" } }, ["deck", "slide", "shapeIds"], { safety: "destructive" }),
      editorAction("slides", "shape_arrange", "Group, ungroup, reorder z-index, or flip shapes.", { deck: docProp, slide: { type: "number" }, op: { type: "string", enum: ["group", "ungroup", "front", "back", "flip_h", "flip_v"] }, shapeIds: { type: "array" } }, ["deck", "slide", "op"]),
      editorAction("slides", "text_set", "Set or insert text on a slide shape.", { deck: docProp, slide: { type: "number" }, shapeId: { type: "string" }, text: { type: "string" } }, ["deck", "slide", "text"], { signature: "(deck, slide, shapeId?, text)" }),
      editorAction("slides", "text_format", "Format font family, size, color, or bold/italic on a shape.", { deck: docProp, slide: { type: "number" }, shapeId: { type: "string" }, font: { type: "string" }, size: { type: "number" }, color: { type: "string" }, bold: { type: "boolean" }, italic: { type: "boolean" } }, ["deck", "slide", "shapeId"]),
      editorAction("slides", "text_replace", "Find and replace text across the entire deck.", { deck: docProp, find: { type: "string" }, replace: { type: "string" } }, ["deck", "find", "replace"]),
      editorAction("slides", "insert_picture", "Insert a base64 PNG/JPEG picture on a slide.", { deck: docProp, slide: { type: "number" }, base64: { type: "string" }, x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } }, ["deck", "slide", "base64"]),
      editorAction("slides", "table_insert", "Insert a table on a slide.", { deck: docProp, slide: { type: "number" }, rows: { type: "number" }, cols: { type: "number" } }, ["deck", "slide", "rows", "cols"]),
      editorAction("slides", "table_edit", "Set cell text or style on a slide table.", { deck: docProp, slide: { type: "number" }, shapeId: { type: "string" }, row: { type: "number" }, col: { type: "number" }, text: { type: "string" } }, ["deck", "slide", "shapeId", "row", "col", "text"]),
      editorAction("slides", "chart_insert", "Insert a chart (column, bar, line, pie) on a slide.", { deck: docProp, slide: { type: "number" }, kind: { type: "string" }, title: { type: "string" }, categories: { type: "array" }, series: { type: "array" } }, ["deck", "slide", "kind"]),
      editorAction("slides", "set_notes", "Set speaker notes for a slide.", { deck: docProp, slide: { type: "number" }, notes: { type: "string" } }, ["deck", "slide", "notes"]),
      editorAction("slides", "set_transition", "Set slide transition effect and duration.", { deck: docProp, slide: { type: "number" }, kind: { type: "number" }, durationMs: { type: "number" }, allSlides: { type: "boolean" } }, ["deck", "slide", "kind"]),
      editorAction("slides", "comment_manage", "Add, reply to, resolve, or delete a slide comment.", { deck: docProp, slide: { type: "number" }, op: { type: "string", enum: ["add", "reply", "resolve", "delete"] }, text: { type: "string" }, commentId: { type: "string" } }, ["deck", "slide", "op"]),
      editorAction("slides", "export", "Export presentation to pptx, pdf, or png.", { deck: docProp, format: { type: "string", enum: ["pptx", "pdf", "png"] }, saveName: { type: "string" } }, ["deck", "format"], { readOnly: true }),
      editorAction("slides", "undo", "Undo this agent's last edit in the deck.", { deck: docProp }, ["deck"]),
      editorAction("slides", "redo", "Redo this agent's last undone edit in the deck.", { deck: docProp }, ["deck"]),
    ],
  };

  const canvas: DomainSpec<MistyToolContext> = {
    name: "canvas",
    description: "Live collaborative Canvas (.canvas) block pages and embedded boards.",
    actions: [
      editorAction("canvas", "list", "List Canvas artifacts in this Space.", paginationProps, [], { readOnly: true }),
      editorAction("canvas", "create", "Create a new .canvas document in the Library.", { name: { type: "string" }, projectId: { type: "string" } }, ["name"], { signature: "(name)" }),
      editorAction("canvas", "read", "Read a canvas page's Markdown content and embedded board IDs.", { canvas: docProp }, ["canvas"], { readOnly: true, signature: "(canvas)" }),
      editorAction("canvas", "write", "Append or replace Markdown content in a canvas page live.", { canvas: docProp, markdown: { type: "string" }, mode: { type: "string", enum: ["append", "replace"] } }, ["canvas", "markdown"], { signature: "(canvas, markdown, mode?)" }),
      editorAction("canvas", "board_read", "Read shapes from an embedded board.", { canvas: docProp, board: { type: "string" } }, ["canvas"], { readOnly: true }),
      editorAction("canvas", "board_add", "Add shapes to an embedded board.", { canvas: docProp, board: { type: "string" }, shapes: { type: "array" } }, ["canvas", "shapes"]),
      editorAction("canvas", "board_update", "Update shapes on an embedded board.", { canvas: docProp, board: { type: "string" }, id: { type: "string" }, patch: { type: "object" } }, ["canvas", "id", "patch"]),
      editorAction("canvas", "board_remove", "Remove shapes from an embedded board.", { canvas: docProp, board: { type: "string" }, ids: { type: "array" } }, ["canvas", "ids"], { safety: "destructive" }),
      editorAction("canvas", "undo", "Undo this agent's last edit in the canvas.", { canvas: docProp }, ["canvas"]),
      editorAction("canvas", "redo", "Redo this agent's last undone edit in the canvas.", { canvas: docProp }, ["canvas"]),
    ],
  };

  const whiteboard: DomainSpec<MistyToolContext> = {
    name: "whiteboard",
    description: "Live collaborative Whiteboard (.excalidraw) diagramming editor.",
    actions: [
      editorAction("whiteboard", "list", "List Whiteboard artifacts in this Space.", paginationProps, [], { readOnly: true }),
      editorAction("whiteboard", "create", "Create a new .excalidraw whiteboard in the Library.", { name: { type: "string" }, projectId: { type: "string" } }, ["name"], { signature: "(name)" }),
      editorAction("whiteboard", "read", "Read live elements from a whiteboard.", { board: docProp }, ["board"], { readOnly: true, signature: "(board)" }),
      editorAction("whiteboard", "add", "Add Excalidraw element skeletons live.", { board: docProp, elements: { type: "array", minItems: 1, items: { type: "object" } } }, ["board", "elements"], { signature: "(board, elements)" }),
      editorAction("whiteboard", "add_mermaid", "Convert a Mermaid diagram into editable whiteboard elements live.", { board: docProp, mermaid: { type: "string" } }, ["board", "mermaid"], { signature: "(board, mermaid)" }),
      editorAction("whiteboard", "update", "Update element properties live.", { board: docProp, id: { type: "string" }, patch: { type: "object" } }, ["board", "id", "patch"]),
      editorAction("whiteboard", "remove", "Remove elements by ID live.", { board: docProp, ids: { type: "array", items: { type: "string" } } }, ["board", "ids"], { safety: "destructive" }),
      editorAction("whiteboard", "clear", "Clear all elements on a whiteboard.", { board: docProp }, ["board"], { safety: "destructive" }),
      editorAction("whiteboard", "undo", "Undo this agent's last edit on the whiteboard.", { board: docProp }, ["board"]),
      editorAction("whiteboard", "redo", "Redo this agent's last undone edit on the whiteboard.", { board: docProp }, ["board"]),
    ],
  };

  const spaces: DomainSpec<MistyToolContext> = {
    name: "spaces",
    description: "Space chat, channels, categories, threads, members, roles, and invitations.",
    actions: [
      {
        name: "list",
        summary: "List all Spaces the user belongs to.",
        readOnly: true,
        inputSchema: { type: "object", properties: paginationProps },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).spaces.listSpaces(), input)),
      },
      {
        name: "info",
        summary: "Get details about the active Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => jsonResult(await requireClients(ctx).spaces.info()),
      },
      {
        name: "create",
        summary: "Create a new Space.",
        safety: "admin",
        inputSchema: { type: "object", properties: { name: { type: "string" }, description: { type: "string" } }, required: ["name"] },
        execute: async (input, ctx) =>
          jsonResult(await requireClients(ctx).spaces.createSpace({ name: str(input, "name"), ...(optStr(input, "description") ? { description: optStr(input, "description") } : {}) })),
      },
      {
        name: "update",
        summary: "Update the active Space's name or description.",
        safety: "admin",
        inputSchema: { type: "object", properties: { name: { type: "string" }, description: { type: "string" } } },
        execute: async (input, ctx) =>
          jsonResult(await requireClients(ctx).spaces.updateSpace({ ...(optStr(input, "name") ? { name: optStr(input, "name") } : {}), ...(typeof input.description === "string" ? { description: input.description } : {}) })),
      },
      {
        name: "delete",
        summary: "Delete the active Space (requires explicit user approval).",
        safety: "destructive",
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => {
          await requireClients(ctx).spaces.deleteSpace();
          return textResult("Deleted Space.");
        },
      },
      {
        name: "search",
        summary: "Search messages and content across the Space.",
        signature: "(query)",
        readOnly: true,
        inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).spaces.searchAll(str(input, "query"))),
      },
      {
        name: "channels",
        summary: "List channels in the Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: paginationProps },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).spaces.channels(), input)),
      },
      {
        name: "channel_create",
        summary: "Create a new channel in the Space.",
        safety: "admin",
        inputSchema: { type: "object", properties: { name: { type: "string" }, kind: { type: "string" }, categoryId: { type: "string" } }, required: ["name"] },
        execute: async (input, ctx) =>
          jsonResult(await requireClients(ctx).spaces.createChannel({ name: str(input, "name"), ...(optStr(input, "kind") ? { kind: optStr(input, "kind") } : {}), ...(optStr(input, "categoryId") ? { categoryId: optStr(input, "categoryId") } : {}) })),
      },
      {
        name: "channel_update",
        summary: "Rename or update a channel.",
        safety: "admin",
        inputSchema: { type: "object", properties: { channelId: { type: "string" }, name: { type: "string" }, topic: { type: "string" } }, required: ["channelId"] },
        execute: async (input, ctx) =>
          jsonResult(await requireClients(ctx).spaces.updateChannel(str(input, "channelId"), { ...(optStr(input, "name") ? { name: optStr(input, "name"), title: optStr(input, "name") } : {}), ...(typeof input.topic === "string" ? { topic: input.topic } : {}) })),
      },
      {
        name: "channel_delete",
        summary: "Delete a channel from the Space.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { channelId: { type: "string" } }, required: ["channelId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).spaces.deleteChannel(str(input, "channelId"));
          return textResult("Deleted channel.");
        },
      },
      {
        name: "category_manage",
        summary: "Create, rename, or delete a channel category.",
        safety: "admin",
        inputSchema: { type: "object", properties: { op: { type: "string", enum: ["create", "update", "delete"] }, categoryId: { type: "string" }, name: { type: "string" } }, required: ["op"] },
        execute: async (input, ctx) => {
          const op = str(input, "op");
          if (op === "create") return jsonResult(await requireClients(ctx).spaces.createCategory(str(input, "name")));
          if (op === "update") return jsonResult(await requireClients(ctx).spaces.updateCategory(str(input, "categoryId"), str(input, "name")));
          await requireClients(ctx).spaces.deleteCategory(str(input, "categoryId"));
          return textResult("Deleted category.");
        },
      },
      {
        name: "messages_read",
        summary: "Read recent messages from a channel.",
        signature: "(channelId, limit?)",
        readOnly: true,
        inputSchema: { type: "object", properties: { channelId: { type: "string" }, limit: { type: "number" } }, required: ["channelId"] },
        execute: async (input, ctx) =>
          jsonResult(await requireClients(ctx).spaces.readMessages(str(input, "channelId"), typeof input.limit === "number" ? input.limit : 50)),
      },
      {
        name: "messages_search",
        summary: "Search messages within the Space.",
        signature: "(query)",
        readOnly: true,
        inputSchema: { type: "object", properties: { query: { type: "string" }, ...paginationProps }, required: ["query"] },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).spaces.searchMessages(str(input, "query")), input)),
      },
      {
        name: "message_send",
        summary: "Prepare a private message draft. A person must review and send it in Team.",
        signature: "(channelId, body)",
        safety: "admin",
        inputSchema: { type: "object", properties: { channelId: { type: "string" }, body: { type: "string" } }, required: ["channelId", "body"] },
        execute: async (input, ctx) => {
          const channelId = str(input, "channelId");
          const body = typeof input.body === "string" ? input.body : "";
          if (!ctx.draftMessage) return textResult("Open this Space in Misty to review a draft. No message was sent.", true);
          if (!channelId || !body.trim() || body.length > 3000) {
            return textResult("Provide a channel and a nonempty message up to 3000 characters.", true);
          }
          await ctx.draftMessage(channelId, body);
          return jsonResult({ status: "draft", sent: false, reviewRequired: true });
        },
      },
      {
        name: "message_edit",
        summary: "Edit an existing message in a channel.",
        safety: "admin",
        inputSchema: { type: "object", properties: { channelId: { type: "string" }, messageId: { type: "string" }, body: { type: "string" } }, required: ["channelId", "messageId", "body"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).spaces.editMessage(str(input, "channelId"), str(input, "messageId"), str(input, "body"))),
      },
      {
        name: "message_delete",
        summary: "Delete a message from a channel.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { channelId: { type: "string" }, messageId: { type: "string" } }, required: ["channelId", "messageId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).spaces.deleteMessage(str(input, "channelId"), str(input, "messageId"));
          return textResult("Deleted message.");
        },
      },
      {
        name: "message_react",
        summary: "Add or remove an emoji reaction on a message.",
        inputSchema: { type: "object", properties: { channelId: { type: "string" }, messageId: { type: "string" }, emoji: { type: "string" }, remove: { type: "boolean" } }, required: ["channelId", "messageId", "emoji"] },
        execute: async (input, ctx) => {
          if (input.remove === true) {
            await requireClients(ctx).spaces.unreactMessage(str(input, "channelId"), str(input, "messageId"), str(input, "emoji"));
            return textResult("Removed reaction.");
          }
          return jsonResult(await requireClients(ctx).spaces.reactMessage(str(input, "channelId"), str(input, "messageId"), str(input, "emoji")));
        },
      },
      {
        name: "message_pin",
        summary: "Pin or unpin a message in a channel.",
        inputSchema: { type: "object", properties: { channelId: { type: "string" }, messageId: { type: "string" }, unpin: { type: "boolean" } }, required: ["channelId", "messageId"] },
        execute: async (input, ctx) => {
          if (input.unpin === true) {
            await requireClients(ctx).spaces.unpinMessage(str(input, "channelId"), str(input, "messageId"));
            return textResult("Unpinned message.");
          }
          return jsonResult(await requireClients(ctx).spaces.pinMessage(str(input, "channelId"), str(input, "messageId")));
        },
      },
      {
        name: "mark_read",
        summary: "Mark a channel as read up to a sequence number.",
        inputSchema: { type: "object", properties: { channelId: { type: "string" }, seq: { type: "number" } }, required: ["channelId"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).spaces.markRead(str(input, "channelId"), typeof input.seq === "number" ? input.seq : undefined)),
      },
      {
        name: "threads_list",
        summary: "List active threads in the Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: paginationProps },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).spaces.listThreads(), input)),
      },
      {
        name: "members",
        summary: "List members of the Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: paginationProps },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).spaces.members(), input)),
      },
      {
        name: "member_roles_set",
        summary: "Assign roles to a Space member.",
        safety: "admin",
        inputSchema: { type: "object", properties: { userId: { type: "string" }, roleIds: { type: "array" } }, required: ["userId", "roleIds"] },
        execute: async (input, ctx) =>
          jsonResult(await requireClients(ctx).spaces.setMemberRoles(str(input, "userId"), (input.roleIds as string[]) ?? [])),
      },
      {
        name: "member_remove",
        summary: "Remove a member from the Space.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { userId: { type: "string" } }, required: ["userId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).spaces.removeMember(str(input, "userId"));
          return textResult("Removed member.");
        },
      },
      {
        name: "roles_list",
        summary: "List roles and permissions in the Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => jsonResult(await requireClients(ctx).spaces.listRoles()),
      },
      {
        name: "role_manage",
        summary: "Create, update, or delete a Space role.",
        safety: "admin",
        inputSchema: {
          type: "object",
          properties: { op: { type: "string", enum: ["create", "update", "delete"] }, roleId: { type: "string" }, name: { type: "string" }, color: { type: "string" }, permissions: { type: "array" } },
          required: ["op"],
        },
        execute: async (input, ctx) => {
          const op = str(input, "op");
          const payload = {
            ...(optStr(input, "name") ? { name: optStr(input, "name")! } : {}),
            ...(optStr(input, "color") ? { color: optStr(input, "color") } : {}),
            ...(Array.isArray(input.permissions) ? { permissions: input.permissions as string[] } : {}),
          };
          if (op === "create") return jsonResult(await requireClients(ctx).spaces.createRole({ name: str(input, "name"), ...payload }));
          if (op === "update") return jsonResult(await requireClients(ctx).spaces.updateRole(str(input, "roleId"), payload));
          await requireClients(ctx).spaces.deleteRole(str(input, "roleId"));
          return textResult("Deleted role.");
        },
      },
      {
        name: "invitations_list",
        summary: "List pending Space invitations and join requests.",
        readOnly: true,
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => {
          const [invitations, joinRequests] = await Promise.all([
            requireClients(ctx).spaces.listInvitations(),
            requireClients(ctx).spaces.listJoinRequests().catch(() => []),
          ]);
          return jsonResult({ invitations, joinRequests });
        },
      },
      {
        name: "invite_create",
        summary: "Create an invitation to the Space.",
        safety: "admin",
        inputSchema: { type: "object", properties: { email: { type: "string" }, roleId: { type: "string" } } },
        execute: async (input, ctx) =>
          jsonResult(await requireClients(ctx).spaces.createInvitation({ ...(optStr(input, "email") ? { email: optStr(input, "email") } : {}), ...(optStr(input, "roleId") ? { roleId: optStr(input, "roleId") } : {}) })),
      },
      {
        name: "invite_revoke",
        summary: "Revoke a pending Space invitation.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { inviteId: { type: "string" } }, required: ["inviteId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).spaces.revokeInvitation(str(input, "inviteId"));
          return textResult("Revoked invitation.");
        },
      },
      {
        name: "join_request_decide",
        summary: "Approve or deny a Space join request.",
        safety: "admin",
        inputSchema: { type: "object", properties: { userId: { type: "string" }, approve: { type: "boolean" } }, required: ["userId", "approve"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).spaces.decideJoinRequest(str(input, "userId"), input.approve === true)),
      },
    ],
  };

  const library: DomainSpec<MistyToolContext> = {
    name: "library",
    description: "Space Library files and artifacts: browse, read, save local outputs, manage versions, and visibility.",
    actions: [
      {
        name: "list",
        summary: "List files/artifacts in the Space Library (optionally filtered by projectId or query).",
        signature: "(projectId?, query?)",
        readOnly: true,
        inputSchema: { type: "object", properties: { projectId: { type: "string" }, query: { type: "string" }, ...paginationProps } },
        execute: async (input, ctx) => {
          const all = await requireClients(ctx).artifacts.list(optStr(input, "projectId") ? { projectId: optStr(input, "projectId") } : undefined);
          const q = optStr(input, "query")?.toLowerCase();
          const filtered = q ? all.filter((a) => a.name.toLowerCase().includes(q)) : all;
          return jsonResult(paginate(filtered, input));
        },
      },
      {
        name: "get",
        summary: "Get metadata for one Library artifact.",
        signature: "(artifactId)",
        readOnly: true,
        inputSchema: { type: "object", properties: { artifactId: { type: "string" } }, required: ["artifactId"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).artifacts.get(str(input, "artifactId"))),
      },
      {
        name: "read",
        summary: "Read text content (or metadata + base64 preview) of a Library artifact.",
        signature: "(artifactId, version?)",
        readOnly: true,
        inputSchema: { type: "object", properties: { artifactId: { type: "string" }, version: { type: "number" }, maxBytes: { type: "number" } }, required: ["artifactId"] },
        execute: async (input, ctx) => {
          const clients = requireClients(ctx);
          const id = str(input, "artifactId");
          const [meta, bytes] = await Promise.all([
            clients.artifacts.get(id),
            clients.artifacts.content(id, typeof input.version === "number" ? input.version : undefined),
          ]);
          const maxBytes = typeof input.maxBytes === "number" ? Math.min(512_000, Math.max(1024, input.maxBytes)) : 128_000;
          const truncated = bytes.byteLength > maxBytes;
          const slice = truncated ? bytes.subarray(0, maxBytes) : bytes;
          const isText = /^(text\/|application\/(json|xml|javascript|typescript|yaml|x-yaml|csv))/.test(meta.mime || "") || /\.(md|txt|json|csv|tsv|html|css|js|ts|yml|yaml|xml|svg)$/i.test(meta.name);
          if (isText) {
            return jsonResult({ artifact: meta, text: new TextDecoder().decode(slice), truncated, totalBytes: bytes.byteLength });
          }
          return jsonResult({ artifact: meta, binary: true, totalBytes: bytes.byteLength, note: "Binary artifact; use the matching editor domain (docs/sheets/slides/canvas/whiteboard) or export." });
        },
      },
      {
        name: "save",
        summary: "Save any local file or inline content into the Space Library (new item or new version).",
        signature: "(name, path|content|base64)",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "Target filename in the Library (e.g. report.pdf, chart.png)." },
            path: { type: "string", description: "Optional local file path inside the run's working folder." },
            content: { type: "string", description: "Optional UTF-8 text content." },
            base64: { type: "string", description: "Optional base64-encoded binary content." },
            mime: { type: "string" },
            artifactId: { type: "string", description: "Optional existing artifact ID to save a new version onto." },
            projectId: { type: "string", description: "Optional Project ID to link the saved item to." },
          },
          required: ["name"],
        },
        execute: async (input, ctx) => {
          const clients = requireClients(ctx);
          let bytes: Uint8Array;
          if (typeof input.path === "string" && input.path.trim()) {
            if (!ctx.readLocalFile) {
              return textResult("Local file upload is not enabled in this context; pass content or base64 instead.", true);
            }
            bytes = await ctx.readLocalFile(input.path.trim());
          } else if (typeof input.base64 === "string") {
            const binary = atob(input.base64);
            bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          } else if (typeof input.content === "string") {
            bytes = new TextEncoder().encode(input.content);
          } else {
            return textResult("Provide one of path, content, or base64 to save a file to the Library.", true);
          }
          const mime = optStr(input, "mime");
          const existingId = optStr(input, "artifactId");
          const saved = existingId
            ? await clients.artifacts.saveVersion(existingId, bytes, { ...(mime ? { mime } : {}) })
            : await clients.artifacts.create({
                name: str(input, "name"),
                bytes,
                ...(mime ? { mime } : {}),
                ...(optStr(input, "projectId") ? { projectId: optStr(input, "projectId") } : {}),
              });
          return jsonResult(saved);
        },
      },
      {
        name: "rename",
        summary: "Rename an artifact in the Library.",
        signature: "(artifactId, name)",
        inputSchema: { type: "object", properties: { artifactId: { type: "string" }, name: { type: "string" } }, required: ["artifactId", "name"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).artifacts.rename(str(input, "artifactId"), str(input, "name"))),
      },
      {
        name: "delete",
        summary: "Delete an artifact from the Library.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { artifactId: { type: "string" } }, required: ["artifactId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).artifacts.remove(str(input, "artifactId"));
          return textResult("Deleted artifact.");
        },
      },
      {
        name: "versions_list",
        summary: "List saved versions of a Library artifact.",
        readOnly: true,
        inputSchema: { type: "object", properties: { artifactId: { type: "string" } }, required: ["artifactId"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).artifacts.listVersions(str(input, "artifactId"))),
      },
      {
        name: "version_restore",
        summary: "Restore a previous version of a Library artifact.",
        inputSchema: { type: "object", properties: { artifactId: { type: "string" }, version: { type: "number" } }, required: ["artifactId", "version"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).artifacts.restoreVersion(str(input, "artifactId"), Number(input.version))),
      },
      {
        name: "version_delete",
        summary: "Delete a specific saved version of an artifact.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { artifactId: { type: "string" }, version: { type: "number" } }, required: ["artifactId", "version"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).artifacts.deleteVersion(str(input, "artifactId"), Number(input.version));
          return textResult("Deleted version.");
        },
      },
      {
        name: "set_visibility",
        summary: "Change visibility of a Library artifact.",
        safety: "admin",
        inputSchema: { type: "object", properties: { artifactId: { type: "string" }, visibility: { type: "string" } }, required: ["artifactId", "visibility"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).artifacts.setVisibility(str(input, "artifactId"), str(input, "visibility"))),
      },
      {
        name: "usage",
        summary: "Get Space Library storage usage.",
        readOnly: true,
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => jsonResult(await requireClients(ctx).artifacts.usage()),
      },
    ],
  };

  const projects: DomainSpec<MistyToolContext> = {
    name: "projects",
    description: "Projects tracker for tasks, comments, labels, relations, links, members, and progress.",
    actions: [
      {
        name: "list",
        summary: "List all Projects in this Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: paginationProps },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).projects.list(), input)),
      },
      {
        name: "get",
        summary: "Get details for one Project.",
        signature: "(projectId)",
        readOnly: true,
        inputSchema: { type: "object", properties: { projectId: { type: "string" } }, required: ["projectId"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.get(str(input, "projectId"))),
      },
      {
        name: "create",
        summary: "Create a new Project in this Space.",
        signature: "(name)",
        inputSchema: { type: "object", properties: { name: { type: "string" }, description: { type: "string" } }, required: ["name"] },
        execute: async (input, ctx) =>
          jsonResult(await requireClients(ctx).projects.create({ name: str(input, "name"), ...(typeof input.description === "string" ? { description: input.description } : {}) })),
      },
      {
        name: "update",
        summary: "Update a Project's name, description, or status.",
        inputSchema: { type: "object", properties: { projectId: { type: "string" }, name: { type: "string" }, description: { type: "string" }, status: { type: "string" } }, required: ["projectId"] },
        execute: async (input, ctx) =>
          jsonResult(
            await requireClients(ctx).projects.update(str(input, "projectId"), {
              ...(typeof input.name === "string" ? { name: input.name } : {}),
              ...(typeof input.description === "string" ? { description: input.description } : {}),
              ...(typeof input.status === "string" ? { status: input.status } : {}),
            }),
          ),
      },
      {
        name: "delete",
        summary: "Delete a Project.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { projectId: { type: "string" } }, required: ["projectId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).projects.remove(str(input, "projectId"));
          return textResult("Deleted project.");
        },
      },
      {
        name: "members_list",
        summary: "List members of a Project.",
        readOnly: true,
        inputSchema: { type: "object", properties: { projectId: { type: "string" } }, required: ["projectId"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.listMembers(str(input, "projectId"))),
      },
      {
        name: "member_manage",
        summary: "Add, update role, or remove a Project member.",
        safety: "admin",
        inputSchema: { type: "object", properties: { projectId: { type: "string" }, userId: { type: "string" }, op: { type: "string", enum: ["add", "update", "remove"] }, role: { type: "string" } }, required: ["projectId", "userId", "op"] },
        execute: async (input, ctx) => {
          const op = str(input, "op");
          if (op === "add") return jsonResult(await requireClients(ctx).projects.addMember(str(input, "projectId"), str(input, "userId"), optStr(input, "role")));
          if (op === "update") return jsonResult(await requireClients(ctx).projects.updateMember(str(input, "projectId"), str(input, "userId"), str(input, "role")));
          await requireClients(ctx).projects.removeMember(str(input, "projectId"), str(input, "userId"));
          return textResult("Removed project member.");
        },
      },
      {
        name: "setup_update",
        summary: "Update a Project's columns or custom fields setup.",
        safety: "admin",
        inputSchema: { type: "object", properties: { projectId: { type: "string" }, setup: { type: "object" } }, required: ["projectId", "setup"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.updateSetup(str(input, "projectId"), (input.setup as Record<string, unknown>) ?? {})),
      },
      {
        name: "task_list",
        summary: "List tasks in the Space or within a specific Project.",
        signature: "(projectId?)",
        readOnly: true,
        inputSchema: { type: "object", properties: { projectId: { type: "string" }, ...paginationProps } },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).projects.listTasks(optStr(input, "projectId")), input)),
      },
      {
        name: "task_search",
        summary: "Search tasks by text query.",
        signature: "(query)",
        readOnly: true,
        inputSchema: { type: "object", properties: { query: { type: "string" }, ...paginationProps }, required: ["query"] },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).projects.searchTasks(str(input, "query")), input)),
      },
      {
        name: "task_get",
        summary: "Read one task in full (description, subtasks, comments, links, relations).",
        signature: "(taskId)",
        readOnly: true,
        inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.getTask(str(input, "taskId"))),
      },
      {
        name: "task_create",
        summary: "Create a task in a Project.",
        signature: "(title, projectId?)",
        inputSchema: {
          type: "object",
          properties: { title: { type: "string" }, description: { type: "string" }, projectId: { type: "string" }, status: { type: "string" }, priority: { type: "string" }, assigneeId: { type: "string" }, dueDate: { type: "string" } },
          required: ["title"],
        },
        execute: async (input, ctx) =>
          jsonResult(
            await requireClients(ctx).projects.createTask({
              title: str(input, "title"),
              ...(typeof input.description === "string" ? { description: input.description } : {}),
              ...(optStr(input, "projectId") ? { projectId: optStr(input, "projectId") } : {}),
              ...(optStr(input, "status") ? { status: optStr(input, "status") } : {}),
              ...(optStr(input, "priority") ? { priority: optStr(input, "priority") } : {}),
              ...(optStr(input, "assigneeId") ? { assigneeId: optStr(input, "assigneeId") } : {}),
              ...(optStr(input, "dueDate") ? { dueDate: optStr(input, "dueDate") } : {}),
            }),
          ),
      },
      {
        name: "task_update",
        summary: "Update a task's title, description, status, priority, assignee, or due date.",
        signature: "(taskId, ...)",
        inputSchema: {
          type: "object",
          properties: { taskId: { type: "string" }, title: { type: "string" }, description: { type: "string" }, status: { type: "string" }, priority: { type: "string" }, assigneeId: { type: ["string", "null"] }, dueDate: { type: ["string", "null"] } },
          required: ["taskId"],
        },
        execute: async (input, ctx) =>
          jsonResult(
            await requireClients(ctx).projects.updateTask(str(input, "taskId"), {
              ...(typeof input.title === "string" ? { title: input.title } : {}),
              ...(typeof input.description === "string" ? { description: input.description } : {}),
              ...(typeof input.status === "string" ? { status: input.status } : {}),
              ...(typeof input.priority === "string" ? { priority: input.priority } : {}),
              ...(input.assigneeId === null || typeof input.assigneeId === "string" ? { assigneeId: input.assigneeId as string | null } : {}),
              ...(input.dueDate === null || typeof input.dueDate === "string" ? { dueDate: input.dueDate as string | null } : {}),
            }),
          ),
      },
      {
        name: "task_delete",
        summary: "Delete a task.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).projects.deleteTask(str(input, "taskId"));
          return textResult("Deleted task.");
        },
      },
      {
        name: "task_move",
        summary: "Move a task (and its subtasks) to another Project.",
        inputSchema: { type: "object", properties: { taskId: { type: "string" }, projectId: { type: "string" } }, required: ["taskId", "projectId"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.moveTask(str(input, "taskId"), str(input, "projectId"))),
      },
      {
        name: "task_duplicate",
        summary: "Duplicate a task in the same Project.",
        inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.duplicateTask(str(input, "taskId"))),
      },
      {
        name: "task_feed",
        summary: "Read recent task activity feed in the Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: paginationProps },
        execute: async (input, ctx) => jsonResult(paginate(await requireClients(ctx).projects.taskFeed(), input)),
      },
      {
        name: "task_comment_add",
        summary: "Add a comment to a task.",
        signature: "(taskId, body)",
        inputSchema: { type: "object", properties: { taskId: { type: "string" }, body: { type: "string" } }, required: ["taskId", "body"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.addComment(str(input, "taskId"), str(input, "body"))),
      },
      {
        name: "task_comment_update",
        summary: "Edit a task comment.",
        inputSchema: { type: "object", properties: { commentId: { type: "string" }, body: { type: "string" } }, required: ["commentId", "body"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.updateComment(str(input, "commentId"), str(input, "body"))),
      },
      {
        name: "task_comment_delete",
        summary: "Delete a task comment.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { commentId: { type: "string" } }, required: ["commentId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).projects.deleteComment(str(input, "commentId"));
          return textResult("Deleted comment.");
        },
      },
      {
        name: "labels_list",
        summary: "List all task labels in the Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => jsonResult(await requireClients(ctx).projects.listLabels()),
      },
      {
        name: "label_manage",
        summary: "Create, update, or delete a task label.",
        inputSchema: { type: "object", properties: { op: { type: "string", enum: ["create", "update", "delete"] }, labelId: { type: "string" }, name: { type: "string" }, color: { type: "string" } }, required: ["op"] },
        execute: async (input, ctx) => {
          const op = str(input, "op");
          if (op === "create") return jsonResult(await requireClients(ctx).projects.createLabel({ name: str(input, "name"), ...(optStr(input, "color") ? { color: optStr(input, "color") } : {}) }));
          if (op === "update") return jsonResult(await requireClients(ctx).projects.updateLabel(str(input, "labelId"), { ...(optStr(input, "name") ? { name: optStr(input, "name") } : {}), ...(optStr(input, "color") ? { color: optStr(input, "color") } : {}) }));
          await requireClients(ctx).projects.deleteLabel(str(input, "labelId"));
          return textResult("Deleted label.");
        },
      },
      {
        name: "task_link_add",
        summary: "Attach an external URL link to a task.",
        inputSchema: { type: "object", properties: { taskId: { type: "string" }, url: { type: "string" }, title: { type: "string" } }, required: ["taskId", "url"] },
        execute: async (input, ctx) => jsonResult(await requireClients(ctx).projects.addLink(str(input, "taskId"), { url: str(input, "url"), ...(optStr(input, "title") ? { title: optStr(input, "title") } : {}) })),
      },
      {
        name: "task_link_delete",
        summary: "Remove a link from a task.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { taskId: { type: "string" }, linkId: { type: "string" } }, required: ["taskId", "linkId"] },
        execute: async (input, ctx) => {
          await requireClients(ctx).projects.deleteLink(str(input, "taskId"), str(input, "linkId"));
          return textResult("Removed task link.");
        },
      },
      {
        name: "task_relate",
        summary: "Add or remove a relation (blocks, blocked_by, related) between two tasks.",
        inputSchema: { type: "object", properties: { taskId: { type: "string" }, targetTaskId: { type: "string" }, kind: { type: "string" }, relationId: { type: "string" }, remove: { type: "boolean" } }, required: ["taskId"] },
        execute: async (input, ctx) => {
          if (input.remove === true) {
            await requireClients(ctx).projects.deleteRelation(str(input, "taskId"), str(input, "relationId"));
            return textResult("Removed relation.");
          }
          return jsonResult(await requireClients(ctx).projects.addRelation(str(input, "taskId"), { targetTaskId: str(input, "targetTaskId"), kind: str(input, "kind") || "related" }));
        },
      },
    ],
  };

  const agents: DomainSpec<MistyToolContext> = {
    name: "agents",
    description: "Manage Space agents, inspect agent activity, delegate background tasks, and message other agents.",
    actions: [
      {
        name: "list",
        summary: "List agents configured in this Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => {
          const client = requireClients(ctx).agents;
          if (!client) return textResult("Agents API client is not configured.", true);
          return jsonResult(await client.list());
        },
      },
      {
        name: "save",
        summary: "Create or update an agent definition in this Space.",
        safety: "admin",
        inputSchema: {
          type: "object",
          properties: {
            agentId: { type: "string" },
            name: { type: "string" },
            role: { type: "string" },
            description: { type: "string" },
            instructions: { type: "string" },
            engine_id: { type: "string" },
            engine_model: { type: "string" },
            visibility: { type: "string" },
          },
          required: ["agentId", "name"],
        },
        execute: async (input, ctx) => {
          const client = requireClients(ctx).agents;
          if (!client) return textResult("Agents API client is not configured.", true);
          const { agentId, ...rest } = input;
          delete rest.action;
          return jsonResult(await client.save(String(agentId), rest));
        },
      },
      {
        name: "delete",
        summary: "Delete an agent from this Space.",
        safety: "destructive",
        inputSchema: { type: "object", properties: { agentId: { type: "string" } }, required: ["agentId"] },
        execute: async (input, ctx) => {
          const client = requireClients(ctx).agents;
          if (!client) return textResult("Agents API client is not configured.", true);
          await client.remove(str(input, "agentId"));
          return textResult("Deleted agent.");
        },
      },
      {
        name: "set_wake",
        summary: "Enable or disable wake-on-mention for an agent.",
        safety: "admin",
        inputSchema: { type: "object", properties: { agentId: { type: "string" }, allowWake: { type: "boolean" } }, required: ["agentId", "allowWake"] },
        execute: async (input, ctx) => {
          const client = requireClients(ctx).agents;
          if (!client) return textResult("Agents API client is not configured.", true);
          return jsonResult(await client.setWake(str(input, "agentId"), input.allowWake === true));
        },
      },
      {
        name: "activity",
        summary: "Inspect recent agent activity in this Space.",
        readOnly: true,
        inputSchema: { type: "object", properties: paginationProps },
        execute: async (input, ctx) => {
          const client = requireClients(ctx).agents;
          if (!client) return textResult("Agents API client is not configured.", true);
          return jsonResult(paginate(await client.activity(), input));
        },
      },
      {
        name: "channel_create",
        summary: "Create a new synced multiplayer agent channel with its own dedicated agent.",
        signature: "(name, purpose, engine?, categoryId?)",
        safety: "write",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "Channel name (e.g. 'research', 'slides-q3')." },
            purpose: { type: "string", description: "Clear purpose and instructions for this agent channel." },
            engine: { type: "string", enum: ["claude", "codex", "agy", "grok"], description: "Optional engine id (defaults to claude)." },
            categoryId: { type: "string", description: "Optional channel category id." },
          },
          required: ["name", "purpose"],
        },
        execute: async (input, ctx) => {
          const clients = requireClients(ctx);
          if (!clients.agents || !clients.spaces) {
            return textResult("Spaces or Agents API client is not configured.", true);
          }
          const name = str(input, "name");
          const purpose = str(input, "purpose");
          const engine = optStr(input, "engine") ?? "claude";
          const slug = name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 48) || "agent";
          const suffix = Math.random().toString(36).slice(2, 8);
          const agentId = `${slug}-${suffix}`;
          const agent = await clients.agents.save(agentId, {
            name,
            role: purpose.slice(0, 140),
            description: purpose.slice(0, 500),
            instructions: purpose,
            engine_id: engine,
            origin: "orchestrator",
          });
          const channel = await clients.spaces.createChannel({
            name,
            kind: "agent",
            agentId,
            categoryId: optStr(input, "categoryId"),
          });
          return jsonResult({ channel, agent, agentId, engine });
        },
      },
      {
        name: "channel_archive",
        summary: "Archive or unarchive an agent channel without deleting its history.",
        signature: "(channelId, archived?)",
        safety: "write",
        inputSchema: {
          type: "object",
          properties: {
            channelId: { type: "string" },
            archived: { type: "boolean", description: "Defaults to true. Set false to restore." },
          },
          required: ["channelId"],
        },
        execute: async (input, ctx) => {
          const client = requireClients(ctx).spaces;
          if (!client) return textResult("Spaces API client is not configured.", true);
          const archived = input.archived !== false;
          return jsonResult(await client.updateChannel(str(input, "channelId"), { archived }));
        },
      },
      {
        name: "run_start",
        summary: "Start or queue a run in a synced agent channel.",
        signature: "(channelId, prompt, threadId?, threadTitle?, requestedBy?)",
        safety: "write",
        inputSchema: {
          type: "object",
          properties: {
            channelId: { type: "string" },
            prompt: { type: "string" },
            threadId: { type: "string", description: "Optional existing thread id; omits to use or create a thread." },
            threadTitle: { type: "string", description: "Optional title when creating a new thread." },
            requestedBy: { type: "string", description: "Optional requester user id or display name." },
          },
          required: ["channelId", "prompt"],
        },
        execute: async (input, ctx) => {
          if (!ctx.orchestrator) {
            return textResult("Orchestrator run host is not connected in this session.", true);
          }
          const spaceId = ctx.spaceId ?? "";
          return jsonResult(
            await ctx.orchestrator.startRun({
              spaceId,
              channelId: str(input, "channelId"),
              prompt: str(input, "prompt"),
              threadId: optStr(input, "threadId"),
              threadTitle: optStr(input, "threadTitle"),
              requestedBy: optStr(input, "requestedBy"),
            }),
          );
        },
      },
      {
        name: "run_status",
        summary: "Check the queue and run status of a synced agent channel thread.",
        signature: "(channelId, threadId)",
        readOnly: true,
        inputSchema: {
          type: "object",
          properties: {
            channelId: { type: "string" },
            threadId: { type: "string" },
          },
          required: ["channelId", "threadId"],
        },
        execute: async (input, ctx) => {
          if (!ctx.orchestrator) {
            return textResult("Orchestrator run host is not connected in this session.", true);
          }
          return jsonResult(
            await ctx.orchestrator.runStatus({
              spaceId: ctx.spaceId ?? "",
              channelId: str(input, "channelId"),
              threadId: str(input, "threadId"),
            }),
          );
        },
      },
      {
        name: "run_read",
        summary: "Read recent messages and agent turn results from a synced agent channel thread.",
        signature: "(channelId, threadId, limit?)",
        readOnly: true,
        inputSchema: {
          type: "object",
          properties: {
            channelId: { type: "string" },
            threadId: { type: "string" },
            limit: { type: "number", description: "Max messages to return (default 20)." },
          },
          required: ["channelId", "threadId"],
        },
        execute: async (input, ctx) => {
          if (!ctx.orchestrator) {
            return textResult("Orchestrator run host is not connected in this session.", true);
          }
          const limit = typeof input.limit === "number" ? input.limit : undefined;
          return jsonResult(
            await ctx.orchestrator.runRead({
              spaceId: ctx.spaceId ?? "",
              channelId: str(input, "channelId"),
              threadId: str(input, "threadId"),
              limit,
            }),
          );
        },
      },
    ],
  };

  const app: DomainSpec<MistyToolContext> = {
    name: "app",
    description: "Control the Misty desktop app UI: open editors/views, manage tabs/panes, settings, status, and notifications.",
    actions: [
      {
        name: "open_artifact",
        summary: "Open a Library artifact in a Misty tab.",
        signature: "(artifactId, kind?)",
        inputSchema: { type: "object", properties: { artifactId: { type: "string" }, kind: { type: "string" } }, required: ["artifactId"] },
        execute: async (input, ctx) => {
          if (!ctx.app) return textResult("App UI control is not connected in this session.", true);
          return jsonResult(await ctx.app.openArtifact(ctx.spaceId, str(input, "artifactId"), optStr(input, "kind") as EditorDomainName | undefined));
        },
      },
      {
        name: "open_channel",
        summary: "Navigate to a Space channel in Misty.",
        signature: "(channelId)",
        inputSchema: { type: "object", properties: { channelId: { type: "string" } }, required: ["channelId"] },
        execute: async (input, ctx) => {
          if (!ctx.app) return textResult("App UI control is not connected in this session.", true);
          return jsonResult(await ctx.app.openChannel(ctx.spaceId, str(input, "channelId")));
        },
      },
      {
        name: "open_project",
        summary: "Open a Project view in Misty.",
        signature: "(projectId)",
        inputSchema: { type: "object", properties: { projectId: { type: "string" } }, required: ["projectId"] },
        execute: async (input, ctx) => {
          if (!ctx.app) return textResult("App UI control is not connected in this session.", true);
          return jsonResult(await ctx.app.openProject(ctx.spaceId, str(input, "projectId")));
        },
      },
      {
        name: "navigate",
        summary: "Navigate to any Misty view (e.g. library, tasks, chat, settings, agents, direct, search, or an explicit route).",
        signature: "(view|route)",
        inputSchema: { type: "object", properties: { view: { type: "string" }, route: { type: "string" }, newTab: { type: "boolean" } } },
        execute: async (input, ctx) => {
          if (!ctx.app?.navigate) return textResult("App navigation is not connected in this session.", true);
          const explicit = optStr(input, "route");
          const view = optStr(input, "view");
          const sp = encodeURIComponent(ctx.spaceId);
          const routeMap: Record<string, string> = {
            library: `/spaces/${sp}/library`,
            tasks: `/spaces/${sp}/tasks`,
            projects: `/spaces/${sp}/tasks`,
            chat: `/spaces/${sp}/chat`,
            settings: `/settings`,
            space_settings: `/spaces/${sp}/settings`,
            agents: `/agents`,
            direct: `/direct`,
            home: `/spaces/${sp}`,
          };
          const target = explicit ?? (view ? routeMap[view.toLowerCase()] ?? `/spaces/${sp}/${view}` : "");
          if (!target) return textResult("Provide view or route to navigate.", true);
          return jsonResult(await ctx.app.navigate(target, input.newTab !== false));
        },
      },
      {
        name: "tabs_list",
        summary: "List open tabs in the Misty workspace.",
        readOnly: true,
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => {
          if (!ctx.app) return textResult("App UI control is not connected in this session.", true);
          return jsonResult(await ctx.app.listTabs());
        },
      },
      {
        name: "tab_focus",
        summary: "Focus a workspace tab by ID.",
        signature: "(tabId)",
        inputSchema: { type: "object", properties: { tabId: { type: "string" } }, required: ["tabId"] },
        execute: async (input, ctx) => {
          if (!ctx.app) return textResult("App UI control is not connected in this session.", true);
          return jsonResult(await ctx.app.focusTab(str(input, "tabId")));
        },
      },
      {
        name: "tab_close",
        summary: "Close a workspace tab by ID.",
        signature: "(tabId)",
        inputSchema: { type: "object", properties: { tabId: { type: "string" } }, required: ["tabId"] },
        execute: async (input, ctx) => {
          if (!ctx.app) return textResult("App UI control is not connected in this session.", true);
          return jsonResult(await ctx.app.closeTab(str(input, "tabId")));
        },
      },
      {
        name: "pane_split",
        summary: "Split a workspace pane horizontally or vertically.",
        inputSchema: { type: "object", properties: { paneId: { type: "string" }, direction: { type: "string", enum: ["horizontal", "vertical"] } }, required: ["paneId", "direction"] },
        execute: async (input, ctx) => {
          if (!ctx.app?.splitPane) return textResult("Pane splitting is not connected in this session.", true);
          return jsonResult(await ctx.app.splitPane(str(input, "paneId"), str(input, "direction") as "horizontal" | "vertical"));
        },
      },
      {
        name: "pane_resize",
        summary: "Resize a workspace split ratio (0.15 to 0.85).",
        inputSchema: { type: "object", properties: { splitId: { type: "string" }, ratio: { type: "number" } }, required: ["splitId", "ratio"] },
        execute: async (input, ctx) => {
          if (!ctx.app?.resizeSplit) return textResult("Pane resizing is not connected in this session.", true);
          return jsonResult(await ctx.app.resizeSplit(str(input, "splitId"), Number(input.ratio)));
        },
      },
      {
        name: "notify",
        summary: "Show a toast notification in Misty.",
        signature: "(message, tone?)",
        inputSchema: { type: "object", properties: { message: { type: "string" }, tone: { type: "string", enum: ["info", "success", "warning", "error"] } }, required: ["message"] },
        execute: async (input, ctx) => {
          if (!ctx.app) return textResult("App UI control is not connected in this session.", true);
          const tone = input.tone === "success" || input.tone === "warning" || input.tone === "error" ? input.tone : "info";
          return jsonResult(await ctx.app.notify(str(input, "message"), tone));
        },
      },
      {
        name: "ui_state",
        summary: "Inspect the currently active Space, route, and open tabs.",
        readOnly: true,
        inputSchema: { type: "object", properties: {} },
        execute: async (_input, ctx) => {
          if (!ctx.app) return textResult("App UI control is not connected in this session.", true);
          return jsonResult(await ctx.app.uiState());
        },
      },
      {
        name: "settings_get",
        summary: "Read current Misty app preferences/settings.",
        readOnly: true,
        inputSchema: { type: "object", properties: { section: { type: "string" } } },
        execute: async (input, ctx) => {
          if (!ctx.app?.getSettings) return textResult("App settings reader is not connected in this session.", true);
          return jsonResult(await ctx.app.getSettings(optStr(input, "section")));
        },
      },
      {
        name: "settings_update",
        summary: "Update safe Misty app preferences (theme, appearance, behavior — never account credentials).",
        safety: "admin",
        inputSchema: { type: "object", properties: { patch: { type: "object" } }, required: ["patch"] },
        execute: async (input, ctx) => {
          if (!ctx.app?.updateSettings) return textResult("App settings writer is not connected in this session.", true);
          return jsonResult(await ctx.app.updateSettings((input.patch as Record<string, unknown>) ?? {}));
        },
      },
      {
        name: "status_set",
        summary: "Set the user's presence/status message in Misty.",
        safety: "admin",
        inputSchema: { type: "object", properties: { text: { type: "string" }, emoji: { type: "string" }, presence: { type: "string" } } },
        execute: async (input, ctx) => {
          if (!ctx.app?.setStatus) return textResult("Status control is not connected in this session.", true);
          return jsonResult(
            await ctx.app.setStatus({
              ...(typeof input.text === "string" ? { text: input.text } : {}),
              ...(typeof input.emoji === "string" ? { emoji: input.emoji } : {}),
              ...(typeof input.presence === "string" ? { presence: input.presence } : {}),
            }),
          );
        },
      },
    ],
  };

  const channelFiles: DomainAction<MistyToolContext>[] = [
    {
      name: "list",
      summary: "List all Space and teammate .md memory files visible in this channel.",
      readOnly: true,
      inputSchema: { type: "object", properties: { channelId: { type: "string" } }, required: ["channelId"] },
      execute: async (input, ctx) => {
        const client = requireClients(ctx).memory;
        if (!client) return textResult("Memory API client is not configured.", true);
        const channelId = str(input, "channelId");
        return jsonResult(await client.list(channelId));
      },
    },
    {
      name: "read",
      summary: "Read a Markdown file by name and optional owner. Use scope 'space' to read the top-level file.",
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          channelId: { type: "string" },
          owner: { type: "string" },
          scope: { type: "string", enum: ["user", "space"] },
          name: { type: "string" },
        },
        required: ["channelId", "name"],
      },
      execute: async (input, ctx) => {
        const client = requireClients(ctx).memory;
        if (!client) return textResult("Memory API client is not configured.", true);
        const owner = (optStr(input, "owner") ?? "").toLowerCase();
        const name = str(input, "name");
        const files = await client.list(str(input, "channelId"));
        const found = files.find((f) => {
          if (f.name.toLowerCase() !== name.toLowerCase()) return false;
          if (input.scope === "space") return f.owner_handle === "";
          if (input.scope === "user" && !f.owner_handle) return false;
          return !owner || f.owner_handle.toLowerCase() === owner;
        });
        if (!found) return textResult(`Memory file "${name}" not found.`, true);
        return jsonResult(found);
      },
    },
    {
      name: "write",
      summary: "Create or update a Markdown memory file in a user folder (or top-level Space memory with scope: 'space').",
      inputSchema: {
        type: "object",
        properties: {
          channelId: { type: "string" },
          name: { type: "string" },
          content: { type: "string" },
          scope: { type: "string", enum: ["user", "space"] },
          owner: { type: "string" },
          expectedVersion: { type: "number" },
        },
        required: ["channelId", "name", "content"],
      },
      execute: async (input, ctx) => {
        const client = requireClients(ctx).memory;
        if (!client) return textResult("Memory API client is not configured.", true);
        const isSpace = input.scope === "space";
        const ownerHandle = isSpace ? "" : (optStr(input, "owner") ?? "member").toLowerCase();
        const saved = await client.put(str(input, "channelId"), {
          ownerHandle,
          name: str(input, "name"),
          content: String(input.content ?? ""),
          agentName: ctx.agent?.name ?? "",
          ...(typeof input.expectedVersion === "number" ? { expectedVersion: input.expectedVersion } : {}),
        });
        return jsonResult(saved);
      },
    },
    {
      name: "delete",
      summary: "Delete a Markdown file. Set owner for a user folder. Omitting owner targets the top-level Space file.",
      safety: "destructive",
      inputSchema: {
        type: "object",
        properties: {
          channelId: { type: "string" },
          owner: { type: "string" },
          scope: { type: "string", enum: ["user", "space"] },
          name: { type: "string" },
        },
        required: ["channelId", "name"],
      },
      execute: async (input, ctx) => {
        const client = requireClients(ctx).memory;
        if (!client) return textResult("Memory API client is not configured.", true);
        await client.remove(str(input, "channelId"), (optStr(input, "owner") ?? "").toLowerCase(), str(input, "name"));
        return textResult("Deleted memory file.");
      },
    },
  ];

  // The desktop memory domain also manages run topics. Keep SDK callers using
  // the original file verbs working while making channel intent explicit there.
  const memory: DomainSpec<MistyToolContext> = {
    name: "memory",
    description: "Use channel_* and a channelId for Markdown files in a Space or a teammate folder.",
    actions: channelFiles.flatMap((file) => {
      const execute: DomainAction<MistyToolContext>["execute"] = async (input, ctx) => {
        const channelId = str(input, "channelId");
        if (!channelId || channelId === "." || channelId === ".." || /[\\/]/.test(channelId)) {
          return textResult("Provide a channelId for channel memory.", true);
        }
        if (["topic", "title", "body", "hook", "tags", "find", "replace"].some((key) => key in input) || input.scope === "agent") {
          return textResult("Channel files cannot include agent topic fields.", true);
        }
        if (file.name !== "list" && !str(input, "name")) return textResult("Provide a Markdown file name.", true);
        if (input.scope === "space" && optStr(input, "owner")) return textResult("Space files have no owner folder.", true);
        if (file.name === "delete" && input.scope === "user" && !optStr(input, "owner")) {
          return textResult("Provide the owner folder when deleting a user file.", true);
        }
        return file.execute(input, ctx);
      };
      return [{ ...file, name: `channel_${file.name}`, execute }, { ...file, execute }];
    }),
  };

  return [
    docs,
    sheets,
    slides,
    canvas,
    whiteboard,
    spaces,
    library,
    projects,
    agents,
    memory,
    app,
    ...createNativeDomains(),
  ];
}

export function createMistyToolRouter(): DomainRouter<MistyToolContext> {
  return createDomainRouter(createMistyDomains());
}
