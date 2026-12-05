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

export interface CanvasObject {
  id: string;
  type: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  style?: string | Record<string, unknown>;
  from?: string;
  to?: string;
  group?: string;
  page?: string;
  [field: string]: unknown;
}

export interface CanvasPage {
  id: string;
  name: string;
  current: boolean;
}

export interface CanvasReadInput {
  page?: string;
}

export interface CanvasRead {
  objects: CanvasObject[];
  selection?: string[];
  pages?: CanvasPage[];
}

export interface CanvasAddInput {
  objects: (Without<CanvasObject, "id"> & { id?: string })[];
}

export interface CanvasChangeInput {
  changes: (Partial<CanvasObject> & { id: string })[];
}

export interface CanvasIdsInput {
  ids: string[];
}

export interface CanvasTools {
  read: Verb<CanvasReadInput, CanvasRead>;
  add?: Verb<CanvasAddInput, { ids: string[] }>;
  change?: Verb<CanvasChangeInput, { changed: string[] }>;
  remove?: Verb<CanvasIdsInput, { removed: string[] }>;
  undo?: Verb<Record<string, never>, Undone>;
}

const OBJECT: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string", description: "Its id; one you give lets connectors in the same call name it." },
    type: { type: "string", description: "What it is, in the app's own words: a rectangle, an ellipse, a connector, text." },
    x: { type: "number" },
    y: { type: "number" },
    width: { type: "number" },
    height: { type: "number" },
    text: { type: "string", description: "The words on it." },
    style: { description: "Its look, as the app writes it." },
    from: { type: "string", description: "For a connector: the object it starts at." },
    to: { type: "string", description: "For a connector: the object it ends at." },
    group: { type: "string", description: "The group or frame it is in." },
    page: { type: "string", description: "The page it is on." },
  },
};

export const CANVAS_SPECS: VerbSpecs<"canvas"> = {
  read: {
    title: "Read the canvas",
    description:
      "Read the canvas: every object's id, type, position, size, text, style and what it connects, the ids the person has selected, and the pages. Read it before changing it.",
    inputSchema: {
      type: "object",
      properties: { page: { type: "string", description: "A page's id or name; the current page when left out." } },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        objects: { type: "array", items: { ...OBJECT, required: ["id", "type"] } },
        selection: { type: "array", items: { type: "string" } },
        pages: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string" }, name: { type: "string" }, current: { type: "boolean" } },
            required: ["id", "name", "current"],
          },
        },
      },
      required: ["objects"],
    },
    annotations: READS,
    phrase: "Read the canvas",
  },
  add: {
    title: "Add to the canvas",
    description:
      "Add objects to the canvas as one change the person can undo. Give each one you connect to an id, so connectors in the same call can name it with from and to.",
    inputSchema: {
      type: "object",
      properties: { objects: { type: "array", items: { ...OBJECT, required: ["type"] }, minItems: 1 } },
      required: ["objects"],
      additionalProperties: false,
    },
    outputSchema: idsOutput("ids", "The ids of the objects added, in order."),
    annotations: CHANGES,
    phrase: "Added to the canvas",
  },
  change: {
    title: "Change the canvas",
    description: "Change objects by id: their text, style, place, size or ends. Only the fields given change.",
    inputSchema: {
      type: "object",
      properties: { changes: { type: "array", items: { ...OBJECT, required: ["id"] }, minItems: 1 } },
      required: ["changes"],
      additionalProperties: false,
    },
    outputSchema: idsOutput("changed", "The ids of the objects changed."),
    annotations: CHANGES,
    phrase: "Changed the canvas",
  },
  remove: {
    title: "Remove from the canvas",
    description: "Remove objects by id, with what is attached to them.",
    inputSchema: idsInput("The ids of the objects to remove."),
    outputSchema: idsOutput("removed", "The ids of the objects removed."),
    annotations: REMOVES,
    phrase: "Removed from the canvas",
  },
  undo: {
    title: "Undo my change",
    description: "Take back your own last change to the canvas, leaving everyone else's.",
    inputSchema: NO_INPUT,
    outputSchema: UNDO_OUTPUT,
    annotations: CHANGES,
    phrase: "Took back my change",
  },
};

export function provideCanvas(tools: CanvasTools, own: PageTool<never>[] = []): Promise<() => void> {
  return provideCategory("canvas", verbTools(CANVAS_SPECS, tools), own);
}

export { bindExcalidraw } from "./excalidraw.js";
export type {
  ExcalidrawAPILike,
  ExcalidrawBinding,
  ExcalidrawElementLike,
  ExcalidrawFileLike,
  ExcalidrawLibrary,
  ExcalidrawOptions,
  ExcalidrawPointer,
} from "./excalidraw.js";
export { bindStore, colorsOf, peersOf, TONE_COLORS, TONE_INK } from "./store.js";
export type { Peer, Store, StoreChange, StoreOptions } from "./store.js";
