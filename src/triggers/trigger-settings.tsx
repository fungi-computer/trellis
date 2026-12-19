import { useEffect } from "react";
import * as z from "zod";
import { LoadingState } from "@fungi.computer/caps/blocks/loading-state";
import { canonicalJson } from "@fungi.computer/braid";
import { TriggerFields } from "../editor/trigger-fields.js";
import type { useDraft } from "../editor/use-draft.js";
import { useRunNotice } from "../runs/run-notice.js";
import type { Triggers } from "./workflow-switch.js";

const same = (left: Triggers, right: Triggers) =>
  canonicalJson(z.json().parse(left)) === canonicalJson(z.json().parse(right));

/**
 * Add and change a workflow's triggers where they are switched on. It edits
 * the same draft the canvas edits, through the same store, and never arms
 * anything: publishing, then the On switch, does that.
 */
export function TriggerSettings({
  state,
  published,
  onAhead,
}: {
  state: ReturnType<typeof useDraft>;
  /** The latest published version's triggers; null when nothing is published. */
  published: Triggers | null;
  /** Whether the draft's triggers differ from the published ones. */
  onAhead: (ahead: boolean) => void;
}) {
  const { draft, document } = state;
  const notify = useRunNotice();
  useEffect(() => {
    if (state.error) return notify("The draft triggers could not be loaded.");
    return undefined;
  }, [state.error, notify]);
  const triggers = draft?.definition.triggers ?? [];
  const ahead =
    published === null ? triggers.length > 0 : !same(triggers, published);
  useEffect(() => {
    onAhead(ahead);
    return () => {
      onAhead(false);
    };
  }, [ahead, onAhead]);
  if (!draft || !document)
    return state.error ? null : (
      <LoadingState message="Loading the draft's triggers…" />
    );
  return (
    <section
      aria-label="Add or change triggers"
      className="flex flex-col gap-sm"
      data-trigger-settings
    >
      <TriggerFields
        definition={draft.definition}
        catalog={document.catalog}
        appDisplay={document.appDisplay}
        onChange={(definition) => {
          state.setDraft({ ...draft, definition });
        }}
      />
    </section>
  );
}
