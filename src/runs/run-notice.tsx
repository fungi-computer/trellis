import type { Json } from "@fungi.computer/braid";
import { runBeadState, runSteps, type RunStatus } from "./run-state.js";
import { createContext, useContext, useEffect } from "react";
import * as z from "zod";
import { toast } from "@fungi.computer/caps/components/toaster";
import { stepFailureWords } from "./refusal-words.js";

/** A read may offer Retry; writes keep their own confirmation controls. */
export type RunNotify = (
  message: string,
  retry?: () => void,
) => (() => void) | undefined;

/** Native renderers use the same Caps action toast as the Workspace. */
export const toastRunFailure: RunNotify = (message, retry) => {
  const options: Parameters<typeof toast.error>[1] = { closeButton: true };
  if (retry) {
    options.duration = Infinity;
    options.action = { label: "Retry", onClick: retry };
  }
  const id = toast.error(message, options);
  return () => {
    toast.dismiss(id);
  };
};

/** Nested run views report through their existing Workspace or Runs owner. */
export const RunNoticeContext = createContext<RunNotify>(toastRunFailure);
export const useRunNotice = () => useContext(RunNoticeContext);

const messageSchema = z.object({ message: z.string() });
/** Recorded diagnostics are product data, distinct from untyped host exceptions. */
export function outputErrorText(error: Json): string {
  const message = messageSchema.safeParse(error);
  const text = z.string().safeParse(error);
  return message.success
    ? message.data.message
    : text.success
      ? text.data
      : JSON.stringify(error, null, 2);
}

/** The run owner announces a recorded failure once, independent of graph/timeline mounts. */
export function useRecordedRunFailure(run: RunStatus | null | undefined) {
  const notify = useRunNotice();
  const failed = run
    ? runSteps(run.events, run.outcome, run.reviews).find(
        (step) => step.state === "failed",
      )
    : undefined;
  const cause =
    (failed === undefined ? undefined : stepFailureWords(failed)) ?? run?.error;
  const message =
    runBeadState(run ?? undefined) !== "failed" || cause === undefined
      ? null
      : outputErrorText(cause);
  const runId = run?.runId;
  useEffect(() => {
    if (message !== null) return notify(`Workflow failed: ${message}`);
    return undefined;
  }, [message, runId, notify]);
}
