import { workflowFailureMessage } from "../editor/load-cause.js";
import * as S from "effect/Schema";
import { fillReviewText, reviewAnswerSchema } from "@fungi.computer/braid";
import { Input } from "@fungi.computer/caps/components/input";
import { useEffect, useState } from "react";
import { Button } from "@fungi.computer/caps/components/button";
import { useRunNotice } from "./run-notice.js";
import type { WorkflowClient } from "../workflow-client.js";
import { stepPosition, type Review } from "./run-state.js";
import { OutputPreview, type ReadMedia } from "./output-preview.js";
import { versionRelativeTime } from "../history/relative-time.js";
import { NodeStatus } from "./node-status.js";
/** "Review ends in 23h", with the exact time on hover. */
export function ReviewEnds({ at }: { at: number }) {
  const when = new Date(at);
  return (
    <time dateTime={when.toISOString()} title={when.toLocaleString()}>
      Review ends {versionRelativeTime(when.toISOString())}
    </time>
  );
}
/** The question a run is waiting on, docked where a composer sits. */
export function ReviewDock({
  runId,
  review,
  expiresAt,
  detail,
  choices,
  format,
  readMedia,
  answerReview,
  onAnswered,
}: {
  runId: string;
  review: Review;
  /** When the run stops waiting for this answer. */
  expiresAt?: number | undefined;
  /** The review node's line about where the run is, before its placeholders are filled. */
  detail?: string | undefined;
  choices?: readonly { id: string; label: string; description?: string }[];
  format?: string;
  readMedia?: ReadMedia;
  answerReview: WorkflowClient["answerReview"];
  onAnswered: () => void;
}) {
  const notify = useRunNotice();
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    if (error) return notify(error.message, onAnswered);
    return undefined;
  }, [error, notify, onAnswered]);
  async function answer(answer: typeof reviewAnswerSchema.Type) {
    const decoded = S.decodeUnknownOption(reviewAnswerSchema)(answer, {
      onExcessProperty: "error",
    });
    if (decoded._tag === "None") {
      setError(
        new Error(
          "The review answer is invalid. Shorten your note and try again.",
        ),
      );
      return;
    }
    setSending(true);
    setError(null);
    try {
      const result = await answerReview({
        runId,
        nodeId: review.nodeId,
        iteration: review.iteration,
        answer: decoded.value,
      });
      if (result === "accepted") onAnswered();
      else
        setError(
          new Error(
            {
              denied: "You don't have permission to answer this review.",
              not_waiting:
                "This review has already been answered. Refresh the run to see what happened.",
              invalid:
                "This answer was not accepted. Check your choice and note, then try again.",
            }[result],
          ),
        );
    } catch (cause) {
      setError(
        new Error(
          workflowFailureMessage("Review answer could not be sent", cause),
        ),
      );
    } finally {
      setSending(false);
    }
  }
  const position = stepPosition(review);
  const fill = (text: string | undefined) =>
    text === undefined ? undefined : fillReviewText(text, position);
  const where = fill(detail);
  const choiceFor = (id: string) => choices?.find((choice) => choice.id === id);
  const options = review.choices?.length
    ? review.choices.map((id) => ({
        id,
        label: choiceFor(id)?.label ?? id,
        description: fill(choiceFor(id)?.description),
        answer: (): typeof reviewAnswerSchema.Type =>
          note.length ? { choice: id, note } : { choice: id },
      }))
    : [
        {
          id: "approved",
          label: "Approve",
          description: undefined,
          answer: (): typeof reviewAnswerSchema.Type => ({ approved: true }),
        },
        {
          id: "rejected",
          label: "Reject",
          description: undefined,
          answer: (): typeof reviewAnswerSchema.Type => ({ approved: false }),
        },
      ];
  return (
    <section className="wf-dock" aria-label="Review">
      {review.show.length > 0 ? (
        <div className="wf-dock-media">
          {review.show.map((value, index) => (
            <OutputPreview
              key={index}
              value={value}
              format={index === 0 ? format : undefined}
              readMedia={readMedia}
            />
          ))}
        </div>
      ) : null}
      <div className="wf-dock-body">
        <div className="wf-dock-waiting">
          <NodeStatus state="waiting" label="Waiting on you" />
        </div>
        <h3>{review.title}</h3>
        {where === undefined ? null : (
          <p className="wf-dock-where wf-muted">{where}</p>
        )}
        <ul className="wf-dock-choices">
          {options.map((option, index) => (
            <li key={option.id}>
              <Button
                className="wf-dock-key"
                size="sm"
                variant={index === 0 ? "primary" : "outline"}
                disabled={sending}
                loading={sending}
                onClick={() => {
                  void answer(option.answer());
                }}
              >
                {option.label}
              </Button>
              {option.description === undefined ? null : (
                <span className="wf-muted">{option.description}</span>
              )}
            </li>
          ))}
        </ul>
        {review.choices?.length ? (
          <Input
            className="wf-dock-note"
            aria-label="Note"
            placeholder="Add a note (optional)"
            maxLength={1000}
            value={note}
            disabled={sending}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        ) : null}
        <p className="wf-dock-foot wf-muted">
          Only a person can answer.
          {expiresAt === undefined ? null : (
            <>
              {" "}
              <ReviewEnds at={expiresAt} />; with no answer, the run fails.
            </>
          )}
        </p>
      </div>
    </section>
  );
}
