import {
  CHANGES,
  idsInput,
  idsOutput,
  NO_INPUT,
  provideCategory,
  READS,
  REMOVES,
  UNDO_OUTPUT,
  verbTools,
} from "../category.js";
import type { Undone, Verb, VerbSpecs, Without } from "../category.js";
import type { PageTool } from "../page_tools.js";
import type { JsonSchema } from "../standard.js";

export type Vector3 = [number, number, number];

export interface SceneObject {
  id: string;
  type: string;
  name?: string;
  parent?: string;
  position?: Vector3;
  rotation?: Vector3;
  scale?: Vector3;
  material?: { color?: string; [field: string]: unknown };
  children?: string[];
  [field: string]: unknown;
}

export interface SceneRead {
  objects: SceneObject[];
  selection?: string[];
}

export interface SceneAddInput {
  objects: (Without<SceneObject, "id" | "children"> & { id?: string })[];
}

export interface SceneChangeInput {
  changes: (Partial<Without<SceneObject, "children">> & { id: string })[];
}

export interface SceneIdsInput {
  ids: string[];
}

export interface SceneTools {
  read: Verb<Record<string, never>, SceneRead>;
  add?: Verb<SceneAddInput, { ids: string[] }>;
  change?: Verb<SceneChangeInput, { changed: string[] }>;
  remove?: Verb<SceneIdsInput, { removed: string[] }>;
  undo?: Verb<Record<string, never>, Undone>;
}

const VECTOR = (description: string): JsonSchema => ({
  type: "array",
  items: { type: "number" },
  minItems: 3,
  maxItems: 3,
  description,
});

const OBJECT: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    type: { type: "string", description: "What it is, in the app's own words: a box, a sphere, a light, a camera, a group." },
    name: { type: "string" },
    parent: { type: "string", description: "The id of the object it sits in; the scene's root when left out." },
    position: VECTOR("x, y and z."),
    rotation: VECTOR("Around x, y and z, in degrees."),
    scale: VECTOR("Along x, y and z."),
    material: {
      type: "object",
      properties: { color: { type: "string", description: "A color as #rrggbb." } },
      description: "Its material, as the app describes it.",
    },
  },
};

export const SCENE_SPECS: VerbSpecs<"scene"> = {
  read: {
    title: "Read the scene",
    description:
      "Read the scene: every object's id, type, name, parent, position, rotation in degrees, scale, material and children, and what the person has selected. Read it before changing it.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      properties: {
        objects: {
          type: "array",
          items: {
            ...OBJECT,
            properties: { ...(OBJECT.properties as object), children: { type: "array", items: { type: "string" } } },
            required: ["id", "type"],
          },
        },
        selection: { type: "array", items: { type: "string" } },
      },
      required: ["objects"],
    },
    annotations: READS,
    phrase: "Read the scene",
  },
  add: {
    title: "Add to the scene",
    description: "Add objects or lights to the scene as one change the person can undo.",
    inputSchema: {
      type: "object",
      properties: { objects: { type: "array", items: { ...OBJECT, required: ["type"] }, minItems: 1 } },
      required: ["objects"],
      additionalProperties: false,
    },
    outputSchema: idsOutput("ids", "The ids of the objects added, in order."),
    annotations: CHANGES,
    phrase: "Added to the scene",
  },
  change: {
    title: "Change the scene",
    description: "Change objects by id: their name, parent, transform or material. Only the fields given change.",
    inputSchema: {
      type: "object",
      properties: { changes: { type: "array", items: { ...OBJECT, required: ["id"] }, minItems: 1 } },
      required: ["changes"],
      additionalProperties: false,
    },
    outputSchema: idsOutput("changed", "The ids of the objects changed."),
    annotations: CHANGES,
    phrase: "Changed the scene",
  },
  remove: {
    title: "Remove from the scene",
    description: "Remove objects by id, with everything in them.",
    inputSchema: idsInput("The ids of the objects to remove."),
    outputSchema: idsOutput("removed", "The ids of the objects removed."),
    annotations: REMOVES,
    phrase: "Removed from the scene",
  },
  undo: {
    title: "Undo my change",
    description: "Take back your own last change to the scene, leaving everyone else's.",
    inputSchema: NO_INPUT,
    outputSchema: UNDO_OUTPUT,
    annotations: CHANGES,
    phrase: "Took back my change",
  },
};

export function provideScene(tools: SceneTools, own: PageTool<never>[] = []): Promise<() => void> {
  return provideCategory("scene", verbTools(SCENE_SPECS, tools), own);
}

export { bindStore, colorsOf, peersOf, TONE_COLORS, TONE_INK } from "../canvas/store.js";
export type { Peer, Store, StoreChange, StoreOptions } from "../canvas/store.js";
