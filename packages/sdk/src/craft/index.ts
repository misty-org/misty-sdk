import { CATEGORY_VERBS, provideCategory } from "../category.js";
import type { Category, CategoryTools } from "../category.js";
import { connect } from "../client.js";
import type { Misty } from "../client.js";
import { registerTool } from "../page_tools.js";
import type { PageTool, PageToolOptions } from "../page_tools.js";
import type { FileRef } from "../types.js";

type Fields = Record<string, unknown>;

interface CraftPage {
  request(method: string, params: Fields): unknown;
  docInspect?: () => unknown;
  uiInspect?: () => unknown;
}

interface Deferred {
  promise: Promise<void>;
  resolve(): void;
}

const MIMES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  psd: "image/vnd.adobe.photoshop",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  rtf: "application/rtf",
  md: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  ogg: "audio/ogg",
  dxf: "image/vnd.dxf",
  svgz: "image/svg+xml",
};

const UNSAVED_KEYS = new Set(["dirty", "unsaved", "modified", "isdirty", "hasunsavedchanges"]);

const READ_TOOL = "inspect_document";

function deferred(): Deferred {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function without<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)) as Omit<T, K>;
}

function object(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
}

function mimeOf(name: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(name || "");
  return (match && MIMES[match[1]!.toLowerCase()]) || "application/octet-stream";
}

function splitName(name: string): { base: string; extension: string } {
  const match = /^(.*?)(\.[A-Za-z0-9]+)?$/.exec(name);
  return { base: match?.[1] || name, extension: match?.[2] || "" };
}

function unsavedIn(value: unknown, depth: number): boolean | null {
  if (!value || typeof value !== "object" || depth > 6) return null;
  let seen: boolean | null = null;
  for (const [key, field] of Object.entries(value as Fields)) {
    if (typeof field === "boolean" && UNSAVED_KEYS.has(key.replace(/[_-]/g, "").toLowerCase())) {
      if (field) return true;
      seen = false;
    } else if (field && typeof field === "object") {
      const inner = unsavedIn(field, depth + 1);
      if (inner === true) return true;
      if (inner === false) seen = false;
    }
  }
  return seen;
}

function rowsOf(listed: unknown): Fields[] | null {
  if (Array.isArray(listed)) return listed as Fields[];
  const commands = object(listed).commands;
  return Array.isArray(commands) ? (commands as Fields[]) : null;
}

function withRows(listed: unknown, rows: Fields[]): unknown {
  return Array.isArray(listed) ? rows : { ...object(listed), commands: rows };
}

function shortList(listed: unknown): unknown {
  const rows = rowsOf(listed);
  if (!rows) return listed;
  return withRows(
    listed,
    rows.map((row) => {
      const item = object(row);
      return { id: item.id, label: item.label, enabled: item.enabled };
    }),
  );
}

function matching(listed: unknown, search: string): unknown {
  const rows = rowsOf(listed);
  if (!rows) return listed;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = rows.filter((row) => {
    const text = JSON.stringify(row).toLowerCase();
    return words.every((word) => text.includes(word));
  });
  if (!found.length || found.length === rows.length) return listed;
  return withRows(listed, found);
}

function asObject(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : { result: value === undefined ? null : value };
}

function base64Of(file: Blob & { name?: string }): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error || new Error(`Misty couldn't read ${file.name ?? "the file"}.`));
    reader.readAsDataURL(file);
  });
}

function isFile(value: unknown): value is File {
  return typeof Blob === "function" && value instanceof Blob;
}

async function withFiles(params: unknown, file: unknown, files: unknown): Promise<Fields> {
  const copy: Fields = { ...object(params) };
  const many = Array.isArray(files) ? files.filter(isFile) : [];
  const jobs: Promise<void>[] = [];
  if (isFile(file)) {
    jobs.push(
      base64Of(file).then((data) => {
        delete copy.path;
        copy.data = data;
        if (typeof copy.name !== "string" || !copy.name) copy.name = file.name;
      }),
    );
  }
  if (many.length) {
    const pictures: unknown[] = Array.isArray(copy.pictures) ? [...copy.pictures] : [];
    copy.pictures = pictures;
    many.forEach((one, index) => {
      jobs.push(
        base64Of(one).then((data) => {
          const entry: Fields = { ...object(pictures[index]) };
          delete entry.path;
          entry.data = data;
          if (typeof entry.name !== "string" || !entry.name) entry.name = one.name;
          pictures[index] = entry;
        }),
      );
    });
  }
  await Promise.all(jobs);
  return copy;
}

