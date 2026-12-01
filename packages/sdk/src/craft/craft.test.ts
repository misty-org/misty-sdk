import { afterEach, describe, expect, it, vi } from "vitest";
import { MistyError } from "../errors.js";
import { fakeBridge, helloContext, settle } from "../host_fakes.fixture.js";
import type { FakeBridgeOptions } from "../host_fakes.fixture.js";
import type { PageTool, PageToolOptions } from "../page_tools.js";
import type { FileRef } from "../types.js";

type Fields = Record<string, unknown>;

class FakeElement extends EventTarget {
  readonly attributes = new Map<string, string>();
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
}

const nativeInputs: FakeInput[] = [];
const nativeAnchors: FakeAnchor[] = [];

class FakeInput extends FakeElement {
  type = "file";
  accept = "";
  multiple = false;
  files: unknown = null;
  click() {
    nativeInputs.push(this);
  }
}

class FakeAnchor extends FakeElement {
  href = "";
  set download(name: string) {
    this.setAttribute("download", name);
  }
  click() {
    nativeAnchors.push(this);
  }
}

class FakeTransfer {
  readonly files: File[] = [];
  readonly items = { add: (file: File) => this.files.push(file) };
}

class FakeDragEvent extends Event {
  readonly dataTransfer: FakeTransfer;
  constructor(type: string, init: EventInit & { dataTransfer: FakeTransfer }) {
    super(type, init);
    this.dataTransfer = init.dataTransfer;
  }
}

class FakeReader {
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    blob.arrayBuffer().then((data) => {
      if (blob.type === "broken/type") {
        this.error = new Error("unreadable");
        this.onerror?.();
        return;
      }
      this.result = `data:${blob.type};base64,${Buffer.from(data).toString("base64")}`;
      this.onload?.();
    });
  }
}

const inputClick = FakeInput.prototype.click;
const anchorClick = FakeAnchor.prototype.click;

interface Page {
  request: ReturnType<typeof vi.fn>;
  docInspect?: () => unknown;
  uiInspect?: () => unknown;
}

const file = (over: Partial<FileRef> = {}): FileRef => ({
  id: "f1",
  name: "Poster.psd",
  mime: "image/vnd.adobe.photoshop",
  size: 3,
  folder: "art",
  updated_at: "t1",
  ...over,
});

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

interface Setup {
  page?: Page | null;
  category?: string;
  route?: Fields;
  ready?: "loading" | "complete";
  title?: string;
  bridge?: FakeBridgeOptions | null;
  handlers?: FakeBridgeOptions["handlers"];
  canvas?: boolean;
}

async function startPage(setup: Setup = {}) {
  vi.resetModules();
  const tools = new Map<string, PageTool<Fields>>();
  const canvas = new FakeElement() as FakeElement & { id: string };
  canvas.id = "photocraft_canvas";
  const heard: { kind: string; detail: unknown }[] = [];
  for (const kind of ["host", "open", "saved"])
    canvas.addEventListener(`photocraft:${kind}`, (event) => heard.push({ kind, detail: (event as CustomEvent).detail }));
  const drops: { type: string; files: File[] }[] = [];
  for (const type of ["dragenter", "dragover", "drop"])
    canvas.addEventListener(type, (event) => drops.push({ type, files: (event as FakeDragEvent).dataTransfer.files }));
  const documentElement = new FakeElement();
  const doc = Object.assign(new EventTarget(), {
    readyState: setup.ready ?? "complete",
    title: setup.title ?? "PhotoCraft",
    documentElement,
    querySelector: () => (setup.canvas === false ? null : canvas),
    createElement: () => new FakeAnchor(),
    modelContext: {
      registerTool: async (tool: PageTool<Fields>) => {
        tools.set(tool.name, tool);
      },
    },
  });
  const fake =
    setup.bridge === null
      ? null
      : fakeBridge({
          hello: () =>
            helloContext({
              ...(setup.category ? { category: setup.category as never } : {}),
              route: { path: "/", params: (setup.route ?? {}) as Record<string, string> },
            }),
          handlers: setup.handlers ?? {},
          ...setup.bridge,
        });
  const win: Fields & EventTarget = Object.assign(new EventTarget(), fake ? { misty: fake.bridge } : {});
  if (setup.page) win.photocraft = setup.page;
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("HTMLInputElement", FakeInput);
  vi.stubGlobal("HTMLAnchorElement", FakeAnchor);
  vi.stubGlobal("DataTransfer", FakeTransfer);
  vi.stubGlobal("DragEvent", FakeDragEvent);
  vi.stubGlobal("FileReader", FakeReader);
  const { startCraft } = await import("./index.js");
  startCraft();
  await settle(6);
  const host = () => fake!.host;
  const tool = (name: string) => {
    const found = tools.get(name);
    if (!found) throw new Error(`no ${name} among ${[...tools.keys()].join(", ")}`);
    return found;
  };
  const call = (name: string, input: Fields = {}, options: Partial<PageToolOptions> = {}) =>
    Promise.resolve(tool(name).execute(input, { signal: new AbortController().signal, ...options }));
  const fire = (kind: string, detail: unknown) => canvas.dispatchEvent(new CustomEvent(`photocraft:${kind}`, { detail }));
  return { tools, canvas, heard, drops, doc, win, fake, host, call, fire, startCraft };
}

