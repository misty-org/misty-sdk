import { afterEach, describe, expect, it, vi } from "vitest";
import { serverFileStore } from "./file_store_server.js";
import type { FileEntry, FileStoreChange } from "./file_store.js";
import type { WebSocketConstructor } from "./transport_websocket.js";

const API = "https://misty.example/api/";
const ARTIFACTS = "https://misty.example/api/spaces/space%201/artifacts";

interface Asked {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Route = (asked: Asked) => Response | undefined;

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

const artifact = (id: string, version: number, over: Record<string, unknown> = {}) => ({
  id,
  name: `${id}.txt`,
  mime: "text/plain",
  size: 3,
  current_version: version,
  updated_at: "2026-11-30T10:00:00Z",
  ...over,
});

function fakeServer(routes: Route[]) {
  const asked: Asked[] = [];
  const run = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const body = init.body;
    const one: Asked = {
      url: String(input),
      method: init.method ?? "GET",
      headers: (init.headers as Record<string, string>) ?? {},
      body: typeof body === "string" ? JSON.parse(body) : body,
    };
    asked.push(one);
    for (const route of routes) {
      const answer = route(one);
      if (answer) return answer;
    }
    return new Response("missing", { status: 404 });
  });
  return { run: run as unknown as typeof fetch, asked };
}

const at = (method: string, url: string, answer: (asked: Asked) => Response): Route => (asked) =>
  asked.method === method && asked.url === url ? answer(asked) : undefined;

function socketKind() {
  const made: FakeSocket[] = [];
  class FakeSocket {
    closedWith: number | undefined;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly url: string) {
      made.push(this);
    }
    close(code?: number) {
      this.closedWith = code;
    }
    say(value: unknown) {
      this.onmessage?.({ data: typeof value === "string" ? value : JSON.stringify(value) });
    }
  }
  return { Socket: FakeSocket as unknown as WebSocketConstructor, made };
}

const entry: FileEntry = { id: "a1", path: "/a1.txt", name: "a1.txt", kind: "file", size: 3, mtime_ms: 0, state: "downloaded" };

