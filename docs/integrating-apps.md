---
title: Bringing an app to Misty
order: 11
---

# Bringing an app to Misty

Misty lists an app only when agents can use it live: in the open tab, where the person watches the work happen and
can step in. Every app sits on one ladder, and each rung adds to the one below:

1. **Runs.** The maker's web build opens in a Space, with the Projects' artifacts through the SDK. Agents read it as a web page
   with Misty's screen tools.
2. **Known.** A short brief tells agents what the app is for and how to do what people ask most.
3. **Live.** The app's own tools act on the open tab, acted out so the person can watch. This is the rung an app
   needs to be listed.
4. **Together.** The app's document is a live room, so people and agents edit it at once, each under their own
   name and undo.

An app is listed only once a maintainer has tried it in Misty, with agents on Claude Code, Codex, Antigravity and
Grok, and marked the version they tried. This guide takes an app to rung 3, then 4. Nothing of Misty's goes into the app's code beyond its tools and a
`misty-app.json`. To have an agent do the work, hand it [`kit/INTEGRATE.md`](../kit/INTEGRATE.md) with the app's
source.

## Two ways to give an app tools

- **Page tools**, when you can change the app: the app registers its tools on its page with WebMCP's
  `registerTool`. This is the way for a maker, and it works in any browser that ships WebMCP too.
- **A registry integration**, when you can't: a script in Misty's registry, written with `defineIntegration` over the app's own
  scripting interface (a global object, a command registry, a control channel), loaded into the maker's
  unchanged build.

Either way, agents see one thing: the app's tools, reached through Misty's three app tools (`apps_list`,
`app_tools`, `app_call`). Its document tools take its [category](categories.md)'s names (`canvas_read`,
`canvas_add`…), so what an agent learns on one app of a kind carries to the next. No app's tools are ever added to Misty's own MCP.

## Page tools

```ts
import { registerTool } from "@misty/sdk";

await registerTool({
  name: "set_tempo",
  title: "Set tempo",
  description: "Set the song's tempo in beats per minute. Read it back with timeline_read.",
  inputSchema: {
    type: "object",
    properties: {
      bpm: { type: "integer", minimum: 30, maximum: 300, description: "The new tempo, in beats per minute." },
    },
    required: ["bpm"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: { bpm: { type: "integer" }, was: { type: "integer" } },
    required: ["bpm", "was"],
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  phrase: "Set the tempo to {bpm}",
  async execute({ bpm }, { point }) {
    point?.(document.querySelector("#tempo"), `Tempo › ${bpm}`);
    const was = song.tempo;
    song.setTempo(bpm as number);
    return { bpm: song.tempo, was };
  },
});
```

- `registerTool` returns a function that unregisters the tool. Register a tool when what it acts on exists, and
  unregister it when it goes. Where the page has no `document.modelContext`, it does nothing.
- `execute(input, { signal, agent, point })`: `signal` aborts when the agent stops the call, `agent` names the
  agent, and `point(where, doing)` moves the agent's pointer to where the call acts and says what it is doing.
  `where` is an element, a box (`left`, `top`, `width`, `height`) or a point (`x`, `y`, as fractions of the
  window), for an app that draws on a canvas.
