import { sha256Hex } from "./base64.js";
import { MistyError } from "./errors.js";
import { mimeOf, type FileStore, type FileStoreChange, type FileStoreItem } from "./file_store.js";
import { retryDelay } from "./timing.js";
import { readJson, statusError, type TokenSource } from "./transport.js";
import { socketConstructor, type WebSocketConstructor } from "./transport_websocket.js";

export interface ServerFileStoreOptions {
  api: string;
  space: string;
  token: TokenSource;
  name?: string;
  fetch?: typeof fetch;
  WebSocket?: WebSocketConstructor;
}

const DEVICE_NAME = "misty-sdk";

interface ArtifactItem {
  id: string;
  name: string;
  mime?: string;
  size: number;
  current_version: number;
  updated_at?: string;
}

const artifactOf = (value: unknown): ArtifactItem | null => {
  if (typeof value !== "object" || value === null) return null;
  const said = value as Record<string, unknown>;
  if (typeof said.id !== "string" || typeof said.name !== "string") return null;
  return said as unknown as ArtifactItem;
};

export function entryOf(item: ArtifactItem): FileStoreItem {
  const updated = item.updated_at ? Date.parse(item.updated_at) : NaN;
  const version = typeof item.current_version === "number" && item.current_version > 0 ? item.current_version : 0;
  return {
    id: item.id,
    path: `/${item.name}`,
    name: item.name,
    kind: "file",
    size: typeof item.size === "number" ? item.size : 0,
    mtime_ms: Number.isFinite(updated) ? updated : 0,
    state: "downloaded",
    ...(version ? { version, content_version: version } : {}),
  };
}

interface Uploaded {
  upload_id: string;
}

