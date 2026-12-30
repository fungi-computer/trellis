import { useCallback, useMemo, useRef, useState } from "react";
import * as z from "zod";
import { workflowFailureMessage } from "./editor/load-cause.js";
import type { AppWindow, HostUi } from "@fungi.computer/agar";
import { Button } from "@fungi.computer/caps/components/button";
import { Sigil } from "@fungi.computer/sigils";
import { WorkflowEditor } from "./editor/editor.js";
import type { EditorGuard } from "./editor/unsaved-changes.js";
import {
  emptyDraft,
  type Draft,
  type DraftCatalog,
  type DraftDocument,
  type DraftStore,
} from "./editor/draft-store.js";
import { rowDraftStore } from "./editor/row-draft-store.js";
import {
  AskAgent,
  type AskTarget,
  type ToastAction,
} from "./agent/ask-agent.js";
import type { WorkflowClient } from "./workflow-client.js";

const capabilityDenied = z.object({ code: z.literal("CAPABILITY_DENIED") });

/** The three ways a workflow can start, as the Start node offers them. */
export type StartKind = "schedule" | "event" | "hand";

/**
 * A draft that lives in this window until the first edit. Nothing is saved,
 * and Git access is not asked for, until the person changes something; then
 * `create` makes the real draft, once, and every later edit is saved to it.
 */
export function firstRunStore(
  client: WorkflowClient,
  create: (draft: Draft) => Promise<string>,
): DraftStore & { readonly createdId: () => string | null } {
  const discovery = rowDraftStore(client, "first-run");
  let known: DraftCatalog = { catalog: {}, appDisplay: {}, palette: {} };
  let document: DraftDocument = {
    draft: emptyDraft(),
    revision: 0,
    ...known,
    durability: "memory",
  };
  let created: Readonly<{ id: string; store: DraftStore }> | null = null;
  const untouched = (draft: Draft) =>
    JSON.stringify(draft) === JSON.stringify(emptyDraft());
  return {
    createdId: () => created?.id ?? null,
    async readCatalog(appIds) {
      known = await discovery.readCatalog(appIds);
      document = { ...document, ...known };
      return known;
    },
    load(version) {
      if (created) return created.store.load(version);
      return Promise.resolve(
        version === undefined ? structuredClone(document) : null,
      );
    },
    async save(next, expectedRevision) {
      if (created) return created.store.save(next, expectedRevision);
      if (expectedRevision !== document.revision)
        return { status: "conflict", document: structuredClone(document) };
      if (untouched(next))
        return {
          status: "saved",
          document: { ...structuredClone(document), draft: next },
        };
      const id = await create(next);
      created = { id, store: rowDraftStore(client, id) };
      // The row's first save is its revision 1.
      document = structuredClone({
        ...document,
        draft: next,
        revision: 1,
        durability: "persistent",
      });
      return { status: "saved", document: structuredClone(document) };
    },
    listVersions() {
      return Promise.resolve([]);
    },
  };
}

/** The draft a Start choice begins with. */
export function startDraft(kind: StartKind, timeZone: string): Draft {
  const empty = emptyDraft();
  if (kind !== "schedule") return empty;
  return {
    ...empty,
    definition: {
      ...empty.definition,
      triggers: [
        {
          id: "schedule",
          on: "schedule",
          cron: { expression: "0 9 * * *", timeZone },
        },
      ],
    },
  };
}

/**
 * The first workflow: an empty canvas with a dashed Start node that asks what
 * starts it. The canvas is the real editor over a draft that is saved on the
 * first edit, so looking around costs nothing.
 */
