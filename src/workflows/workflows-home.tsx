import { useMemo, useState, type ReactNode } from "react";
import { EmptyState } from "@fungi.computer/caps/blocks/empty-state";
import { Button } from "@fungi.computer/caps/components/button";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@fungi.computer/caps/components/dialog";
import { Filter } from "lucide-react";
import { SearchInput } from "@fungi.computer/caps/components/input";
import { Status } from "@fungi.computer/caps/components/status";
import { Switch } from "@fungi.computer/caps/components/switch";
import { Select } from "@fungi.computer/caps/components/select";
import { AppToolbar } from "@fungi.computer/caps/blocks/app-toolbar";
import { LoadingState } from "@fungi.computer/caps/blocks/loading-state";
import { Sigil } from "@fungi.computer/sigils";
import { appMarks } from "../templates/app-marks.js";
import {
  visibleRow,
  workflowFilters,
  type HomeRow,
  type WorkflowFilter,
} from "./workflow-rows.js";
import type { SwitchOutcome } from "./use-workflow-rows.js";

/** What one row's controls ask of the workspace. */
export type HomeActions = Readonly<{
  /** Open a workflow on its canvas. */
  open: (workflowId: string) => void;
  /** Open one run: "Answer" and "See why" go here. */
  openRun: (workflowId: string, runId: string) => void;
  /** Turn a workflow on or off; the outcome is the caller's to tell the person. */
  setOn: (workflowId: string, on: boolean) => Promise<SwitchOutcome>;
  /** Start a new workflow on the canvas. */
  create: () => void;
  /** Tell the person something went wrong, once, as a toast. */
  fail: (message: string) => void;
}>;

/**
 * Home: every workflow in one table. The switch is the only control that
 * changes anything; a workflow started by hand has no switch, and a draft has
 * nothing to switch on yet.
 */