const craftPage = (answers: Record<string, unknown> = {}, extra: Partial<Page> = {}): Page => ({
  request: vi.fn(async (method: string) => {
    const answer = answers[method];
    if (answer instanceof Error) throw answer;
    return answer;
  }),
  ...extra,
});

afterEach(() => {
  HTMLInputElementReset();
  nativeInputs.length = 0;
  nativeAnchors.length = 0;
  vi.unstubAllGlobals();
});

function HTMLInputElementReset() {
  FakeInput.prototype.click = inputClick;
  FakeAnchor.prototype.click = anchorClick;
}

describe("a Craft app's tools", () => {
  it("reads the document with its category's read tool and offers commands and execute beside it", async () => {
    const page = craftPage({ "document.inspect": { pages: 1 } }, { docInspect: () => ({}), uiInspect: () => ({}) });
    const { tools, call } = await startPage({ page, category: "image" });
    expect([...tools.keys()].sort()).toEqual(["commands", "execute", "image_read", "inspect_ui"]);
    expect(tools.get("execute")!.description).toContain("Read the document with image_read");
    expect(tools.get("image_read")!.description).toContain("PhotoCraft");
    await expect(call("image_read", { text: "Sale", doc: 2 })).resolves.toEqual({ pages: 1 });
    expect(page.request).toHaveBeenLastCalledWith("document.inspect", { text: "Sale", doc: 2 });
    await call("image_read", { text: "" });
    expect(page.request).toHaveBeenLastCalledWith("document.inspect", {});
  });

  it("names its reader inspect_document in a category with no read, and inspect_ui with no document", async () => {
    const first = await startPage({ page: craftPage({}, { docInspect: () => ({}) }), category: "tools" });
    expect([...first.tools.keys()].sort()).toEqual(["commands", "execute", "inspect_document"]);
    vi.unstubAllGlobals();
    const second = await startPage({ page: craftPage({}, { uiInspect: () => ({}) }) });
    expect([...second.tools.keys()].sort()).toEqual(["commands", "execute", "inspect_ui"]);
    expect(second.tools.get("execute")!.description).toContain("Read PhotoCraft's state with inspect_ui");
    vi.unstubAllGlobals();
    const third = await startPage({ page: craftPage() });
    expect([...third.tools.keys()].sort()).toEqual(["commands", "execute"]);
    expect(third.tools.get("execute")!.description).not.toContain("before and after");
  });

  it("lists commands short, or the matches of a search with all their fields", async () => {
    const rows = [
      { id: "insert.picture", label: "Picture…", enabled: true, menu: ["Insert"], params: { path: "string" } },
      { id: "align.left", label: "Align left", enabled: false, menu: ["Arrange"] },
    ];
    const page = craftPage({ "engine.commands": { commands: rows, total: 2 } });
    const { call } = await startPage({ page });
    await expect(call("commands")).resolves.toEqual({
      commands: [
        { id: "insert.picture", label: "Picture…", enabled: true },
        { id: "align.left", label: "Align left", enabled: false },
      ],
      total: 2,
    });
    expect(page.request).toHaveBeenLastCalledWith("engine.commands", {});
    await expect(call("commands", { search: "insert picture" })).resolves.toEqual({ commands: [rows[0]], total: 2 });
    expect(page.request).toHaveBeenLastCalledWith("engine.commands", { search: "insert picture" });
    await expect(call("commands", { search: "nothing" })).resolves.toEqual({ commands: rows, total: 2 });
  });

  it("passes a bare list of commands back as the result, and anything else as it is", async () => {
    const page = craftPage({ "engine.commands": [{ id: "a", label: "A", enabled: true, shortcut: "⌘A" }] });
    const { call } = await startPage({ page });
    await expect(call("commands")).resolves.toEqual({ result: [{ id: "a", label: "A", enabled: true }] });
    page.request.mockResolvedValueOnce("busy");
    await expect(call("commands", { search: "a" })).resolves.toEqual({ result: "busy" });
    page.request.mockResolvedValueOnce(undefined);
    await expect(call("commands")).resolves.toEqual({ result: null });
  });

  it("runs a command, pointing at its place in the menus first", async () => {
    const page = craftPage({
      "engine.commands": [{ id: "insert.picture", label: "Picture…", menu: ["Insert", "Media"] }],
      "engine.execute": { ok: true },
    });
    const { call, canvas } = await startPage({ page });
    const point = vi.fn();
    await expect(call("execute", { command: "insert.picture", params: { x: 1 }, doc: 1 }, { point })).resolves.toEqual({ ok: true });
    expect(point).toHaveBeenCalledWith(canvas, "Insert › Media › Picture");
    expect(page.request).toHaveBeenLastCalledWith("engine.execute", { command: "insert.picture", params: { x: 1 }, doc: 1 });
    await call("execute", { command: "zoom.in" }, { point });
    expect(point).toHaveBeenLastCalledWith(canvas, "zoom.in");
    page.request.mockRejectedValueOnce(new Error("no search"));
    await call("execute", { command: "zoom.out" }, { point });
    expect(point).toHaveBeenLastCalledWith(canvas, "zoom.out");
    await expect(call("execute", {})).rejects.toThrow("Name the command to run");
  });

  it("hands a command its files as base64 data, keeping names it was given", async () => {
    const page = craftPage({ "engine.execute": "done" });
    const { call } = await startPage({ page });
    const picture = new File([new Uint8Array([1, 2])], "cat.png", { type: "image/png" });
    const album = [
      new File([new Uint8Array([3])], "one.png", { type: "image/png" }),
      new File([new Uint8Array([4])], "two.png", { type: "image/png" }),
      "not a file",
    ];
    await expect(
      call("execute", {
        command: "insert.picture",
        params: { path: "/tmp/cat.png", pictures: [{ path: "/x", name: "First" }] },
        file: picture,
        files: album,
      }),
    ).resolves.toEqual({ result: "done" });
    expect(page.request).toHaveBeenLastCalledWith("engine.execute", {
      command: "insert.picture",
      params: {
        name: "cat.png",
        data: Buffer.from([1, 2]).toString("base64"),
        pictures: [
          { name: "First", data: Buffer.from([3]).toString("base64") },
          { name: "two.png", data: Buffer.from([4]).toString("base64") },
        ],
      },
    });
    const broken = new File([new Uint8Array([9])], "bad.bin", { type: "broken/type" });
    await expect(call("execute", { command: "insert.picture", file: broken })).rejects.toThrow("unreadable");
  });

  it("says the app is still starting when its page has gone", async () => {
    const page = craftPage();
    const { call, win } = await startPage({ page });
    win.photocraft = undefined;
    await expect(call("commands")).rejects.toThrow("PhotoCraft is still starting. Try again in a moment.");
  });

  it("refuses a reader the page no longer offers, naming its tools", async () => {
    const page = craftPage({ "ui.inspect": {} }, { docInspect: () => ({}), uiInspect: () => ({}) });
    const { call } = await startPage({ page, category: "image" });
    delete page.docInspect;
    await expect(call("image_read")).rejects.toThrow("PhotoCraft has no tool called image_read. Its tools are commands, execute and inspect_ui.");
    delete page.uiInspect;
    await expect(call("inspect_ui")).rejects.toThrow("PhotoCraft has no tool called inspect_ui. Its tools are commands and execute.");
  });

  it("registers its tools once the app's page object appears", async () => {
    const { tools, win } = await startPage({ page: null });
    expect(tools.size).toBe(0);
    win.photocraft = craftPage({}, { docInspect: () => ({}) });
    await settle();
    expect([...tools.keys()].sort()).toEqual(["commands", "execute", "inspect_document"]);
  });

  it("waits for the page to load before looking for its canvas", async () => {
    const { tools, doc } = await startPage({ page: craftPage(), ready: "loading" });
    expect(tools.size).toBe(0);
    doc.dispatchEvent(new Event("readystatechange"));
    await settle();
    expect(tools.size).toBe(0);
    (doc as unknown as { readyState: string }).readyState = "interactive";
    doc.dispatchEvent(new Event("readystatechange"));
    await settle();
    expect([...tools.keys()].sort()).toEqual(["commands", "execute"]);
  });

  it("does nothing outside a browser, without a canvas, or a second time", async () => {
    vi.resetModules();
    const { startCraft } = await import("./index.js");
    expect(() => startCraft()).not.toThrow();
    const { tools, startCraft: again } = await startPage({ page: craftPage(), canvas: false });
    again();
    await settle();
    expect(tools.size).toBe(0);
  });
});

