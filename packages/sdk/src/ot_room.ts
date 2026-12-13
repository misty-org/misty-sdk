import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import * as Y from "yjs";
import type { Unsubscribe } from "./connection.js";
import { MistyError, safely } from "./errors.js";
import { identityOf, stopOutdatedCheck } from "./room_client.js";
import type { Transport, TransportConnection } from "./transport.js";
import type { AgentCaller, Identity } from "./types.js";

const MSG_AWARENESS = 1;
const MSG_AWARENESS_QUERY = 3;
const COMPACT_EVERY = 50;

export interface OtEnvelope<TOp> {
  baseRev: number;
  participant: string;
  op: TOp;
}

export interface OtTransform<TOp> {
  transform(incoming: TOp, against: TOp): TOp;
}

export interface OtRoomOptions<TOp> {
  transport: Transport;
  space: string;
  fileId: string;
  key?: string;
  participant: string;
  agent?: AgentCaller;
  transform: OtTransform<TOp>["transform"];
  onSnapshot?: (data: string, seq: number) => void;
  onRemoteOp?: (op: TOp, seq: number, participant: string) => void;
  createSnapshot?: () => string | null;
  onSave?: (snapshot: string) => Promise<void> | void;
  saveQuietMs?: number;
}

export interface OtPeer {
  clientId: number;
  identity: Identity | null;
  presence: Record<string, unknown> | null;
}

export interface OtRoomClient<TOp> {
  readonly key: string;
  readonly fileId: string;
  readonly awareness: Awareness;
  readonly synced: Promise<void>;
  readonly rev: number;
  readonly writer: boolean;
  readonly editable: boolean;
  sendOp(op: TOp): Promise<number>;
  setPresence(presence: Record<string, unknown> | null): void;
  peers(): OtPeer[];
  onSynced(listener: () => void): Unsubscribe;
  onError(listener: (error: MistyError) => void): Unsubscribe;
  close(): void;
}

interface PendingOp<TOp> {
  ref: string;
  op: TOp;
  resolve: (seq: number) => void;
  reject: (error: Error) => void;
}

interface CommittedOp<TOp> {
  seq: number;
  op: TOp;
}

function encodeAwarenessFrame(update: Uint8Array): Uint8Array {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_AWARENESS);
  encoding.writeVarUint8Array(enc, update);
  return encoding.toUint8Array(enc);
}

function encodeAwarenessQuery(): Uint8Array {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_AWARENESS_QUERY);
  return encoding.toUint8Array(enc);
}

