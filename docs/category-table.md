---
title: Table
order: 21
---

# Table

A table is cells by row and column, with formulas.

| Tool | What it does |
| --- | --- |
| `table_read` | Reads a range of cells |
| `table_write` | Writes cells |
| `table_add` | Adds rows or columns |
| `table_remove` | Removes rows or columns |
| `table_undo` | Takes back the calling agent's own last change |

`provideTable(tools, own?)` registers them. `TableTools` types each verb's input and output (`TableRead`, `TableValue`), and
`TABLE_SPECS` holds each one's standard description, schemas and step line, which a verb given as an object may
replace.

In the registry: GridCraft, through `@misty/sdk/craft` (`table_read`, then Craft's own `commands` and `execute`).
