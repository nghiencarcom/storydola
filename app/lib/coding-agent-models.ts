export type CodingAgentId = "codex" | "claude" | "antigravity";
export type AgentMcpTargetId = CodingAgentId | "claude_desktop";
export const CODING_AGENT_IDS: readonly CodingAgentId[] = ["codex", "claude", "antigravity"];
export const AGENT_MCP_TARGET_IDS: readonly AgentMcpTargetId[] = ["codex", "claude", "claude_desktop", "antigravity"];

export function isCodingAgentId(value: unknown): value is CodingAgentId {
  return typeof value === "string" && (CODING_AGENT_IDS as readonly string[]).includes(value);
}

export function isAgentMcpTargetId(value: unknown): value is AgentMcpTargetId {
  return typeof value === "string" && (AGENT_MCP_TARGET_IDS as readonly string[]).includes(value);
}

export type CodingAgentEffort = "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
export type CodingAgentSpeed = "standard" | "fast";
export type CodingAgentModelOption = {
  id: string;
  label: string;
  reasoningEffortLevels?: CodingAgentEffort[];
  defaultReasoningEffort?: CodingAgentEffort;
  speedTiers?: Exclude<CodingAgentSpeed, "standard">[];
};

export const codingAgentModelPresets: Record<CodingAgentId, CodingAgentModelOption[]> = {
  codex: [],
  claude: [
    { id: "sonnet", label: "Sonnet · cân bằng", reasoningEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
    { id: "opus", label: "Opus · chất lượng cao", reasoningEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
    { id: "haiku", label: "Haiku · nhanh", reasoningEffortLevels: ["low", "medium", "high"] },
  ],
  antigravity: [],
};
