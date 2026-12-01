---
title: Pages
order: 20
---

# Pages

A pages document has fixed pages, with annotations and form fields: a PDF.

| Tool | What it does |
| --- | --- |
| `pages_read` | Reads the document: its title, how many pages and the page in view |
| `pages_text` | Reads the text of a run of pages |
| `pages_find` | Finds the pages a phrase is on |
| `pages_go` | Shows a page |
| `pages_annotate` | Adds an annotation |
| `pages_fill` | Fills form fields |

`providePages(tools, own?)` registers them. `PagesTools` types each verb's input and output (`PagesRead`, `PageField`), and
`PAGES_SPECS` holds each one's standard description, schemas and step line, which a verb given as an object may
replace.

`pdfText(pdf, page, through?)` reads the text of a run of pages (20 at most), `pdfFind(pdf, text)` gives the pages a
phrase is on with the line around it, and `pdfPageNumber` checks a page number, over any PDF.js document.

In the registry: PDF.js, PdfCraft.
