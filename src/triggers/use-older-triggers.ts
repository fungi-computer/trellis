import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkflowVersion } from "../editor/draft-store.js";
import type { WorkflowClient } from "../workflow-client.js";
import { createTriggerControl, type TriggerRow } from "./triggers.js";
import { failureWords, moveToPublished, olderRows } from "./workflow-switch.js";

/** Read what is switched on for one published version, and what of it is older. */
async function readOlder(
  client: WorkflowClient,
  workflowId: string,
  commit: string,
) {
  const doc = await client.loadWorkflow(workflowId, { commit });
  if (!doc) return null;
  const control = createTriggerControl(client, doc.definition, {
    workflowId,
    commit,
  });
  return {
    control,
    definition: doc.definition,
    rows: olderRows(await control.list(), commit),
  };
}

/**
 * Publishing never moves a schedule or App event that is switched on: it keeps
 * starting the version it was switched on with. This says so, and moves it to
 * the newest version when the person asks.
 */
export function useOlderTriggers({
  client,
  workflowId,
  versions,
}: {
  client: WorkflowClient | undefined;
  workflowId: string | undefined;
  versions: readonly WorkflowVersion[];
}) {
  const latest = versions.at(0);
  const commit = latest?.commit;
  const [rows, setRows] = useState<readonly TriggerRow[]>([]);
  const [moving, setMoving] = useState(false);
  const [moved, setMoved] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(false);
  useEffect(() => {
    let active = true;
    setRows([]);
    setFailure(null);
    if (!client || workflowId === undefined || commit === undefined) return;
    readOlder(client, workflowId, commit).then(
      (read) => {
        if (active) setRows(read?.rows ?? []);
      },
      (cause: unknown) => {
        // The Start step reads the same state and tells the person there.
        console.error(
          "Which version the triggers run could not be read",
          cause,
        );
      },
    );
    return () => {
      active = false;
    };
  }, [client, workflowId, commit, attempt]);
  const refresh = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);
  const move = useCallback(async () => {
    if (!client || workflowId === undefined || commit === undefined) return;
    if (busy.current) return;
    busy.current = true;
    setMoving(true);
    setFailure(null);
    try {
      const read = await readOlder(client, workflowId, commit);
      if (read) {
        const aliases = Object.entries(read.definition.apps);
        const { apps } = aliases.length ? await client.catalog() : { apps: [] };
        const chosen = Object.fromEntries(
          aliases.flatMap(([alias, spec]) => {
            const matches = apps.filter((app) => app.appId === spec.appId);
            return matches.length === 1
              ? [[alias, matches[0].installationId]]
              : [];
          }),
        );
        const failures = await moveToPublished(
          read.control,
          read.definition.triggers ?? [],
          read.rows,
          { aliases: aliases.map(([alias]) => alias), chosen },
        );
        if (failures.length) setFailure(failureWords(failures, "move"));
        setRows((await readOlder(client, workflowId, commit))?.rows ?? []);
      }
    } catch (cause) {
      console.error("Triggers could not be moved to the new version", cause);
      setFailure(
        "The new version could not be switched on: Trellis couldn't reach the Hub. Try again.",
      );
    } finally {
      busy.current = false;
      setMoving(false);
      setMoved((value) => value + 1);
    }
  }, [client, workflowId, commit]);
  const running = [
    ...new Set(
      rows.map((row) => {
        const known = versions.find((item) => item.commit === row.commit);
        return known ? `v${String(known.version)}` : "an older version";
      }),
    ),
  ].join(" and ");
  return {
    /** What still starts an older version, in words, or nothing. */
    older:
      rows.length > 0 && latest
        ? { running, latest: `v${String(latest.version)}` }
        : null,
    moving,
    failure,
    move,
    refresh,
    /** Changes after every move, so a view of the switch reads it again. */
    moved,
  };
}