let started = false;

export function startCraft(): void {
  if (started || typeof window === "undefined") return;
  started = true;

  let app = "";
  let label = "";
  let canvas: HTMLCanvasElement | null = null;
  const connected = deferred();
  let misty: Misty | null = null;
  let current: FileRef | null = null;
  let savedAt = "";
  let dirty = false;
  let hostSeen = false;
  let trunkStarted = false;
  let pendingOpen: { name: string; data: ArrayBuffer } | null = null;
  let unwatch: (() => void) | null = null;
  const originalInputClick = HTMLInputElement.prototype.click;
  const originalAnchorClick = HTMLAnchorElement.prototype.click;

  const api = (): CraftPage | null => {
    const page = app ? (window as unknown as Record<string, unknown>)[app] : null;
    return page && typeof (page as CraftPage).request === "function" ? (page as CraftPage) : null;
  };

  const needApi = (): CraftPage => {
    const page = api();
    if (!page) throw new Error(`${label} is still starting. Try again in a moment.`);
    return page;
  };

  const emit = (kind: string, detail: unknown) => {
    canvas?.dispatchEvent(new CustomEvent(`${app}:${kind}`, { detail }));
  };

  const pageUnsaved = async (): Promise<boolean | null> => {
    const page = api();
    if (!page) return null;
    const asks: Promise<unknown>[] = [];
    if (typeof page.uiInspect === "function") asks.push(Promise.resolve(page.uiInspect()).catch(() => null));
    if (typeof page.docInspect === "function") asks.push(Promise.resolve(page.docInspect()).catch(() => null));
    let seen: boolean | null = null;
    for (const answer of await Promise.all(asks)) {
      const found = unsavedIn(answer, 0);
      if (found === true) return true;
      if (found === false) seen = false;
    }
    return seen;
  };

  const dropFile = (name: string, data: ArrayBuffer) => {
    if (!canvas || typeof DataTransfer !== "function") return;
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], name, { type: mimeOf(name) }));
    const init = { bubbles: true, cancelable: true, dataTransfer: transfer };
    canvas.dispatchEvent(new DragEvent("dragenter", init));
    canvas.dispatchEvent(new DragEvent("dragover", init));
    canvas.dispatchEvent(new DragEvent("drop", init));
  };

  const openBytes = (name: string, data: ArrayBuffer) => {
    if (hostSeen) {
      emit("open", { name, bytes: data.slice(0) });
      return;
    }
    if (trunkStarted) {
      dropFile(name, data);
      return;
    }
    pendingOpen = { name, data };
  };

  const reopen = () => {
    if (!misty || !current) return;
    misty.files
      .download(current.id)
      .then((got) => {
        if (!dirty) openBytes(got.file.name, got.data);
      })
      .catch(() => {});
  };

  const setCurrent = (file: FileRef) => {
    current = file;
    savedAt = file.updated_at || "";
    unwatch?.();
    unwatch = misty!.files.watch(
      (change) => {
        if (!current || change.kind !== "changed" || change.file.id !== current.id) return;
        if (change.file.updated_at === savedAt) return;
        current = change.file;
        savedAt = change.file.updated_at;
        if (hostSeen) {
          if (!dirty) reopen();
          return;
        }
        void pageUnsaved().then((unsaved) => {
          if (unsaved === false) reopen();
        });
      },
      current.folder ? { folder: current.folder } : undefined,
    );
  };

  const uniqueName = async (folder: string | undefined, name: string): Promise<string> => {
    const taken = new Set<string>();
    let cursor: string | undefined;
    for (let left = 20; left >= 0; left--) {
      const result = await misty!.files.list({ folder, cursor });
      for (const file of result.files || []) taken.add(String(file.name).toLowerCase());
      if (!result.next_cursor) break;
      cursor = result.next_cursor;
    }
    if (!taken.has(name.toLowerCase())) return name;
    const parts = splitName(name);
    for (let number = 2; ; number++) {
      const next = `${parts.base} ${number}${parts.extension}`;
      if (!taken.has(next.toLowerCase())) return next;
    }
  };

  const download = (name: string, data: BlobPart) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([data], { type: mimeOf(name) }));
    link.download = name;
    originalAnchorClick.call(link);
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  };

  const saveToSpace = async (name: string, data: ArrayBuffer | Uint8Array, becomesFile: boolean): Promise<FileRef> => {
    const replacing = !!current && name.toLowerCase() === String(current.name).toLowerCase();
    const folder = current?.folder;
    const finalName = replacing ? current!.name : await uniqueName(folder, name);
    const file = await misty!.files.save({
      name: finalName,
      mime: replacing && current!.mime ? current!.mime : mimeOf(finalName),
      folder,
      data,
    });
    if (replacing || becomesFile || !current) setCurrent(file);
    else if (current && file.id === current.id) savedAt = file.updated_at || savedAt;
    return file;
  };

  const onSave = (event: Event) => {
    const detail = object((event as CustomEvent).detail);
    const name = typeof detail.name === "string" && detail.name ? detail.name : "document";
    const bytes = detail.bytes as ArrayBuffer | Uint8Array | undefined;
    if (!bytes) return;
    connected.promise
      .then(async () => {
        if (!misty) {
          download(name, bytes as BlobPart);
          return;
        }
        await saveToSpace(name, bytes, detail.saveAs === true);
        if (typeof detail.id === "string") emit("saved", { id: detail.id });
      })
      .catch(() => {});
  };

  const watchCanvas = () => {
    canvas = document.querySelector<HTMLCanvasElement>("canvas[id]");
    if (!canvas) return;
    app = canvas.id.replace(/_canvas$/, "");
    label = document.title || app;
    canvas.setAttribute("data-host", "page");
    canvas.addEventListener(`${app}:ready`, () => {
      hostSeen = true;
      emit("host", { version: "1", handoff: false });
      if (pendingOpen) {
        const waiting = pendingOpen;
        pendingOpen = null;
        openBytes(waiting.name, waiting.data);
      }
    });
    canvas.addEventListener(`${app}:save`, onSave);
    canvas.addEventListener(`${app}:dirty`, (event) => {
      dirty = object((event as CustomEvent).detail).dirty === true;
    });
  };

  window.addEventListener("TrunkApplicationStarted", () => {
    trunkStarted = true;
    if (pendingOpen && !hostSeen) {
      const waiting = pendingOpen;
      pendingOpen = null;
      openBytes(waiting.name, waiting.data);
    }
  });

  const pickInto = (input: HTMLInputElement, args: []) => {
    if (input.type !== "file" || !misty) return originalInputClick.apply(input, args);
    if (document.documentElement.hasAttribute("data-misty-acting")) return originalInputClick.apply(input, args);
    const accept = (input.accept || "")
      .split(",")
      .map((kind) => kind.trim())
      .filter(Boolean);
    const space = misty;
    space.files
      .pick({ accept, multiple: input.multiple })
      .then(async (refs) => {
        if (!refs || refs.length === 0) {
          input.dispatchEvent(new Event("cancel", { bubbles: true }));
          return;
        }
        const files = await Promise.all(
          refs.map(async (ref) => {
            const got = await space.files.download(ref.id);
            if (!input.multiple) setCurrent(got.file);
            return new File([got.data], got.file.name, { type: got.file.mime });
          }),
        );
        const transfer = new DataTransfer();
        for (const file of files) transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      })
      .catch(() => input.dispatchEvent(new Event("cancel", { bubbles: true })));
  };

  HTMLInputElement.prototype.click = function (this: HTMLInputElement, ...args: []) {
    return pickInto(this, args);
  };

  const saveLink = (link: HTMLAnchorElement, args: []) => {
    if (!misty || !link.hasAttribute("download") || !/^(blob|data):/.test(link.href)) {
      return originalAnchorClick.apply(link, args);
    }
    const name = link.getAttribute("download") || "download";
    fetch(link.href)
      .then((response) => response.arrayBuffer())
      .then((data) => saveToSpace(name, data, false))
      .catch(() => originalAnchorClick.call(link));
  };

  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement, ...args: []) {
    return saveLink(this, args);
  };

  const offers = (page: CraftPage | null) => ({
    document: !!page && typeof page.docInspect === "function",
    ui: !!page && typeof page.uiInspect === "function",
  });

  const menuPath = async (page: CraftPage, command: string): Promise<string> => {
    try {
      const rows = rowsOf(await page.request("engine.commands", { search: command })) ?? [];
      const found = rows.find((row) => object(row).id === command);
      if (!found) return command;
      const name = String(found.label || command).replace(/[.…]+$/, "");
      return [...(Array.isArray(found.menu) ? (found.menu as string[]) : []), name].join(" › ");
    } catch {
      return command;
    }
  };

  const readToolName = (): string => {
    const category = misty?.category;
    return category && (CATEGORY_VERBS[category] as readonly string[]).includes("read") ? `${category}_read` : READ_TOOL;
  };

  const toolList = (): PageTool<Fields>[] => {
    const has = offers(api());
    const reader = has.document ? readToolName() : has.ui ? "inspect_ui" : "";
    const tools: (PageTool<Fields> & { offered: boolean })[] = [
      {
        offered: true,
        name: "commands",
        description: `List ${label}'s commands, each one's id, label and whether it is enabled now. Pass search to narrow the list and see each match's place in the menus, shortcut and the params it takes. Run one with execute.`,
        inputSchema: {
          type: "object",
          properties: { search: { type: "string", description: "Words to narrow the list by, such as picture or align." } },
          additionalProperties: false,
        },
        phrase: `Looked up ${label}'s commands`,
        outputSchema: {
          type: "object",
          properties: {
            commands: {
              type: "array",
              description: "The commands: each one's id, label and whether it is enabled now; with search, also its place in the menus, its shortcut and its params.",
              items: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  label: { type: "string" },
                  enabled: { type: "boolean" },
                  menu: { type: "array", items: { type: "string" } },
                },
              },
            },
            result: { type: "array", description: `The same commands, when ${label} lists them as a bare list.`, items: { type: "object" } },
          },
          additionalProperties: true,
        },
        annotations: { readOnlyHint: true },
        execute: (input) => run("commands", input),
      },
      {
        offered: true,
        name: "execute",
        description:
          `Run one of ${label}'s commands in the open document, as its menus do: an id from commands and its params. A command that takes a file (a path or base64 data, such as insert.picture) takes it as file instead: a file in your working folder, which Misty hands to the app, so never put a file's data in params.` +
          (reader ? ` Read ${reader === "inspect_ui" ? `${label}'s state` : "the document"} with ${reader} before and after a change.` : "") +
          " Saving writes the file back into the Space.",
        inputSchema: {
          type: "object",
          properties: {
            command: { type: "string", description: "The command's id, from commands." },
            params: { type: "object", description: "The command's params, as commands lists them, without path or data." },
            file: { type: "string", format: "misty-file", description: "A file in your working folder, for a command that takes one." },
            files: {
              type: "array",
              items: { type: "string", format: "misty-file" },
              description: "Files in your working folder, for a command that takes several (such as insert.photoAlbum's pictures), in order.",
            },
            doc: { type: "number", description: `Which open document${has.ui ? ", from inspect_ui's documents" : ""}; the active one when left out.` },
          },
          required: ["command"],
          additionalProperties: false,
        },
        outputSchema: {
          type: "object",
          description: `What ${label} says the command did, in its own words and fields.`,
          properties: { result: { description: "What the command returned, when it isn't an object of its own." } },
          additionalProperties: true,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        phrase: "Ran {command}",
        execute: (input, options) => run("execute", input, options),
      },
      {
        offered: has.document,
        name: readToolName(),
        description: `Read the open document in ${label}: its contents, the selection and its parts. Pass text to look for where it appears.`,
        inputSchema: {
          type: "object",
          properties: {
            text: { type: "string", description: "Text to find in the document." },
            doc: { type: "number", description: "Which open document; the active one when left out." },
          },
          additionalProperties: false,
        },
        outputSchema: {
          type: "object",
          description: `The document as ${label} describes it: its contents, the selection and its parts, and where the text appears when text is given.`,
          properties: { result: { description: `What ${label} returned, when it isn't an object of its own.` } },
          additionalProperties: true,
        },
        annotations: { readOnlyHint: true },
        phrase: "Read the document",
        execute: (input) => run(READ_TOOL, input),
      },
      {
        offered: has.ui,
        name: "inspect_ui",
        description: `Read ${label}'s own state: the open view and dialog, the window's size, the open documents with their ids and titles, whether they have unsaved changes, and which Space file is open.`,
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: {
            app: { description: `${label}'s own state: the open view and dialog, the window's size and the open documents.` },
            space_file: {
              type: ["object", "null"],
              description: "The Space file that is open, or null when none is.",
              properties: { name: { type: "string" }, folder: { type: ["string", "null"] } },
            },
            unsaved: { type: "boolean", description: "Whether the open document has changes not yet saved." },
          },
          required: ["app", "space_file", "unsaved"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        phrase: `Read ${label}'s state`,
        execute: (input) => run("inspect_ui", input),
      },
    ];
    return tools.filter((tool) => tool.offered).map((tool) => without(tool, "offered"));
  };

  const unknownTool = (name: string) => {
    const names = toolList().map((tool) => tool.name);
    const last = names.pop();
    return new Error(`${label} has no tool called ${name}. Its tools are ${names.length ? `${names.join(", ")} and ` : ""}${last}.`);
  };

  const perform = async (name: string, input: Fields, options?: PageToolOptions): Promise<unknown> => {
    const page = needApi();
    switch (name) {
      case "commands": {
        const search = typeof input.search === "string" && input.search ? input.search : "";
        const rows = await page.request("engine.commands", search ? { search } : {});
        return search ? matching(rows, search) : shortList(rows);
      }
      case "execute": {
        if (typeof input.command !== "string" || !input.command) throw new Error("Name the command to run: an id from commands.");
        if (options?.point) options.point(canvas, await menuPath(page, input.command));
        const params = await withFiles(input.params, input.file, input.files);
        const request: Fields = { command: input.command, params };
        if (typeof input.doc === "number") request.doc = input.doc;
        return page.request("engine.execute", request);
      }
      case READ_TOOL: {
        if (!offers(page).document) throw unknownTool(readToolName());
        const query: Fields = {};
        if (typeof input.text === "string" && input.text) query.text = input.text;
        if (typeof input.doc === "number") query.doc = input.doc;
        return page.request("document.inspect", query);
      }
      case "inspect_ui": {
        if (!offers(page).ui) throw unknownTool(name);
        const state = await page.request("ui.inspect", {});
        return {
          app: state,
          space_file: current ? { name: current.name, folder: current.folder || null } : null,
          unsaved: hostSeen ? dirty : unsavedIn(state, 0) === true,
        };
      }
      default:
        throw unknownTool(name);
    }
  };

  const run = async (name: string, input: Fields, options?: PageToolOptions) => asObject(await perform(name, object(input), options));

  let registered = false;

  const offerTools = () => {
    if (registered || !api()) return;
    registered = true;
    void connected.promise.then(async () => {
      const tools = toolList();
      const category: Category | null = misty?.category ?? null;
      const reader = tools.find((tool) => tool.name === readToolName());
      const own = tools.filter((tool) => tool !== reader);
      if (category && reader && reader.name !== READ_TOOL) {
        await provideCategory(category, { read: without(reader, "name") } as CategoryTools<Category>, own);
        return;
      }
      for (const tool of tools) await registerTool(tool);
    });
  };

  const whenApi = (then: () => void) => {
    if (!app || api()) return then();
    if (Object.getOwnPropertyDescriptor(window, app)) return;
    Object.defineProperty(window, app, {
      configurable: true,
      enumerable: true,
      get: () => undefined,
      set(value) {
        Object.defineProperty(window, app, { value, writable: true, configurable: true, enumerable: true });
        then();
      },
    });
  };

  const begin = () => {
    watchCanvas();
    if (canvas) whenApi(offerTools);
  };

  if (document.readyState === "loading") {
    document.addEventListener("readystatechange", function once() {
      if (document.readyState === "loading") return;
      document.removeEventListener("readystatechange", once);
      begin();
    });
  } else {
    begin();
  }

  connect({ applyTheme: false })
    .then(async (found) => {
      misty = found;
      connected.resolve();
      const fileId = object(found.route().params).file;
      if (typeof fileId !== "string" || !fileId) return;
      const got = await found.files.download(fileId);
      setCurrent(got.file);
      openBytes(got.file.name, got.data);
    })
    .catch(() => connected.resolve());
}
