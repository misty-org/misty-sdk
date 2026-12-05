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

export type TimelineUnit = "seconds" | "beats" | "bars" | "frames";

export interface TimelineKeyframe {
  at: number;
  property: string;
  value: unknown;
}

export interface TimelineClip {
  id: string;
  track: string;
  start: number;
  length: number;
  name?: string;
  source?: string;
  keyframes?: TimelineKeyframe[];
  [field: string]: unknown;
}

export interface TimelineTrack {
  id: string;
  name?: string;
  kind?: string;
}

export interface TimelineReadInput {
  full?: boolean;
}

export interface TimelineRead {
  unit: TimelineUnit;
  length?: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  timeline?: Record<string, unknown>;
}

export interface TimelineWriteInput {
  timeline: Record<string, unknown>;
}

export interface TimelineAddInput {
  clips: (Without<TimelineClip, "id"> & { id?: string })[];
}

export interface TimelineChangeInput {
  changes: (Partial<TimelineClip> & { id: string; split?: number })[];
}

export interface TimelineIdsInput {
  ids: string[];
}

export interface TimelineTools {
  read: Verb<TimelineReadInput, TimelineRead>;
  write?: Verb<TimelineWriteInput, { ok: boolean }>;
  add?: Verb<TimelineAddInput, { ids: string[] }>;
  change?: Verb<TimelineChangeInput, { changed: string[] }>;
  remove?: Verb<TimelineIdsInput, { removed: string[] }>;
  undo?: Verb<Record<string, never>, Undone>;
}

const KEYFRAME: JsonSchema = {
  type: "object",
  properties: { at: { type: "number" }, property: { type: "string" }, value: {} },
  required: ["at", "property", "value"],
};

const CLIP: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    track: { type: "string", description: "The id of the track it is on." },
    start: { type: "number", description: "Where it starts, in the timeline's unit." },
    length: { type: "number", description: "How long it lasts, in the timeline's unit." },
    name: { type: "string" },
    source: { type: "string", description: "What it plays: a file, a pattern, an instrument." },
    keyframes: { type: "array", items: KEYFRAME },
  },
};

export const TIMELINE_SPECS: VerbSpecs<"timeline"> = {
  read: {
    title: "Read the timeline",
    description:
      "Read the timeline: its unit (seconds, beats, bars or frames), its length, its tracks, and every clip's id, track, start, length, source and keyframes. Pass full for the whole timeline in the app's own format as well, the one write takes. Read it before changing it.",
    inputSchema: {
      type: "object",
      properties: { full: { type: "boolean", description: "Also return the whole timeline in the app's own format." } },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        unit: { type: "string", enum: ["seconds", "beats", "bars", "frames"] },
        length: { type: "number" },
        tracks: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string" }, name: { type: "string" }, kind: { type: "string" } },
            required: ["id"],
          },
        },
        clips: { type: "array", items: { ...CLIP, required: ["id", "track", "start", "length"] } },
        timeline: { type: "object", description: "With full: the whole timeline in the app's own format." },
      },
      required: ["unit", "tracks", "clips"],
    },
    annotations: READS,
    phrase: "Read the timeline",
  },
  write: {
    title: "Write the timeline",
    description: "Replace the whole timeline with one in the app's own format, as read with full gives it.",
    inputSchema: {
      type: "object",
      properties: { timeline: { type: "object", description: "The whole timeline in the app's own format." } },
      required: ["timeline"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
    annotations: { ...CHANGES, idempotentHint: true },
    phrase: "Wrote the timeline",
  },
  add: {
    title: "Add clips",
    description: "Add clips to tracks as one change the person can undo.",
    inputSchema: {
      type: "object",
      properties: { clips: { type: "array", items: { ...CLIP, required: ["track", "start"] }, minItems: 1 } },
      required: ["clips"],
      additionalProperties: false,
    },
    outputSchema: idsOutput("ids", "The ids of the clips added, in order."),
    annotations: CHANGES,
    phrase: "Added clips",
  },
  change: {
    title: "Change clips",
    description:
      "Move, trim or split clips by id: a new track or start moves one, a new length trims it, split cuts it in two at a point inside it, and keyframes replace its keyframes.",
    inputSchema: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          items: {
            ...CLIP,
            properties: {
              ...(CLIP.properties as object),
              split: { type: "number", description: "Cut the clip in two here, in the timeline's unit." },
            },
            required: ["id"],
          },
          minItems: 1,
        },
      },
      required: ["changes"],
      additionalProperties: false,
    },
    outputSchema: idsOutput("changed", "The ids of the clips changed, and of any a split made."),
    annotations: CHANGES,
    phrase: "Changed clips",
  },
  remove: {
    title: "Remove clips",
    description: "Remove clips by id.",
    inputSchema: idsInput("The ids of the clips to remove."),
    outputSchema: idsOutput("removed", "The ids of the clips removed."),
    annotations: REMOVES,
    phrase: "Removed clips",
  },
  undo: {
    title: "Undo my change",
    description: "Take back your own last change to the timeline, leaving everyone else's.",
    inputSchema: NO_INPUT,
    outputSchema: UNDO_OUTPUT,
    annotations: CHANGES,
    phrase: "Took back my change",
  },
};

export function provideTimeline(tools: TimelineTools, own: PageTool<never>[] = []): Promise<() => void> {
  return provideCategory("timeline", verbTools(TIMELINE_SPECS, tools), own);
}

export { beepboxTimeline } from "./beepbox.js";
export type { BeepBoxChannelJson, BeepBoxSongJson, BeepBoxTimeline, BeepBoxTrack } from "./beepbox.js";
