// The line reader and value readers shared by the adapter table and the ACP parser (src/acp.ts); a module of its
// own so neither imports the other.
// from potok src/agents.ts@df369e7
import type { Fold, Parsed } from "./agents.ts";

export type Json = Record<string, unknown>;

export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
export const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
export const TRUNCATED = "response truncated: output token limit reached";

// One run's parser state per agent: fed each JSON event, and each plain line (login, flag and setup failures) where
// the agent needs them. parsed() must not change the state: it is called at any point of the stream.
export interface State {
  event(e: Json): void;
  plain?(line: string): void;
  parsed(): Parsed;
}

// from potok src/agent.ts@df369e7 (plainTail)
const tail = (plain: string[]): string => plain.map((l) => l.trim()).join(" | ").slice(-600);

// Every line on its own, so feeding lines one by one gives what parse() gives for the text so far. The wrapper keeps
// the last five plain lines and whether a JSON line was torn (by a kill, or cut by the caller's reader).
export function reader(state: () => State): { fold(): Fold; parse(out: string): Parsed } {
  const fold = (): Fold => {
    const s = state();
    const plain: string[] = [];
    let torn = false;
    return {
      push: (line) => {
        if (!line.startsWith("{")) {
          if (!line.trim()) return null;
          if (plain.push(line) > 5) plain.shift();
          s.plain?.(line);
          return null;
        }
        let e: Json;
        try {
          e = obj(JSON.parse(line));
        } catch {
          torn = true;
          return null;
        }
        s.event(e);
        return e;
      },
      // A deep copy: a snapshot is not changed by later lines.
      parsed: () => structuredClone({ ...s.parsed(), plainTail: tail(plain), tornLine: torn }),
    };
  };
  return {
    fold,
    parse: (out) => {
      const f = fold();
      for (const line of out.split("\n")) f.push(line);
      return f.parsed();
    },
  };
}
