# Bring this app to Misty

You have been handed an app's source repository. Your job is to bring it to rung 3 on Misty's ladder: agents can
use it live, in the open tab, through the app's own tools. You are done when `misty-sdk check` reports no problems
and the person you work for can try the app in Misty.

Read the guide first, all of it: [`docs/integrating-apps.md`](https://github.com/misty-org/misty-sdk/blob/main/docs/integrating-apps.md)
in `misty-sdk`. The types it uses are the contract: `packages/sdk/src/page_tools.ts` (`registerTool`,
`fileInput`), `integration.ts` (`defineIntegration`, `whenGlobal`, `call.act`), `standard.ts` (the tool shape, results and
errors), `category.ts` (`CATEGORIES`, `CATEGORY_VERBS`, `provideCategory`) and each category's folder,
`src/<category>/index.ts` (its tools' types, their standard specs and `provide<Category>`, beside its library support) and `manifest.ts` (`AppManifest`, `manifestProblems`). Never use a function they don't export.

Work through these steps in order. Don't skip one, and don't move on while a step's output is wrong.

## 1. Read how the app is built

1. Find the web build: how it is built (`package.json` scripts, a bundler config, a `Makefile`), its entry page,
   and what its release ships (a zip of the built site, and its name).
2. Find where the app's state lives: the document model, the store, the editor (CodeMirror, Monaco, ProseMirror,
   TipTap), or the canvas renderer.
3. Find every way it can be scripted from the page: a global it sets on `window`, a command registry or menu
   actions, a `postMessage` or control channel, a plugin API, events it sends. Note each one's file and the
   functions it offers.
4. Find the files it opens and saves: their extensions, MIME types, and the code that reads and writes them.
5. Find what people do with it most: the README, the docs, the menus, the toolbar.

Write these down as short notes before you write any code.

## 2. Pick the source of the tools

- **Page tools**, if you can change the app (it is the maker's repository and they asked for this, or you will
  send the change upstream): register tools in the app's own code with `registerTool` from `@misty/sdk`, or with
  `document.modelContext.registerTool` directly.
- **A registry integration**, if you can't: one script for the registry at `apps/<id>/integration.ts` in `misty-registry`, written
  with `defineIntegration` over the scripting interface you found, loaded into the maker's unchanged build.
- If the release exposes no interface at all, stop and report what the app already has that a small build patch
  could put on the page. Never change how the app looks or behaves for the person.

## 3. Design the tools

1. Keep the set small: three to eight tools that cover what people do most. Prefer one tool over a family of
   near-copies (one `execute` over the app's commands beats a tool per menu item).
2. Include at least one read-only tool that reads the app's state back (the document, the selection, the value a
   task sets), so an agent can check its own work.
3. Find the app's category (`docs/categories.md`): what its document is made of. Its document tools take the
   category's names (`canvas_read`, `canvas_add`, `canvas_change`…) and are registered with that category's
   `provide…` from `@misty/sdk/<category>`; tools beyond them keep names of their own.
4. For each tool write: a `name` in `snake_case`, a `title`, a `description` that says what it does and which tool
   to pair it with, an `inputSchema` (`type: "object"`, every property with a `description`, `required`,
   `additionalProperties: false`), an `outputSchema` for what it returns, `annotations` (`readOnlyHint`; for a tool
   that changes something also `destructiveHint`, `idempotentHint`, `openWorldHint`) and a `phrase`, the step line
   people see ("Set the tempo to {bpm}"), whose `{names}` are properties of its input.
5. A tool that changes something returns what changed. A tool that fails throws an `Error` whose message says what
   went wrong and what to try.
6. A file the tool takes is `fileInput("…")` (or `filesInput`), never base64 in a string.

## 4. Write the tools

- Page tools: register each one where what it acts on exists, and keep the function `registerTool` returns to
  unregister it when that goes. Call `point(where, doing)` before the work, with the element (or box, or point as
  fractions of the window) where the tool acts.
- An integration: `defineIntegration({ ready, tools })`. `ready` waits for the app's interface with
  `whenGlobal(name, test)` or an event the app sends: never a timer and never polling. Each tool's
  `execute(input, call)` starts with `await call.act(where, doing)`, then does the work through the app's own
  interface, and honors `call.signal`. The integration imports `@misty/sdk` like any module; the registry bundles it.
- Write no code comments. Follow the style of the code around you (for an integration, the registry's
  `apps/cyberchef/integration.ts`).

## 5. Write the entry

Write `misty-app.json` at the top of the app's repository (page tools) or `apps/<id>.json` in `misty-registry`
(an integration), in the shape the guide shows and the registry's README describes:

1. `id` (lowercase letters, digits and dashes), `name`, `description`, `maker`, `upstream`, `web_asset`, `icon`.
2. `manifest`: `name`, `logo`, `entry`, `category`, `opens`, `permissions`, the page policy the app needs (`inline_scripts`,
   `eval_scripts`, `network`), and for an integration `"mcp": "integration"` and `"integration": "misty/integration.js"`.
3. `manifest.tools`: every tool, exactly as the code registers it (name, title, description, schemas,
   annotations, phrase). Nothing in the code that isn't here, nothing here that isn't in the code.
4. `manifest.brief`: under 2000 characters, for agents: what the app is for, where its main controls are, the
   files it opens and saves, and how to do the few things people ask most, naming the tools that do them.

## 6. Check the entry

Run, from the folder holding the file:

```bash
npx misty-sdk check misty-app.json
```

(or `npx misty-sdk check apps/<id>.json` in `misty-registry`). It runs `manifestProblems` and checks each tool's
schemas, annotations and phrase, and the brief. Fix every problem it lists and run it again until it
says the file is ready.

## 7. Hand it over to be tried

Write down one to three tasks for the person to try, said as a person would ask them ("Set the tempo to 140"),
picked from what the brief says people ask for, and how to see each was done (the value a read-only tool returns,
or what the open app shows). The person installs the app in a development Misty, asks an agent on each of the four
engines (Claude Code, Codex, Antigravity and Grok) to do them, and tells you what went wrong. For every failure,
fix the cause: a tool that is hard to find (its description), an input the engine got wrong (its schema), an error
that didn't say what to try, a brief that misled, or a bug in the tool. Never report that a task works unless the
person saw it work.

## 8. Rung 4, where the app allows it

If the app keeps its document in CodeMirror, Monaco, ProseMirror, TipTap or objects by id, and you can change the
app, open the Space file with `misty.room.forFile(fileId)`, bind it with the matching `@misty/sdk/<editor>`
binding, and set `"collab": "room"` in the manifest. Otherwise leave it at rung 3.

## 9. Report

Say, briefly: which source you picked and why, the files you wrote, the tools, the tasks to try, the rung the app
reached, and anything you couldn't do.
