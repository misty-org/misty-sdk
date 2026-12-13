import * as Y from "yjs";
import { bytesOf } from "./base64.js";
import type { Unsubscribe } from "./connection.js";
import { MistyError, asMistyError, safely } from "./errors.js";
import type { PlainRoomWireOptions } from "./protocol.js";
import { settledWrites } from "./room.js";
import type { FileRoom, FileRoomOptions, Room, RoomOptions } from "./room.js";
import { openRoomClient, type RoomClient } from "./room_client.js";
import type { RequestTransport, Transport } from "./transport.js";
import type { Identity } from "./types.js";

export interface RoomOpener {
  (key: string, options: FileRoomOptions & { file: string }): FileRoom;
  (key: string, options?: RoomOptions): Room;
  forFile(fileId: string, options?: FileRoomOptions): FileRoom;
}

export interface ReadOptions {
  as?: "doc" | "json";
}

export type RoomEdit = (doc: Y.Doc) => void | Promise<void>;

export interface Rooms {
  room: RoomOpener;
  read(key: string, options?: { as?: "doc" }): Promise<Y.Doc | null>;
  read(key: string, options: { as: "json" }): Promise<Record<string, unknown> | null>;
  change(key: string, edit: RoomEdit, options?: RoomOptions): Promise<void>;
}

const JOIN_BOUND_MS = 60_000;

export function wireOptionsOf(options: RoomOptions & { file?: string; mode?: "yjs" | "oplog" } = {}): PlainRoomWireOptions {
  return {
    ...(options.history === undefined ? {} : { history: options.history }),
    ...(options.gc === undefined ? {} : { gc: options.gc }),
    ...(options.file === undefined ? {} : { file: options.file }),
    ...(options.mode === undefined ? {} : { mode: options.mode }),
  };
}

export function roomOver(client: RoomClient, release: () => void): Room {
  const errorListeners = new Set<(error: MistyError) => void>();
  const stopProblems = client.onProblem((problem) => {
    for (const listener of [...errorListeners]) safely(() => listener(problem));
  });
  let destroyed = false;
  let up = true;
  const stopUp = client.onConnection((connected) => {
    up = connected;
  });
  const stopLost = client.onLost(() => release());
  return {
    id: client.key,
    doc: client.doc,
    awareness: client.awareness,
    synced: client.synced,
    get lost() {
      return client.lost;
    },
    get connected() {
      return !destroyed && client.lost === null && up;
    },
    onLost(listener) {
      return client.onLost(listener);
    },
    onError(listener) {
      errorListeners.add(listener);
      return () => errorListeners.delete(listener);
    },
    onConnection(listener) {
      return client.onConnection(listener);
    },
    history: client.history,
    identity: (clientId) => client.identity(clientId),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopProblems();
      stopLost();
      stopUp();
      errorListeners.clear();
      release();
      client.close();
    },
  };
}

function waitFor(synced: Promise<void>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const bound = setTimeout(() => reject(new MistyError("stalled", "The room didn't connect in time.")), JOIN_BOUND_MS);
    synced.then(
      () => {
        clearTimeout(bound);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(bound);
        reject(asMistyError(error));
      },
    );
  });
}

export interface RoomRequestsOptions {
  space: string;
  request?: RequestTransport;
  join(key: string, options: RoomOptions): Room;
}

