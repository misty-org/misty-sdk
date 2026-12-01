# @misty/sdk

Connects an open-source web app to the Misty Space it runs in: files, live Yjs rooms, presence, chat, voice calls
and agent tools. One package for any web build, whatever framework it uses.

```bash
npm install @misty/sdk yjs y-protocols lib0
```

Yjs, `y-protocols` and `lib0` are peer dependencies, so the app, the SDK and an editor's Yjs binding share one copy.

```ts
import { connect } from "@misty/sdk";

const misty = await connect();
const room = misty.room.forFile(fileId);
await room.ready;
```

| Entry point | What it is |
| --- | --- |
| `@misty/sdk` | The client: `connect()`, rooms, files, chat, members, calls, live values, the MCP frame transport |
| `@misty/sdk/integration` | `defineIntegration`: tools and a live file for an app whose maker wrote no Misty code |
| `@misty/sdk/tools` | `registerTool` and the categories' shared names, for an app's own tools |
| `@misty/sdk/text` | Text documents: `provideText`, and Monaco support (`bindMonacoModel`) |
| `@misty/sdk/canvas` | 2D objects on a canvas: `provideCanvas`, the object store (`bindStore`) and Excalidraw support (`bindExcalidraw`) |
| `@misty/sdk/scene` | 3D objects in a scene: `provideScene`, and the object store (`bindStore`) |
| `@misty/sdk/image` | Layered images: `provideImage` |
| `@misty/sdk/timeline` | Clips on tracks over time: `provideTimeline`, and BeepBox support (`beepboxTimeline`) |
| `@misty/sdk/pages` | Fixed pages, such as PDFs: `providePages`, and PDF.js support (`pdfText`, `pdfFind`) |
| `@misty/sdk/table` | Cells in rows and columns: `provideTable` |
| `@misty/sdk/craft` | `startCraft`: the storytold Craft apps, in whichever category each one is |
| `@misty/sdk/misty_theme.css` | Misty's theme tokens |

Guides and the wire protocol: https://mistysys.com/docs/sdk/getting-started. Licensed AGPL-3.0-or-later.
