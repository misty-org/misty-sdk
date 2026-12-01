import type { TimelineClip, TimelineRead, TimelineTrack } from "./index.js";

export interface BeepBoxChannelJson {
  type?: string;
  instruments?: { type?: string }[];
  patterns?: unknown[];
  sequence?: number[];
}

export interface BeepBoxSongJson {
  scale?: string;
  key?: string;
  beatsPerMinute?: number;
  beatsPerBar?: number;
  ticksPerBeat?: number;
  introBars?: number;
  loopBars?: number;
  channels?: BeepBoxChannelJson[];
}

export interface BeepBoxTrack extends TimelineTrack {
  instruments: (string | undefined)[];
  patterns: number;
}

export interface BeepBoxTimeline extends TimelineRead {
  unit: "bars";
  length: number;
  tracks: BeepBoxTrack[];
  scale: string | undefined;
  key: string | undefined;
  beats_per_minute: number | undefined;
  beats_per_bar: number | undefined;
  ticks_per_beat: number | undefined;
  intro_bars: number | undefined;
  loop_bars: number | undefined;
}

export function beepboxTimeline(song: BeepBoxSongJson): BeepBoxTimeline {
  const channels = Array.isArray(song.channels) ? song.channels : [];
  const tracks: BeepBoxTrack[] = channels.map((channel, index) => ({
    id: `channel-${index + 1}`,
    name: `Channel ${index + 1}`,
    kind: channel.type,
    instruments: (channel.instruments || []).map((instrument) => instrument.type),
    patterns: (channel.patterns || []).length,
  }));
  const clips: TimelineClip[] = channels.flatMap((channel, index) =>
    (channel.sequence || []).flatMap((pattern, bar) =>
      pattern > 0
        ? [{ id: `channel-${index + 1}-bar-${bar + 1}`, track: `channel-${index + 1}`, start: bar, length: 1, source: `pattern ${pattern}` }]
        : [],
    ),
  );
  return {
    unit: "bars",
    length: channels.length ? (channels[0]!.sequence || []).length : 0,
    tracks,
    clips,
    scale: song.scale,
    key: song.key,
    beats_per_minute: song.beatsPerMinute,
    beats_per_bar: song.beatsPerBar,
    ticks_per_beat: song.ticksPerBeat,
    intro_bars: song.introBars,
    loop_bars: song.loopBars,
  };
}