export function serverFileStore(options: ServerFileStoreOptions): FileStore {
  const run: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const api = options.api.replace(/\/+$/, "");
  const artifacts = `${api}/spaces/${encodeURIComponent(options.space)}/artifacts`;
  const device = `dev_${crypto.randomUUID().toLowerCase()}`;
  const deviceName = (options.name?.trim() || DEVICE_NAME).slice(0, 64);
  const watched = new Set<string>();
  const listeners = new Set<(change: FileStoreChange) => void>();
  let socket: WebSocket | null = null;
  let connecting = false;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const call = async (path: string, init: RequestInit = {}, what = "the Space's artifacts"): Promise<Response> => {
    const token = await options.token();
    const response = await run(`${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Misty-Device": device,
        "X-Misty-Device-Name": encodeURIComponent(deviceName),
        ...(init.body !== undefined && typeof init.body === "string" ? { "Content-Type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw statusError(response.status, what);
    }
    return response;
  };
  const json = async (path: string, init?: RequestInit): Promise<Record<string, unknown>> =>
    readJson(await (await call(path, init)).text()) ?? {};
  const fetchItem = async (id: string): Promise<FileStoreItem | null> => {
    try {
      const item = artifactOf(await json(`${artifacts}/${encodeURIComponent(id)}`));
      return item ? entryOf(item) : null;
    } catch (error) {
      if (error instanceof MistyError && error.code === "not_found") return null;
      throw error;
    }
  };

  const upload = async (data: Uint8Array): Promise<Uploaded> => {
    const sha256 = await sha256Hex(data);
    const size = data.byteLength;
    const started = await json(`${artifacts}/uploads`, { method: "POST", body: JSON.stringify({ sha256, size }) });
    const id = typeof started.upload_id === "string" ? started.upload_id : "";
    if (!id) throw new MistyError("internal", "The server didn't start the upload.");
    if (started.present === true) return { upload_id: id };
    const single = started.single as { url?: string; method?: string; headers?: Record<string, string> } | undefined;
    const multipart = started.multipart as
      | { part_size?: number; parts?: { number: number; url: string }[] }
      | undefined;
    let parts: { number: number; etag: string }[] | undefined;
    if (single?.url) {
      const put = await run(single.url, { method: single.method || "PUT", headers: single.headers ?? {}, body: new Uint8Array(data) });
      await put.body?.cancel().catch(() => undefined);
      if (!put.ok) throw statusError(put.status, "the upload");
    } else if (multipart?.parts?.length && multipart.part_size) {
      const partSize = multipart.part_size;
      parts = [];
      for (const part of multipart.parts) {
        const from = (part.number - 1) * partSize;
        const put = await run(part.url, { method: "PUT", body: data.slice(from, from + partSize) });
        await put.body?.cancel().catch(() => undefined);
        if (!put.ok) throw statusError(put.status, "the upload");
        const etag = put.headers.get("ETag");
        if (!etag) throw new MistyError("internal", "The upload's storage didn't name a part.");
        parts.push({ number: part.number, etag });
      }
    } else throw new MistyError("unsupported", "The server didn't say where to upload the file.");
    await call(`${artifacts}/uploads/${encodeURIComponent(id)}/complete`, {
      method: "POST",
      body: JSON.stringify(parts ? { parts } : {}),
    });
    return { upload_id: id };
  };

  const deliver = (change: FileStoreChange) => {
    for (const listener of [...listeners]) listener(change);
  };
  const refetch = (id: string) => {
    fetchItem(id).then(
      (item) => deliver(item ? { items: [item] } : { items: [], removed: [id] }),
      () => undefined,
    );
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void connect();
    }, retryDelay(attempts));
    attempts += 1;
  };
  const changedId = (happened: Record<string, unknown>): string | undefined => {
    if (typeof happened.entity_id === "string") return happened.entity_id;
    const payload = happened.payload as Record<string, unknown> | undefined;
    const artifact = payload?.artifact as Record<string, unknown> | undefined;
    if (typeof artifact?.id === "string") return artifact.id;
    return typeof payload?.id === "string" ? payload.id : undefined;
  };
  const connect = async () => {
    if (socket || connecting || listeners.size === 0) return;
    const Socket = socketConstructor(options.WebSocket);
    if (!Socket) return;
    connecting = true;
    try {
      const { ticket } = (await json(`${api}/realtime/tickets`, { method: "POST", body: "{}" })) as { ticket?: unknown };
      if (typeof ticket !== "string" || listeners.size === 0) return;
      const url = `${api.replace(/^http(s?):/, "ws$1:")}/realtime?ticket=${encodeURIComponent(ticket)}&only=artifact.&live=1`;
      const opened = new Socket(url);
      socket = opened;
      opened.onopen = () => {
        attempts = 0;
        for (const id of watched) refetch(id);
      };
      opened.onmessage = (event: MessageEvent) => {
        if (typeof event.data !== "string") return;
        const said = readJson(event.data);
        if (!said) return;
        if (said.type === "replay") {
          if (said.resync_required === true) for (const id of watched) refetch(id);
          return;
        }
        if (said.type !== "event") return;
        const happened = said.event as Record<string, unknown> | undefined;
        if (!happened || happened.space_id !== options.space) return;
        if (happened.type !== "artifact.changed" && happened.type !== "artifact.deleted") return;
        const id = changedId(happened);
        if (id && watched.has(id)) refetch(id);
      };
      opened.onclose = () => {
        if (socket === opened) socket = null;
        if (listeners.size > 0) later();
      };
      opened.onerror = () => undefined;
    } catch {
      later();
    } finally {
      connecting = false;
    }
  };
  const disconnectIfIdle = () => {
    if (listeners.size > 0) return;
    clearTimeout(timer);
    timer = undefined;
    const was = socket;
    socket = null;
    if (was) {
      was.onclose = null;
      was.close(1000);
    }
  };

  return {
    async entry(fileId) {
      watched.add(fileId);
      return fetchItem(fileId);
    },
    async read(entry) {
      const response = await call(`${artifacts}/${encodeURIComponent(entry.id)}/content`, {}, "the file's content");
      return response.arrayBuffer();
    },
    async write(entry, data) {
      const uploaded = await upload(data);
      const item = artifactOf(
        await json(`${artifacts}/${encodeURIComponent(entry.id)}/versions`, {
          method: "POST",
          body: JSON.stringify({ upload_id: uploaded.upload_id }),
        }),
      );
      if (!item) throw new MistyError("internal", "The server didn't say what it saved.");
      return entryOf(item);
    },
    async copy(entry, name, data) {
      const uploaded = await upload(data);
      const item = artifactOf(
        await json(artifacts, {
          method: "POST",
          body: JSON.stringify({
            id: `art_${crypto.randomUUID().toLowerCase()}`,
            name,
            mime: mimeOf(name || entry.name),
            upload_id: uploaded.upload_id,
          }),
        }),
      );
      if (!item) throw new MistyError("internal", "The server didn't say what it saved.");
      return entryOf(item);
    },
    watch(listener) {
      listeners.add(listener);
      void connect();
      return () => {
        listeners.delete(listener);
        disconnectIfIdle();
      };
    },
  };
}
