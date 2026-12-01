---
title: Canvas
order: 16
---

# Canvas

A canvas is 2D objects by id, each with a position, a style and its connections, on one or more pages.

| Tool | What it does |
| --- | --- |
| `canvas_read` | Reads the objects: each one's id, type, position, size, style, text and what it joins |
| `canvas_add` | Adds objects, as one change the person can undo |
| `canvas_change` | Changes objects by id |
| `canvas_remove` | Removes objects by id |
| `canvas_undo` | Takes back the calling agent's own last change |

`provideCanvas(tools, own?)` registers them. `CanvasTools` types each verb's input and output (`CanvasObject`, `CanvasRead`, `CanvasPage`), and
`CANVAS_SPECS` holds each one's standard description, schemas and step line, which a verb given as an object may
replace.

```ts
import { bindStore, provideCanvas } from "@misty/sdk/canvas";

const shapes = bindStore<Shape>(room, { name: "shapes" });
await provideCanvas({ read: { description: "Read the shapes.", execute: () => ({ objects: shapes.entries() }) } });
```

`bindStore` is a plain object store on a room, one entry per key, with its own undo for the local person.

`bindExcalidraw` keeps an Excalidraw board and a room in step: elements and files both ways, and everyone's pointer,
button and selection drawn as Excalidraw's collaborators in their color. It takes the app's own Excalidraw API and
the three functions it uses, so the SDK loads no Excalidraw:

```ts
import { CaptureUpdateAction, reconcileElements, restoreElements } from "@excalidraw/excalidraw";
import { bindExcalidraw } from "@misty/sdk/canvas";

const board = bindExcalidraw(room, { api, excalidraw: { CaptureUpdateAction, reconcileElements, restoreElements } });
// in Excalidraw's onChange: board.local(elements, appState, files)
// in its onPointerUpdate: board.pointer(pointer, button)
```

In the registry: Excalidraw, draw.io, DeckCraft, VectorCraft, FigCraft, DesignCraft.
