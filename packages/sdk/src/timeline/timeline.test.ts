import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageTool } from "../page_tools.js";
import { beepboxTimeline, provideTimeline, TIMELINE_SPECS } from "./index.js";

afterEach(() => vi.unstubAllGlobals());

describe("provideTimeline", () => {
  it("registers the timeline verbs, reading the whole timeline when asked for it in full", async () => {
    const registered: PageTool<never>[] = [];
    vi.stubGlobal("document", { modelContext: { registerTool: async (tool: PageTool<never>) => void registered.push(tool) } });
    let song: Record<string, unknown> = { beatsPerMinute: 120 };
    await provideTimeline({
      read: ({ full }) => ({ unit: "beats", tracks: [], clips: [], ...(full ? { timeline: song } : {}) }),
      write: ({ timeline }) => {
        song = timeline;
        return { ok: true } as never;
      },
      add: ({ clips }) => ({ ids: clips.map((clip) => clip.id ?? "new") }),
      change: ({ changes }) => ({ changed: changes.map((change) => change.id) }),
      remove: ({ ids }) => ({ removed: ids }),
      undo: () => ({ undone: true }),
    });
    expect(registered.map((tool) => tool.name)).toEqual([
      "timeline_read",
      "timeline_write",
      "timeline_add",
      "timeline_change",
      "timeline_remove",
      "timeline_undo",
    ]);
    const byName = (name: string) => registered.find((tool) => tool.name === name) as unknown as PageTool<Record<string, unknown>>;
    const signal = new AbortController().signal;
    expect(await byName("timeline_read").execute({}, { signal })).toEqual({ unit: "beats", tracks: [], clips: [] });
    await byName("timeline_write").execute({ timeline: { beatsPerMinute: 90 } }, { signal });
    expect(await byName("timeline_read").execute({ full: true }, { signal })).toMatchObject({ timeline: { beatsPerMinute: 90 } });
    expect(await byName("timeline_add").execute({ clips: [{ track: "t1", start: 0, length: 2 }] }, { signal })).toEqual({ ids: ["new"] });
    expect(byName("timeline_read").phrase).toBe("Read the timeline");
    expect(byName("timeline_write").inputSchema).toEqual(TIMELINE_SPECS.write.inputSchema);
  });
});

describe("beepboxTimeline", () => {
  it("reads a BeepBox song as tracks of channels and clips of the bars that play a pattern", () => {
    const timeline = beepboxTimeline({
      scale: "Major",
      key: "C",
      beatsPerMinute: 150,
      beatsPerBar: 8,
      ticksPerBeat: 4,
      introBars: 0,
      loopBars: 4,
      channels: [
        { type: "pitch", instruments: [{ type: "chip" }, {}], patterns: [{}, {}], sequence: [1, 0, 2, 1] },
        { type: "drum", sequence: [0, 3] },
        {},
      ],
    });
    expect(timeline.unit).toBe("bars");
    expect(timeline.length).toBe(4);
    expect(timeline.tracks).toEqual([
      { id: "channel-1", name: "Channel 1", kind: "pitch", instruments: ["chip", undefined], patterns: 2 },
      { id: "channel-2", name: "Channel 2", kind: "drum", instruments: [], patterns: 0 },
      { id: "channel-3", name: "Channel 3", kind: undefined, instruments: [], patterns: 0 },
    ]);
    expect(timeline.clips).toEqual([
      { id: "channel-1-bar-1", track: "channel-1", start: 0, length: 1, source: "pattern 1" },
      { id: "channel-1-bar-3", track: "channel-1", start: 2, length: 1, source: "pattern 2" },
      { id: "channel-1-bar-4", track: "channel-1", start: 3, length: 1, source: "pattern 1" },
      { id: "channel-2-bar-2", track: "channel-2", start: 1, length: 1, source: "pattern 3" },
    ]);
    expect(timeline).toMatchObject({ scale: "Major", key: "C", beats_per_minute: 150, beats_per_bar: 8, ticks_per_beat: 4, intro_bars: 0, loop_bars: 4 });
  });

  it("reads a song with no channels as an empty timeline", () => {
    expect(beepboxTimeline({})).toMatchObject({ unit: "bars", length: 0, tracks: [], clips: [], key: undefined });
    expect(beepboxTimeline({ channels: [{}] }).length).toBe(0);
  });
});
