import { formatMoney } from "@fungi.computer/caps/lib/format-money";
import { useCallback, useEffect, useRef, useState } from "react";
import * as z from "zod";
import {
  failureMessage,
  typedFailureMessage,
} from "@fungi.computer/agar/errors";
import { LoadFailure, loadCauseWords } from "../editor/load-cause.js";
import { ReactFlowProvider } from "@xyflow/react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@fungi.computer/caps/components/dialog";
import { ActionRow } from "@fungi.computer/caps/components/action-row";
import { Button } from "@fungi.computer/caps/components/button";
import {
  DataList,
  DataListHeading,
  DataRow,
} from "@fungi.computer/caps/components/data-list";
import { Surface } from "@fungi.computer/caps/components/surface";
import { EmptyState } from "@fungi.computer/caps/blocks/empty-state";
import { LoadingState } from "@fungi.computer/caps/blocks/loading-state";
import type { WorkflowRunListItem } from "@fungi.computer/workflows-wire";
import { versionRelativeTime } from "../history/relative-time.js";
import { nodePorts } from "../editor/graph.js";
import { WorkflowCanvas } from "../editor/canvas.js";
import type { NodeAddress } from "../editor/graph-address.js";
import { nodePresentation } from "../editor/graph-presentation.js";
import type { Draft, DraftCatalog } from "../editor/draft-store.js";
import type { WorkflowClient } from "../workflow-client.js";
import { definitionAppIds } from "../../backend/catalog.js";
import { useChrome } from "@fungi.computer/agar/react";
import { ReviewDock } from "./review-dock.js";
import { NodeStatus } from "./node-status.js";
import {
  OutputError,
  outputErrorText,
  type ReadMedia,
} from "./output-preview.js";
import { RunAgain } from "./run-again.js";
import { RunViewLayout } from "./run-view-layout.js";
import {
  runBeadState,
  runLatestLine,
  runProgress,
  runSection,
  runSteps,
  type RunStatus,
} from "./run-state.js";
import { RunStrip, RunTimeline, type OpenInApp } from "./run-timeline.js";
import {
  formatDuration,
  runFinish,
  runCanvasSteps,
  runNodeStates,
  timelineItems,
} from "./timeline-items.js";
import { useRun } from "./use-run.js";
import { useRunSummaries } from "./use-run-summaries.js";
export type { OpenInApp } from "./run-timeline.js";
/** Keep the client's classified load cause and the SDK's safe host wording. */
function runFailureMessage(what: string, cause: unknown): string {
  if (cause instanceof LoadFailure)
    return `${what}: ${loadCauseWords(cause.load)}`;
  return cause instanceof z.ZodError
    ? failureMessage(what, cause)
    : typedFailureMessage(what, cause);
}
const sourceLabel = {
  manual: "Manual",
  schedule: "Schedule",
  event: "Event",
  agent: "Agent",
  key: "Key",
  test: "Test",
} satisfies Record<WorkflowRunListItem["source"], string>;
/**
 * The trigger's own label, or the source's generic name while it loads.
 * An owner now sees every run in the installation, so a manual run's
 * "Started by" must name who actually ran it: "You" for the viewer's own
 * run, the other member's id otherwise. `viewerId` is null until the
 * viewer's own identity loads, so nothing is misreported as "You" early.
 */
