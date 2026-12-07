// Line scanning and value readers shared by the adapter table and the ACP parser (src/acp.ts); a module of its
// own so neither imports the other.
// from potok src/agents.ts@df369e7

export type Json = Record<string, unknown>;

export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
export const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
export const TRUNCATED = "response truncated: output token limit reached";

// Every line on its own: JSON events, and the plain text agents print for login, flag and setup failures.
// A JSON line torn by a kill is skipped.
export function scan(out: string): { events: Json[]; plain: string[] } {
  const events: Json[] = [];
  const plain: string[] = [];
  for (const line of out.split("\n")) {
    if (!line.startsWith("{")) {
      if (line.trim()) plain.push(line);
      continue;
    }
    try {
      events.push(obj(JSON.parse(line)));
    } catch {
      // torn
    }
  }
  return { events, plain };
}

// from potok src/agent.ts@df369e7 (plainTail)
export const tail = (plain: string[]): string => plain.slice(-5).map((l) => l.trim()).join(" | ").slice(-600);
