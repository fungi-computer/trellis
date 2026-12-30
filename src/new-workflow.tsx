import { useCallback, useEffect, useRef, useState } from "react";
import * as z from "zod";
import type { AppWindow, HostUi } from "@fungi.computer/agar";
import { Button } from "@fungi.computer/caps/components/button";
import { Input } from "@fungi.computer/caps/components/input";
import {
  AskAgent,
  type AskTarget,
  type ToastAction,
} from "./agent/ask-agent.js";
import { emptyDraft } from "./editor/draft-store.js";
import { Templates } from "./templates/templates.js";
import type { OpenInApp } from "./runs/run-timeline.js";
import type { EditorGuard } from "./editor/unsaved-changes.js";
import type { WorkflowClient } from "./workflow-client.js";

const capabilityDenied = z.object({ code: z.literal("CAPABILITY_DENIED") });

/** Creation is a page, with the existing template and Agent owners doing the work. */
export function NewWorkflow({
  client,
  appWindow,
  onGuard,
  onBlank,
  onUse,
  onBuilding,
  onFail,
  requestAccess,
  unavailable,
  permissions,
  offer,
  openGrove,
  openIn,
}: {
  client: WorkflowClient;
  appWindow?: Pick<AppWindow, "onRecoverUnsavedText">;
  onGuard?: (guard: EditorGuard | null) => void;
  openIn?: OpenInApp | undefined;
  onBlank: () => void;
  onUse: (id: string) => void;
  onBuilding: (target: AskTarget, workflowId: string) => void;
  onFail: (message: string) => void;
  requestAccess?: (() => Promise<boolean>) | undefined;
  unavailable?: Readonly<{ message: string; onRetry: () => void }> | undefined;
  permissions?: Pick<HostUi, "requestAppPermissions"> | undefined;
  offer?: ((message: string, action: ToastAction) => () => void) | undefined;
  openGrove?: (() => Promise<void>) | undefined;
}) {
  const [description, setDescription] = useState("");
  const [asking, setAsking] = useState(false);
  const initialDraft = useRef("");
  initialDraft.current = asking ? "" : description;
  const askGuard = useRef<EditorGuard | null>(null);
  const receiveAskGuard = useCallback((guard: EditorGuard | null) => {
    askGuard.current = guard;
  }, []);
  useEffect(
    () =>
      appWindow?.onRecoverUnsavedText(() =>
        initialDraft.current === ""
          ? []
          : [{ title: "Ask an Agent", text: initialDraft.current }],
      ),
    [appWindow],
  );
  useEffect(() => {
    onGuard?.({
      unsaved: () =>
        initialDraft.current !== "" || (askGuard.current?.unsaved() ?? false),
      leave: async () => askGuard.current?.leave() ?? true,
    });
    return () => {
      onGuard?.(null);
    };
  }, [onGuard]);
  async function prepare() {
    try {
      return await client.createDraft("workflow", emptyDraft());
    } catch (cause) {
      if (!capabilityDenied.safeParse(cause).success) throw cause;
      if (!requestAccess || !(await requestAccess()))
        throw new Error(
          "Trellis needs Git access to save this workflow. Approve it to continue.",
          { cause },
        );
      return client.createDraft("workflow", emptyDraft());
    }
  }
  return (
    <main className="wf-page wf-new-workflow" aria-label="New workflow">
      <div className="wf-new-actions">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setAsking(true);
          }}
        >
          <Input
            disabled={asking}
            aria-label="Describe it to an Agent"
            placeholder="Describe it to an Agent…"
            value={description}
            onChange={(event) => {
              setDescription(event.currentTarget.value);
            }}
          />
          <Button type="submit" variant="ghost" size="sm" disabled={asking}>
            Ask
          </Button>
        </form>
        <Button variant="outline" size="sm" onClick={onBlank}>
          Blank
        </Button>
      </div>
      {asking ? (
        <AskAgent
          appWindow={appWindow}
          onGuard={receiveAskGuard}
          inline
          initialText={description}
          client={client}
          workflowId={null}
          prepare={prepare}
          building={null}
          onBuilding={(target, id) => {
            if (target !== null) onBuilding(target, id);
          }}
          permissions={permissions}
          notify={onFail}
          offer={offer}
          openGrove={openGrove}
          onClose={() => {
            setAsking(false);
          }}
        />
      ) : null}
      <Templates
        openIn={openIn}
        client={client}
        onUse={onUse}
        onFail={onFail}
        requestAccess={requestAccess}
        unavailable={unavailable}
      />
    </main>
  );
}
