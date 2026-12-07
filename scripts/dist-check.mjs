// CI's Node 20 job: the built dist/ imports on the oldest supported Node, without type stripping, and parses the
// whole corpus to the expected results. Run from a packed and installed copy too (scripts/pack-check.sh).
import { deepStrictEqual } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
const pkg = process.argv[2] ?? "../dist/index.js";
const { acp, agents, decide, protect } = await import(pkg);
const proc = await import(pkg.replace(/index\.js$/, "proc.js").replace(/agent-adapters$/, "agent-adapters/proc"));
const fns = [decide, protect, acp?.prompt, proc.agentEnv, proc.killTree, proc.isPidAlive, proc.isProvenProcess, proc.claudeSessionExists,
  agents.pi.fold, proc.cleanAgyConversation];
if (fns.some((f) => typeof f !== "function")) throw new Error("missing exports");
const root = new URL("../fixtures/", import.meta.url);
const fixtures = readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".jsonl"));
for (const f of fixtures) {
  const got = JSON.parse(JSON.stringify(agents[f.split("/")[0]].parse(readFileSync(new URL(f, root), "utf8"))));
  deepStrictEqual(got, JSON.parse(readFileSync(new URL(f.replace(/\.jsonl$/, ".expected.json"), root), "utf8")), f);
}
console.log(`dist-check ok on node ${process.version}: ${fixtures.length} fixtures from ${pkg}`);
