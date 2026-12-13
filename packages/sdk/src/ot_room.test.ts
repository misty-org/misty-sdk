import { describe, expect, it } from "vitest";
import { openOtRoom } from "./ot_room.js";
import type { OpenRequest, Transport, TransportConnection, TransportEvents } from "./transport.js";

interface TextOp {
  pos: number;
  text: string;
}

function transformInsert(incoming: TextOp, against: TextOp): TextOp {
  if (against.pos <= incoming.pos) {
    return { pos: incoming.pos + against.text.length, text: incoming.text };
  }
  return incoming;
}

function applyInsert(doc: string, op: TextOp): string {
  return doc.slice(0, op.pos) + op.text + doc.slice(op.pos);
}

function createFakeOpLogHub(): Transport {
  let seq = 0;
  let connCounter = 0;
  const ops: Array<{ seq: number; conn: string; payload: unknown }> = [];
  const peers = new Map<string, TransportEvents>();

  return {
    open(_request: OpenRequest, events: TransportEvents): TransportConnection {
      const id = `c_${++connCounter}`;
      peers.set(id, events);
      queueMicrotask(() => {
        events.opened({
          room: "rm_1",
          role: "edit",
          options: { file: "art_1", mode: "oplog" },
          seats: 32,
          maxBytes: 12 * 1024 * 1024,
          identity: { user_id: id, name: id, tone: null },
          conn: id,
        });
        if (ops.length) events.text({ type: "oplog_ops", ops });
        events.text({ type: "oplog_synced", seq });
        events.text({ type: "oplog_writer", writer: connCounter === 1, has_writer: true });
      });
      return {
        sendText(msg: Record<string, unknown>) {
          queueMicrotask(() => {
            if (msg.type === "oplog_append" && msg.payload) {
              const nextSeq = ++seq;
              ops.push({ seq: nextSeq, conn: id, payload: msg.payload });
              events.text({ type: "oplog_ack", ref: msg.ref, seq: nextSeq });
              for (const [peerId, peer] of peers) {
                if (peerId !== id) {
                  peer.text({ type: "oplog_op", seq: nextSeq, conn: id, payload: msg.payload });
                }
              }
            }
          });
        },
        sendBinary(data: Uint8Array) {
          for (const [peerId, peer] of peers) {
            if (peerId !== id) peer.binary(data);
          }
        },
        close() {
          peers.delete(id);
        },
      };
    },
  };
}

describe("openOtRoom", () => {
  it("converges two peers applying concurrent insertions via deterministic rebase", async () => {
    const transport = createFakeOpLogHub();
    let docA = "hello";
    let docB = "hello";

    const roomA = openOtRoom<TextOp>({
      transport,
      space: "sp_1",
      fileId: "art_1",
      participant: "human",
      transform: transformInsert,
      onRemoteOp: (op) => {
        docA = applyInsert(docA, op);
      },
    });
    const roomB = openOtRoom<TextOp>({
      transport,
      space: "sp_1",
      fileId: "art_1",
      participant: "agent_claude",
      agent: { id: "ag_claude", name: "Claude" },
      transform: transformInsert,
      onRemoteOp: (op) => {
        docB = applyInsert(docB, op);
      },
    });

    await Promise.all([roomA.synced, roomB.synced]);

    const opA: TextOp = { pos: 0, text: "[A]" };
    const opB: TextOp = { pos: 5, text: "[B]" };
    docA = applyInsert(docA, opA);
    docB = applyInsert(docB, opB);

    const [seqA, seqB] = await Promise.all([roomA.sendOp(opA), roomB.sendOp(opB)]);
    expect(seqA).toBe(1);
    expect(seqB).toBe(2);
    expect(docA).toBe("[A]hello[B]");
    expect(docB).toBe("[A]hello[B]");

    roomA.close();
    roomB.close();
  });
});