export function openOtRoom<TOp>(options: OtRoomOptions<TOp>): OtRoomClient<TOp> {
  const key = options.key ?? `file:${options.fileId}`;
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  stopOutdatedCheck(awareness);

  let closed = false;
  let serverRev = 0;
  let editable = true;
  let isWriter = false;
  let conn: TransportConnection | null = null;
  let inflight: PendingOp<TOp> | null = null;
  const pending: PendingOp<TOp>[] = [];
  const history: CommittedOp<TOp>[] = [];
  let opsSinceSnapshot = 0;
  let refCounter = 0;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  let resolveSynced!: () => void;
  let rejectSynced!: (err: Error) => void;
  let hasSynced = false;
  const synced = new Promise<void>((resolve, reject) => {
    resolveSynced = resolve;
    rejectSynced = reject;
  });

  const syncListeners = new Set<() => void>();
  const errorListeners = new Set<(err: MistyError) => void>();

  const emitError = (err: MistyError) => {
    for (const listener of [...errorListeners]) safely(() => listener(err));
  };

  const scheduleSave = () => {
    if (!isWriter || !options.createSnapshot || !options.onSave) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (closed || !isWriter) return;
      const data = options.createSnapshot?.();
      if (data) void Promise.resolve(options.onSave?.(data)).catch(() => undefined);
    }, options.saveQuietMs ?? 5000);
  };

  const maybeCompact = () => {
    if (!isWriter || !conn || !options.createSnapshot) return;
    if (opsSinceSnapshot < COMPACT_EVERY || serverRev <= 0) return;
    const data = options.createSnapshot();
    if (!data) return;
    opsSinceSnapshot = 0;
    conn.sendText({ type: "oplog_snapshot", covers: serverRev, data });
  };

  const flush = () => {
    if (closed || !conn || !hasSynced || inflight || pending.length === 0) return;
    inflight = pending.shift()!;
    const envelope: OtEnvelope<TOp> = {
      baseRev: serverRev,
      participant: options.participant,
      op: inflight.op,
    };
    conn.sendText({
      type: "oplog_append",
      ref: inflight.ref,
      payload: envelope,
    });
  };

  const recordHistory = (seq: number, op: TOp) => {
    history.push({ seq, op });
    if (history.length > 500) history.splice(0, history.length - 500);
  };

  const applyRemote = (seq: number, envelope: OtEnvelope<TOp>) => {
    let op = envelope.op;
    for (const past of history) {
      if (past.seq > envelope.baseRev && past.seq < seq) {
        op = options.transform(op, past.op);
      }
    }
    if (inflight) {
      const nextInflight = options.transform(inflight.op, op);
      op = options.transform(op, inflight.op);
      inflight.op = nextInflight;
    }
    for (const item of pending) {
      const nextPending = options.transform(item.op, op);
      op = options.transform(op, item.op);
      item.op = nextPending;
    }
    serverRev = Math.max(serverRev, seq);
    recordHistory(seq, op);
    opsSinceSnapshot++;
    options.onRemoteOp?.(op, seq, envelope.participant);
    maybeCompact();
    scheduleSave();
  };

  const onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin === "remote" || !conn || closed) return;
    const changed = [...added, ...updated, ...removed];
    if (!changed.length) return;
    conn.sendBinary(encodeAwarenessFrame(encodeAwarenessUpdate(awareness, changed)));
  };
  awareness.on("update", onAwarenessUpdate);

  const handleText = (msg: Record<string, unknown>) => {
    switch (msg.type) {
      case "oplog_snapshot":
        if (typeof msg.seq === "number" && typeof msg.data === "string") {
          serverRev = msg.seq;
          history.length = 0;
          options.onSnapshot?.(msg.data, msg.seq);
        }
        break;
      case "oplog_ops":
        if (Array.isArray(msg.ops)) {
          for (const entry of msg.ops as Array<{ seq: number; payload: OtEnvelope<TOp> }>) {
            if (entry.seq > serverRev && entry.payload) applyRemote(entry.seq, entry.payload);
          }
        }
        break;
      case "oplog_synced":
        if (typeof msg.seq === "number") serverRev = Math.max(serverRev, msg.seq);
        if (!hasSynced) {
          hasSynced = true;
          resolveSynced();
          for (const listener of [...syncListeners]) safely(listener);
        }
        flush();
        break;
      case "oplog_op":
        if (typeof msg.seq === "number" && msg.payload) {
          applyRemote(msg.seq, msg.payload as OtEnvelope<TOp>);
        }
        break;
      case "oplog_ack":
        if (inflight && typeof msg.seq === "number") {
          const acked = inflight;
          inflight = null;
          serverRev = Math.max(serverRev, msg.seq);
          recordHistory(msg.seq, acked.op);
          opsSinceSnapshot++;
          acked.resolve(msg.seq);
          maybeCompact();
          scheduleSave();
          flush();
        }
        break;
      case "oplog_writer":
        isWriter = msg.writer === true;
        break;
      case "error":
        emitError(new MistyError(msg.code === "read_only" ? "read_only" : "internal", String(msg.message ?? "Room error")));
        if (inflight) {
          const failed = inflight;
          inflight = null;
          failed.reject(new MistyError("read_only", String(msg.message ?? "Operation rejected")));
        }
        break;
    }
  };

  const handleBinary = (data: Uint8Array) => {
    const dec = decoding.createDecoder(data);
    const kind = decoding.readVarUint(dec);
    if (kind === MSG_AWARENESS) {
      applyAwarenessUpdate(awareness, decoding.readVarUint8Array(dec), "remote");
    }
  };

  conn = options.transport.open(
    {
      space: options.space,
      key,
      options: { file: options.fileId, mode: "oplog" },
    },
    {
      opened: (info) => {
        editable = info.role !== "view";
        conn?.sendBinary(encodeAwarenessQuery());
      },
      text: handleText,
      binary: handleBinary,
      closed: (code, reason) => {
        conn = null;
        const err = new MistyError("closed", reason || `Room closed (${code})`);
        if (!hasSynced) rejectSynced(err);
        if (inflight) {
          inflight.reject(err);
          inflight = null;
        }
        while (pending.length) pending.shift()!.reject(err);
      },
    },
  );

  return {
    key,
    fileId: options.fileId,
    awareness,
    synced,
    get rev() {
      return serverRev;
    },
    get writer() {
      return isWriter;
    },
    get editable() {
      return editable;
    },
    sendOp(op) {
      if (closed) return Promise.reject(new MistyError("closed", "The room is closed."));
      if (!editable) return Promise.reject(new MistyError("read_only", "This room is read-only."));
      return new Promise<number>((resolve, reject) => {
        pending.push({ ref: `op_${++refCounter}`, op, resolve, reject });
        flush();
      });
    },
    setPresence(presence) {
      if (closed) return;
      if (presence === null) {
        awareness.setLocalState(null);
        return;
      }
      awareness.setLocalState({
        presence,
        ...(options.agent ? { agent: options.agent.id, agent_identity: { id: options.agent.id, name: options.agent.name } } : {}),
      });
    },
    peers() {
      const out: OtPeer[] = [];
      for (const [clientId, state] of awareness.getStates()) {
        if (clientId === doc.clientID || !state) continue;
        const record = state as Record<string, unknown>;
        out.push({
          clientId,
          identity: identityOf(record),
          presence: (record.presence as Record<string, unknown> | null) ?? null,
        });
      }
      return out;
    },
    onSynced(listener) {
      syncListeners.add(listener);
      if (hasSynced) safely(listener);
      return () => syncListeners.delete(listener);
    },
    onError(listener) {
      errorListeners.add(listener);
      return () => errorListeners.delete(listener);
    },
    close() {
      if (closed) return;
      closed = true;
      if (saveTimer) clearTimeout(saveTimer);
      removeAwarenessStates(awareness, [doc.clientID], "destroy");
      awareness.off("update", onAwarenessUpdate);
      awareness.destroy();
      doc.destroy();
      conn?.close();
      conn = null;
      syncListeners.clear();
      errorListeners.clear();
    },
  };
}
