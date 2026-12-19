import { humanTitle } from "../editor/human-title.js";
import type { RunStep } from "./run-state.js";

/** What the run recorded for a step that did not run, in words a person reads. */
function causeOf(code: string, step: string): string {
  switch (code) {
    case "guest_exception":
      return `The code in ${step} threw an error.`;
    case "invalid_source":
      return `The code in ${step} could not be read.`;
    case "deadline_exceeded":
      return `${step} ran out of time.`;
    case "cancelled":
      return `${step} was cancelled.`;
    case "sandbox_failed":
      return `The code sandbox failed while running ${step}.`;
    case "result_limit":
    case "step_result_limit":
      return `${step} produced more output than a step may keep.`;
    case "invalid_output":
      return `${step} produced output it was not set up for.`;
    case "invalid_input":
      return `${step} received input it was not set up for.`;
    case "not_granted":
      return `${step} needs access this Team has not approved.`;
    case "revoked":
      return `Access ${step} needed was taken away.`;
    case "member_revoked":
      return `The member who started ${step} lost access.`;
    case "workflow_run_revoked":
      return "This run was stopped.";
    case "computer_revoked":
      return `The Computer ${step} ran on is gone.`;
    case "budget_exhausted":
      return `${step} stopped because the budget ran out.`;
    case "unknown_method":
      return `${step} uses an App step that is not installed.`;
    case "map_item_failed":
      return `An item in ${step} failed.`;
    case "review_timeout":
      return `Nobody answered ${step} in time.`;
    case "missing_input":
      return `${step} is missing an input.`;
    case "code_execution_unavailable":
      return "Code steps cannot run on this host.";
    case "pending_budget":
      return `${step} waited too long to finish.`;
    default:
      return "This step could not finish.";
  }
}

/** Never print a refusal code: name its cause, or say the step could not finish. */
export function refusalWords(code: string, stepName?: string): string {
  const step = stepName === undefined ? "this step" : `“${stepName}”`;
  return causeOf(code, step);
}

/**
 * Why a step failed: the cause the step recorded, else its refusal in plain
 * words. The engine fills a missing cause with its own code ("guest exception"
 * for `guest_exception`); that is the code again, not a cause, so it is told in
 * words. A refusal code is the engine's, never the person's.
 */
export function stepFailureWords(
  step: Pick<RunStep, "errorMessage" | "refusal" | "nodeId">,
  stepName?: string,
): string | undefined {
  const stated =
    step.errorMessage !== undefined &&
    step.errorMessage !== step.refusal?.replaceAll("_", " ")
      ? step.errorMessage
      : undefined;
  if (stated !== undefined) return stated;
  if (step.refusal === undefined) return step.errorMessage;
  return refusalWords(step.refusal, stepName ?? humanTitle(step.nodeId));
}
