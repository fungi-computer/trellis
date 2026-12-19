import type { WorkflowRunListItem } from "@fungi.computer/workflows-wire";
import { versionRelativeTime } from "../history/relative-time.js";
import { NodeStatus, nodeStateWords } from "./node-status.js";
import { startedByLabel } from "./run-source.js";
import {
  runBeadState,
  runProgress,
  runSection,
  type RunStatus,
} from "./run-state.js";
import { formatDuration } from "./timeline-items.js";

const order = { "needs-you": 0, running: 1, finished: 2 } as const;

/** Runs that wait on a person first, then the ones going, then the finished; each group newest first. */
function sortedRuns(
  items: readonly WorkflowRunListItem[],
  runs: Readonly<Record<string, RunStatus | undefined>>,
) {
  return [...items].sort(
    (left, right) =>
      order[runSection(runs[left.runId])] -
        order[runSection(runs[right.runId])] ||
      right.startedAt - left.startedAt,
  );
}

/**
 * How long a finished run took: first to last recorded event, as the run
 * page's closing line reads it; the summed step durations when it has fewer
 * than two timestamps.
 */
function runElapsed(run: RunStatus) {
  const times = run.events.flatMap((event) =>
    event.recordedAt === undefined ? [] : [event.recordedAt],
  );
  if (times.length > 1) return Math.max(...times) - Math.min(...times);
  return runProgress(run.events, run.outcome).durationMs;
}

/**
 * Every run as one row: what state it is in, which workflow and version, when
 * it started, how long it took and who started it. A row opens the run's own
 * page. Inside one workflow the Workflow column is dropped: it would repeat.
 */
export function RunsTable({
  items,
  runs,
  readErrors,
  viewerId,
  showWorkflow,
  selectedRun,
  onSelect,
}: {
  items: readonly WorkflowRunListItem[];
  runs: Readonly<Record<string, RunStatus | undefined>>;
  readErrors: ReadonlyMap<string, Error>;
  viewerId: string | null;
  showWorkflow: boolean;
  selectedRun: string | null;
  onSelect: (id: string, workflowId: string) => void;
}) {
  return (
    <table className="wf-runs-table" aria-label="Runs">
      <thead>
        <tr>
          <th scope="col">Status</th>
          {showWorkflow ? <th scope="col">Workflow</th> : null}
          <th scope="col" className="wf-runs-wide">
            Version
          </th>
          <th scope="col">Started</th>
          <th scope="col" className="wf-runs-wide">
            Took
          </th>
          <th scope="col" className="wf-runs-wide">
            By
          </th>
        </tr>
      </thead>
      <tbody>
        {sortedRuns(items, runs).map((item) => {
          const run = runs[item.runId];
          const state = runBeadState(run);
          const when = new Date(item.startedAt).toISOString();
          const took =
            runSection(run) === "finished" && run ? runElapsed(run) : null;
          const unreadable = readErrors.has(item.runId);
          return (
            <tr
              key={item.runId}
              data-run-id={item.runId}
              aria-current={selectedRun === item.runId ? "true" : undefined}
            >
              <td title={readErrors.get(item.runId)?.message}>
                {unreadable ? (
                  <span className="wf-muted">Can&apos;t load</span>
                ) : (
                  <NodeStatus
                    state={state}
                    label={
                      state === "waiting" ? "Needs you" : nodeStateWords[state]
                    }
                  />
                )}
              </td>
              {showWorkflow ? (
                <th scope="row">
                  <button
                    type="button"
                    className="wf-home-name"
                    onClick={() => {
                      onSelect(item.runId, item.workflowId);
                    }}
                  >
                    {item.title ?? "Workflow title unavailable"}
                  </button>
                </th>
              ) : null}
              <td className="wf-runs-wide">
                {"version" in item && item.version ? (
                  `v${String(item.version)}`
                ) : item.source === "test" ? (
                  "Test"
                ) : (
                  <span className="wf-muted">—</span>
                )}
              </td>
              <td>
                {showWorkflow ? (
                  <time dateTime={when}>{versionRelativeTime(when)}</time>
                ) : (
                  <button
                    type="button"
                    className="wf-home-name"
                    onClick={() => {
                      onSelect(item.runId, item.workflowId);
                    }}
                  >
                    <time dateTime={when}>{versionRelativeTime(when)}</time>
                  </button>
                )}
              </td>
              <td className="wf-runs-wide">
                {took === null ? (
                  <span className="wf-muted">—</span>
                ) : (
                  formatDuration(took)
                )}
              </td>
              <td className="wf-runs-wide">
                {startedByLabel(item, undefined, viewerId)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