describe("a Craft app's state", () => {
  it("reports its own state, the open Space file and whether it has unsaved changes", async () => {
    const page = craftPage({ "ui.inspect": { view: "edit", doc: { isDirty: true } } }, { uiInspect: () => ({}) });
    const { call } = await startPage({
      page,
      route: { file: "f1" },
      handlers: { "files.download": () => ({ file: file(), data: bytes(1) }) },
    });
    await expect(call("inspect_ui")).resolves.toEqual({
      app: { view: "edit", doc: { isDirty: true } },
      space_file: { name: "Poster.psd", folder: "art" },
      unsaved: true,
    });
    page.request.mockResolvedValueOnce({ view: "edit" });
    await expect(call("inspect_ui")).resolves.toMatchObject({ unsaved: false });
  });

  it("trusts the host's dirty mark once it has said it is ready", async () => {
    const page = craftPage({ "ui.inspect": { unsaved: true } }, { uiInspect: () => ({}) });
    const { call, fire } = await startPage({ page });
    fire("ready", {});
    fire("dirty", { dirty: false });
    await expect(call("inspect_ui")).resolves.toEqual({ app: { unsaved: true }, space_file: null, unsaved: false });
    fire("dirty", { dirty: true });
    await expect(call("inspect_ui")).resolves.toMatchObject({ unsaved: true });
  });
});

