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

export interface ImageLayer {
  id: string;
  name: string;
  kind?: string;
  visible?: boolean;
  opacity?: number;
  blend?: string;
  adjustments?: Record<string, unknown>;
  [field: string]: unknown;
}

export interface ImageRead {
  width: number;
  height: number;
  layers: ImageLayer[];
  selected?: string[];
}

export interface ImageAddInput {
  layers: (Without<ImageLayer, "id" | "name"> & { name?: string; at?: number })[];
}

export interface ImageChangeInput {
  changes: (Partial<ImageLayer> & { id: string; at?: number })[];
}

export interface ImageIdsInput {
  ids: string[];
}

export interface ImageTools {
  read: Verb<Record<string, never>, ImageRead>;
  add?: Verb<ImageAddInput, { ids: string[] }>;
  change?: Verb<ImageChangeInput, { changed: string[] }>;
  remove?: Verb<ImageIdsInput, { removed: string[] }>;
  undo?: Verb<Record<string, never>, Undone>;
}

const LAYER: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    kind: { type: "string", description: "What it holds, in the app's own words: pixels, text, a shape, an adjustment." },
    visible: { type: "boolean" },
    opacity: { type: "number", minimum: 0, maximum: 1 },
    blend: { type: "string", description: "Its blend mode, such as normal or multiply." },
    adjustments: { type: "object", description: "Its adjustments, as the app names them." },
    at: { type: "number", description: "Its place in the stack, 0 at the bottom." },
  },
};

export const IMAGE_SPECS: VerbSpecs<"image"> = {
  read: {
    title: "Read the image",
    description:
      "Read the image: its size and every layer's id, name, kind, visibility, opacity, blend mode and adjustments, bottom first, and which layers are selected. Read it before changing it.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      properties: {
        width: { type: "number" },
        height: { type: "number" },
        layers: { type: "array", items: { ...LAYER, required: ["id", "name"] } },
        selected: { type: "array", items: { type: "string" } },
      },
      required: ["width", "height", "layers"],
    },
    annotations: READS,
    phrase: "Read the image",
  },
  add: {
    title: "Add layers",
    description: "Add layers as one change the person can undo, at the top of the stack unless at says where.",
    inputSchema: {
      type: "object",
      properties: { layers: { type: "array", items: LAYER, minItems: 1 } },
      required: ["layers"],
      additionalProperties: false,
    },
    outputSchema: idsOutput("ids", "The ids of the layers added, in order."),
    annotations: CHANGES,
    phrase: "Added layers",
  },
  change: {
    title: "Change layers",
    description: "Change layers by id: their name, visibility, opacity, blend mode, adjustments or place in the stack.",
    inputSchema: {
      type: "object",
      properties: { changes: { type: "array", items: { ...LAYER, required: ["id"] }, minItems: 1 } },
      required: ["changes"],
      additionalProperties: false,
    },
    outputSchema: idsOutput("changed", "The ids of the layers changed."),
    annotations: CHANGES,
    phrase: "Changed layers",
  },
  remove: {
    title: "Remove layers",
    description: "Remove layers by id.",
    inputSchema: idsInput("The ids of the layers to remove."),
    outputSchema: idsOutput("removed", "The ids of the layers removed."),
    annotations: REMOVES,
    phrase: "Removed layers",
  },
  undo: {
    title: "Undo my change",
    description: "Take back your own last change to the image, leaving everyone else's.",
    inputSchema: NO_INPUT,
    outputSchema: UNDO_OUTPUT,
    annotations: CHANGES,
    phrase: "Took back my change",
  },
};

export function provideImage(tools: ImageTools, own: PageTool<never>[] = []): Promise<() => void> {
  return provideCategory("image", verbTools(IMAGE_SPECS, tools), own);
}
