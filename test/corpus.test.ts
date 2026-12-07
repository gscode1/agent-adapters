// The recorded corpus: every fixture is listed in versions.json, as recorded or synthetic, and parses to its
// expected Parsed (AGENTS.md, Fixtures). UPDATE_EXPECTED=1 writes the expected files: review every diff.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agents, type AgentName } from "../src/agents.ts";

const root = join(import.meta.dirname, "..", "fixtures");
const versions = JSON.parse(readFileSync(join(root, "versions.json"), "utf8")) as Record<string, { recorded?: { date: string }; synthetic?: string }>;
const fixtures = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".jsonl")).sort();
const agentOf = (f: string) => f.split("/")[0] as AgentName;
// As the JSON files hold it: undefined fields dropped.
const parse = (f: string, text: string) => JSON.parse(JSON.stringify(agents[agentOf(f)].parse(text))) as unknown;

// The line that ends a run, per agent: no prefix without it may report success.
const END: Record<AgentName, RegExp> = {
  pi: /"type":"agent_end"/,
  claude: /"type":"result"/,
  codex: /"type":"turn\.completed"/,
  agy: /"event":"result"|"stopReason":/,
  opencode: /"type":"step_finish".*"reason":"(?!tool-calls")/,
};

test("every fixture is listed in versions.json, and every entry exists", () => {
  assert.deepEqual(Object.keys(versions).sort(), fixtures);
});

test("every entry is recorded with a date, or synthetic with a reason", () => {
  for (const [f, v] of Object.entries(versions)) assert.ok(Boolean(v.recorded?.date) !== Boolean(v.synthetic), f);
});

test("every fixture parses to its expected Parsed", () => {
  for (const f of fixtures) {
    const got = parse(f, readFileSync(join(root, f), "utf8"));
    const file = join(root, f.replace(/\.jsonl$/, ".expected.json"));
    if (process.env.UPDATE_EXPECTED) writeFileSync(file, `${JSON.stringify(got, null, 2)}\n`);
    assert.deepEqual(got, JSON.parse(readFileSync(file, "utf8")), f);
  }
});

// The fold, fed line by line and read after every line, agrees with parse() of the text so far.
test("a fixture cut at any line, or inside one, never throws and never succeeds without its end event", () => {
  for (const f of fixtures) {
    const lines = readFileSync(join(root, f), "utf8").split("\n");
    const fold = agents[agentOf(f)].fold();
    for (let i = 0; i < lines.length; i++) {
      const whole = lines.slice(0, i);
      const line = lines[i] ?? "";
      const half = line.slice(0, line.length >> 1);
      assert.deepEqual(fold.parsed(), agents[agentOf(f)].parse(whole.join("\n")), `${f} folded to line ${i}`);
      fold.push(line);
      for (const cut of [whole.join("\n"), [...whole, half].join("\n")]) {
        const p = agents[agentOf(f)].parse(cut);
        if (p.completed && !p.error) assert.ok(cut.split("\n").some((l) => END[agentOf(f)].test(l) && l.endsWith("}")), `${f} cut at line ${i}`);
      }
      if (half.startsWith("{")) assert.equal(agents[agentOf(f)].parse([...whole, half].join("\n")).tornLine, true, `${f} torn at line ${i}`);
    }
    assert.equal(fold.parsed().tornLine, false, f);
  }
});
