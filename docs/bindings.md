---
title: Binding your editor
order: 4
---

# Binding your editor

The SDK knows nothing about editors. A live room hands an app its shared document (`room.doc`, and `room.text` for a
plain text file) and who is in it (`room.awareness`); the app binds its own editor to them with that editor's own Yjs
binding, such as `y-codemirror.next`, `y-monaco` or `y-prosemirror`. What the SDK adds are the pieces every binding
needs to be safe and fair:

- `trustIdentity(room, field, cursorFields?)` draws everyone else by Misty's identity (their name and avatar color),
  whatever their own awareness says, and drops a cursor nobody vouched for, so no one can pose as another person or
  as an agent. Give it the awareness field your editor's binding reads its user from (`"user"` for most of them).
- `peersOf(room)` and `colorsOf(tone)` give who is here and their colors, for an app that draws people itself.
- `bindStore` keeps objects by id in step, for an app whose model isn't text (below).

Yjs itself (`yjs`, `y-protocols`, `lib0`) is a peer dependency, so the app, the SDK and the editor's binding share one
copy of it; two copies of Yjs can't read each other's documents.

```ts
import { trustIdentity } from "@misty/sdk";
import { yCollab } from "y-codemirror.next";

const room = misty.room.forFile(file.id);
await room.ready;
const stopNames = trustIdentity(room, "user", ["cursor"]);
const view = new EditorView({ extensions: [yCollab(room.text, room.awareness)] });
```

Bind once the room is `ready` (a file) or `synced`, so the binding sees the document as it is. Give undo its own
origin (most editors' Yjs bindings take an `UndoManager` scoped to the local origin) so one person's undo never takes
back another's work. An editor that counts a line break as one character can't edit a shared text with Windows line
endings (`\r\n`) safely: show such a file read-only, or let the person convert it.

## A plain object store

For an app whose model is objects by id (a diagram's shapes, a board's cards), `bindStore` gives a store on one
`Y.Map`, one entry per key, each value plain JSON. The last write of a key wins: a value is one whole, so when two
people change different fields of the same key at once, one change wins. Keep values that people edit apart under
keys of their own.

```ts
import { bindStore } from "@misty/sdk/canvas";

const shapes = bindStore<Shape>(room, { name: "shapes" });

shapes.set(shape.id, shape);
shapes.update(shape.id, { x: 40 });
shapes.transact(() => {
  shapes.delete(a.id);
  shapes.delete(b.id);
}); // one change, one undo step

shapes.subscribe(({ changed, removed, local }) => {
  if (!local) redraw(changed, removed);
});

shapes.undo(); // this person's own writes only; false when there was nothing to take back
shapes.setPresence({ cursor: { x, y }, selected: [shape.id] });
shapes.onPeers((peers) => {
  // { clientId, user_id, name, tone, color, colorLight, state }, state.presence being what each one set
});
```

`update` merges into the value as it is now, and does nothing to a key someone has since deleted. `get`,
`entries` and `toObject` hand out copies: change one and nothing happens until it is written back with `set`.

`peersOf(room)` and `colorsOf(tone)` come from `@misty/sdk` too, for an app that draws people itself.

## From an integration

An integration makes the app it's written for live in a few more lines: give `defineIntegration` a `live` that binds the
app's editor, and it opens the file the app has open as a live room and hands it over.

```ts
import { connect } from "@misty/sdk";
import { defineIntegration, whenGlobal } from "@misty/sdk/integration";
import { MonacoBinding } from "y-monaco";

const misty = await connect();

defineIntegration({
  ready: () => whenGlobal<typeof monaco>("monaco"),
  tools: (monaco) => [/* the app's tools */],
  live: (monaco) => ({
    misty,
    bind: (room) => {
      const editor = monaco.editor.getEditors()[0]!;
      return new MonacoBinding(room.text, editor.getModel()!, new Set([editor]), room.awareness);
    },
  }),
});
```

- `bind(room)` runs once the file's room is `ready`, with the room and nothing else: bind the app's editor
  there, and hand back what it returns, which is destroyed with the room.
- The file is the one Misty opened the app with (`route().params.file`). When the app opens another, the binding
  and the room are let go and the new file is bound; `file` names one instead. `load` and `serialize` pass on to
  `room.forFile`, for a file that isn't plain text.
- Where Misty can't open the file live (an older Misty, or an app without the `rooms` permission), nothing is
  bound and the app stays as it was: its saves merge, or keep a conflicting copy, as any file in the drive does.
- In a tool, `call.room` is the bound room (`null` until it is), so an agent's edit goes through
  [`joinAsAgent(call.room, call.agent)`](agents-in-rooms.md) and lands under the agent's own name.
- `integration.live` says where it stands: `room`, `binding`, `ready` (which rejects when the file couldn't be
  opened) and `live`. `stop()` lets the binding and the room go with the tools.

`bindOpenFile(misty, { bind, file?, load?, serialize? })` is the same thing on its own, for code that isn't an
integration.
