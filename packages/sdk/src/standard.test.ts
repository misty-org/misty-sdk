import { describe, expect, it } from "vitest";
import { APP_TOOL_SCHEMAS, APP_TOOLS, inputProblems, stepLine, toolError, toolResult } from "./standard.js";

describe("tool results", () => {
  it("says what went wrong as an error result", () => {
    expect(toolError("No such card.")).toEqual({ content: [{ type: "text", text: "No such card." }], isError: true });
  });

  it("carries a structured result as text too", () => {
    expect(toolResult({ cards: 2 })).toEqual({
      content: [{ type: "text", text: '{"cards":2}' }],
      structuredContent: { cards: 2 },
    });
  });
});

describe("inputProblems", () => {
  const schema = {
    type: "object",
    properties: {
      title: { type: "string", minLength: 1, maxLength: 5 },
      count: { type: "integer", minimum: 1, maximum: 3 },
      size: { type: ["number", "null"] },
      color: { enum: ["red", "blue"] },
      tags: { type: "array", minItems: 1, maxItems: 2, items: { type: "string" } },
      card: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
    },
    required: ["title"],
    additionalProperties: false,
  };

  it("finds nothing wrong with a fitting input", () => {
    expect(inputProblems(schema, { title: "Hi", count: 2, size: 1.5, color: "red", tags: ["a"], card: { id: "c" } })).toEqual([]);
    expect(inputProblems(schema, { title: "Hi", size: null })).toEqual([]);
    expect(inputProblems(undefined, { anything: true })).toEqual([]);
    expect(inputProblems({ type: "number" }, 3)).toEqual([]);
  });

  it("names every problem in plain words, with where it is", () => {
    expect(
      inputProblems(schema, {
        title: "",
        count: 1.5,
        color: "green",
        tags: [1, "b", "c"],
        card: { name: "x" },
        extra: 1,
      }),
    ).toEqual([
      "title is too short.",
      "count should be integer, not number.",
      'color should be one of "red", "blue".',
      "tags takes at most 2 items.",
      "tags[0] should be string, not integer.",
      "card.id is missing.",
      "card.name isn't something this tool takes.",
      "extra isn't something this tool takes.",
    ]);
    expect(inputProblems(schema, { title: "Too long", count: 9, tags: [] })).toEqual([
      "title is too long.",
      "count should be at most 3.",
      "tags needs at least 1 items.",
    ]);
    expect(inputProblems(schema, { title: "a", count: 0, size: "big" })).toEqual([
      "count should be at least 1.",
      "size should be number or null, not string.",
    ]);
  });

  it("treats a missing input as an empty object", () => {
    expect(inputProblems(schema, undefined)).toEqual(["title is missing."]);
    expect(inputProblems({ type: "object" }, [])).toEqual(["the input should be object, not array."]);
  });
});

describe("stepLine", () => {
  it("fills the tool's phrase from the input", () => {
    expect(stepLine({ name: "add_card", phrase: "Adding {title} to {column}" }, { title: "Launch", column: 2 })).toBe("Adding Launch to 2");
    expect(stepLine({ name: "set_grid", phrase: "Turning the grid {on}" }, { on: true })).toBe("Turning the grid on");
    expect(stepLine({ name: "set_grid", phrase: "Turning the grid {on}" }, { on: false })).toBe("Turning the grid off");
  });

  it("falls back to the title, then the name in words, when the phrase can't be filled", () => {
    expect(stepLine({ name: "add_card", title: "Add card", phrase: "Adding {title}" }, {})).toBe("Add card");
    expect(stepLine({ name: "add_card", phrase: "Adding {card}" }, { card: { id: 1 } })).toBe("Add card");
    expect(stepLine({ name: "canvas.read-all" }, {})).toBe("Canvas read all");
  });
});

describe("Misty's app tools", () => {
  it("names the three tools agents reach apps through, each with a schema", () => {
    expect(Object.values(APP_TOOLS)).toEqual(["apps_list", "app_tools", "app_call"]);
    for (const name of Object.values(APP_TOOLS)) expect(APP_TOOL_SCHEMAS[name].inputSchema.type).toBe("object");
    expect(inputProblems(APP_TOOL_SCHEMAS.app_call.inputSchema, { app: "draw" })).toEqual(["tool is missing."]);
  });
});
