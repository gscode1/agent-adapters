// The recorded corpus: every fixture is listed in versions.json, as recorded or synthetic (AGENTS.md, Fixtures).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "fixtures");
const versions = JSON.parse(readFileSync(join(root, "versions.json"), "utf8")) as Record<string, { recorded?: { date: string }; synthetic?: string }>;
const fixtures = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".jsonl")).sort();

test("every fixture is listed in versions.json, and every entry exists", () => {
  assert.deepEqual(Object.keys(versions).sort(), fixtures);
});

test("every entry is recorded with a date, or synthetic with a reason", () => {
  for (const [f, v] of Object.entries(versions)) assert.ok(Boolean(v.recorded?.date) !== Boolean(v.synthetic), f);
});
