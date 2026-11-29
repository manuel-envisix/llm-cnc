import { defineAction } from "@agent-native/core/action";
import { ACTION_LIST, agentDescription, type ActionContract } from "@envisix/actions";
import { callEnvisix } from "./client.js";

const summarize = (args: unknown) => {
  const s = JSON.stringify(args ?? {});
  return s === "{}" ? "" : ` with ${s.length > 300 ? `${s.slice(0, 300)}…` : s}`;
};

/** The approval question shown in Agent-Native's native approval card. */
function approvalQuestion(c: ActionContract, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  if (c.name === "start_job") {
    return `Start the approved job on the machine? The agent states: spindle switched on manually = ${String(a.spindleConfirmed)}, work area clear = ${String(a.areaClear)}. Only approve if this is true and you are at the machine.`;
  }
  if (c.name === "approve_job") {
    return "Approve this job for execution in the current setup (work zero, Z reference, tool)?";
  }
  return `Allow the agent to run "${c.title}"${summarize(args)}? This may move the machine.`;
}

/**
 * Every Envisix domain action from the shared contract (@envisix/actions), as native Agent-Native
 * actions. Chat tools, the /mcp endpoint, HTTP and CLI all come from this one registry.
 *
 * Guarded actions (machine motion, references, job approval/start) use `needsApproval`: the agent
 * loop pauses and the operator must click Approve in the chat. Only then does `run()` execute and
 * tell the Envisix server that a human approved the call.
 */
export function envisixActionModules(): Record<string, { default: unknown }> {
  const modules: Record<string, { default: unknown }> = {};
  for (const c of ACTION_LIST) {
    if (c.uiOnly) continue;
    const guarded = c.safety === "guarded";
    modules[c.name] = {
      default: defineAction({
        description: agentDescription(c),
        schema: c.schema,
        readOnly: c.safety === "read",
        // Envisix is reached through its own server; no extra public HTTP route here.
        http: false,
        ...(guarded
          ? {
              needsApproval: true,
              approvalLabel: (args: unknown) => approvalQuestion(c, args),
            }
          : {}),
        run: async (args: unknown) => callEnvisix(c.name, args, { humanApproved: guarded }),
      }),
    };
  }
  return modules;
}

/**
 * All Envisix actions are always loaded (not behind tool-search): the agent must be able to do
 * everything the workspace can do without discovering tools first.
 */
export const ENVISIX_INITIAL_TOOLS = ACTION_LIST.filter((c) => !c.uiOnly).map((c) => c.name);
