---
title: Scene
order: 17
---

# Scene

A scene is 3D objects in a hierarchy, each with a transform and materials.

| Tool | What it does |
| --- | --- |
| `scene_read` | Reads the objects: each one's id, type, name, transform, material and children |
| `scene_add` | Adds an object or a light |
| `scene_change` | Changes an object by id |
| `scene_remove` | Removes an object with what is in it |
| `scene_undo` | Takes back the calling agent's own last change |

`provideScene(tools, own?)` registers them. `SceneTools` types each verb's input and output (`SceneObject`, `SceneRead`, `Vector3`), and
`SCENE_SPECS` holds each one's standard description, schemas and step line, which a verb given as an object may
replace.

`@misty/sdk/scene` carries the same object store as `canvas` (`bindStore`).

In the registry: the three.js editor, CADCraft, MaterialCraft.
