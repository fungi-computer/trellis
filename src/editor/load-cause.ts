import { typedFailureCause } from "@fungi.computer/agar/errors";
import * as z from "zod";
import {
  appBodySizeMessage,
  failureMessage,
  NetworkRequestError,
  typedFailureMessage,
} from "@fungi.computer/agar/errors";
import * as S from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

/**
 * Why a Workflow or its App catalog could not be read. Throw sites in the
 * client name the cause as data; this module is the only place that turns a
 * cause into words, so no raw error text, decode dump or fetch message ever
 * reaches the screen.
 */
const loadCauseSchema = S.Union([
  S.Struct({ kind: S.Literal("hub-index"), code: S.String }),
  S.Struct({
    kind: S.Literal("decode"),
    subject: S.Literals(["catalog", "workflow"]),
  }),
  S.Struct({ kind: S.Literal("transport") }),
  S.Struct({
    kind: S.Literal("too-large"),
    bytes: S.optionalKey(S.Finite),
    limit: S.optionalKey(S.Finite),
  }),
  S.Struct({ kind: S.Literal("denied") }),
  S.Struct({ kind: S.Literal("unavailable") }),
  S.Struct({ kind: S.Literal("rebuilding") }),
  S.Struct({
    kind: S.Literal("not-found"),
    subject: S.Literals(["workflow", "version", "run"]),
  }),
  S.Struct({ kind: S.Literal("host-refusal") }),
  S.Struct({ kind: S.Literal("refused"), words: S.String }),
  S.Struct({ kind: S.Literal("unexpected") }),
]);
export type LoadCause = typeof loadCauseSchema.Type;

/** The client's typed failure; `cause` keeps the underlying error for logs. */
export class LoadFailure extends Error {
  readonly load: LoadCause;
  constructor(load: LoadCause, options?: { readonly cause?: unknown }) {
    super(`Trellis could not read data (${load.kind})`, options);
    this.name = "LoadFailure";
    this.load = load;
  }
}

const isLoadFailure = S.is(S.instanceOf(LoadFailure));
const unexpected: LoadCause = { kind: "unexpected" };

/** The typed cause of a caught error; anything untyped is "unexpected". */
export const loadCause = S.decodeUnknownSync(
  S.Unknown.pipe(
    S.decodeTo(S.toType(loadCauseSchema), {
      decode: SchemaGetter.transform((caught) =>
        isLoadFailure(caught) ? caught.load : unexpected,
      ),
      encode: SchemaGetter.transform((cause) => cause),
    }),
  ),
);

/** Plain words for a cause, as a sentence fragment that ends in a full stop. */
export function loadCauseWords(cause: LoadCause): string {
  switch (cause.kind) {
    case "hub-index":
      return "Fungi couldn't list your Apps right now.";
    case "decode":
      return cause.subject === "catalog"
        ? "an App's catalog entry didn't match what Trellis expects."
        : "the Hub's reply didn't match what Trellis expects.";
    case "transport":
      return "couldn't reach the Hub.";
    case "too-large":
      return cause.bytes === undefined
        ? "this workflow is more than the workflow host accepts in one go."
        : appBodySizeMessage(
            "this workflow",
            {
              bytes: cause.bytes,
              ...(cause.limit !== undefined && { limit: cause.limit }),
            },
            "saved",
          );
    case "denied":
      return "Trellis doesn't have the access it needs.";
    case "unavailable":
      return "the workflow host is unavailable; try again shortly.";
    case "rebuilding":
      return "Fungi is still rebuilding this workflow's copies; try again shortly.";
    case "not-found":
      if (cause.subject === "run")
        return "this run no longer exists or isn't available to you.";
      return cause.subject === "version"
        ? "that published version no longer exists."
        : "this workflow no longer exists.";
    case "host-refusal":
      return `${typedFailureCause(cause)}.`;
    case "refused":
      return cause.words.endsWith(".") ? cause.words : `${cause.words}.`;
    case "unexpected":
      return "Trellis hit an unexpected problem.";
  }
}

/** Refusals supplied by the workflow hosts, never Computer refusal codes. */
export function workflowRefusal(
  code: string,
  subject: "run" | "workflow" = "run",
): Error {
  switch (code) {
    case "not_found":
      return new LoadFailure({ kind: "not-found", subject });
    case "not_granted":
      return new LoadFailure({ kind: "denied" });
    case "unavailable":
      return new LoadFailure({ kind: "unavailable" });
    case "too_large":
      return new LoadFailure({ kind: "too-large" });
    default:
      return new LoadFailure(
        { kind: "host-refusal" },
        { cause: new Error(code) },
      );
  }
}

const isAppErrorTag = S.is(S.Struct({ name: S.Literal("AppError") }));

/** Closed Workflow read causes and the host's own safe App failure wording. */
export function workflowFailureMessage(what: string, cause: unknown): string {
  if (
    cause instanceof LoadFailure &&
    cause.load.kind !== "too-large" &&
    isAppErrorTag(cause.cause)
  )
    return typedFailureMessage(what, cause.cause);
  if (cause instanceof NetworkRequestError) return failureMessage(what, cause);
  if (cause instanceof z.ZodError)
    return `${what}: the Hub's reply didn't match what Trellis expects.`;
  return cause instanceof LoadFailure
    ? `${what}: ${loadCauseWords(cause.load)}`
    : typedFailureMessage(what, cause);
}