describe("a Craft app's files", () => {
  const opening = (download = () => ({ file: file(), data: bytes(1, 2, 3) })) => ({
    route: { file: "f1" },
    handlers: {
      "files.download": download,
      "files.list": () => ({ files: [] }),
      "files.save": (params: unknown) => file({ name: (params as Fields).name as string, updated_at: "t2" }),
    } as FakeBridgeOptions["handlers"],
  });

  it("opens the route's file once the app says it is ready", async () => {
    const { heard, fire, host } = await startPage({ page: craftPage(), ...opening() });
    expect(host().requests("files.download")).toEqual([{ file_id: "f1" }]);
    expect(heard).toEqual([]);
    fire("ready", {});
    expect(heard.map(({ kind }) => kind)).toEqual(["host", "open"]);
    expect(heard[0]!.detail).toEqual({ version: "1", handoff: false });
    expect(heard[1]!.detail).toMatchObject({ name: "Poster.psd" });
    expect(new Uint8Array((heard[1]!.detail as { bytes: ArrayBuffer }).bytes)).toEqual(new Uint8Array([1, 2, 3]));
    expect(host().subscribed("files.watch")[0]!.params).toEqual({ folder: "art" });
  });

  it("drops the route's file on the canvas of an app that started without a host", async () => {
    const { drops, win } = await startPage({ page: craftPage(), ...opening() });
    win.dispatchEvent(new Event("TrunkApplicationStarted"));
    expect(drops.map(({ type }) => type)).toEqual(["dragenter", "dragover", "drop"]);
    expect(drops[2]!.files[0]!.name).toBe("Poster.psd");
    expect(drops[2]!.files[0]!.type).toBe("image/vnd.adobe.photoshop");
  });

  it("opens nothing when the route names no file", async () => {
    const { host } = await startPage({ page: craftPage(), route: {} });
    expect(host().requests("files.download")).toEqual([]);
  });

  it("opens the file again when someone else saves it, unless the person has unsaved changes", async () => {
    let version = 1;
    const { heard, fire, host } = await startPage({
      page: craftPage(),
      ...opening(() => ({ file: file({ updated_at: `t${version}` }), data: bytes(version) })),
    });
    fire("ready", {});
    heard.length = 0;
    host().emit("files.watch", { kind: "changed", file: file({ updated_at: "t1" }) });
    host().emit("files.watch", { kind: "changed", file: file({ id: "other", updated_at: "t9" }) });
    host().emit("files.watch", { kind: "added", file: file({ updated_at: "t9" }) });
    await settle();
    expect(heard).toEqual([]);
    version = 2;
    host().emit("files.watch", { kind: "changed", file: file({ updated_at: "t2" }) });
    await settle(6);
    expect(heard.map(({ kind }) => kind)).toEqual(["open"]);
    fire("dirty", { dirty: true });
    host().emit("files.watch", { kind: "changed", file: file({ updated_at: "t3" }) });
    await settle(6);
    expect(heard).toHaveLength(1);
  });

  it("asks the page whether it has unsaved changes before reopening, when no host is seen", async () => {
    let unsaved: unknown = { doc: { modified: false } };
    const page = craftPage({}, { uiInspect: () => unsaved, docInspect: () => Promise.reject(new Error("busy")) });
    const { drops, win, host } = await startPage({ page, ...opening() });
    win.dispatchEvent(new Event("TrunkApplicationStarted"));
    drops.length = 0;
    host().emit("files.watch", { kind: "changed", file: file({ updated_at: "t5" }) });
    await settle(8);
    expect(drops.map(({ type }) => type)).toEqual(["dragenter", "dragover", "drop"]);
    drops.length = 0;
    unsaved = { has_unsaved_changes: true };
    host().emit("files.watch", { kind: "changed", file: file({ updated_at: "t6" }) });
    await settle(8);
    unsaved = { nothing: "here" };
    host().emit("files.watch", { kind: "changed", file: file({ updated_at: "t7" }) });
    await settle(8);
    expect(drops).toEqual([]);
  });

  it("saves over the open file under its own name and mime, then tells the app", async () => {
    const { fire, heard, host } = await startPage({ page: craftPage(), ...opening() });
    fire("ready", {});
    fire("save", { name: "poster.PSD", bytes: bytes(7), id: "save-1" });
    await settle(6);
    expect(host().requests("files.save")[0]).toMatchObject({
      name: "Poster.psd",
      mime: "image/vnd.adobe.photoshop",
      folder: "art",
    });
    expect(heard.at(-1)).toEqual({ kind: "saved", detail: { id: "save-1" } });
    expect(host().requests("files.list")).toEqual([]);
  });

  it("saves a copy under a name not yet taken in the folder, paging through it", async () => {
    let page = 0;
    const handlers = {
      ...opening().handlers,
      "files.list": () => {
        page += 1;
        return page === 1
          ? { files: [{ name: "Copy.png" }], next_cursor: "more" }
          : { files: [{ name: "copy 2.png" }] };
      },
    };
    const { fire, host } = await startPage({ page: craftPage(), route: { file: "f1" }, handlers });
    fire("save", { name: "Copy.png", bytes: bytes(1) });
    await settle(8);
    expect(host().requests("files.list")).toEqual([{ folder: "art" }, { folder: "art", cursor: "more" }]);
    expect(host().requests("files.save")[0]).toMatchObject({ name: "Copy 3.png", mime: "image/png", folder: "art" });
    expect(host().subscribed("files.watch")).toHaveLength(1);
    fire("save", { name: "Export", bytes: bytes(1), saveAs: true });
    await settle(8);
    expect(host().requests("files.save")[1]).toMatchObject({ name: "Export", mime: "application/octet-stream" });
    expect(host().subscribed("files.watch")).toHaveLength(1);
    expect(host().unsubs).toHaveLength(1);
  });

  it("saves a new document into the Space, which then becomes the open file", async () => {
    const { fire, host } = await startPage({ page: craftPage(), handlers: opening().handlers });
    fire("save", { bytes: bytes(1) });
    fire("save", { name: "nothing" });
    await settle(8);
    expect(host().requests("files.save")).toHaveLength(1);
    expect(host().requests("files.save")[0]).toMatchObject({ name: "document", folder: undefined });
    expect(host().subscribed("files.watch")).toHaveLength(1);
  });

  it("downloads a save when it isn't running in Misty", async () => {
    const created = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fake");
    const { fire } = await startPage({ page: craftPage(), bridge: null });
    fire("save", { name: "notes.md", bytes: bytes(1) });
    await settle();
    expect(nativeAnchors).toHaveLength(1);
    expect(nativeAnchors[0]!.href).toBe("blob:fake");
    expect(nativeAnchors[0]!.getAttribute("download")).toBe("notes.md");
    expect((created.mock.calls[0]![0] as Blob).type).toBe("text/markdown");
    created.mockRestore();
  });

  it("fills a file input from the Space's file picker", async () => {
    const handlers = {
      ...opening().handlers,
      "files.pick": () => [{ id: "f1" }],
    };
    const { host } = await startPage({ page: craftPage(), handlers });
    const input = new FakeInput();
    input.accept = "image/png, .psd";
    const events: string[] = [];
    for (const type of ["input", "change", "cancel"]) input.addEventListener(type, () => events.push(type));
    input.click();
    await settle(6);
    expect(host().requests("files.pick")).toEqual([{ accept: ["image/png", ".psd"], multiple: false }]);
    expect((input.files as File[])[0]!.name).toBe("Poster.psd");
    expect(events).toEqual(["input", "change"]);
    expect(host().subscribed("files.watch")).toHaveLength(1);
    expect(nativeInputs).toEqual([]);
  });

  it("cancels a file input when nothing is picked or the pick fails, without opening several picked files", async () => {
    let answer: () => unknown = () => [];
    const handlers = { ...opening().handlers, "files.pick": () => answer() };
    const { host } = await startPage({ page: craftPage(), handlers });
    const input = new FakeInput();
    const events: string[] = [];
    for (const type of ["change", "cancel"]) input.addEventListener(type, () => events.push(type));
    input.click();
    await settle(6);
    answer = () => {
      throw new MistyError("cancelled", "Closed.");
    };
    input.click();
    await settle(6);
    expect(events).toEqual(["cancel", "cancel"]);
    answer = () => [{ id: "a" }, { id: "b" }];
    input.multiple = true;
    input.click();
    await settle(6);
    expect((input.files as File[]).length).toBe(2);
    expect(host().subscribed("files.watch")).toHaveLength(0);
  });

  it("leaves other inputs, and inputs an agent clicks, to the browser", async () => {
    const { doc } = await startPage({ page: craftPage(), handlers: opening().handlers });
    const text = new FakeInput();
    text.type = "text";
    text.click();
    doc.documentElement.setAttribute("data-misty-acting", "");
    const picked = new FakeInput();
    picked.click();
    expect(nativeInputs).toEqual([text, picked]);
  });

  it("saves a downloaded link into the Space, and leaves other links to the browser", async () => {
    const { host } = await startPage({ page: craftPage(), handlers: opening().handlers });
    const link = new FakeAnchor();
    link.href = `data:text/plain;base64,${Buffer.from("hi").toString("base64")}`;
    link.download = "hello.txt";
    link.click();
    await settle(8);
    expect(host().requests("files.save")[0]).toMatchObject({ name: "hello.txt", mime: "text/plain" });
    const plain = new FakeAnchor();
    plain.href = "https://example.com";
    plain.click();
    const nameless = new FakeAnchor();
    nameless.href = "data:,x";
    nameless.setAttribute("download", "");
    nameless.click();
    await settle(8);
    expect(host().requests("files.save")[1]).toMatchObject({ name: "download" });
    expect(nativeAnchors).toEqual([plain]);
  });

  it("falls back to the browser's download when saving a link fails", async () => {
    const handlers = {
      ...opening().handlers,
      "files.save": () => {
        throw new MistyError("permission_denied", "No.");
      },
    };
    const { host } = await startPage({ page: craftPage(), handlers });
    const link = new FakeAnchor();
    link.href = "data:,x";
    link.download = "x.txt";
    link.click();
    await settle(8);
    expect(host().requests("files.save")).toHaveLength(1);
    expect(nativeAnchors).toEqual([link]);
  });

  it("uses the browser's own pickers and links when it couldn't connect to Misty", async () => {
    await startPage({ page: craftPage(), bridge: { refuse: new Error("no") } });
    const input = new FakeInput();
    input.click();
    const link = new FakeAnchor();
    link.href = "data:,x";
    link.download = "x.txt";
    link.click();
    expect(nativeInputs).toEqual([input]);
    expect(nativeAnchors).toEqual([link]);
  });
});
