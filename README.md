# misty-sdk

The SDK for open-source apps that run in a Misty Space, under the MIT license. Misty makes no apps of its own:
every app is someone else's, listed in Misty's registry and installed on a person's computer, where it opens in
whichever Space their window shows. This package is for whoever writes an
app's integration with Misty, its maker or anyone else: the app's own MCP tools for agents (over the frame
transport), live co-editing through a shared Yjs document (`room()`), live updates for apps with no document to
share (`updates()`), Space files, members and presence, and posting into the Space's chat. An app with no
integration still runs in a Space, wrapped by Misty.

`@misty/sdk` is one package for any web build, whatever framework or language it's made with: a typed client over
Misty's channel (`connect()`, through the `window.misty` Misty gives every app page), the frame transport for an
app's MCP server, `misty_theme.css`, and an entry point per [category](docs/categories.md) of document (text,
canvas, scene, image, timeline, pages, table), each holding the library support its apps use. It knows no editor:
an app binds its own to a live room.

## Publishing

`npm publish -w @misty/sdk` builds it first (`prepublishOnly`) and publishes it publicly. Nothing is published
until the maintainers say so.

The SDK never imports host code (the host is AGPL). `npm run check:license` and the lint rule enforce it.

```ts
import { connect } from "@misty/sdk";

const misty = await connect();
await misty.chat.post({ channel: "general" }, [{ kind: "text", text: "Hello" }]);
```

Misty's own Code and Lab pages, parked for now in `misty-code` and `misty-lab`, use this same client, so the SDK
has no powers an app lacks. For now they speak the protocol's first version, without its syncing and file rooms.

## Live rooms

`room(key, options)` joins one of the app's shared Yjs documents in the Space, with everyone's awareness (cursors,
selections). Everyone who opens the same key edits the same document; there is no session to start. `room(key)` is
the same call with no options.

```ts
const room = misty.room("deck-1");
await room.synced; // the room's current state has arrived
room.doc.getText("title").insert(0, "Launch");
room.awareness.setLocalStateField("cursor", { x: 0.4, y: 0.2 });
room.onLost((error) => {
  // "not_found": the room was deleted; "permission_denied": this person can no longer reach it.
});
room.destroy(); // leave, and free the document
```

Pass `{ gc: false }` to keep deleted content in the document (on the app's side and in Misty's copy), for an app
that undoes its own history or shows who deleted what; a Space's server that doesn't keep it yet still collects it
there. Each awareness state carries Misty's own `misty` field (the person's id, name and avatar tone), which the
app can't set or fake; `room.identity(clientId)` reads it. Trust a name only from there: every other awareness
field is whatever the other copy of the app wrote.

A room says whether Misty's link to the server is up (`room.connected`, `onConnection`), hears problems such as a
room that is too large (`onError`), and opens itself again after a passing failure.

Options are generic and name no app: `gc`, `history` (versions the room keeps, through `room.history.list()`,
`.read(version)` and `.restore(version)`), and `file`, which binds the room to a Space file.
`misty.read(key)` and `misty.change(key, edit)` reach a room once without joining it.

`room.forFile(fileId)`, short for `room(fileId, { file: fileId })`, opens a Space file as a live document: plain text is saved by the server, and anything else
is saved by the one open copy that holds the writer's lease, through the app's own `load` and `serialize`.
`room.ready` waits until the file's content is in the room.

## Live updates

`updates(key)` is for an app with no document to share (a poll, a game, a scoreboard), as webxdc's updates are:
`send(update)` keeps one JSON update in the room for everyone, `onUpdate(listener)` hears each one as it arrives,
and `history()` is every update kept so far, so whoever opens the app later catches up. An update an agent sends
(`send(update, { agent })`) carries the agent. See [`docs/live-updates.md`](docs/live-updates.md).

```ts
const votes = misty.updates("lunch-poll");
votes.onUpdate(({ payload, from }) => tally(payload, from));
votes.send({ option: "Tacos" });
```

## Outside Misty

`connect({ server, space })` connects straight to a Space's server from a script, a CLI, a test or a bot, with the
same `room()`, `read()` and `change()`. A person's own code signs in with a code they approve in Misty, kept in the
OS keychain; code that runs on its own uses a Space integration's token (`misty_int_…`). The protocol travels over
a WebSocket, an event stream, single requests, Misty's channel or memory, whichever transport fits. See
[`docs/outside-misty.md`](docs/outside-misty.md).

## Binding your editor

The SDK binds no editor. A live room hands an app its shared document and who is in it, and the app binds its editor
with that editor's own Yjs binding. The SDK adds `trustIdentity`, which draws everyone by Misty's identity so no one
can pose as another person or an agent, `peersOf` and `colorsOf`, and `bindStore` in `@misty/sdk/canvas` and `@misty/sdk/scene`, a plain object store on a
room. `defineIntegration`'s `live` opens the file the app has open as a live room and hands it to the integration's `bind`
(`bindOpenFile` does the same outside an integration). See [`docs/bindings.md`](docs/bindings.md).

## Live values

Presence, the voice channels, this window's call, a folder's files and an agent driving the app are each a value
with `get()` and `subscribe()` (`misty.live.presence()` and the rest), the shape React, Svelte and Vue all take.

## Never breaking an app

Misty speaks every protocol version it ever shipped and only adds to them; `misty.supports(name)` says whether
this Misty answers a call or topic. The protocol is the contract under this package, written up in
[`docs/protocol.md`](docs/protocol.md), so an app in any language can speak it.

## Bringing an app to Misty

Misty lists an app once agents can use it live, through its own tools, and it has been tried on every engine.
[`docs/integrating-apps.md`](docs/integrating-apps.md) shows how: page tools or an integration, a `misty-app.json` and a
brief. [`kit/INTEGRATE.md`](kit/INTEGRATE.md) is the same work as steps for an agent: hand it to your
engine with the app's source. `npx misty-sdk check misty-app.json` checks the entry before anyone tries the app.

## Docs

The guides are in [`docs/`](docs): getting started, files and chat, live rooms, live updates, binding your editor, agent tools, agents in a room,
voice calls, live values, the wire protocol, connecting from outside Misty, and the categories, a page each. They are plain Markdown with a title and order in their front matter, so the Misty
docs site pulls them in as they are.
