import { Connection } from "./connection.js";
import type { Frame } from "./protocol.js";

export function pair(timeoutMs?: number) {
  const { port1, port2 } = new MessageChannel();
  const connection = new Connection(port1, { timeoutMs });
  const received: Frame[] = [];
  port2.onmessage = (event) => received.push(event.data as Frame);
  const wait = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
  return { connection, host: port2, received, wait };
}
