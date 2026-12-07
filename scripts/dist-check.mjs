// CI's Node 20 job: the built dist/ imports on the oldest supported Node, without type stripping.
import { readdirSync } from "node:fs";
await import("../dist/index.js");
const fixtures = readdirSync(new URL("../fixtures/", import.meta.url), { recursive: true }).filter((f) => f.endsWith(".jsonl"));
console.log(`dist-check ok on node ${process.version}: ${fixtures.length} fixtures`);