const flush = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("serverFileStore", () => {
  it("looks up an artifact as a file entry, signed in as this device", async () => {
    const server = fakeServer([at("GET", `${ARTIFACTS}/a1`, () => json(artifact("a1", 4)))]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", name: "  Ana's laptop  ", fetch: server.run });
    await expect(store.entry("a1")).resolves.toEqual({
      id: "a1",
      path: "/a1.txt",
      name: "a1.txt",
      kind: "file",
      size: 3,
      mtime_ms: Date.parse("2026-11-30T10:00:00Z"),
      state: "downloaded",
      version: 4,
      content_version: 4,
    });
    const headers = server.asked[0].headers;
    expect(headers.Authorization).toBe("Bearer tok");
    expect(headers["X-Misty-Device"]).toMatch(/^dev_[0-9a-f-]{36}$/);
    expect(headers["X-Misty-Device-Name"]).toBe(encodeURIComponent("Ana's laptop"));
  });

  it("reads an artifact with no version or date as version none", async () => {
    const server = fakeServer([
      at("GET", `${ARTIFACTS}/b1`, () => json({ id: "b1", name: "b1.txt", size: "x", current_version: 0 })),
      at("GET", `${ARTIFACTS}/c1`, () => json({ name: "c1.txt" })),
    ]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run });
    await expect(store.entry("b1")).resolves.toEqual({
      id: "b1",
      path: "/b1.txt",
      name: "b1.txt",
      kind: "file",
      size: 0,
      mtime_ms: 0,
      state: "downloaded",
    });
    await expect(store.entry("c1")).resolves.toBeNull();
    expect(server.asked[0].headers["X-Misty-Device-Name"]).toBe("misty-sdk");
  });

  it("finds no file the server doesn't have, and passes on other refusals", async () => {
    const server = fakeServer([at("GET", `${ARTIFACTS}/secret`, () => new Response("no", { status: 403 }))]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run });
    await expect(store.entry("gone")).resolves.toBeNull();
    await expect(store.entry("secret")).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("reads an artifact's content", async () => {
    const server = fakeServer([
      at("GET", `${ARTIFACTS}/a1/content`, () => new Response(new Uint8Array([1, 2, 3]))),
      at("GET", `${ARTIFACTS}/b1/content`, () => new Response("down", { status: 503 })),
    ]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run });
    expect(new Uint8Array(await store.read(entry))).toEqual(new Uint8Array([1, 2, 3]));
    await expect(store.read({ ...entry, id: "b1" })).rejects.toMatchObject({
      code: "internal",
      message: expect.stringContaining("the file's content (503)"),
    });
  });

  it("saves a new version by uploading the bytes, then naming the upload", async () => {
    const server = fakeServer([
      at("POST", `${ARTIFACTS}/uploads`, () =>
        json({ upload_id: "up 1", single: { url: "https://bucket.example/put", headers: { "x-amz": "1" } } }),
      ),
      at("PUT", "https://bucket.example/put", () => new Response(null, { status: 200 })),
      at("POST", `${ARTIFACTS}/uploads/up%201/complete`, () => json({})),
      at("POST", `${ARTIFACTS}/a1/versions`, () => json(artifact("a1", 5))),
    ]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run });
    const saved = await store.write(entry, new TextEncoder().encode("abc"), 4);
    expect(saved).toMatchObject({ id: "a1", version: 5 });
    expect(server.asked.map((asked) => `${asked.method} ${asked.url}`)).toEqual([
      `POST ${ARTIFACTS}/uploads`,
      "PUT https://bucket.example/put",
      `POST ${ARTIFACTS}/uploads/up%201/complete`,
      `POST ${ARTIFACTS}/a1/versions`,
    ]);
    expect(server.asked[0].body).toEqual({
      sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      size: 3,
    });
    expect(server.asked[0].headers["Content-Type"]).toBe("application/json");
    expect(server.asked[1].headers).toEqual({ "x-amz": "1" });
    expect(server.asked[2].body).toEqual({});
    expect(server.asked[3].body).toEqual({ upload_id: "up 1" });
  });

  it("skips sending bytes the server already has", async () => {
    const server = fakeServer([
      at("POST", `${ARTIFACTS}/uploads`, () => json({ upload_id: "up1", present: true })),
      at("POST", `${ARTIFACTS}/a1/versions`, () => json(artifact("a1", 2))),
    ]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run });
    await expect(store.write(entry, new Uint8Array([1]), 1)).resolves.toMatchObject({ version: 2 });
    expect(server.asked).toHaveLength(2);
  });

  it("uploads a large file in parts and completes it with their tags", async () => {
    const server = fakeServer([
      at("POST", `${ARTIFACTS}/uploads`, () =>
        json({
          upload_id: "up1",
          multipart: {
            part_size: 2,
            parts: [
              { number: 1, url: "https://bucket.example/1" },
              { number: 2, url: "https://bucket.example/2" },
            ],
          },
        }),
      ),
      (asked) =>
        asked.method === "PUT" ? new Response(null, { headers: { ETag: `"${asked.url.slice(-1)}"` } }) : undefined,
      at("POST", `${ARTIFACTS}/uploads/up1/complete`, () => json({})),
      at("POST", `${ARTIFACTS}/a1/versions`, () => json(artifact("a1", 3))),
    ]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run });
    await store.write(entry, new Uint8Array([1, 2, 3]), 2);
    const puts = server.asked.filter((asked) => asked.method === "PUT");
    expect(puts.map((put) => [...(put.body as Uint8Array)])).toEqual([[1, 2], [3]]);
    expect(server.asked[3].body).toEqual({ parts: [{ number: 1, etag: '"1"' }, { number: 2, etag: '"2"' }] });
  });

  it("fails a save the storage or the server refuses", async () => {
    const started = (value: unknown) => at("POST", `${ARTIFACTS}/uploads`, () => json(value));
    const write = async (routes: Route[]) => {
      const server = fakeServer(routes);
      return serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run }).write(entry, new Uint8Array([1]), 1);
    };
    await expect(write([started({})])).rejects.toMatchObject({ code: "internal", message: "The server didn't start the upload." });
    await expect(write([started({ upload_id: "u" })])).rejects.toMatchObject({ code: "unsupported" });
    await expect(
      write([started({ upload_id: "u", single: { url: "https://b/put" } }), at("PUT", "https://b/put", () => new Response(null, { status: 403 }))]),
    ).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("the upload") });
    await expect(
      write([
        started({ upload_id: "u", multipart: { part_size: 1, parts: [{ number: 1, url: "https://b/1" }] } }),
        at("PUT", "https://b/1", () => new Response(null, { status: 500 })),
      ]),
    ).rejects.toMatchObject({ code: "internal" });
    await expect(
      write([
        started({ upload_id: "u", multipart: { part_size: 1, parts: [{ number: 1, url: "https://b/1" }] } }),
        at("PUT", "https://b/1", () => new Response(null)),
      ]),
    ).rejects.toMatchObject({ message: "The upload's storage didn't name a part." });
    await expect(
      write([
        started({ upload_id: "u", present: true }),
        at("POST", `${ARTIFACTS}/a1/versions`, () => new Response("changed", { status: 409 })),
      ]),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      write([started({ upload_id: "u", present: true }), at("POST", `${ARTIFACTS}/a1/versions`, () => json({ ok: true }))]),
    ).rejects.toMatchObject({ message: "The server didn't say what it saved." });
    await expect(
      write([started({ upload_id: "u", present: true }), at("POST", `${ARTIFACTS}/a1/versions`, () => new Response("too big", { status: 413 }))]),
    ).rejects.toMatchObject({ code: "too_large" });
  });

  it("keeps a conflicting copy as a new artifact of its own", async () => {
    const server = fakeServer([
      at("POST", `${ARTIFACTS}/uploads`, () => json({ upload_id: "up1", present: true })),
      at("POST", ARTIFACTS, (asked) =>
        json(artifact("art_new", 1, { name: (asked.body as { name: string }).name })),
      ),
    ]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run });
    const copy = await store.copy(entry, "a1 (conflicted copy).md", new Uint8Array([1]));
    expect(copy).toMatchObject({ id: "art_new", name: "a1 (conflicted copy).md", version: 1 });
    expect(server.asked[1].body).toEqual({
      id: expect.stringMatching(/^art_[0-9a-f-]{36}$/),
      name: "a1 (conflicted copy).md",
      mime: "text/markdown",
      upload_id: "up1",
    });
    await store.copy(entry, "", new Uint8Array([1]));
    expect((server.asked[3].body as { mime: string }).mime).toBe("text/plain");

    const empty = fakeServer([
      at("POST", `${ARTIFACTS}/uploads`, () => json({ upload_id: "up1", present: true })),
      at("POST", ARTIFACTS, () => json([])),
    ]);
    await expect(
      serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: empty.run }).copy(entry, "x", new Uint8Array()),
    ).rejects.toMatchObject({ code: "internal" });
  });

  it("hears the watched files change live, and stops listening when nobody watches", async () => {
    let version = 1;
    let deleted = false;
    const { Socket, made } = socketKind();
    const server = fakeServer([
      at("POST", "https://misty.example/api/realtime/tickets", () => json({ ticket: "t 1" })),
      at("GET", `${ARTIFACTS}/a1`, () => (deleted ? new Response("gone", { status: 404 }) : json(artifact("a1", version)))),
      at("GET", `${ARTIFACTS}/b1`, () => json(artifact("b1", 7))),
    ]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run, WebSocket: Socket });
    await store.entry("a1");
    await store.entry("b1");
    const heard: FileStoreChange[] = [];
    const stop = store.watch((change) => heard.push(change));
    await flush();
    const socket = made[0] as unknown as InstanceType<typeof Socket> & {
      url: string;
      say(value: unknown): void;
      onopen: () => void;
      closedWith?: number;
    };
    expect(socket.url).toBe("wss://misty.example/api/realtime?ticket=t%201&only=artifact.&live=1");
    expect(server.asked.find((asked) => asked.url.endsWith("/realtime/tickets"))?.body).toEqual({});
    socket.onopen();
    await flush();
    expect(heard.map((change) => change.items.map((item) => item.id))).toEqual([["a1"], ["b1"]]);
    heard.length = 0;

    version = 2;
    socket.say({ type: "event", event: { type: "artifact.changed", space_id: "space 1", entity_id: "a1" } });
    socket.say({ type: "event", event: { type: "artifact.changed", space_id: "space 1", payload: { artifact: { id: "b1" } } } });
    socket.say({ type: "event", event: { type: "artifact.changed", space_id: "other", entity_id: "a1" } });
    socket.say({ type: "event", event: { type: "member.joined", space_id: "space 1", entity_id: "a1" } });
    socket.say({ type: "event", event: { type: "artifact.changed", space_id: "space 1", entity_id: "z9" } });
    socket.say({ type: "event", event: { type: "artifact.changed", space_id: "space 1", payload: {} } });
    socket.say({ type: "event" });
    socket.say({ type: "hello" });
    socket.say("{oops");
    socket.onmessage?.({ data: new ArrayBuffer(1) });
    await flush();
    expect(heard).toEqual([
      { items: [expect.objectContaining({ id: "a1", version: 2 })] },
      { items: [expect.objectContaining({ id: "b1", version: 7 })] },
    ]);
    heard.length = 0;

    deleted = true;
    socket.say({ type: "event", event: { type: "artifact.deleted", space_id: "space 1", payload: { id: "a1" } } });
    await flush();
    expect(heard).toEqual([{ items: [], removed: ["a1"] }]);
    heard.length = 0;

    socket.say({ type: "replay", resync_required: false });
    await flush();
    expect(heard).toEqual([]);
    socket.say({ type: "replay", resync_required: true });
    await flush();
    expect(heard).toHaveLength(2);

    stop();
    expect(socket.closedWith).toBe(1000);
    expect(socket.onclose).toBeNull();
  });

  it("dials the realtime socket again after it drops or the ticket fails", async () => {
    const { Socket, made } = socketKind();
    let tickets = 0;
    const server = fakeServer([
      at("POST", "https://misty.example/api/realtime/tickets", () => {
        tickets += 1;
        return tickets === 1 ? new Response("busy", { status: 503 }) : json({ ticket: `t${tickets}` });
      }),
    ]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run, WebSocket: Socket });
    const stop = store.watch(() => undefined);
    await vi.waitFor(() => expect(made).toHaveLength(1), { timeout: 2_000 });
    (made[0] as unknown as { onclose: () => void }).onclose();
    await vi.waitFor(() => expect(made).toHaveLength(2), { timeout: 2_000 });
    expect((made[1] as unknown as { url: string }).url).toContain("ticket=t3");
    stop();
  });

  it("waits without a socket when the server gives no ticket or the runtime has no WebSocket", async () => {
    const { Socket, made } = socketKind();
    const server = fakeServer([at("POST", "https://misty.example/api/realtime/tickets", () => json({ ticket: 5 }))]);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: server.run, WebSocket: Socket });
    const stop = store.watch(() => undefined);
    await flush();
    expect(made).toHaveLength(0);
    stop();

    vi.stubGlobal("WebSocket", undefined);
    const bare = fakeServer([]);
    const plain = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: bare.run });
    plain.watch(() => undefined)();
    await flush();
    expect(bare.asked).toHaveLength(0);
  });

  it("drops a ticket that arrives after everyone stopped watching", async () => {
    const { Socket, made } = socketKind();
    let give!: (response: Response) => void;
    const run = vi.fn(() => new Promise<Response>((resolve) => (give = resolve)));
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok", fetch: run as unknown as typeof fetch, WebSocket: Socket });
    store.watch(() => undefined)();
    await flush();
    give(json({ ticket: "late" }));
    await flush();
    expect(made).toHaveLength(0);
    expect(run).toHaveBeenCalledOnce();
  });

  it("uses the runtime's fetch when none is given", async () => {
    const run = vi.fn(async () => json(artifact("a1", 1)));
    vi.stubGlobal("fetch", run);
    const store = serverFileStore({ api: API, space: "space 1", token: async () => "tok" });
    await expect(store.entry("a1")).resolves.toMatchObject({ id: "a1" });
    expect(run).toHaveBeenCalledWith(`${ARTIFACTS}/a1`, expect.objectContaining({ headers: expect.any(Object) }));
  });
});