- `rest()` says the call has done what it acts on and only waits now (for the other player's move, say): the
  agent's pointer and the cover over the page go until it points again, so the person can use the page meanwhile.
- Return a plain object that matches `outputSchema`. To fail, throw an `Error` whose message says what went
  wrong and what to try; the agent gets it as an error result.
- A file the tool takes is `fileInput("…")` (or `filesInput` for several): the agent names a file in its working
  folder and your tool gets a `File`.
- `phrase` is the line the person sees in the chat's steps when an agent calls the tool. `{bpm}` is filled from
  the call's input; a phrase that can't be filled falls back to the title.

See [Agent tools](mcp-tools.md) for page tools in more depth, and for an app with an MCP server of its own
(`mcpTransport()`).

## misty-app.json

The app's entry: the same shape as an entry in Misty's registry (`apps/<id>.json` there). A maker keeps it at the
top of their repository; for an app whose maker doesn't, the entry lives in the registry. Declare every tool in
`manifest.tools`, so agents see them before the app opens: calling one opens the app in a tab of its own.

```json
{
  "id": "tunes",
  "name": "Tunes",
  "description": "A step sequencer for short songs",
  "maker": "Tunes",
  "upstream": "tunes/tunes",
  "web_asset": "tunes-web-{version}.zip",
  "icon": "public/icon.png",
  "manifest": {
    "name": "Tunes",
    "logo": "icon.png",
    "entry": "index.html",
    "category": "timeline",
    "opens": [".tunes"],
    "permissions": ["files"],
    "brief": "Tunes is a step sequencer...",
    "tools": [
      {
        "name": "set_tempo",
        "title": "Set tempo",
        "description": "Set the song's tempo in beats per minute. Read it back with timeline_read.",
        "inputSchema": {
          "type": "object",
          "properties": { "bpm": { "type": "integer", "minimum": 30, "maximum": 300, "description": "The new tempo, in beats per minute." } },
          "required": ["bpm"],
          "additionalProperties": false
        },
        "outputSchema": {
          "type": "object",
          "properties": { "bpm": { "type": "integer" }, "was": { "type": "integer" } },
          "required": ["bpm", "was"]
        },
        "annotations": { "readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false },
        "phrase": "Set the tempo to {bpm}"
      }
    ]
  }
}
```

The declared tools and the ones the code registers must be the same: same names, schemas and annotations. An app
on an integration adds `"mcp": "integration"` and `"integration": "misty/integration.js"` to its `manifest`. Every
app names its `category` there. The registry's README
lists the rest of the entry (the release asset, the icon, the page policy).

### The brief

`manifest.brief`, at most 2000 characters, written for agents: what the app is for, where its main controls are,
the files it opens and saves, and how to do the few things people ask most, naming the tools that do them. Agents
get it with the app's tools and when a run opens the app.

## An integration

For an app you can't change, the integration waits for the app's own interface, then registers tools over it:

```ts
import { defineIntegration, whenGlobal } from "@misty/sdk/integration";

interface Tunes {
  tempo(): number;
  setTempo(bpm: number): void;
  control(name: string): Element | null;
}

defineIntegration<Tunes>({
  ready: () => whenGlobal<Tunes>("tunes", (value) => typeof (value as Tunes | undefined)?.setTempo === "function"),
  tools: (tunes) => [
    {
      name: "set_tempo",
      title: "Set tempo",
      description: "Set the song's tempo in beats per minute. Read it back with timeline_read.",
      inputSchema: {
        type: "object",
        properties: { bpm: { type: "integer", minimum: 30, maximum: 300, description: "The new tempo." } },
        required: ["bpm"],
        additionalProperties: false,
      },
      outputSchema: {
        type: "object",
        properties: { bpm: { type: "integer" }, was: { type: "integer" } },
        required: ["bpm", "was"],
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      phrase: "Set the tempo to {bpm}",
      async execute(input: { bpm: number }, call) {
        await call.act(tunes.control("tempo"), `Tempo › ${input.bpm}`);
        const was = tunes.tempo();
        tunes.setTempo(input.bpm);
        return { bpm: tunes.tempo(), was };
      },
    },
  ],
});
```

- `ready` resolves with the app's interface once it is there. `whenGlobal(name, test)` watches `window[name]` and
  resolves when the app sets it and `test` passes: it never polls and never guesses a moment. Wait for an event
  the app sends in the same way, never on a timer.
- `call.act(where, doing)` comes before the work: while the tab is seen, it moves the agent's pointer to `where`
  and shows `doing`, and waits for the pointer to get there; while the tab isn't seen, it returns at once.
- `call.signal` aborts when the agent stops the call; `call.agent` names the agent.
- `defineIntegration` returns `{ ready, live, stop }`: `ready` settles once the tools are registered, `live` is the open
  file bound to its live room when the integration passed a `live` option (`null` otherwise), and `stop()` takes the tools
  away and lets the room go. With `live`, `call.room` is the bound room inside a tool. See
  [Binding your editor](bindings.md#from-an-integration).
- `call.act` skips the pointer's travel while the person has pressed Speed up over the app.

The integration lives in the registry at `apps/<id>/integration.ts` and imports `@misty/sdk` like any module (`import {
defineIntegration, whenGlobal } from "@misty/sdk/integration"`); the registry bundles it with the SDK into the one script
Misty loads into the running app. An app whose release
exposes no interface at all gets one from a small patch in its registry build recipe, which only exposes what the
app already has.

## Rung 4: together

Open the artifact as a live room and bind the app's editor to it with that editor's own Yjs binding, or keep
objects by id in step with `bindStore`:

```ts
import { connect, trustIdentity } from "@misty/sdk";
import { yCollab } from "y-codemirror.next";

const misty = await connect();
const room = misty.room.forFile(fileId);
await room.ready;
trustIdentity(room, "user", ["cursor"]);
const collab = yCollab(room.text, room.awareness);
```

Then set `"collab": "room"` in the manifest (or `"collab": "integration"` when an integration does the binding for an app
that can't). Agents' edits land in the room under their own name and pointer, out of the person's undo. See
[Binding your editor](bindings.md) and [Live rooms](live-rooms.md).

## Strict MCP

Every tool follows MCP to the letter, so engines never have to guess:

- An input schema that is an object schema, every property with a description, and `additionalProperties: false`
  where the tool takes nothing else. Misty checks every call against it before it reaches the app and sends a bad
  one back with what to fix.
- An output schema, and a result that matches it: Misty hands it to the engine as `structuredContent`.
- A failure is an error result (`isError`) whose words say what went wrong and what to try ("CyberChef has no operation
  called Base65. find_operations shows the ones it has."), never a thrown protocol error and never a bare "failed".
- Annotations on every tool: `readOnlyHint`, and for a tool that changes something `destructiveHint`,
  `idempotentHint` and `openWorldHint`. Misty's tool policy reads them, so a delete or a send asks the person first.
- A tool that changes something says what changed (the new value, and the old one where it helps), so the agent
  checks its own work before its next step.
- At least one read-only tool that reads the app's state back, so an agent can check its own work.

`@misty/sdk/standard` holds the same rules as code: `inputProblems(schema, value)` checks an input against a
schema, `stepLine(tool, input)` builds a tool's step line, and `toolResult(structured)` and `toolError(message)`
build results for an app's own MCP server.

## Trying it

Install the app in a development Misty, open it in a Space, and ask an agent on each of the four engines to do what
the brief says people ask for most. Watch each run in the tab: the agent finds the app through `apps_list`, lists
its tools with `app_tools` and acts on the open page, and what it made is there when it's done. Once it works on all
four, mark the version in the registry's `tried.json` (`npm run tried <id>`). A new version is listed only once it
has been tried again.

## Checking it

`misty-sdk check` reads a `misty-app.json` (or a registry entry) and says what is wrong with it before any engine
runs: the manifest's own problems (`manifestProblems`), each declared tool's schemas, annotations and phrase, and
the brief.

```bash
npx misty-sdk check misty-app.json
```

It exits non-zero on any problem. It checks the entry; trying the app in Misty checks that agents can use it.
