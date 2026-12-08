<p align="center">
  <img src=".github/logo.png" alt="" width="128" />
</p>

<h1 align="center">misty-sdk</h1>

<p align="center">
  <a href="https://mistysys.com">Website</a> ·
  <a href="https://mistysys.com/docs/sdk/getting-started">Docs</a> ·
  <a href="https://discord.gg/B5WgSw6uX">Discord</a> ·
  <a href="https://github.com/misty-org/misty-registry">Registry</a>
</p>

`@misty/sdk` connects an open-source web app to the Misty Space it runs in. Through it an app reaches the
Projects' artifacts, the Space's members, presence, chat and calls, shares a live Yjs document (`room()`) or a stream of updates
(`updates()`), and gives agents its own MCP tools. It's one TypeScript package for any web build, whatever
framework the app uses, and it binds no editor: the app binds its own to a live room.

## Install

```bash
npm install @misty/sdk yjs y-protocols lib0
```

```ts
import { connect } from "@misty/sdk";

const misty = await connect();
const room = misty.room("deck-1");
await room.synced;
room.doc.getText("title").insert(0, "Launch");
```

## Bring an app to Misty

An app is listed in [Misty's registry](https://github.com/misty-org/misty-registry) once agents can use it
through its own tools. [Integrating apps](https://mistysys.com/docs/sdk/integrating-apps) shows how;
[`kit/INTEGRATE.md`](kit/INTEGRATE.md) is the same work as steps to hand your agent with the app's source.
`npx misty-sdk check misty-app.json` checks the entry before anyone tries the app.

## Docs

The guides live in [`docs/`](docs) and are published at [mistysys.com/docs](https://mistysys.com/docs/sdk/getting-started):
live rooms, live updates, binding your editor, agent tools, voice calls, the wire protocol, connecting from
outside Misty, and each document category.

## License

[AGPL-3.0-or-later](LICENSE).