export function roomRequests(options: RoomRequestsOptions): Pick<Rooms, "read" | "change"> {
  const { space, request } = options;
  const joined = async <T>(key: string, roomOptions: RoomOptions, use: (room: Room) => Promise<T>): Promise<T> => {
    const room = options.join(key, roomOptions);
    try {
      await waitFor(room.synced);
      return await use(room);
    } finally {
      room.destroy();
    }
  };
  const docFrom = (update: Uint8Array | null) => {
    if (update === null) return null;
    const doc = new Y.Doc({ gc: false });
    Y.applyUpdate(doc, update);
    return doc;
  };
  const read = async (key: string, readOptions: ReadOptions = {}): Promise<Y.Doc | Record<string, unknown> | null> => {
    const json = readOptions.as === "json";
    if (request) {
      const answer = await request.read({ space, key, as: json ? "json" : "update" });
      if (answer === null) return null;
      return json ? (answer as Record<string, unknown>) : docFrom(bytesOf(answer));
    }
    return joined(key, {}, async (room) => {
      if (json) return room.doc.toJSON() as Record<string, unknown>;
      return docFrom(Y.encodeStateAsUpdate(room.doc));
    });
  };
  const change = async (key: string, edit: RoomEdit, roomOptions: RoomOptions = {}): Promise<void> => {
    if (request) {
      const current = await request.read({ space, key, as: "update" });
      const doc = new Y.Doc({ gc: roomOptions.gc ?? true });
      try {
        if (current !== null) Y.applyUpdate(doc, bytesOf(current));
        const before = Y.encodeStateVector(doc);
        await edit(doc);
        const update = Y.encodeStateAsUpdate(doc, before);
        if (sameUpdate(update)) return;
        const wire = wireOptionsOf(roomOptions);
        await request.write({ space, key, update, ...(Object.keys(wire).length ? { options: wire } : {}) });
      } finally {
        doc.destroy();
      }
      return;
    }
    await joined(key, roomOptions, async (room) => {
      await edit(room.doc);
      await settledWrites(room);
    });
  };
  return { read: read as Rooms["read"], change };
}

const EMPTY_UPDATE = Y.encodeStateAsUpdate(new Y.Doc());

const sameUpdate = (update: Uint8Array) =>
  update.length === EMPTY_UPDATE.length && update.every((byte, index) => byte === EMPTY_UPDATE[index]);

export interface DirectRoomsOptions {
  transport: Transport;
  space: string;
  identity: Identity;
}

export interface DirectRooms extends Rooms {
  close(): void;
  onClose(listener: () => void): Unsubscribe;
}

export function directRooms(options: DirectRoomsOptions): DirectRooms {
  const { transport, space, identity } = options;
  const open = new Map<string, () => void>();
  const closeListeners = new Set<() => void>();
  let closed = false;
  const claim = (key: string) => {
    if (closed) throw new MistyError("closed", "This connection is closed.");
    if (open.has(key))
      throw new MistyError("conflict", "This room is already open in this app. Use the open one, or destroy it first.");
  };
  const clientFor = (key: string, wire: PlainRoomWireOptions) =>
    openRoomClient({ transport, space, key, options: wire, identity });
  const plain = (key: string, roomOptions: RoomOptions & { file?: string; mode?: "yjs" | "oplog" } = {}): Room => {
    claim(key);
    const client = clientFor(key, wireOptionsOf(roomOptions));
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      if (open.get(key) === destroy) open.delete(key);
    };
    const room = roomOver(client, release);
    const destroy = () => room.destroy();
    open.set(key, destroy);
    return room;
  };
  const fileRoom = (key: string, fileId: string, roomOptions?: FileRoomOptions): FileRoom => {
    const base = plain(key, { ...roomOptions, file: fileId });
    return {
      ...base,
      fileId,
      get file() {
        return null;
      },
      get format() {
        return null;
      },
      get text() {
        return base.doc.getText("text");
      },
      get writer() {
        return true;
      },
      get loaded() {
        return true;
      },
      get editable() {
        return true;
      },
      get ready() {
        return base.synced;
      },
      onFile() {
        return () => undefined;
      },
      onWriter() {
        return () => undefined;
      },
    };
  };
  const room = ((key: string, roomOptions?: RoomOptions & FileRoomOptions & { file?: string }): Room | FileRoom => {
    if (roomOptions?.file !== undefined) return fileRoom(key, roomOptions.file, roomOptions);
    return plain(key, roomOptions);
  }) as RoomOpener;
  room.forFile = (fileId: string, roomOptions?: FileRoomOptions): FileRoom =>
    fileRoom(`file:${fileId}`, fileId, roomOptions);
  const requests = roomRequests({
    space,
    ...(transport.request ? { request: transport.request } : {}),
    join: (key, roomOptions) => {
      if (closed) throw new MistyError("closed", "This connection is closed.");
      return roomOver(clientFor(key, wireOptionsOf(roomOptions)), () => undefined);
    },
  });
  return {
    room,
    read: requests.read,
    change: requests.change,
    close() {
      if (closed) return;
      closed = true;
      for (const destroy of [...open.values()]) destroy();
      open.clear();
      for (const listener of [...closeListeners]) safely(listener);
      closeListeners.clear();
    },
    onClose(listener) {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
  };
}
