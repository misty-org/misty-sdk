import { describe, expect, it, vi } from "vitest";
import type { JsonSchema } from "../standard.js";
import { createMistyDomains, createMistyToolRouter } from "./domains.js";
import { createDomainRouter, textResult } from "./router.js";
import { decodeToolInput } from "./structured_input.js";

const ctx = { spaceId: "test", agent: null };

function example(schema: JsonSchema): unknown {
  if (Array.isArray(schema.enum)) return schema.enum[0];
  switch (schema.type) {
    case "array":
      return [(schema.items as JsonSchema)?.type === "object" ? { type: "rectangle" } : "id"];
    case "object":
      return { text: "[1,2]" };
    case "number":
      return 1;
    case "boolean":
      return false;
    default:
      return '{"literal":true}';
  }
}

describe("structured inputs for every SDK domain action", () => {
  for (const domain of createMistyDomains()) {
    for (const action of domain.actions) {
      it(domain.name + "." + action.name, async () => {
        // Use the shipped schemas and replace side effects with a recording handler.
        const execute = vi.fn(() => textResult("ok"));
        const router = createDomainRouter([
          { ...domain, actions: domain.actions.map((a) => (a === action ? { ...a, execute } : a)) },
        ]);
        const fields = action.inputSchema.properties as Record<string, JsonSchema>;
        const advertised = router.tools().find((tool) => tool.name === domain.name)!.inputSchema.properties as Record<
          string,
          JsonSchema
        >;
        const native: Record<string, unknown> = { action: action.name };
        const encoded: Record<string, unknown> = { action: action.name };
        for (const [key, schema] of Object.entries(fields ?? {})) {
          const value = example(schema);
          native[key] = value;
          if (schema.type === "array" || schema.type === "object") {
            expect(advertised[key]?.type).toEqual(schema.type);
            encoded[key] = JSON.stringify(value);
          } else encoded[key] = value;
        }
        for (const input of [native, encoded]) {
          const response = await router.call(domain.name, Object.freeze(input), ctx);
          expect(response).toEqual(textResult("ok"));
          expect(execute).toHaveBeenLastCalledWith(native, ctx);
        }
        for (const key of Object.keys(fields ?? {})) {
          if (native[key] === encoded[key]) continue;
          const failed = await router.call(domain.name, { ...encoded, [key]: "{bad" }, ctx);
          expect(failed.isError).toBe(true);
        }
        expect(execute).toHaveBeenCalledTimes(2);
      });
    }
  }
});

describe("whiteboard drawing", () => {
  const router = createMistyToolRouter();
  const board = "example.excalidraw";
  it("delivers a multi-shape drawing, patch and removal to the editor", async () => {
    const whiteboard = vi.fn(() => textResult("ok"));
    const context = { ...ctx, editors: { whiteboard } };
    const elements = [
      { type: "rectangle", x: 0, y: 0, width: 600, height: 400 },
      {
        type: "line",
        points: [
          [0, 0],
          [50, 40],
        ],
      },
      { type: "text", text: '["keep me literal"]' },
      ...Array.from({ length: 9 }, (_, i) => ({ type: "ellipse", x: i * 24, y: 20 })),
    ];
    for (const [action, field, value] of [
      ["add", "elements", elements],
      ["update", "patch", { opacity: 60 }],
      ["remove", "ids", ["shape"]],
    ] as const) {
      const input = { action, board, id: "shape", [field]: JSON.stringify(value) };
      expect(await router.call("whiteboard", input, context)).toEqual(textResult("ok"));
      expect(whiteboard).toHaveBeenLastCalledWith(action, { ...input, [field]: value }, context);
    }
  });

  it.each(["[", "{}", "null", "true", "42", "[]", "[null]", "[1]", "[[]]", JSON.stringify("[{}]")])(
    "rejects invalid elements %s before opening a board",
    async (elements) => {
      const whiteboard = vi.fn(() => textResult("unexpected"));
      const result = await router.call(
        "whiteboard",
        { action: "add", board, elements },
        { ...ctx, editors: { whiteboard } },
      );
      expect(result.isError).toBe(true);
      expect(whiteboard).not.toHaveBeenCalled();
    },
  );
});

it("preserves literal, ambiguous and undeclared fields and decodes only declared nested structures", () => {
  const input = { literal: "[]", ambiguous: "[]", unknown: "{}", rows: [{ patch: '{"value":"[]"}' }] };
  const schema = {
    properties: {
      literal: { type: "string" },
      ambiguous: { type: ["string", "array"] },
      rows: { type: "array", items: { type: "object", properties: { patch: { type: ["object", "null"] } } } },
    },
  };
  expect(decodeToolInput(input, schema)).toEqual({ ...input, rows: [{ patch: { value: "[]" } }] });
  expect(input.rows[0]?.patch).toBe('{"value":"[]"}');
});