function startedByLabel(
  item: WorkflowRunListItem,
  definition:
    | { triggers?: readonly { id: string; on: string; event?: string }[] }
    | undefined,
  viewerId: string | null,
): string {
  if (item.source === "manual" || item.source === "test") {
    if (item.initiatedBy.kind !== "member") return "Unknown";
    return item.initiatedBy.memberId === viewerId ? "You" : "Another member";
  }
  if (item.source === "agent") return "An Agent";
  if (item.source === "key") return "An API key";
  const triggerId = "triggerId" in item ? item.triggerId : undefined;
  const trigger = definition?.triggers?.find((t) => t.id === triggerId);
  if (!trigger) return sourceLabel[item.source];
  if (trigger.on === "schedule") return "schedule";
  if (trigger.on === "event" && trigger.event !== undefined)
    return trigger.event;
  return trigger.on;
}
function RunDetail({
  client,
  notify,
  item,
  readMedia,
  openIn,
  onStatus,
  viewerId,
  compact,
  onRun,
  onAsk,
}: {
  client: WorkflowClient;
  notify: (message: string, retry?: () => void) => (() => void) | undefined;
  item: WorkflowRunListItem;
  readMedia?: ReadMedia;
  openIn?: OpenInApp;
  onStatus: (run: RunStatus) => void;
  viewerId: string | null;
  compact: boolean;
  /** Open the run that "Run again" started. */
  onRun: (runId: string) => void;
  /** Ask an Agent to change this run's workflow. */
  onAsk?: () => void;
}) {
  const { run: loaded, error, refresh } = useRun(client, item.runId);
  const run = loaded ?? undefined;
  useEffect(() => {
    if (error)
      return notify(
        runFailureMessage("Run could not be loaded", error.cause),
        refresh,
      );
    return undefined;
  }, [error, notify, refresh]);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (run) onStatus(run);
  }, [run, onStatus]);
  const [graph, setGraph] = useState<
    | (Pick<DraftCatalog, "catalog" | "appDisplay"> & {
        draft: Draft;
        /** The saved draft's revision, when this is the draft (a test run). */
        revision: number | undefined;
      })
    | null
  >(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [graphError, setGraphError] = useState<Error | null>(null);
  const [graphAttempt, setGraphAttempt] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    if (graphError)
      return notify(graphError.message, () => {
        setGraphAttempt((value) => value + 1);
      });
    return undefined;
  }, [graphError, notify]);
  // A test ran a draft and has no commit: it shows the draft as saved now.
  const commit = "commit" in item ? item.commit : null;
  useEffect(() => {
    let active = true;
    setGraph(null);
    setGraphError(null);
    void client
      .loadWorkflow(item.workflowId, commit === null ? "draft" : { commit })
      .then(async (draft) => {
        if (!draft) {
          if (active)
            setGraphError(
              new Error("The workflow for this run no longer exists."),
            );
          return;
        }
        const { catalog, apps } = await client.catalog(
          definitionAppIds(draft.definition),
        );
        if (!active) return;
        setGraph({
          draft,
          revision: "revision" in draft ? draft.revision : undefined,
          catalog,
          appDisplay: Object.fromEntries(
            apps.map(({ appId, displayName, icon }) => [
              appId,
              icon === undefined ? { displayName } : { displayName, icon },
            ]),
          ),
        });
      })
      .catch((cause: unknown) => {
        if (active)
          setGraphError(
            new Error(
              runFailureMessage(
                "The steps for this run could not be loaded",
                cause,
              ),
            ),
          );
      });
    return () => {
      active = false;
    };
  }, [client, item.workflowId, commit, graphAttempt]);
  const [cancelError, setCancelError] = useState<Error | null>(null);
  useEffect(() => {
    if (cancelError) return notify(cancelError.message);
    return undefined;
  }, [cancelError, notify]);
  async function cancel() {
    setCancelError(null);
    setCancelling(true);
    try {
      const result = await client.cancel(item.runId);
      if (!active.current) return;
      if ("error" in result) {
        setCancelError(
          new Error(
            result.error === "revoked"
              ? "Run could not be cancelled: access to this run was revoked."
              : typedFailureMessage("Run could not be cancelled", result),
          ),
        );
      } else if (result.kind === "refused") {
        setCancelError(
          new Error(
            "Run could not be cancelled: you don't have permission to cancel it.",
          ),
        );
      } else {
        setConfirming(false);
        refresh();
      }
    } catch (cause) {
      if (active.current)
        setCancelError(
          new Error(runFailureMessage("Run could not be cancelled", cause)),
        );
    } finally {
      if (active.current) setCancelling(false);
    }
  }
  const progress = runProgress(run?.events ?? [], run?.outcome ?? "active");
  const steps = runSteps(
    run?.events ?? [],
    run?.outcome ?? "active",
    run?.reviews ?? [],
  );
  const items = graph
    ? timelineItems(steps, graph.draft.definition, graph.appDisplay)
    : [];
  const pending = (run?.outcome === "active" ? run.reviews : []).filter(
    (review) => review.status === "pending",
  );
  const finished = run !== undefined && runSection(run) === "finished";
  const finish = runFinish(steps, items, progress.costMilliunits);
  const definition = graph?.draft.definition;
  const nodeStates = definition
    ? runNodeStates(steps, definition, finished)
    : undefined;
  // The first step that failed, in the words the run recorded for it.
  const failed = items.find((entry) => entry.state === "failed");
  // The failed step says why once, under "What happened"; its row stays short.
  const rows = items.map((entry) =>
    entry === failed ? { ...entry, detail: undefined } : entry,
  );
  const shown =
    selectedNode === null
      ? rows
      : rows.filter(
          (entry) =>
            entry.step.graphId === undefined &&
            entry.step.nodeId === selectedNode,
        );
  const selected: NodeAddress | null =
    selectedNode === null ? null : { graphId: "root", nodeId: selectedNode };
  const strip =
    graph && nodeStates
      ? graph.draft.definition.nodes.map((node) => ({
          id: node.id,
          title: nodePresentation(
            graph.draft.definition,
            graph.catalog,
            node,
            graph.appDisplay,
          ).title,
          state: nodeStates[node.id] ?? "queued",
        }))
      : [];
  return (
    <RunViewLayout
      runId={item.runId}
      waiting={pending.length > 0}
      header={
        <>
          <h2>{run?.title ?? item.title ?? "Workflow title unavailable"}</h2>
          <span className="wf-muted">
            Started by {startedByLabel(item, graph?.draft.definition, viewerId)}{" "}
            ·{" "}
            <time dateTime={new Date(item.startedAt).toISOString()}>
              {versionRelativeTime(new Date(item.startedAt).toISOString())}
            </time>
          </span>
          {onAsk ? (
            <Button size="sm" variant="outline" onClick={onAsk}>
              Ask an Agent to change it
            </Button>
          ) : null}
          {finished ? (
            <RunAgain
              client={client}
              item={item}
              input={run.input}
              draftRevision={graph?.revision}
              onRun={onRun}
            />
          ) : null}
          {run?.outcome === "active" ? (
            <Dialog
              open={confirming}
              onOpenChange={(next, details) => {
                if (cancelling) {
                  details.cancel();
                  return;
                }
                setConfirming(next);
              }}
            >
              <DialogTrigger render={<Button variant="ghost" size="sm" />}>
                Cancel run
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Cancel this run?</DialogTitle>
                  <DialogDescription>
                    Cancellation cannot be undone. Completed work is kept;
                    unfinished steps stop.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button
                    variant="ghost"
                    disabled={cancelling}
                    onClick={() => {
                      setConfirming(false);
                    }}
                  >
                    Keep running
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={cancelling}
                    onClick={() => void cancel()}
                  >
                    {cancelling ? "Cancelling…" : "Confirm cancellation"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : null}
        </>
      }
      canvas={
        compact || !graph || !nodeStates ? undefined : (
          <ReactFlowProvider>
            <WorkflowCanvas
              readOnly
              draft={graph.draft}
              catalog={graph.catalog}
              appDisplay={graph.appDisplay}
              issues={[]}
              nodeStates={nodeStates}
              nodeResults={runCanvasSteps(steps, nodeStates)}
              readMedia={readMedia}
              selected={selected}
              onSelect={(address) => {
                setSelectedNode(address?.nodeId ?? null);
              }}
              onMove={() => undefined}
              onConnect={() => undefined}
              onRemove={() => undefined}
              onDisconnect={() => undefined}
            />
          </ReactFlowProvider>
        )
      }
      strip={compact && graph ? <RunStrip steps={strip} /> : undefined}
      panel={
        <>
          {error ? (
            <Button size="sm" variant="outline" onClick={refresh}>
              Retry run
            </Button>
          ) : null}
          {graphError ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setGraphAttempt((value) => value + 1);
              }}
            >
              Retry steps
            </Button>
          ) : null}
          {pending.map(({ review }) => {
            const candidates = definition
              ? [
                  definition,
                  ...Object.values(definition.subgraphs ?? {}).map(
                    (subgraph) => ({
                      ...definition,
                      ...subgraph,
                    }),
                  ),
                ].flatMap((scope) =>
                  scope.nodes
                    .filter(
                      (node) =>
                        node.kind === "review" && node.id === review.nodeId,
                    )
                    .map((node) => ({ scope, node })),
                )
              : [];
            // Run reviews identify a node and iteration; repeated ids cannot identify a graph.
            const resolved =
              candidates.length === 1 ? candidates[0] : undefined;
            const node = resolved?.node;
            const ref = node?.kind === "review" ? node.show[0] : undefined;
            const format =
              ref && graph && resolved
                ? Object.entries(
                    nodePorts(resolved.scope, graph.catalog, ref.node).outputs,
                  ).find(([port]) => port === ref.port)?.[1].format
                : undefined;
            return (
              <ReviewDock
                key={`${review.nodeId}:${review.iteration}`}
                runId={item.runId}
                review={review}
                detail={node?.kind === "review" ? node.detail : undefined}
                choices={node?.kind === "review" ? node.choices : undefined}
                format={format}
                readMedia={readMedia}
                answerReview={client.answerReview}
                onAnswered={refresh}
              />
            );
          })}
          {failed ? (
            <section className="wf-run-what" aria-label="What happened">
              <h3>What happened</h3>
              <p>{failed.detail ?? `${failed.title} failed.`}</p>
            </section>
          ) : null}
          <div className="wf-run-timeline">
            {selectedNode === null ? null : (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelectedNode(null);
                }}
              >
                Show every step
              </Button>
            )}
            {!graph && !graphError ? (
              <LoadingState message="Loading steps…" />
            ) : null}
            <RunTimeline items={shown} readMedia={readMedia} openIn={openIn} />
            {run?.error !== null &&
            run?.error !== undefined &&
            outputErrorText(run.error) !== failed?.detail ? (
              <OutputError error={run.error} />
            ) : null}
            {finished ? (
              <p className="wf-finish">
                <NodeStatus
                  state={runBeadState(run)}
                  bare
                  label={run.outcome === "cancelled" ? "cancelled" : run.status}
                />
                <span>
                  {run.outcome === "cancelled"
                    ? "Cancelled"
                    : runBeadState(run) === "failed"
                      ? "Failed"
                      : `Done${finish.elapsed === undefined ? "" : ` in ${formatDuration(finish.elapsed)}`}`}
                  {finish.apps > 0
                    ? ` · ${String(finish.apps)} ${finish.apps === 1 ? "App" : "Apps"}`
                    : ""}
                  {finish.cost === null
                    ? ""
                    : ` · ${formatMoney(finish.cost / 100_000)}`}
                </span>
              </p>
            ) : null}
          </div>
        </>
      }
    />
  );
}

