import { useEffect, useRef, useState } from "react";
import { workflowRunRequestIds } from "@fungi.computer/workflows-wire";
import * as z from "zod";
import { field, SchemaForm } from "@fungi.computer/caps/form";
import { LoadingState } from "@fungi.computer/caps/blocks/loading-state";
import { useRunNotice, type RunNotify } from "./run-notice.js";
import {
  LoadFailure,
  workflowRefusal,
  workflowFailureMessage,
} from "../editor/load-cause.js";
import {
  parseProjection,
  type PortSchema,
  type WorkflowDefinition,
} from "@fungi.computer/braid";
import { workflowInputField } from "./input-form.js";
import { humanTitle } from "../editor/human-title.js";
import { allSteps, GitAccessLines } from "../editor/git-access.js";
import type { WorkflowClient } from "../workflow-client.js";
import type { RunStatus } from "./run-state.js";
export function RunWorkflow({
  notify: suppliedNotify,
  client,
  workflowId,
  version,
  testRevision,
  input: prefilled,
  autoRun = false,
  onRun,
}: {
  notify?: RunNotify;
  client: WorkflowClient;
  workflowId: string;
  version: number | undefined;
  /** Run the saved draft at this revision as a test, instead of a published version. */
  testRevision?: number | undefined;
  /** Start the form from these values (a run's own input) instead of the defaults. */
  input?: NonNullable<RunStatus["input"]>;
  /** Run a newly published version when its defaults need no further choices. */
  autoRun?: boolean;
  onRun: (id: string) => void;
}) {
  const contextNotify = useRunNotice();
  const notify = suppliedNotify ?? contextNotify;
  const request = useRef<{ key: string; id: string } | null>(null);
  const form = useRef<HTMLDivElement>(null);
  const autoSubmitted = useRef(false);
  // A test that writes or posts asks once; the next submit is the confirmation.
  const allowWrites = useRef(false);
  const [ready, setReady] = useState<{
    definition: WorkflowDefinition;
    input: PortSchema;
    apps: Awaited<ReturnType<WorkflowClient["catalog"]>>["apps"];
    chats: Awaited<ReturnType<WorkflowClient["chatChoices"]>>;
  } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [startError, setStartError] = useState<Error | null>(null);
  useEffect(() => {
    if (startError) return notify(startError.message);
    return undefined;
  }, [startError, notify]);
  useEffect(() => {
    if (ready?.chats.kind === "unavailable")
      return notify(
        workflowFailureMessage("Chats could not be loaded", ready.chats.cause),
      );
    return undefined;
  }, [ready, notify]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (error)
      return notify(error.message, () => {
        setAttempt((value) => value + 1);
      });
    return undefined;
  }, [error, notify]);
  useEffect(() => {
    if (!autoRun || !ready || autoSubmitted.current) return;
    const input = workflowInputField(ready.input);
    // Required input or an ambiguous App choice stays in the existing run form.
    if (!input.schema.safeParse(input.defaultValue).success) return;
    if (
      Object.values(ready.definition.apps).some(
        (binding) =>
          ready.apps.filter((app) => app.appId === binding.appId).length !== 1,
      )
    )
      return;
    const element = form.current?.querySelector("form");
    if (!element) return;
    autoSubmitted.current = true;
    element.requestSubmit();
  }, [autoRun, ready]);
  useEffect(() => {
    let active = true;
    setReady(null);
    setError(null);
    if (version === undefined && testRevision === undefined) return;
    void Promise.all([
      testRevision === undefined
        ? client.listVersions(workflowId)
        : Promise.resolve([]),
      client.catalog(),
      client.chatChoices(),
    ])
      .then(async ([versions, { apps }, chats]) => {
        const chosen = versions.find((item) => item.version === version);
        if (testRevision === undefined && !chosen)
          throw new LoadFailure({ kind: "not-found", subject: "version" });
        const doc = await client.loadWorkflow(
          workflowId,
          chosen ? { commit: chosen.commit } : "draft",
        );
        if (!doc)
          throw new LoadFailure({ kind: "not-found", subject: "version" });
        const definition = doc.definition;
        let input: PortSchema;
        try {
          input = parseProjection(definition.input);
        } catch (cause) {
          throw new LoadFailure(
            { kind: "decode", subject: "workflow" },
            { cause },
          );
        }
        if (active) setReady({ definition, input, apps, chats });
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            new Error(
              workflowFailureMessage("The workflow could not be loaded", cause),
            ),
          );
      });
    return () => {
      active = false;
    };
  }, [client, workflowId, version, testRevision, attempt]);
  // What this form starts: a test of the saved draft, or a published version.
  const target =
    testRevision !== undefined
      ? ({ kind: "test", revision: testRevision } as const)
      : version !== undefined
        ? ({ kind: "version", version } as const)
        : undefined;
  if (target === undefined)
    return <p>Publish a version before running this workflow.</p>;
  if (error) return null;
  if (!ready) return <LoadingState message="Loading published workflow…" />;
  const bindings = Object.entries(ready.definition.apps);
  const bindingFields: Record<string, z.ZodString> = {};
  for (const [alias, spec] of bindings) {
    const apps = ready.apps.filter((app) => app.appId === spec.appId);
    bindingFields[`binding_${alias}`] = z
      .string()
      .min(1)
      .meta(
        field({
          label: apps.at(0)?.displayName ?? spec.appId,
          help:
            apps.length === 0
              ? "Install this App, then return here to choose its installation."
              : undefined,
          kind: "select",
          options: Object.fromEntries(
            apps.map((app) => [app.installationId, app.displayName]),
          ),
        }),
      );
  }
  const chats = new Map(
    (ready.chats.kind === "ready" ? ready.chats.chats : []).map(
      (chat) => [chatKey(chat), chat] as const,
    ),
  );
  if (chats.size > 0)
    bindingFields.reportTo = z.string().meta(
      field({
        label: "Report to chat",
        help: "Post this run's result to a chat when it ends.",
        kind: "select",
        options: {
          "": "Don't report",
          ...Object.fromEntries(
            [...chats].map(([key, chat]) => [
              key,
              chat.title || "Untitled chat",
            ]),
          ),
        },
      }),
    );
  const inputField = workflowInputField(ready.input);
  const schema = z.object({ input: inputField.schema, ...bindingFields });
  const defaults = Object.fromEntries([
    [
      "input",
      prefilled === undefined
        ? inputField.defaultValue
        : JSON.stringify(prefilled),
    ] as const,
    ["reportTo", ""] as const,
    ...bindings.map(([alias, spec]) => {
      const matches = ready.apps.filter((app) => app.appId === spec.appId);
      return [
        `binding_${alias}`,
        matches.length === 1 ? matches[0].installationId : "",
      ] as const;
    }),
  ]);
  return (
    <div ref={form} className="grid gap-sm">
      <GitAccessLines nodes={allSteps(ready.definition)} />
      <SchemaForm
        className="[--size-field:0.2rem]"
        schema={schema}
        defaultValues={defaults}
        allowClean
        submitLabel={
          target.kind === "test"
            ? "Run a test"
            : `Run v${String(target.version)}`
        }
        aria-label="Run workflow"
        onSubmit={async (values, raw) => {
          setStartError(null);
          const selectedBindings = Object.fromEntries(
            bindings.map(([alias]) => [alias, raw[`binding_${alias}`]]),
          );
          const chat = chats.get(raw.reportTo);
          try {
            const key = JSON.stringify({
              workflowId,
              version,
              values,
              selectedBindings,
              reportTo: raw.reportTo,
              allowWrites: allowWrites.current,
            });
            if (request.current?.key !== key)
              request.current = {
                key,
                id: workflowRunRequestIds.request.generate(),
              };
            const base = {
              requestId: request.current.id,
              workflowId,
              bindings: selectedBindings,
              input: values.input,
            };
            const delivery =
              chat === undefined
                ? {}
                : {
                    delivery: {
                      agentId: chat.agentId,
                      sessionId: chat.sessionId,
                    },
                  };
            const result =
              target.kind === "version"
                ? await client.runWorkflow({
                    ...base,
                    ...delivery,
                    version: target.version,
                  })
                : await client.testDraft({
                    ...base,
                    ...delivery,
                    expectedRevision: target.revision,
                    allowWrites: allowWrites.current,
                  });
            // Answered: the next press is a new run. The id is kept only when
            // the answer was lost, so trying again cannot start a second one.
            request.current = null;
            if ("kind" in result && result.kind === "draft_conflict") {
              setStartError(
                new Error(
                  "The draft changed after this run. Open the editor, then test it again.",
                ),
              );
              return { kind: "refused" };
            }
            if (
              "kind" in result &&
              result.kind === "writes_need_confirmation"
            ) {
              allowWrites.current = true;
              return {
                kind: "refused",
                error: `This test really runs: ${result.steps.map((step) => `${step.appId} · ${humanTitle(step.method)}`).join(", ")}. Run it again to confirm.`,
              };
            }
            if (
              "kind" in result &&
              (result.kind === "started" || result.kind === "replay")
            ) {
              onRun(result.runId);
              return;
            }
            if ("error" in result) {
              setStartError(
                new Error(
                  workflowFailureMessage(
                    "The workflow could not start",
                    workflowRefusal(result.error, "workflow"),
                  ),
                ),
              );
              return { kind: "refused" };
            }
            if (result.kind === "invalid") {
              setStartError(
                new Error(
                  result.issues.map((issue) => issue.message).join("; "),
                ),
              );
              return { kind: "refused" };
            }
            setStartError(
              new Error(
                "This request id was already used for a different run. Start a new run instead.",
              ),
            );
            return { kind: "refused" };
          } catch (cause) {
            setStartError(
              new Error(
                workflowFailureMessage("The workflow could not start", cause),
              ),
            );
            return { kind: "refused" };
          }
        }}
      />
    </div>
  );
}

/** One select value per chat; Session ids are opaque, so both parts are kept. */
export const chatKey = (chat: { agentId: string; sessionId: string }) =>
  JSON.stringify([chat.agentId, chat.sessionId]);
