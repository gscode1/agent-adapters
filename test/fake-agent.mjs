#!/usr/bin/env node
// A stand-in for any agent CLI, steered by FAKE_* variables: FAKE_CAPTURE (file for argv, stdin and env),
// FAKE_STREAM (file replayed to stdout), FAKE_EXIT, FAKE_IGNORE_TERM, FAKE_HANG (with FAKE_PIDS: hang with a
// grandchild in its own process group, as claude's Bash tool commands are).
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const env = process.env;
if (env.FAKE_CAPTURE) writeFileSync(env.FAKE_CAPTURE, JSON.stringify({ argv: process.argv.slice(2), stdin: env.FAKE_HANG ? "" : readFileSync(0, "utf8"), env }));
if (env.FAKE_STREAM) process.stdout.write(readFileSync(env.FAKE_STREAM, "utf8"));
if (env.FAKE_IGNORE_TERM) process.on("SIGTERM", () => {});
if (env.FAKE_HANG) {
  const grandchild = spawn("sleep", ["31337"], { detached: true, stdio: "ignore" });
  writeFileSync(env.FAKE_PIDS, JSON.stringify({ agent: process.pid, grandchild: grandchild.pid }));
  setInterval(() => {}, 1 << 30);
} else {
  process.exitCode = Number(env.FAKE_EXIT ?? 0);
}
