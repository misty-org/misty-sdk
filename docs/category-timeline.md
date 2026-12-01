---
title: Timeline
order: 19
---

# Timeline

A timeline is clips on tracks over time: a song's patterns, a film's shots.

| Tool | What it does |
| --- | --- |
| `timeline_read` | Reads the timeline in its unit: its tracks and clips, and with `full` the whole timeline in the app's own format |
| `timeline_write` | Replaces the whole timeline, in the app's own format as `read` with `full` gives it |
| `timeline_add` | Adds clips |
| `timeline_change` | Moves, trims or splits clips |
| `timeline_remove` | Removes clips |
| `timeline_undo` | Takes back the calling agent's own last change |

`provideTimeline(tools, own?)` registers them. `TimelineTools` types each verb's input and output (`TimelineTrack`, `TimelineClip`, `TimelineKeyframe`, `TimelineRead`), and
`TIMELINE_SPECS` holds each one's standard description, schemas and step line, which a verb given as an object may
replace.

`beepboxTimeline(song)` reads a BeepBox song's JSON as a timeline in bars: each channel a track with its instruments,
each bar that plays a pattern a clip, and the song's tempo, key and scale.

In the registry: BeepBox (`timeline_read` and `timeline_write` over its song model), FilmCraft, EffectCraft,
SoundCraft.
