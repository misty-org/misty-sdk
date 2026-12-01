---
title: Categories
order: 14
---

# Categories

Every app in Misty is in one category, decided by what its document is made of, never by its genre or its maker. A
category gives an app's document tools one set of names, so an agent that has worked one canvas app knows how to
start on the next: it reads with `canvas_read`, then adds, changes and removes with `canvas_add`, `canvas_change` and
`canvas_remove`, and takes back its own change with `canvas_undo`.

| Category | The document is | Its tools |
| --- | --- | --- |
| [`text`](category-text.md) | A string, or blocks and marks for rich documents | `text_read`, `text_write`, `text_replace`, `text_undo` |
| [`canvas`](category-canvas.md) | 2D objects by id with position, style and connections | `canvas_read`, `canvas_add`, `canvas_change`, `canvas_remove`, `canvas_undo` |
| [`scene`](category-scene.md) | 3D objects in a hierarchy with transforms and materials | `scene_read`, `scene_add`, `scene_change`, `scene_remove`, `scene_undo` |
| [`image`](category-image.md) | Layers of pixels with adjustments | `image_read`, `image_add`, `image_change`, `image_remove`, `image_undo` |
| [`timeline`](category-timeline.md) | Clips on tracks over time | `timeline_read`, `timeline_write`, `timeline_add`, `timeline_change`, `timeline_remove`, `timeline_undo` |
| [`pages`](category-pages.md) | Fixed pages with annotations and form fields | `pages_read`, `pages_text`, `pages_find`, `pages_go`, `pages_annotate`, `pages_fill` |
| [`table`](category-table.md) | Cells by row and column, with formulas | `table_read`, `table_write`, `table_add`, `table_remove`, `table_undo` |
| `tools` | No shared document | The app's own tools only |

`notebook`, `records` and `map` are kept for apps to come: an app may name one now, and its interface is written when
the first app needs it.

## Naming the category

The app's `misty-app.json` names it, and Misty tells the app which it is in `hello` (`misty.category`):

```json
{ "name": "Board", "entry": "index.html", "category": "canvas", "permissions": ["files", "rooms"] }
```

`apps_list` shows each app's category to agents, and `app_tools` lists its tools with the category's names first.

## Giving the tools

Each category is an entry point, `@misty/sdk/<category>`, holding its interface and its library support. The
interface types every verb's input and output (`CanvasTools`, `CanvasObject`, `CanvasRead`…) and gives each one a
standard title, description, input and output schema and step line (`CANVAS_SPECS`), so an app writes only the
functions. `read` is the one every app gives; the others are for what the app can do.

```ts
import { provideCanvas } from "@misty/sdk/canvas";

await provideCanvas(
  {
    read: () => ({ objects: shapes.map(toObject), selection }),
    add: ({ objects }, options) => ({ ids: addShapes(objects, options.agent) }),
    remove: ({ ids }) => ({ removed: removeShapes(ids) }),
  },
  [exportTool],
);
```

A verb may also be an object with `execute` and any of the tool's own fields, which take the standard's place, for an
app whose document says more than the standard does (draw.io's cells read with their XML, an Excalidraw label). The
second argument holds the app's own tools beyond its category (an export, a play button), registered with it.

## Library support

A category carries the code an app's editor needs to take part, and only what a registry app uses: `@misty/sdk/text`
binds a Monaco model to a live room, `@misty/sdk/canvas` binds an Excalidraw board to one and carries the object
store (as `@misty/sdk/scene` does), `@misty/sdk/pages` reads and searches a PDF.js document, and
`@misty/sdk/timeline` reads a BeepBox song as a timeline. Each takes the app's own copy of its library, so the SDK
loads none. The
storytold Craft apps share one library, `@misty/sdk/craft`: each reads its document with its category's `_read`
tool, and does everything else through Craft's own `commands` and `execute`.
