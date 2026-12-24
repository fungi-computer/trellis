import { useCallback, useEffect, useState } from "react";
import type { WorkflowClient } from "../workflow-client.js";
import { terminal, type RunStatus } from "./run-state.js";
/** The pause after a failed read, doubling with each one after it. */
const retryMs = (failures: number) => Math.min(30_000, 2000 * 2 ** failures);

/**
 * Schedule the next read after this one settles; never overlap reads. A failed
 * read says so once and keeps trying, so a run is never left frozen. A null
 * `runId` or no client reads nothing: the editor has no test run until one starts.
 */
export function useRun(
  client: WorkflowClient | undefined,
  runId: string | null,
) {
  const [snapshot, setSnapshot] = useState<{
    client: WorkflowClient;
    runId: string;
    run: RunStatus;
  } | null>(null);
  const run =
    snapshot !== null && snapshot.client === client && snapshot.runId === runId
      ? snapshot.run
      : null;
  const [failure, setFailure] = useState<{
    client: WorkflowClient;
    runId: string;
    cause: unknown;
  } | null>(null);
  const error =
    failure !== null && failure.client === client && failure.runId === runId
      ? failure
      : null;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setFailure(null);
    if (client === undefined || runId === null) return;
    const reader = client;
    const id = runId;
    let failures = 0;
    async function read() {
      try {
        const next = await reader.runStatus(id);
        if (!active) return;
        failures = 0;
        setSnapshot({ client: reader, runId: id, run: next });
        setFailure(null);
        if (next.outcome === "active" && !terminal(next.status))
          timer = setTimeout(() => void read(), 2000);
      } catch (cause) {
        if (!active) return;
        console.error("The run could not be read", cause);
        failures += 1;
        // One outage is one failure on screen, however often it is retried.
        setFailure((shown) => shown ?? { client: reader, runId: id, cause });
        timer = setTimeout(() => void read(), retryMs(failures));
      }
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, runId, attempt]);
  const refresh = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);
  return { run, error, refresh };
}