export function FirstRun({
  client,
  permissions,
  onCreated,
  onTemplates,
  onFail,
  offer,
  openGrove,
  active = true,
  onGuard,
  appWindow,
  onAskGuard,
}: {
  client: WorkflowClient;
  appWindow?: Pick<AppWindow, "onRecoverUnsavedText">;
  onAskGuard?: (guard: EditorGuard | null) => void;
  /** Off screen, it keeps its edits but draws nothing. */
  active?: boolean;
  onGuard?: (guard: EditorGuard | null) => void;
  permissions?: Pick<HostUi, "requestAppPermissions"> | undefined;
  /**
   * The real draft exists: `kind` says which tool to open it on, and `building`
   * names the chat an Agent was just asked to build it in.
   */
  onCreated: (
    workflowId: string,
    kind: StartKind | null,
    building?: AskTarget,
  ) => void;
  onTemplates: () => void;
  onFail: (message: string) => void;
  /** A toast with one action beside it. */
  offer?: (message: string, action: ToastAction) => () => void;
  /** Open Grove, where a person starts a chat with an Agent. */
  openGrove?: (() => Promise<void>) | undefined;
}) {
  const pending = useRef<StartKind | null>(null);
  const [asking, setAsking] = useState(false);
  // One draft at a time: a second press never makes a second workflow.
  const making = useRef<Promise<string> | null>(null);
  const [creating, setCreating] = useState(false);
  function make(draft: Draft) {
    if (making.current) return making.current;
    setCreating(true);
    const request = makeDraft(draft).finally(() => {
      making.current = null;
      setCreating(false);
    });
    making.current = request;
    return request;
  }
  /** Save the first draft, asking for Git access when it is needed, and say where. */
  async function makeDraft(draft: Draft) {
    const make = () => client.createDraft("workflow", draft);
    let id: string;
    try {
      try {
        id = await make();
      } catch (cause) {
        // Git access is asked for here, at the first save, never before.
        if (!capabilityDenied.safeParse(cause).success || !permissions)
          throw cause;
        const outcome = await permissions.requestAppPermissions({
          git: ["git.repository"],
          workflows: ["workflow.publish", "workflow.arm"],
        });
        if (outcome === "declined")
          throw new Error(
            "Trellis needs Git access to save this workflow. Approve it to continue.",
            { cause },
          );
        id = await make();
      }
    } catch (cause) {
      console.error("The first workflow could not be saved", cause);
      throw new Error(
        cause instanceof Error && cause.message.startsWith("Trellis needs")
          ? cause.message
          : workflowFailureMessage("The workflow could not be saved", cause),
        { cause },
      );
    }
    return id;
  }
  const makeRef = useRef(make);
  makeRef.current = make;
  const store = useMemo(
    () => firstRunStore(client, (draft) => makeRef.current(draft)),
    [client],
  );
  const created = useRef(onCreated);
  created.current = onCreated;
  // The workspace moves on only when nothing typed here is still unsaved.
  const moveOn = useCallback(() => {
    const id = store.createdId();
    if (id !== null) created.current(id, pending.current);
  }, [store]);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const choices: readonly { kind: StartKind; label: string }[] = [
    { kind: "schedule", label: "On a schedule" },
    { kind: "event", label: "When something happens in an App" },
    { kind: "hand", label: "When I press Run" },
  ];
  return (
    <div className="wf-first-run" hidden={!active}>
      <WorkflowEditor
        store={store}
        active={active}
        onGuard={onGuard}
        onStored={moveOn}
      />
      <section
        className="wf-first-start"
        aria-label="What starts this workflow?"
      >
        <h2>
          <Sigil name="trellis" size={16} />
          Start
        </h2>
        {asking ? (
          <AskAgent
            appWindow={appWindow}
            onGuard={onAskGuard}
            inline
            client={client}
            workflowId={null}
            prepare={() => make(startDraft("hand", zone))}
            building={null}
            onBuilding={(target, id) => {
              if (target !== null) onCreated(id, null, target);
            }}
            onClose={() => {
              setAsking(false);
            }}
            permissions={permissions}
            notify={onFail}
            offer={offer}
            openGrove={openGrove}
          />
        ) : (
          <>
            <p className="wf-muted">What starts this workflow?</p>
            {choices.map(({ kind, label }) => (
              <Button
                key={kind}
                variant="outline"
                disabled={creating}
                onClick={() => {
                  if (making.current) return;
                  pending.current = kind;
                  // The editor reports its own failed save; a Start choice toasts it.
                  make(startDraft(kind, zone)).then(
                    (id) => {
                      onCreated(id, kind);
                    },
                    (cause: unknown) => {
                      onFail(
                        cause instanceof Error
                          ? cause.message
                          : "The workflow could not be saved.",
                      );
                    },
                  );
                }}
              >
                {label}
              </Button>
            ))}
            <Button
              variant="outline"
              onClick={() => {
                setAsking(true);
              }}
            >
              Describe it to an Agent
            </Button>
            <Button variant="ghost" onClick={onTemplates}>
              Start from a template
            </Button>
            <p className="wf-muted">Or press Tab to add a step.</p>
          </>
        )}
      </section>
    </div>
  );
}
