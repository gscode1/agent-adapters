// The package entry: the adapter table, the contract types, decide() and the ACP request builders (docs/design.md
// §4). Process helpers: ./proc.
export { acp, type AcpRequest } from "./acp.ts";
export {
  agents, protect, type AcpLive, type Adapter, type AgentName, type CallOptions, type Caps, type Command, type Fold, type Parsed,
  type StdinLive, type Thinking, type Usage,
} from "./agents.ts";
export { decide, type Ending, type OutcomeKind } from "./outcome.ts";
