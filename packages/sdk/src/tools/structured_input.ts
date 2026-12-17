import type { JsonSchema } from "../standard.js";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decode(value: unknown, schema: JsonSchema, field: string): unknown {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const array = types.includes("array");
  const object = types.includes("object");
  // Keep literal text (including JSON examples) intact whenever the schema allows it.
  if (typeof value === "string" && !types.includes("string") && (array || object)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new TypeError(`field "${field}" expected ${types.join("|")}, got invalid JSON`);
    }
    if (!(array && Array.isArray(parsed)) && !(object && record(parsed))) {
      throw new TypeError(`field "${field}" expected ${types.join("|")}, got a different JSON type`);
    }
    value = parsed;
  }

  if (Array.isArray(value) && record(schema.items)) {
    const items = schema.items;
    let copy: unknown[] | undefined;
    value.forEach((item, index) => {
      const next = decode(item, items, `${field}[${index}]`);
      if (next !== item) (copy ??= value.slice())[index] = next;
    });
    return copy ?? value;
  }
  if (record(value) && record(schema.properties)) {
    let copy: Record<string, unknown> | undefined;
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (!record(prop) || !Object.hasOwn(value, key)) continue;
      const next = decode(value[key], prop, field ? `${field}.${key}` : key);
      if (next !== value[key]) {
        copy ??= { ...value };
        copy[key] = next;
      }
    }
    return copy ?? value;
  }
  return value;
}

/** Some tool callers encode structured arguments as JSON text. Decode once per declared field. */
export function decodeToolInput<T extends object>(input: T, schema: object): T {
  return record(schema) ? (decode(input, schema, "") as T) : input;
}