export function WorkflowsHome({
  rows,
  actions,
  creating,
  filter,
  onFilterChange,
  views,
  agentSchedules,
  scheduleState = "ready",
  onRetry,
}: {
  rows: readonly HomeRow[];
  actions: HomeActions;
  creating: boolean;
  filter: WorkflowFilter;
  onFilterChange: (filter: WorkflowFilter) => void;
  views?: ReactNode;
  agentSchedules?: ReactNode;
  scheduleState?: "loading" | "incomplete" | "ready";
  onRetry?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const shown = useMemo(
    () => rows.filter((row) => visibleRow(row, filter, search)),
    [rows, filter, search],
  );
  const searchControl = (
    <SearchInput
      aria-label="Search workflows"
      placeholder="Search workflows"
      value={search}
      onChange={(event) => {
        setSearch(event.currentTarget.value);
      }}
    />
  );
  const filterControl = (
    <Select
      aria-label="Filter workflows"
      value={filter}
      onChange={(event) => {
        const next = workflowFilters.find(
          (item) => item.id === event.currentTarget.value,
        );
        if (next) onFilterChange(next.id);
      }}
    >
      {workflowFilters.map(({ id, label }) => (
        <option key={id} value={id}>
          {label}
          {id === "all" ? ` (${String(rows.length)})` : ""}
        </option>
      ))}
    </Select>
  );
  async function toggle(row: HomeRow, on: boolean) {
    setPending((current) => new Set(current).add(row.workflowId));
    const outcome = await actions.setOn(row.workflowId, on);
    setPending((current) => {
      const next = new Set(current);
      next.delete(row.workflowId);
      return next;
    });
    if (outcome.kind !== "done") actions.fail(outcome.message);
    if (outcome.kind === "needs-setup") actions.open(row.workflowId);
  }
  return (
    <main className="wf-page wf-home" aria-label="Workflows">
      <AppToolbar
        className="wf-home-header"
        start={
          <>
            {views}
            {searchControl}
          </>
        }
        end={
          <>
            <span className="wf-inline-filter">{filterControl}</span>
            <IconButton
              className="wf-filter-open"
              aria-label="Filter workflows"
              aria-haspopup="dialog"
              aria-expanded={filterOpen}
              icon={<Filter />}
              active={filter !== "all" || search !== ""}
              onClick={() => {
                setFilterOpen(true);
              }}
            />
            <Button
              variant="primary"
              disabled={creating}
              onClick={actions.create}
              aria-label="New workflow"
            >
              <span className="wf-new-label">New workflow</span>
              <span className="wf-new-icon" aria-hidden="true">
                +
              </span>
            </Button>
          </>
        }
      />
      <Dialog
        open={filterOpen}
        onOpenChange={(open) => {
          setFilterOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Filter workflows</DialogTitle>
            <DialogDescription>
              Search by name or choose which workflows to show.
            </DialogDescription>
          </DialogHeader>
          {searchControl}
          {filterControl}
          <DialogFooter>
            <Button
              variant="primary"
              onClick={() => {
                setFilterOpen(false);
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {filter === "scheduled" && scheduleState === "loading" ? (
        <LoadingState message="Reading workflow schedules…" />
      ) : filter === "scheduled" && scheduleState === "incomplete" ? (
        <EmptyState
          variant="quiet"
          title="Some workflow schedules could not be read"
          description="Retry to read their published Start steps."
          actionList={onRetry ? [{ label: "Retry", onSelect: onRetry }] : []}
        />
      ) : filter === "agent-schedules" ? (
        agentSchedules
      ) : shown.length === 0 ? (
        <EmptyState
          className="wf-home-none"
          variant="quiet"
          title={
            filter === "scheduled" && search === ""
              ? "Nothing runs on a schedule yet"
              : rows.length === 0
                ? "No workflows yet"
                : "No workflows match"
          }
          description={
            filter === "scheduled" && search === ""
              ? "Open a workflow and choose a schedule on its Start step."
              : "Change the filter or search to see more."
          }
        />
      ) : (
        <table className="wf-home-table">
          <thead>
            <tr>
              <th scope="col">On</th>
              <th scope="col">Workflow</th>
              <th scope="col" className="wf-home-wide">
                Starts
              </th>
              <th scope="col">Last run</th>
              <th scope="col" className="wf-home-wide">
                Next run
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.workflowId} data-workflow-id={row.workflowId}>
                <td>
                  {row.switch.kind === "by-hand" ? (
                    <span className="wf-muted">By hand</span>
                  ) : (
                    <span
                      className="wf-switch"
                      data-mixed={row.switch.kind === "partly"}
                    >
                      <Switch
                        aria-label={`${row.title} on`}
                        aria-checked={
                          row.switch.kind === "partly" ? "mixed" : undefined
                        }
                        aria-busy={pending.has(row.workflowId)}
                        checked={
                          row.switch.kind === "on" ||
                          row.switch.kind === "partly"
                        }
                        disabled={
                          row.switch.kind === "draft" ||
                          row.switch.kind === "unavailable" ||
                          pending.has(row.workflowId)
                        }
                        onCheckedChange={(checked) => {
                          // A partly-on workflow retries what is off.
                          void toggle(
                            row,
                            row.switch.kind === "partly" ? true : checked,
                          );
                        }}
                      />
                    </span>
                  )}
                </td>
                <th scope="row">
                  <button
                    type="button"
                    className="wf-home-name"
                    title={row.title}
                    onClick={() => {
                      actions.open(row.workflowId);
                    }}
                  >
                    {row.title}
                  </button>
                  <span className="wf-home-marks" aria-hidden="true">
                    {row.apps.flatMap((appId) => {
                      const mark = appMarks.get(appId);
                      return mark
                        ? [<Sigil key={appId} name={mark.icon} size={16} />]
                        : [];
                    })}
                  </span>
                  {row.published ? null : (
                    <span className="wf-muted wf-home-draft">Draft</span>
                  )}
                  <span
                    className="wf-home-schedule-summary"
                    title={
                      row.next ? `${row.starts} · Next ${row.next}` : row.starts
                    }
                  >
                    {row.starts}
                    {row.next ? ` · Next ${row.next}` : ""}
                  </span>
                </th>
                <td className="wf-home-wide">{row.starts}</td>
                <td>
                  {row.last ? (
                    <span className="wf-home-last">
                      <Status
                        tone={row.last.tone}
                        label={
                          <>
                            {row.last.word}
                            <span className="wf-home-ago">
                              {" "}
                              · {row.last.ago}
                            </span>
                          </>
                        }
                      />
                      {row.last.action ? (
                        <Button
                          size="xs"
                          variant="outline"
                          title={`${row.last.word} · ${row.last.ago}`}
                          onClick={() => {
                            if (row.last)
                              actions.openRun(row.workflowId, row.last.runId);
                          }}
                        >
                          {row.last.action}
                        </Button>
                      ) : null}
                    </span>
                  ) : (
                    <span className="wf-muted">—</span>
                  )}
                </td>
                <td className="wf-home-wide">
                  {row.next ?? <span className="wf-muted">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}

/** Shown while the library is still arriving; a slow read offers Retry. */
export function WorkflowsHomeLoading({
  slow,
  finding,
  onRetry,
}: {
  slow: boolean;
  /** The library exists but its index is being rebuilt. */
  finding: boolean;
  onRetry: () => void;
}) {
  return (
    <main className="wf-page wf-invitation">
      <LoadingState
        message={
          slow
            ? "Loading is taking longer than usual."
            : finding
              ? "Finding your workflows…"
              : "Opening your workflows…"
        }
      />
      {slow ? (
        <Button variant="ghost" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </main>
  );
}
