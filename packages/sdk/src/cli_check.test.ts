import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let folder = "";

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "misty-check-"));
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

const tool = {
  name: "deck.add_slide",
  description: "Adds a slide.",
  inputSchema: {
    type: "object",
    properties: { title: { type: "string", description: "The slide's title." } },
    required: ["title"],
  },
  outputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  annotations: { readOnlyHint: false, destructiveHint: false },
  phrase: "Adding the slide {title}",
};

const app = {
  id: "decks",
  name: "Decks",
  version: "1.0.0",
  logo: "logo.svg",
  entry: "index.html",
  permissions: ["rooms"],
  category: "pages",
  brief: "Slides for a Space.",
  tools: [tool],
};

async function check(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((text) => (out.push(String(text)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((text) => (err.push(String(text)), true));
  const argv = process.argv;
  process.argv = ["node", "misty-sdk", ...args];
  try {
    vi.resetModules();
    await import("./cli_check.js");
  } finally {
    process.argv = argv;
  }
  const code = process.exitCode;
  process.exitCode = undefined;
  return { code, out: out.join(""), err: err.join("") };
}

async function manifest(name: string, content: unknown) {
  const path = join(folder, name);
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

describe("misty-sdk check", () => {
  it("says a sound entry is ready", async () => {
    const path = await manifest("ready.json", app);
    const result = await check(["check", path]);
    expect(result.err).toBe("");
    expect(result).toMatchObject({ code: 0, out: `${path} is ready.\n` });
  });

  it("reads a registry entry that wraps its manifest", async () => {
    const { id, name, ...inner } = app;
    const path = await manifest("wrapped.json", { id, name, manifest: inner });
    expect(await check(["check", path])).toMatchObject({ code: 0 });
  });

  it("shows how to use it when called wrongly", async () => {
    expect(await check([])).toMatchObject({ code: 2, err: expect.stringContaining("Usage: misty-sdk check") });
    expect(await check(["lint", "x.json"])).toMatchObject({ code: 2 });
    expect(await check(["check", "a.json", "b.json"])).toMatchObject({ code: 2 });
  });

  it("says when the file can't be read or isn't one object", async () => {
    const missing = join(folder, "missing.json");
    expect(await check(["check", missing])).toMatchObject({ code: 2, err: expect.stringContaining(`Couldn't read ${missing}`) });
    const list = await manifest("list.json", [app]);
    expect(await check(["check", list])).toMatchObject({ code: 1, err: `${list} must hold one JSON object.\n` });
    const broken = await manifest("broken.json", "{");
    expect(await check(["check", broken])).toMatchObject({ code: 2 });
  });

  it("lists each problem a maker has to fix", async () => {
    const path = await manifest("problems.json", {
      ...app,
      brief: " ",
      tools: [
        {
          name: "deck.find",
          description: "Finds slides.",
          inputSchema: { type: "object", properties: { query: { type: "string" }, broken: 3 }, required: ["query", "page", 4] },
          annotations: { readOnlyHint: true },
          phrase: "Finding {query} in {filters} and {pages}",
        },
        {
          name: "deck.clear",
          description: "Clears the deck.",
          inputSchema: { type: "object", properties: {}, required: "all" },
          outputSchema: { type: "object", properties: [] },
          annotations: { readOnlyHint: false },
        },
        {
          name: "deck.note",
          description: "Notes a slide.",
          inputSchema: { type: "object", properties: { note: { type: "string", description: "The note." } } },
          outputSchema: { type: "object", properties: { ok: true } },
          phrase: "{note",
        },
        {
          name: "deck.move",
          description: "Moves a slide.",
          inputSchema: {
            type: "object",
            properties: {
              to: { type: "object", description: "Where." },
              ids: { type: "array", description: "Which." },
            },
          },
          outputSchema: { type: "object" },
          annotations: { readOnlyHint: true },
          phrase: "Moving {to} and {ids}",
        },
      ],
    });
    const result = await check(["check", path]);
    expect(result.code).toBe(1);
    const lines = result.err.split("\n").slice(1).filter(Boolean).map((line) => line.replace(/^ {2}- /, ""));
    expect(result.err.split("\n")[0]).toBe(`${path} has ${lines.length} problems:`);
    expect(lines).toEqual(
      ([
        expect.stringMatching(/^brief is missing: /),
        "tool deck.find's input query needs a description",
        "tool deck.find's input broken must be a schema",
        "tool deck.find's input schema requires page, which it has no property for",
        "tool deck.find's input schema requires 4, which it has no property for",
        "tool deck.find needs an object outputSchema, the shape of what it returns",
        "tool deck.find's phrase names {filters}, which its input doesn't take",
        "tool deck.find's phrase names {pages}, which its input doesn't take",
        "tool deck.clear's input schema needs required as a list of names",
        "tool deck.clear's output schema needs properties as an object",
        "tool deck.clear changes things, so its annotations need destructiveHint true or false",
        "tool deck.note's output ok must be a schema",
        "tool deck.note needs annotations with readOnlyHint true or false",
        "tool deck.note's phrase has a { or } that isn't a {name} of its input",
        "tool deck.move's phrase names {to}, an object, which can't fill a line",
        "tool deck.move's phrase names {ids}, an array, which can't fill a line",
      ]),
    );
  });

  it("counts a single problem in the singular, along with the manifest's own", async () => {
    const path = await manifest("one.json", { ...app, tools: [{ ...tool, phrase: "  " }] });
    expect(await check(["check", path])).toMatchObject({
      code: 1,
      err: `${path} has 1 problem:\n  - tool deck.add_slide's phrase is empty\n`,
    });
    const bad = await manifest("bad.json", { ...app, id: "Decks!", tools: undefined });
    const result = await check(["check", bad]);
    expect(result.err).toContain("id must be lowercase letters, digits and dashes");
  });
});
