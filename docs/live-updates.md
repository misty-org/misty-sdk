---
title: Live updates
order: 12
---

# Live updates

Some apps have no document to share: a poll, a game of chess, a sign-up sheet, a scoreboard. They need only to
say what happened and hear what everyone else said, as webxdc's `sendUpdate` and `setUpdateListener` do.
`misty.updates(key)` is that, on top of a [live room](live-rooms.md): every update anyone sends is kept in the
room, in one order everyone shares, so someone who opens the app later gets the whole story, then each new update
as it comes.

```ts
const moves = misty.updates<Move>("chess");

moves.onUpdate(({ payload, from }) => {
  board.play(payload);
  status.textContent = `${from?.name ?? "Someone"} played ${payload.san}`;
});

moves.send({ san: "e4" });
```

- `send(payload)` keeps one update in the room and sends it to everyone in it, this copy of the app included. The
  payload is any JSON value, at most 128 KB of it; anything else throws a `MistyError` (`invalid`, or
  `too_large`).
- `onUpdate(listener)` hears every update as it reaches this copy: on joining, the ones kept before it (once the
  room has synced), then each new one, the app's own sends too. It returns a function that stops listening.
- `history()` is every update kept so far, oldest first.
- `synced` resolves once the room's current state has arrived; `room` is the room underneath.
- `destroy()` stops listening and leaves the room.

Each update is `{ payload, from, at }`:

| Field | What it is |
| --- | --- |
| `payload` | What was sent, as a copy: change it and nothing else changes |
| `from` | Who sent it: `{ user_id, name }`, with `agent: { id, name }` when an agent sent it, `name` then being the agent's |
| `at` | When it was sent, in milliseconds by the sender's clock |

`from` is what the sender's copy of the app wrote, like everything else in the room's document. To trust a name
for someone in the room now, read it from `room.identity(clientId)`, which Misty stamps.

## Joining late

Updates are never taken out of the room, so the history is the app's state: replay it, then follow along. Listen
before the room syncs and the history arrives through the listener; listen after, and read `history()` first:

```ts
const votes = misty.updates<{ option: string }>("lunch-poll");
await votes.synced;
const tally = new Map<string, number>();
const count = ({ payload }: { payload: { option: string } }) =>
  tally.set(payload.option, (tally.get(payload.option) ?? 0) + 1);
votes.history().forEach(count);
votes.onUpdate(count);
```

Two updates sent at the same moment by two people end up in the same order for everyone, which may not be the order
either of them heard them in. An app whose state depends on the order (a game's turns) replays `history()` to
settle it, or makes each update carry what it follows (a move number) so a late one can be told apart.

## From an agent

An agent's update carries the agent, so everyone sees it came from "Ana's agent" rather than Ana. In a tool,
pass the agent that made the call (`agentOfCall`, or an integration's `call.agent`):

```ts
server.registerTool("vote", schema, async (args, extra) => {
  votes.send({ option: args.option }, { agent: agentOfCall(extra) });
  return { content: [{ type: "text", text: `Voted for ${args.option}.` }] };
});
```

The update is written from the agent's own place in the room ([`joinAsAgent`](agents-in-rooms.md)), so its
`from` names the agent and its owner, and its presence shows in the room while it works. With no agent (`null`),
the update is the person's.

## In a room the app already has

`misty.updates(key)` opens a room of its own, under the key it's given. To keep updates beside a document in a
room the app has already opened, use `updatesIn(room)`, which keeps them in the room's `updates` array (`name`
picks another). Its `destroy()` leaves the room open.

```ts
import { updatesIn } from "@misty/sdk";

const room = misty.room("board");
const chat = updatesIn<{ text: string }>(room, { name: "chat" });
```

## Outside Misty

A client from [`connect({ server, space })`](outside-misty.md) has `updates(key)` too, so a bot or a script can
send and hear the same updates as the app.
