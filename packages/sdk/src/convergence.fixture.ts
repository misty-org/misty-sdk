import * as Y from "yjs";

export type Random = () => number;

export function seeded(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

export const between = (random: Random, low: number, high: number) => low + Math.floor(random() * (high - low + 1));

export interface ConvergencePeer {
  index: number;
  doc: Y.Doc;
  online: boolean;
}

export interface EditGenerator {
  name: string;
  setup?(doc: Y.Doc): void;
  edit(peer: ConvergencePeer, random: Random): void | Promise<void>;
  snapshot(doc: Y.Doc): unknown;
  check?(doc: Y.Doc): void;
}

export interface ConvergenceOptions {
  generator: EditGenerator;
  seed: number;
  peers?: number;
  steps?: number;
}

export interface ConvergenceResult {
  seed: number;
  snapshots: unknown[];
  delivered: number;
}

const NETWORK = Symbol("convergence-network");

export async function runConvergence(options: ConvergenceOptions): Promise<ConvergenceResult> {
  const { generator, seed } = options;
  const count = options.peers ?? 3;
  const steps = options.steps ?? 120;
  const random = seeded(seed);
  const peers: ConvergencePeer[] = [];
  const inbox: Uint8Array[][] = [];
  const outbox: Uint8Array[][] = [];
  let delivered = 0;
  const log: Uint8Array[] = [];

  const origin = new Y.Doc();
  generator.setup?.(origin);
  const start = Y.encodeStateAsUpdate(origin);
  origin.destroy();

  for (let index = 0; index < count; index += 1) {
    const doc = new Y.Doc();
    doc.clientID = ((seed * 7919 + index * 104729) % 2147483647) + 1;
    Y.applyUpdate(doc, start, NETWORK);
    const peer: ConvergencePeer = { index, doc, online: true };
    peers.push(peer);
    inbox.push([]);
    outbox.push([]);
    doc.on("update", (update: Uint8Array, from: unknown) => {
      if (from === NETWORK) {
        return;
      }
      outbox[index]!.push(update);
      log.push(update);
    });
  }

  const send = (from: number) => {
    if (!peers[from]!.online) return;
    const updates = outbox[from]!.splice(0);
    for (const update of updates)
      for (let to = 0; to < count; to += 1) if (to !== from) inbox[to]!.push(update);
  };

  const receive = (to: number, all: boolean) => {
    const peer = peers[to]!;
    if (!peer.online) return;
    const box = inbox[to]!;
    if (!box.length) return;
    const take = all ? box.length : between(random, 1, box.length);
    const chosen: Uint8Array[] = [];
    for (let i = 0; i < take; i += 1) chosen.push(box.splice(Math.floor(random() * box.length), 1)[0]!);
    for (const update of chosen) {
      Y.applyUpdate(peer.doc, update, NETWORK);
      delivered += 1;
    }
  };

  const fail = (message: string): never => {
    throw new Error(`${generator.name}, seed ${seed}: ${message}`);
  };

  for (let step = 0; step < steps; step += 1) {
    const roll = random();
    const peer = pick(random, peers);
    if (roll < 0.6) {
      try {
        await generator.edit(peer, random);
      } catch (cause) {
        fail(`an edit by peer ${peer.index} at step ${step} threw: ${cause instanceof Error ? cause.stack : String(cause)}`);
      }
    } else if (roll < 0.75) send(peer.index);
    else if (roll < 0.92) receive(peer.index, false);
    else if (count > 1) {
      peer.online = !peer.online;
      if (peer.online) send(peer.index);
    }
    try {
      generator.check?.(peer.doc);
    } catch (cause) {
      fail(`peer ${peer.index} broke at step ${step}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  for (const peer of peers) peer.online = true;
  for (let round = 0; round < 4; round += 1) {
    for (let index = 0; index < count; index += 1) send(index);
    for (let index = 0; index < count; index += 1) receive(index, true);
  }

  for (const peer of peers) {
    const pending = peer.doc.store.pendingStructs;
    if (pending || peer.doc.store.pendingDs)
      fail(
        `peer ${peer.index} is still waiting on changes it never received (missing ${JSON.stringify(
          pending ? [...pending.missing.entries()] : [],
        )}; it knows ${JSON.stringify([...Y.decodeStateVector(Y.encodeStateVector(peer.doc)).entries()])})`,
      );
  }
  {
    const whole = new Y.Doc();
    Y.applyUpdate(whole, start);
    for (const update of log) Y.applyUpdate(whole, update);
    const known = Y.decodeStateVector(Y.encodeStateVector(whole));
    for (const peer of peers) {
      for (const [client, clock] of Y.decodeStateVector(Y.encodeStateVector(peer.doc))) {
        if ((known.get(client) ?? 0) < clock)
          fail(`peer ${peer.index} holds changes by client ${client} up to ${clock} that only went out up to ${known.get(client) ?? 0}${peer.doc.clientID === client ? " (its own)" : ""}`);
      }
    }
    whole.destroy();
  }
  const snapshots = peers.map((peer) => generator.snapshot(peer.doc));
  const first = JSON.stringify(snapshots[0]);
  snapshots.forEach((snapshot, index) => {
    if (JSON.stringify(snapshot) !== first)
      fail(`peer ${index} ended differently.\npeer 0: ${first}\npeer ${index}: ${JSON.stringify(snapshot)}`);
  });
  for (const peer of peers) {
    try {
      generator.check?.(peer.doc);
    } catch (cause) {
      fail(`peer ${peer.index} ended invalid: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    peer.doc.destroy();
  }
  return { seed, snapshots, delivered };
}

export function convergenceRuns(fallback: number): number {
  const fromEnv = Number(process.env.CONVERGENCE_RUNS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : fallback;
}
