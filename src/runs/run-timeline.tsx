import { workflowFailureMessage } from "../editor/load-cause.js";
import { useRunNotice } from "./run-notice.js";
import "./run-timeline.css";
import { useEffect, useState } from "react";
import { Check, Hourglass, LoaderCircle, Minus, X } from "lucide-react";
import { Button } from "@fungi.computer/caps/components/button";
import { Disclosure } from "@fungi.computer/caps/components/disclosure";
import { Monogram } from "@fungi.computer/caps/components/monogram";
import { isSigilName, Sigil } from "@fungi.computer/sigils";
import { NodeStatus } from "./node-status.js";
import { MediaThumb, StepOutput, type ReadMedia } from "./output-preview.js";
import type { NodeState } from "./run-state.js";
import { formatDuration, type TimelineItem } from "./timeline-items.js";

/** Open another App at what a step produced. */
export type OpenInApp = (
  appId: string,
  params: readonly Readonly<{ key: string; value: string }>[],
) => Promise<void>;

/** Steps beyond this many are folded until asked for, like a tool group. */
const RECENT = 8;

/** One step of the run's own graph, as the phone strip lists it. */
export type StripStep = Readonly<{
  id: string;
  title: string;
  state: NodeState;
}>;

/**
 * A phone has no room to draw the graph: the run is one row of its steps, each
 * with its state, and the step that is running or waiting is the current one.
 */
export function RunStrip({ steps }: { steps: readonly StripStep[] }) {
  return (
    <ol className="wf-strip" aria-label="Run progress">
      {steps.map((step) => (
        <li
          key={step.id}
          className="wf-strip-step"
          data-state={step.state}
          aria-current={
            step.state === "running" || step.state === "waiting"
              ? "step"
              : undefined
          }
        >
          <NodeStatus state={step.state} bare />
          <span>{step.title}</span>
        </li>
      ))}
    </ol>
  );
}

/** A step that is not an App is marked by what happened to it. */
function StateMark({ state }: { state: NodeState }) {
  const Glyph = {
    complete: Check,
    failed: X,
    running: LoaderCircle,
    waiting: Hourglass,
    queued: Minus,
    skipped: Minus,
    cancelled: Minus,
  }[state];
  return (
    <Glyph
      size={20}
      aria-hidden="true"
      className="wf-control-mark"
      data-mark={state}
    />
  );
}

function Mark({ item }: { item: TimelineItem }) {
  if (item.app === undefined) return <StateMark state={item.state} />;
  return item.app.icon !== undefined && isSigilName(item.app.icon) ? (
    <Sigil name={item.app.icon} size={20} />
  ) : (
    <Monogram name={item.app.displayName} subject="app" />
  );
}

function Step({
  item,
  open,
  onToggle,
  readMedia,
  openIn,
}: {
  item: TimelineItem;
  open: boolean;
  onToggle: () => void;
  readMedia?: ReadMedia | undefined;
  openIn?: OpenInApp | undefined;
}) {
  const notify = useRunNotice();
  const [openError, setOpenError] = useState<Error | null>(null);
  useEffect(() => {
    if (openError) return notify(openError.message);
    return undefined;
  }, [openError, notify]);
  const target = item.open;
  return (
    <li className="wf-step" data-state={item.state}>
      <div className="wf-step-row" data-open={open ? "" : undefined}>
        <Disclosure
          size="group"
          tone={item.state === "failed" ? "error" : "neutral"}
          open={open}
          onOpenChange={onToggle}
          leading={
            <>
              <Mark item={item} />
              {item.media === undefined ? null : (
                <MediaThumb media={item.media} readMedia={readMedia} />
              )}
            </>
          }
          summary={
            <>
              <span className="text-base-content">{item.title}</span>
              {item.detail === undefined ? null : (
                <span className="wf-muted"> · {item.detail}</span>
              )}
            </>
          }
          trailing={
            <>
              {item.durationMs === undefined || item.durationMs === 0 ? null : (
                <span className="text-xs">
                  {formatDuration(item.durationMs)}
                </span>
              )}
              <NodeStatus state={item.state} bare />
            </>
          }
        >
          <StepOutput
            step={item.step}
            choiceLabel={item.chose}
            titled={item.chose !== undefined}
            readMedia={readMedia}
          />
        </Disclosure>
        {target === undefined || item.app === undefined ? null : (
          <Button
            variant="ghost"
            size="sm"
            className="wf-step-open"
            disabled={openIn === undefined}
            onClick={() => {
              setOpenError(null);
              openIn?.(target.appId, target.params).catch((cause: unknown) => {
                setOpenError(
                  new Error(
                    workflowFailureMessage(
                      `Could not open ${item.app?.displayName ?? "the App"}`,
                      cause,
                    ),
                  ),
                );
              });
            }}
          >
            Open in {item.app.displayName}
          </Button>
        )}
      </div>
    </li>
  );
}

/** What happened in a run, newest last: App rows with a raw view behind each; an answered review shows its result open. */
export function RunTimeline({
  items,
  readMedia,
  openIn,
}: {
  items: readonly TimelineItem[];
  readMedia?: ReadMedia | undefined;
  openIn?: OpenInApp | undefined;
}) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(-RECENT);
  return (
    <>
      {items.length > RECENT && !all ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setAll(true);
          }}
        >
          Show {String(items.length - RECENT)} earlier steps
        </Button>
      ) : null}
      <ol className="wf-timeline" aria-label="Steps">
        {shown.map((item) => (
          <Step
            key={item.key}
            item={item}
            open={opened.has(item.key) !== (item.chose !== undefined)}
            onToggle={() => {
              setOpened((previous) => {
                const next = new Set(previous);
                if (!next.delete(item.key)) next.add(item.key);
                return next;
              });
            }}
            readMedia={readMedia}
            openIn={openIn}
          />
        ))}
      </ol>
    </>
  );
}
