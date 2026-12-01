---
title: Text
order: 15
---

# Text

A text document is a string: code, Markdown, a diagram's source. Rich documents are blocks and marks, read and
written as Markdown.

| Tool | What it does |
| --- | --- |
| `text_read` | Reads the document as text |
| `text_write` | Replaces the whole document |
| `text_replace` | Replaces one exact piece of it, so others' edits at the same time are kept |
| `text_undo` | Takes back the calling agent's own last change |

`provideText(tools, own?)` registers them. `TextTools` types each verb's input and output (`TextRead`, `TextSelection`), and
`TEXT_SPECS` holds each one's standard description, schemas and step line, which a verb given as an object may
replace.

```ts
import { bindMonacoModel, provideText } from "@misty/sdk/text";

const binding = bindMonacoModel(room, { editor, model, monaco });
await provideText({ read: { description: "Read the source.", execute: () => ({ text: model.getValue() }) } });
```

`bindMonacoModel` keeps a Monaco model and a room's `Y.Text` in step and draws everyone's selection in their color.
It takes the app's own `monaco`, so the SDK loads no editor.

In the registry: the Mermaid live editor, WordCraft.