const sectionTitles = {
  "needs-you": "Needs you",
  running: "Running",
  finished: "Finished",
} as const;

/** True at phone width, where the list and a run are separate pages. */
function useCompact() {
  const query = "(max-width: 720px)";
  const [compact, setCompact] = useState(
    () => window.matchMedia(query).matches,
  );
  useEffect(() => {
    const list = window.matchMedia(query);
    const change = () => {
      setCompact(list.matches);
    };
    list.addEventListener("change", change);
    return () => {
      list.removeEventListener("change", change);
    };
  }, []);
  return compact;
}

export function Runs({
  client,
  notify,
  workflowId,
  selectedRun,
  onSelect,
  readMedia,
  openIn,
  onOpenWorkflows,
  onOpenEditor,
  onAsk,
}: {
  client: WorkflowClient;
  notify: (message: string, retry?: () => void) => (() => void) | undefined;
  workflowId?: string;
  selectedRun: string | null;
  onSelect: (id: string, workflowId: string) => void;
  readMedia?: ReadMedia;
  openIn?: OpenInApp;
  onOpenWorkflows?: () => void;
  onOpenEditor?: () => void;
  /** Ask an Agent to change a workflow: opens its canvas on the Ask panel. */
  onAsk?: (workflowId: string) => void;
}) {
  const [listing, setListing] = useState<{
    client: WorkflowClient;
    workflowId: string | undefined;
    items: WorkflowRunListItem[];
  } | null>(null);
  const items =
    listing?.client === client && listing.workflowId === workflowId
      ? listing.items
      : null;
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    if (error)
      return notify(error.message, () => {
        setAttempt((value) => value + 1);
      });
    return undefined;
  }, [error, notify]);
  const [attempt, setAttempt] = useState(0);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const compact = useCompact();
  const { runs, record, readErrors } = useRunSummaries(client, items);
  const recordStatus = useCallback(
    (run: RunStatus) => {
      record(run);
    },
    [record],
  );
  useEffect(() => {
    let active = true;
    // Optional, like chatChoices: a failed read only means "Started by"
    // uses a role instead of "You" a little longer, never a page failure.
    void client.viewerId().then(
      (reply) => {
        if (active && "memberId" in reply) setViewerId(reply.memberId);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [client]);
  useEffect(() => {
    let active = true;
    setError(null);
    void client.listRuns(workflowId).then(
      (rows) => {
        if (active) setListing({ client, workflowId, items: rows });
      },
      (cause: unknown) => {
        if (active)
          setError(
            new Error(runFailureMessage("Runs could not be loaded", cause)),
          );
      },
    );
    return () => {
      active = false;
    };
  }, [client, workflowId, selectedRun, attempt]);
  const chosen = items?.find((item) => item.runId === selectedRun);
  // Resolve a run-only deep link using this list's existing metadata, without
  // another lookup or a guessed workflow scope.
  useEffect(() => {
    if (chosen && workflowId === undefined)
      onSelect(chosen.runId, chosen.workflowId);
  }, [chosen, workflowId, onSelect]);
  // A person's own pick wins; otherwise the first run waiting on them, then the newest.
  const preferred =
    items?.find((item) => runSection(runs[item.runId]) === "needs-you") ??
    items?.[0];
  const selected = chosen ?? (compact ? undefined : preferred);
  useChrome("runs", {
    crumbs: chosen
      ? [
          {
            id: "run",
            label: `Run · ${versionRelativeTime(new Date(chosen.startedAt).toISOString())}`,
          },
        ]
      : [],
  });
  const showList = !compact || selected === undefined;
  const showDetail = !compact || selected !== undefined;
  return (
    <main className="wf-runs" data-compact={compact ? "" : undefined}>
      {showList ? (
        <Surface placement="embedded" size="sm" className="wf-run-list">
          {error ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setAttempt((value) => value + 1);
              }}
            >
              Retry runs
            </Button>
          ) : null}
          {!items && !error ? <LoadingState message="Loading runs…" /> : null}
          {items?.length === 0 ? (
            <EmptyState
              headingLevel={3}
              variant="quiet"
              title="No runs yet"
              description={
                workflowId
                  ? "Run this workflow to see each step and its result here."
                  : "Start a workflow to follow its progress and review its results here."
              }
              primaryAction={
                workflowId && onOpenEditor
                  ? { label: "Open editor", onSelect: onOpenEditor }
                  : onOpenWorkflows
                    ? { label: "Open workflows", onSelect: onOpenWorkflows }
                    : undefined
              }
            />
          ) : null}
          {(["needs-you", "running", "finished"] as const).map((section) => {
            const rows = (items ?? []).filter(
              (item) => runSection(runs[item.runId]) === section,
            );
            return rows.length === 0 ? null : (
              <section key={section} aria-label={sectionTitles[section]}>
                <DataListHeading level={3}>
                  {sectionTitles[section]}
                </DataListHeading>
                <DataList density="compact">
                  {rows.map((item) => {
                    const when = new Date(item.startedAt).toISOString();
                    const line =
                      readErrors.get(item.runId)?.message ??
                      runLatestLine(runs[item.runId]) ??
                      sourceLabel[item.source];
                    return (
                      <DataRow key={item.runId} data-run-id={item.runId}>
                        <ActionRow
                          appearance="plain"
                          density="compact"
                          variant="ghost"
                          className={
                            selected?.runId === item.runId
                              ? "wf-run-choice bg-base-300"
                              : "wf-run-choice"
                          }
                          aria-current={
                            selected?.runId === item.runId ? "page" : undefined
                          }
                          onClick={() => {
                            onSelect(item.runId, item.workflowId);
                          }}
                          label={`${item.title ?? "Workflow title unavailable"}${"version" in item && item.version ? ` · v${String(item.version)}` : ""}`}
                          title={
                            item.source === "manual"
                              ? line
                              : `${sourceLabel[item.source]} · ${line}`
                          }
                          trailing={
                            <span className="inline-flex items-center gap-1.5">
                              {readErrors.has(item.runId) ? (
                                <span>{"Can't load"}</span>
                              ) : (
                                <NodeStatus
                                  state={runBeadState(runs[item.runId])}
                                  bare
                                />
                              )}
                              <time dateTime={when}>
                                {versionRelativeTime(when)}
                              </time>
                            </span>
                          }
                        />
                      </DataRow>
                    );
                  })}
                </DataList>
              </section>
            );
          })}
        </Surface>
      ) : null}
      {showDetail && selected ? (
        <RunDetail
          key={selected.runId}
          client={client}
          notify={notify}
          item={selected}
          readMedia={readMedia}
          openIn={openIn}
          onStatus={recordStatus}
          viewerId={viewerId}
          compact={compact}
          onRun={(runId) => {
            onSelect(runId, selected.workflowId);
          }}
          onAsk={
            onAsk &&
            (() => {
              onAsk(selected.workflowId);
            })
          }
        />
      ) : showDetail && items && items.length > 0 ? (
        <EmptyState
          variant="quiet"
          title="Choose a run"
          description="Select a run from the list to see what happened."
        />
      ) : null}
    </main>
  );
}
