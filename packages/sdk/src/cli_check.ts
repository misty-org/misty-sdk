#!/usr/bin/env node
import { manifestProblems } from "./manifest.js";
import type { AppManifest } from "./manifest.js";
import { stepLine } from "./standard.js";

interface Runtime {
  argv: string[];
  exitCode?: number;
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
}

type Json = { [key: string]: unknown };

const runtime = (globalThis as unknown as { process: Runtime }).process;
const PLACE = /\{([A-Za-z0-9_]+)\}/g;
const USAGE = "Usage: misty-sdk check <path to misty-app.json>\n";

function isObject(value: unknown): value is Json {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function manifestOf(file: Json): Partial<AppManifest> {
  if (!isObject(file.manifest)) return file as Partial<AppManifest>;
  const inner = file.manifest as Partial<AppManifest>;
  return {
    ...inner,
    id: inner.id ?? (typeof file.id === "string" ? file.id : undefined),
    name: inner.name ?? (typeof file.name === "string" ? file.name : undefined),
  };
}

function schemaProblems(name: string, kind: "input" | "output", schema: unknown): string[] {
  if (!isObject(schema) || schema.type !== "object") {
    return kind === "input" ? [] : [`tool ${name} needs an object outputSchema, the shape of what it returns`];
  }
  const properties = schema.properties ?? {};
  if (!isObject(properties)) return [`tool ${name}'s ${kind} schema needs properties as an object`];
  const problems: string[] = [];
  for (const [key, field] of Object.entries(properties)) {
    if (!isObject(field)) problems.push(`tool ${name}'s ${kind} ${key} must be a schema`);
    else if (kind === "input" && (typeof field.description !== "string" || !field.description.trim())) {
      problems.push(`tool ${name}'s input ${key} needs a description`);
    }
  }
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required)) problems.push(`tool ${name}'s ${kind} schema needs required as a list of names`);
    else {
      for (const key of schema.required) {
        if (typeof key !== "string" || !Object.hasOwn(properties, key)) {
          problems.push(`tool ${name}'s ${kind} schema requires ${String(key)}, which it has no property for`);
        }
      }
    }
  }
  return problems;
}

function phraseProblems(name: string, tool: Json): string[] {
  const phrase = tool.phrase;
  if (typeof phrase !== "string") return [];
  const properties = isObject(tool.inputSchema) && isObject(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
  const problems: string[] = [];
  const sample: Json = {};
  for (const match of phrase.matchAll(PLACE)) {
    const key = match[1] ?? "";
    const field = properties[key];
    if (!isObject(field)) problems.push(`tool ${name}'s phrase names {${key}}, which its input doesn't take`);
    else if (field.type === "object" || field.type === "array") {
      problems.push(`tool ${name}'s phrase names {${key}}, an ${String(field.type)}, which can't fill a line`);
    } else sample[key] = "x";
  }
  if (problems.length) return problems;
  const line = stepLine({ name, phrase }, sample);
  if (!line.trim()) problems.push(`tool ${name}'s phrase is empty`);
  else if (/[{}]/.test(line)) problems.push(`tool ${name}'s phrase has a { or } that isn't a {name} of its input`);
  return problems;
}

function annotationProblems(name: string, tool: Json): string[] {
  const annotations = tool.annotations;
  if (!isObject(annotations) || typeof annotations.readOnlyHint !== "boolean") {
    return [`tool ${name} needs annotations with readOnlyHint true or false`];
  }
  if (annotations.readOnlyHint === false && typeof annotations.destructiveHint !== "boolean") {
    return [`tool ${name} changes things, so its annotations need destructiveHint true or false`];
  }
  return [];
}

function toolProblems(tool: Json): string[] {
  const name = String(tool.name);
  return [
    ...schemaProblems(name, "input", tool.inputSchema),
    ...schemaProblems(name, "output", tool.outputSchema),
    ...annotationProblems(name, tool),
    ...phraseProblems(name, tool),
  ];
}

function appProblems(file: Json): string[] {
  const manifest = manifestOf(file);
  const tools = Array.isArray(manifest.tools) ? (manifest.tools as unknown[]).filter(isObject) : null;
  const problems = [...manifestProblems(manifest)];
  if (typeof manifest.brief !== "string" || !manifest.brief.trim()) {
    problems.push("brief is missing: say what the app is for, its main controls, the files it opens and saves, and how to do what people ask most");
  }
  for (const tool of tools ?? []) problems.push(...toolProblems(tool));
  return [...new Set(problems)];
}

async function read(path: string): Promise<unknown> {
  const fs = "node:fs/promises";
  const { readFile } = (await import(fs)) as { readFile(path: string, encoding: "utf8"): Promise<string> };
  return JSON.parse(await readFile(path, "utf8"));
}

async function main(args: string[]): Promise<number> {
  const [command, path, ...rest] = args;
  if (command !== "check" || !path || rest.length) {
    runtime.stderr.write(USAGE);
    return 2;
  }
  let file: unknown;
  try {
    file = await read(path);
  } catch (error) {
    runtime.stderr.write(`Couldn't read ${path}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (!isObject(file)) {
    runtime.stderr.write(`${path} must hold one JSON object.\n`);
    return 1;
  }
  const problems = appProblems(file);
  if (!problems.length) {
    runtime.stdout.write(`${path} is ready.\n`);
    return 0;
  }
  const count = problems.length === 1 ? "1 problem" : `${problems.length} problems`;
  runtime.stderr.write(`${path} has ${count}:\n${problems.map((problem) => `  - ${problem}\n`).join("")}`);
  return 1;
}

runtime.exitCode = await main(runtime.argv.slice(2));
