import { workflowFailureMessage } from "../editor/load-cause.js";
import { outputErrorText, useRunNotice } from "./run-notice.js";
import * as z from "zod";
import { useEffect, useState } from "react";
import type { Json } from "@fungi.computer/braid";
import type { RunStep } from "./run-state.js";
import { chosenWords } from "./choice-words.js";
import { stepFailureWords } from "./refusal-words.js";
import { versionRelativeTime } from "../history/relative-time.js";

export type ReadMedia = (path: string, signal: AbortSignal) => Promise<Blob>;

const mediaSchema = z.object({
  destination: z.object({ path: z.string().startsWith("/").min(2).max(4096) }),
  format: z.enum(["png", "jpeg", "gif", "webp", "mp4"]),
});

/** Read one Computer file through the admitted reader into an object URL while mounted. */
function useMediaPreview(path: string | undefined, readMedia?: ReadMedia) {
  const [preview, setPreview] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  useEffect(() => {
    setPreview(null);
    setFailure(null);
    if (!path || !readMedia) return;
    const controller = new AbortController();
    let url: string | undefined;
    void readMedia(path, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPreview(url);
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setFailure({ cause });
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, readMedia]);
  return { preview, failure };
}

/** A small still of what a step made, for the leading edge of its timeline row. */
export function MediaThumb({
  media,
  readMedia,
}: {
  media: Readonly<{ path: string; format: "fungi:image" | "fungi:video" }>;
  readMedia?: ReadMedia | undefined;
}) {
  const { preview } = useMediaPreview(media.path, readMedia);
  return (
    <span className="wf-thumb" aria-hidden="true">
      {preview === null ? null : media.format === "fungi:video" ? (
        <video src={preview} muted preload="metadata" />
      ) : (
        <img src={preview} alt="" />
      )}
    </span>
  );
}

/** Only the existing admitted Computer reader resolves media; result strings are never URLs. */
export function OutputPreview({
  value,
  format,
  readMedia,
}: {
  value: Json;
  format?: string | undefined;
  readMedia?: ReadMedia | undefined;
}) {
  const media = mediaSchema.safeParse(value);
  const text = z.string().safeParse(value);
  const path = media.success
    ? media.data.destination.path
    : text.success && ["fungi:image", "fungi:video"].includes(format ?? "")
      ? text.data
      : undefined;
  const video = media.success
    ? media.data.format === "mp4"
    : format === "fungi:video";
  const { preview, failure } = useMediaPreview(path, readMedia);
  const notify = useRunNotice();
  useEffect(() => {
    if (failure)
      return notify(
        workflowFailureMessage(
          "Output preview could not be loaded",
          failure.cause,
        ),
      );
    return undefined;
  }, [failure, notify]);
  return (
    <div className="wf-output-preview">
      {preview ? (
        video ? (
          <video src={preview} controls aria-label="Step video output" />
        ) : (
          <img src={preview} alt="Step image output" />
        )
      ) : (
        <pre>{text.success ? text.data : JSON.stringify(value, null, 2)}</pre>
      )}
      {path && readMedia && !preview && !failure ? (
        <p className="wf-muted">Loading preview…</p>
      ) : null}
    </div>
  );
}
/** Recorded diagnostics remain available without duplicating an active error alert. */
export function OutputError({ error }: { error: Json }) {
  return (
    <details className="wf-output-error">
      <summary>Failure details</summary>
      <pre>{outputErrorText(error)}</pre>
    </details>
  );
}

/** Shared result presentation for graph cards and the step list. */
export function StepOutput({
  step,
  formats,
  readMedia,
  choiceLabel,
  titled = false,
}: {
  /** True when the row above already says the decision, so the body does not repeat it. */
  titled?: boolean;
  step: RunStep;
  /** The label of the choice made, when the review named one. */
  choiceLabel?: string | undefined;
  formats?: Readonly<Record<string, string | undefined>>;
  readMedia?: ReadMedia | undefined;
}) {
  const review = "reviewOutput" in step ? step.reviewOutput : undefined;
  const recordedAt =
    review && "recordedAt" in review ? review.recordedAt : undefined;
  const decision =
    review === undefined
      ? undefined
      : chosenWords(review.choice, choiceLabel ?? review.choice);
  return (
    <div className="wf-step-output">
      {review ? (
        <div>
          {titled ? null : (
            <strong>
              {decision}
              {review.note ? `: ${review.note}` : ""}
            </strong>
          )}
          {recordedAt !== undefined ? (
            <>
              {titled ? null : " · "}
              <time dateTime={new Date(recordedAt).toISOString()}>
                {versionRelativeTime(new Date(recordedAt).toISOString())}
              </time>
            </>
          ) : null}
          <OutputPreview
            value={review.value}
            format={formats?.[review.choice]}
            readMedia={readMedia}
          />
        </div>
      ) : null}
      {step.output !== undefined && review === undefined
        ? Object.entries(step.output).map(([port, value]) => (
            <div key={port}>
              <strong>{port}</strong>
              <OutputPreview
                value={value}
                format={formats?.[port]}
                readMedia={readMedia}
              />
            </div>
          ))
        : null}
      {step.state === "failed" ? (
        <OutputError error={stepFailureWords(step) ?? "This step failed."} />
      ) : null}
      {step.state === "complete" && step.output === undefined ? (
        <p className="wf-muted">No output was recorded for this step.</p>
      ) : null}
    </div>
  );
}
