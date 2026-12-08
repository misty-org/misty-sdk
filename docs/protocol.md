---
title: Wire protocol
order: 9
---

# Wire protocol

This is the contract between an app and Misty. `@misty/sdk` is one client of it; an app written in any language
(Rust or Go compiled to WebAssembly, a page with no build step) can speak it directly. What is written here is
kept: Misty speaks every version it ever shipped, and a version only grows by new calls and topics, which an app
finds by asking.

## Connecting

Misty gives every app page `window.misty`, set before the app's code runs and never replaced:

```ts
interface MistyBridge {
  connect(): Promise<{ channel: Channel; version: number; versions?: number[] }>;
  onRestart(listener: (connection: { channel: Channel; version: number; versions?: number[] }) => void): () => void;
}
interface Channel {
  postMessage(frame: Frame): void;
  onmessage: ((event: { data: Frame }) => void) | null;
  start(): void;
  close(): void;
}
```

`connect()` opens a channel of the app's own and resolves once Misty has started the app. `versions` lists every
protocol version this Misty speaks; `version` is the newest. The app picks the highest version both sides speak
(from `versions`, or `[version]` when there is no list) and sends every frame after that on the channel. Any number
of channels may be open on one page (the SDK, a library's own client, an integration), each with its own ids; a
page that speaks none of the versions closes its channel.

For an app built before `window.misty`, Misty also posts the older start message to the page's own window,
`{ "type": "misty:init", "version": 1, "versions": [1] }` with a `MessagePort` in `event.ports[0]`, again once the
page has loaded if nothing spoke on the first, and a new one when it restarts the app's channel. Each port is a
channel of its own, like one from `connect()`.

## Frames

Every message on the channel is one frame, an object with a `t` field. Ids are integers the sender of a `req` or
`sub` picks, unique on the channel.

| Frame | From | Meaning |
| --- | --- | --- |
| `{ t: "req", id, method, params? }` | app | Call a method |
| `{ t: "res", id, ok: true, result? }` | Misty | The call's result |
| `{ t: "res", id, ok: false, error }` | Misty | The call failed |
| `{ t: "sub", id, topic, params? }` | app | Start a subscription |
| `{ t: "evt", id, data }` | Misty | A subscription's value: its current one first, then each change |
| `{ t: "end", id, error? }` | Misty | The subscription stopped on its own, and why |
| `{ t: "unsub", id }` | app | Stop a subscription; Misty sends nothing after it |
| `{ t: "mcp", message }` | both | One JSON-RPC message of the app's MCP server |

An `error` is `{ code, message }`, `code` one of `permission_denied`, `not_found`, `conflict`, `invalid`,
`unsupported`, `cancelled`, `closed` or `internal`. `message` is a sentence for a person.

Bytes (room updates, file contents) are binary: `Uint8Array` or `ArrayBuffer` in a structured clone, as
`postMessage` carries them. However Misty carries a frame underneath (the native channel encodes binary fields and moves large
bytes out of band), the page sees the same frames. A frame Misty can't deliver fails its call with an error rather
than going missing.

Unknown frame types, and fields a side doesn't know, are ignored. That is how the protocol grows.

## Hello

The app's first call is `hello`:

```json
{ "t": "req", "id": 1, "method": "hello", "params": { "sdk": "my-app/1.0", "protocol": 1, "versions": [1] } }
```

The result is the app's context:

| Field | What it is |
| --- | --- |
| `app_id` | The app's id |
| `space` | `{ id, name, description?, is_mod }`: the Space the person's window shows, and whether they moderate it |
| `me` | `{ user_id, name, role, avatar_version?, tone? }`: the person using the app; `tone` is their avatar color |
| `theme` | `{ mode, tokens, fonts: { sans, mono, css? } }` |
| `route` | `{ path, params }`: the app's own address inside the Space |
| `permissions` | What the person approved when they installed the app on their computer, of `files`, `chat.post`, `rooms`, `members`, `calls`: never more than the manifest asks, and possibly less |
| `protocol` | The version this connection speaks |
| `versions` | Every version this Misty speaks |
| `offers` | `{ calls: string[], topics: string[] }`: everything this Misty answers |

A Misty that sends no `offers` answers the first version's calls and topics, the ones below not marked as added
later. Before using anything newer, look it up in `offers`; a call Misty doesn't answer fails with `unsupported`.
Besides calls and topics, `offers` may name features of a topic: `room.connection` and `room.problem` (added) say
Misty sends the room events of those names.

Treat `permissions` as a hint for what to show, not a promise: a call can still fail with `permission_denied`,
for instance after the person removes the app or a newer version asks for more.

## Restarts and time limits

Misty may start the app's channel again (when its own side of the app restarts). Every open channel is then dead,
and each `onRestart` listener gets a new one: the app moves to it, says `hello` again, sends `sub` again for every
subscription it keeps, with the same ids, and then the calls that waited. Calls that were waiting on the old
channel get no answer; treat them as failed. If the new `hello` names another app, Space or person, the app closes.

Misty answers every call; an app should still give up on one that takes far too long (the SDK waits a minute for
most calls, longer for picking and moving files and for room syncs) and treat it as failed.

## Calls

Each needs the permission in its row; a call outside what was approved fails with `permission_denied`.

| Method | Permission | Params | Result |
| --- | --- | --- | --- |
| `hello` | | `{ sdk, protocol, versions? }` | The context above |
| `route.navigate` | | `{ route: { path, params }, replace? }` | |
| `members.list` | `members` | | `Member[]`: `{ user_id, name, role, avatar_version?, joined_at, tone? }` |
| `members.mentionables` | `members` | `{ query }` | `{ kind: "member" \| "role", id, name }[]`, at most 20 |
| `chat.post` | `chat.post` | `{ target, spans, card? }` | `{ message_id }` |
| `chat.open` | `chat.post` | `target` | |
| `chat.notify` | `chat.post` | `{ user_id, text, route? }` | |
| `files.pick` | `files` | `{ accept?, multiple? }` | `FileRef[]` (empty when the person cancels) |
| `files.open` | `files` | `{ file_id, app_id? }` | |
| `files.save` | `files` | `{ name, mime, data }` | `FileRef` |
| `files.list` | `files` | `{ accept?, limit?, cursor? }` | `{ files: FileRef[], next_cursor? }` |
| `files.upload` | `files` | `{ name, mime, data }` | `FileRef` |
| `files.download` | `files` | `{ file_id }` | `{ file: FileRef, data: ArrayBuffer }` |
| `room.update` | `rooms` | `{ id, update }` | |
| `room.awareness` | `rooms` | `{ id, update }` | |
| `room.sync` (added) | `rooms` | `{ id, message }` | `{ messages: bytes[] }` |
| `room.serialized` (added) | `rooms` | `{ id, request, data? , error? }` | |
| `calls.join` | `calls` | `{ channel_id }` | |
| `calls.leave` | `calls` | | |
| `calls.mute` | `calls` | `{ muted }` | |
| `agents.list` | `agents` | | `{ agent_id, name }[]`: the Space's agents this person can run |
| `agents.ask` | `agents` | `{ agent_id, prompt, route? }` | `{ asked }`: false when the person says no |

### Chat

- `target` is `{ channel }` (a channel's id or its name).
- `spans` is a list of `{ kind: "text", text }`, `{ kind: "mention", mention: { kind: "member" | "role", id } }`
  and `{ kind: "link", url, text? }`. A link to a Misty address (`/spaces/…`) stays a link; any other address is
  written out as text.
- `card` is `{ title, detail?, route?, file_id? }`: a link under the message that opens this app, at that file.
- `chat.open` takes the person to that chat in their own window.
- `chat.notify` tells one member: the person using the app sees a notice in their window; anyone else is
  mentioned in the Space's chat, with a link back to the app.

### Files

A `FileRef` is `{ id, name, mime, size, version?, updated_at, in_use? }`: one of the artifacts of the Projects the
person belongs to, `id` its artifact id and `version` its current version. `in_use` lists who has the file open now:
`{ user_id, name, editing, you }`. Saving a file the app opened saves a new version: the newest save wins and the
earlier versions stay in its history.

## Topics

| Topic | Permission | Params | Each event |
| --- | --- | --- | --- |
| `theme` | | | The theme |
| `route` | | | The route |
| `members.presence` | `members` | | `Presence[]`, everyone at once |
| `files.watch` | `files` | `{ accept? }` | `{ kind: "added" \| "changed", file }` or `{ kind: "removed", id }` |
| `room` | `rooms` | `{ id, gc?, sync? }` or `{ file, gc?, sync? }` | A room event, below |
| `calls.channels` | `calls` | | `{ channel_id, name, people: string[] }[]` |
| `calls.current` | `calls` | | `{ channel_id: string \| null, mic_on }` |
| `agents.control` (added) | | | `{ agent: { id, name, user_id } \| null, driver: "person" \| "agent" }` |

- **Presence** is `{ user_id, state, working, status?, app_id? }`: `state` is `online` or `offline`, `status` is
  `online`, `idle`, `dnd` or `offline`, `working` is true while one of the member's agents works in the Space, and
  `app_id` is the app the member has open, if any. Nothing inside another person's app is ever shared.
- **`files.watch`** watches the Space's artifacts; a new version is a `changed` event.
- **`agents.control`** says when an agent is driving the app in this person's window: `agent` is the agent and
  whose it is, `driver` is `agent` while it has control and `person` once the person takes it back. Misty draws
  the agent's pointer and owns control; the app may show this in its own interface.

## Rooms

A room is a Yjs document with awareness, kept on the Space's server.

- `{ id }` is one of the app's own rooms: any id of 1 to 128 of `A-Z a-z 0-9 _ . : -`. Everyone who opens the same
  id shares it.
- `{ file }` opens an artifact as a live document (added), described below. Its room id in calls is
  `file/<file id>`, which no app room id can be.
- `gc: false` keeps deleted content in the app's document and in Misty's copy of the room. A Space's server that
  doesn't keep deleted content yet still collects it in its own copy.
- An app opens a room id once at a time on its channel.

Room events:

| Event | Meaning |
| --- | --- |
| `{ type: "sync", update }` | A Yjs update to apply. Without `sync`, the first one is the whole document |
| `{ type: "awareness", update }` | A y-protocols awareness update to apply |
| `{ type: "message", message }` (added) | A y-protocols sync message: answer it with `room.sync` |
| `{ type: "file", file, format, writer, loaded?, editable?, has_writer? }` (added) | The file, its format, whether this copy writes it, whether its content is in the room, whether this person can edit it and whether anyone in the room can load it |
| `{ type: "connection", connected }` (added) | Misty's link to the server for this room went down, or came back and is in step |
| `{ type: "problem", code, message }` (added) | Something the app should know: a code below and a sentence for a person |
| `{ type: "load", request, version, data }` (added) | Fill the empty room from the file's bytes |
| `{ type: "serialize", request }` (added) | Turn the room into the file's bytes and answer with `room.serialized` |

The app sends its own document changes with `room.update` (a Yjs update) and its awareness with
`room.awareness`.

A `problem`'s `code` is one of `too_large` (the room reached the server's size limit; edits are not being saved),
`too_large_warning` (close to it), `stalled` (the room hasn't come into step within Misty's bound; still trying),
`read_only` (this person can't edit here), `save_failed` (a file room's save failed) and `reloaded` (the room was
replaced on the server: drop the document and open the room again, rather than send the old content into the new
room). Ignore codes you don't know.

Awareness lasts as long as the connection: don't time out others' states, and don't renew your own on a timer.
After `connection` comes back with `connected: true`, send your own state again with a higher clock, since the
server dropped it while the link was down.

An `end` with code `internal` is a passing failure: open the room again with a new `sub` after a pause, keeping the
document, and run the steps under "Staying in step" again. Any other code is final.

### Staying in step

With `sync: true`, the app and Misty speak Yjs's own sync protocol (`y-protocols/sync`): a `message` is a sync
step 1 (a state vector), step 2 (what the other side lacks) or an update, without any outer message type.

1. The app subscribes with `sync: true` and calls `room.sync` with its step 1. Misty answers with its step 2 and
   its own step 1; the app applies the first and answers the second with `room.sync`. The room is in step.
2. Misty may send its step 1 as a `message` event at any time (when the room opens, and after its own connection
   to the server comes back); the app answers it the same way.
3. If any `room.update` or `room.sync` fails, the app runs step 1 again, so whatever was lost is sent again rather
   than dropped. Updates are idempotent, so sending one twice is harmless.

Without `sync`, Misty sends the whole document as the first `sync` event, as in the first version.

### Who is who

Misty owns the awareness field `misty`: `{ user_id, name, tone }`, the person behind each awareness state and
their avatar color. Misty writes it into every state the app sends and the server refuses a state that names
anyone else, so it can't be faked. The app's own fields (a cursor, a selection, a `user` label) are whatever each
copy of the app wrote: draw a person's name only from `misty`, and draw no one for a state without it. An app can
only send states for its own awareness clients.

An app sends a state for one of its agents (see [Agents in a room](agents-in-rooms.md)) from an awareness
client of its own, with the field `agent` set to the agent's id. Misty stamps that state's `misty` as
`{ user_id, name, tone, agent: { id, name } }` only when the agent is at work in that window (it called the app's
tools or drives it); a state that claims any other agent is sent as gone, and when an agent stops being one the
window may act for, Misty sends its states as gone.

### Files as live documents

`{ file }` opens the live document of an artifact, after VS Code's custom editors: Misty owns opening, saving
and keeping the document, and the app only turns it into bytes. The room is sealed: Misty seals every change and
presence update with the Project's key before it leaves the computer, and the server only relays what it can't read.

- `format` is `text` for plain text (Markdown, code, CSV and the like): the document is the `Y.Text` named
  `text`, and Misty saves it into the file itself. Anything else is `app`: the document is the app's own,
  and every app has its own room for the file.
- One open copy holds the writer's lease, held on the server by its connection and passed to another open copy
  when it closes. There is no timer and no election among apps. The `file` event's `writer` says whether this
  copy holds it, and is sent again when that changes.
- When the room is new and this copy writes, Misty fills it: for `text` it puts the file's text in, for `app` it
  sends `load` with the file's bytes. The app fills the document and sets `loaded` in the map `misty:file` to
  the event's `version`, in one Yjs transaction, so a room is never seen half loaded. A room with `loaded` set is
  never loaded again; an app that gets a second `load` while it is still loading ignores it.
- The `file` event's `loaded` says whether the room holds the file's content, and `editable` whether this person
  can edit it; Misty sends `file` again when either changes. A Misty that sends neither means `true` for both once
  the room is in step. When `loaded`, `editable` and `writer` are all `false`, nobody who can edit the file has it
  open, and its content can't be shown live. A Misty that sends `has_writer: true` with them has an editor in the
  room still loading the file, so wait for `loaded`; once `has_writer` is `false`, nobody is.
- When the room was replaced on the server while this copy held changes that never reached it, Misty ends the room
  with the `reloaded` problem, saying those changes couldn't be kept.
- When the file changed somewhere else while the room held unsaved changes, Misty never saves over the newer
  version: the room keeps its content, Misty stops saving and says so with a `save_failed` problem, and the person
  opens the file again to carry on from the newer version. While the server takes no document changes for a moment,
  Misty holds the app's `room.update`s, says so with a `stalled` problem, and sends them on once it takes changes
  again. The app needs to do nothing.
- When the room has changed, Misty asks the writing copy to `serialize`. The app answers
  `room.serialized { id, request, data }` with the file's bytes, or `{ id, request, error }`, and Misty saves the
  file. Nothing unsaved is lost in the meantime: it lives in the room on the server until a writer saves it. Answer
  only once the room is in step and loaded; a failed `room.serialized` call doesn't end the room.
- The file is marked in use by this person while the room is open.

### Room options (added)

Where Misty lists `room.options` among its topics, a `room` subscription may carry `options`, and Misty opens the
room with them:

- `history: true` keeps versions of an app's own room (below). A file's room keeps none.
- For `{ file }`: `text`, the name of the `Y.Text` that holds the file's text (`"text"` by default), or `null` when the app
  saves the whole document itself through `load` and `serialize` (the `app` format). An app that gives both
  `load` and `serialize` sends `text: null`. `key`, when the room's key isn't the file's id.

A room's options are fixed by whoever opens it first; leaving one out takes the room's. Without `room.options`,
Misty opens rooms as the first version did and an app shouldn't ask for these.

Where Misty lists the call `room.option`, `room.option { id, message }` sends an option message to the server for
that room, and Misty passes the server's option messages back as `{ type: "option", message }` events. An app may
send any option but `file`, which is Misty's own. The history option's messages:

| The app sends | The server answers |
| --- | --- |
| `{ option: "history", type: "list", request }` | `{ option: "history", type: "list", request, versions: [{ id, at, size, by }] }` |
| `{ option: "history", type: "read", request, version }` | `{ option: "history", type: "read", request, version, update }`, the version as a base64 Yjs update |
| `{ option: "history", type: "restore", request, version }` | `{ option: "history", type: "restored", request, version }`, then the restore arrives as ordinary sync |

A failure answers `{ option: "history", type: "error", request, code }`. Restoring needs edit access.

### Raw room frames (added)

Where Misty lists the topic `room.frames` and the call `room.frame`, an app can speak the server's own room
protocol (y-websocket frames and JSON option messages) through Misty, which forwards the frames under the person's
own sign-in. Misty prefixes the key with the app's id, so apps never share a room by accident; the app never sees a
token. The SDK uses this for a room whose key the first version can't name.

- `room.frames { key, options? }` is one connection to the room, with `history` and `gc` as its options; a file's
  room can't be opened this way. Its events are
  `{ type: "opened", conn, opened }` (the server's `opened` message), `{ type: "binary", frame }`,
  `{ type: "text", message }` and `{ type: "closed", code, reason }`, with the server's close codes.
- `room.frame { conn, frame }` sends one binary frame on it, `room.frame { conn, message }` one text frame.
  Ending the subscription closes the connection.

### Reading and changing without joining (added)

Where Misty lists `room.read` and `room.change`:

- `room.read { key, as? }` answers `{ update }` (the whole room as one Yjs update) or, with `as: "json"`,
  `{ json }`, each shared value as JSON. It answers `null` for a room that was never opened.
- `room.change { key, update, options? }` applies a Yjs update to the room, making it with `options` if it doesn't
  exist yet.

## The MCP stream

`{ t: "mcp", message }` carries the app's MCP server for agents, one JSON-RPC message per frame, in both
directions. See [Agent tools](mcp-tools.md). A `tools/call` request's `params._meta["misty/agent"]` is
`{ id, name }`, the agent making the call, written by Misty from the agent's run.
