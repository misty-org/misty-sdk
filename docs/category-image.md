---
title: Image
order: 18
---

# Image

An image is layers of pixels with adjustments.

| Tool | What it does |
| --- | --- |
| `image_read` | Reads the image: its size and layers |
| `image_add` | Adds a layer |
| `image_change` | Changes a layer: its order, adjustments or pixels |
| `image_remove` | Removes a layer |
| `image_undo` | Takes back the calling agent's own last change |

`provideImage(tools, own?)` registers them. `ImageTools` types each verb's input and output (`ImageLayer`, `ImageRead`), and
`IMAGE_SPECS` holds each one's standard description, schemas and step line, which a verb given as an object may
replace.

In the registry: PhotoCraft, TextureCraft, LightCraft, through `@misty/sdk/craft` (`image_read`, then Craft's own
`commands` and `execute`).
