import { eventLabel } from "./event-label.js";
import { nextRuns, runWords, scheduleSummary } from "./schedule.js";
import {
  failureWords,
  switchLabel,
  switchOff,
  switchOn,
  switchState,
  switchStatus,
  triggerName,
  type SwitchFailure,
  type Trigger,
} from "./workflow-switch.js";
import { sectionHeading } from "./section-heading.js";
import { TriggerSettings } from "./trigger-settings.js";
import {
  createWebhookControl,
  type WebhookSender,
  type WebhookState,
} from "./webhook-control.js";
import { WebhookDetails, WebhookSenderField } from "./webhook-details.js";
import { Fragment, useEffect, useRef, useState } from "react";
import { DataList, DataRow } from "@fungi.computer/caps/components/data-list";
import { Field, FieldSet } from "@fungi.computer/caps/components/field";
import { Select } from "@fungi.computer/caps/components/select";
import { Button } from "@fungi.computer/caps/components/button";
import { Switch } from "@fungi.computer/caps/components/switch";
import { Status } from "@fungi.computer/caps/components/status";
import { LoadingState } from "@fungi.computer/caps/blocks/loading-state";
import type { WorkflowClient } from "../workflow-client.js";
import type {
  RunDelivery,
  WorkflowTriggerTarget,
} from "@fungi.computer/workflows-wire";
import { chatKey } from "../runs/run-workflow.js";
import type { WorkflowDefinition } from "@fungi.computer/braid";
import { useChrome } from "@fungi.computer/agar/react";
import type { useDraft } from "../editor/use-draft.js";
import { useRunNotice } from "../runs/run-notice.js";
import type { useOlderTriggers } from "./use-older-triggers.js";

/** Presentation port for the selected Workflow's currently declared triggers. */
export type TriggerRow = {
  triggerId: string;
  state: "active" | "paused" | "cancelled" | "finished";
  lastError: string | null;
  webhook?: WebhookState;
  /** The host's own identity of this registration. */
  registrationId?: string;
  /** The published commit it starts, and what it was switched on with. */
  commit?: string | undefined;
  bindings?: WorkflowTriggerTarget["bindings"] | undefined;
  delivery?: RunDelivery | undefined;
  /** Still registered, though the published version no longer declares it. */
  retired?: true;
};

export type TriggerControl = {
  list(): Promise<readonly TriggerRow[]>;
  arm(
    triggerId: string,
    bindings: WorkflowTriggerTarget["bindings"],
    delivery?: RunDelivery,
    sender?: WebhookSender,
  ): Promise<
    | { kind: "armed"; registrationId?: string }
    | { kind: "refused"; reason: string }
  >;
  /** `registrationId` names one registration; else the declared trigger's own. */
  disarm(
    triggerId: string,
    registrationId?: string,
  ): Promise<
    { kind: "disarmed" | "not_found" } | { kind: "refused"; reason: string }
  >;
  /** Makes a webhook's new signing key; the next `list` shows it once. */
  rotate(
    triggerId: string,
  ): Promise<{ kind: "rotated" } | { kind: "refused"; reason: string }>;
};

/**
 * Registrations by Workflow and declaration. Each keeps the commit it was armed
 * with, so publishing does not move it; arming uses the selected commit.
 */
export function createTriggerControl(
  client: WorkflowClient,
  definition: WorkflowDefinition,
  publication: Omit<WorkflowTriggerTarget, "triggerId" | "bindings">,
): TriggerControl {
  type Registration = { on: "schedule" | "event" | "webhook"; id: string };
  let controls = new Map<string, Registration>();
  let registrations = new Map<string, Registration>();
  const webhooks = createWebhookControl(client);
  const declared = new Map(
    (definition.triggers ?? []).map((trigger) => [trigger.id, trigger.on]),
  );
  return {
    async list() {
      // A failed refresh must not leave previously read control IDs usable.
      controls.clear();
      registrations.clear();
      const [schedules, events, hooks] = await Promise.all([
        // One native maximum-sized page is a work budget, not a retention cap.
        client.listTriggers({ limit: 100 }),
        client.eventTriggers(),
        webhooks.list().catch((cause: unknown) => {
          // Only managers may read webhooks; others still see the rest.
          if ([...declared.values()].includes("webhook")) throw cause;
          console.error("Webhooks could not be read", cause);
          return [];
        }),
      ]);
      if ("error" in schedules) throw new Error(schedules.error);
      if ("error" in events) throw new Error(events.error);
      if (schedules.nextCursor !== null)
        throw new Error(
          "Schedule state is incomplete. This view cannot load another page; controls are unavailable.",
        );
      const next = new Map<string, Registration>();
      const known = new Map<string, Registration>();
      const rows: TriggerRow[] = [];
      const found = [
        ...schedules.schedules.map((row) => ({
          ...row,
          on: "schedule" as const,
          id: row.scheduleId,
        })),
        ...events.eventTriggers.map((row) => ({
          ...row,
          on: "event" as const,
          id: row.eventTriggerId,
        })),
        ...hooks.map(({ binding, webhook }) => ({
          ...binding,
          on: "webhook" as const,
          id: binding.bindingId,
          state: "active" as const,
          lastError:
            binding.lastDelivery?.status === "refused"
              ? binding.lastDelivery.reason
              : null,
          webhook,
        })),
      ].filter((row) => row.workflowId === publication.workflowId);
      for (const row of found) {
        const shown: TriggerRow = {
          triggerId: row.triggerId,
          state: row.state,
          lastError: row.lastError,
          registrationId: row.id,
          commit: row.commit,
          bindings: row.bindings,
          delivery: row.delivery,
        };
        if ("webhook" in row) shown.webhook = row.webhook;
        const registration = { on: row.on, id: row.id };
        if (declared.get(row.triggerId) === row.on) {
          if (next.has(row.triggerId))
            throw new Error(
              `Multiple registrations match trigger "${row.triggerId}"; controls are unavailable.`,
            );
          next.set(row.triggerId, registration);
          rows.push(shown);
        } else if (row.state === "active" || row.state === "paused")
          rows.push({ ...shown, retired: true });
        else continue;
        known.set(row.id, registration);
      }
      controls = next;
      registrations = known;
      return rows;
    },
    async arm(triggerId, bindings, delivery, sender = "standard-webhooks") {
      const on = declared.get(triggerId);
      if (on !== "schedule" && on !== "event" && on !== "webhook")
        throw new Error("Choose a published trigger.");
      const base = { ...publication, triggerId, bindings };
      const target = delivery === undefined ? base : { ...base, delivery };
      if (on === "webhook") return webhooks.arm(target, sender);
      const reply =
        on === "schedule"
          ? await client.arm(target)
          : await client.armEventTrigger(target);
      if ("error" in reply) throw new Error(reply.error);
      return reply.kind === "refused"
        ? { kind: "refused", reason: reply.reason }
        : {
            kind: "armed",
            registrationId:
              "scheduleId" in reply ? reply.scheduleId : reply.eventTriggerId,
          };
    },
    async disarm(triggerId, registrationId) {
      const control =
        registrationId === undefined
          ? controls.get(triggerId)
          : registrations.get(registrationId);
      if (!control)
        throw new Error(
          "Trigger state changed. Retry to read its current state.",
        );
      if (control.on === "webhook") return webhooks.revoke(control.id);
      const reply =
        control.on === "schedule"
          ? await client.disarm(control.id)
          : await client.disarmEventTrigger(control.id);
      if ("error" in reply) throw new Error(reply.error);
      return reply;
    },
    async rotate(triggerId) {
      const control = controls.get(triggerId);
      if (control?.on !== "webhook")
        throw new Error(
          "Trigger state changed. Retry to read its current state.",
        );
      return webhooks.rotate(control.id);
    },
  };
}

/** A key is read once; keep the one on screen until the next one or a reload. */
function keepSecret(row: TriggerRow, previous: readonly TriggerRow[]) {
  const shown = previous.find(
    (item) => item.registrationId === row.registrationId,
  )?.webhook?.secret;
  return row.webhook && !row.webhook.secret && shown !== undefined
    ? { ...row, webhook: { ...row.webhook, secret: shown } }
    : row;
}

/** The one On switch for a workflow, what starts it, and the draft's triggers to change. */
export function Triggers({
  client,
  workflowId,
  control,
  draftState,
  older,
}: {
  client: WorkflowClient;
  workflowId: string | null;
  control?: TriggerControl;
  /** The editor's shared draft state; trigger edits autosave with canvas edits. */
  draftState?: ReturnType<typeof useDraft>;
  /** What is switched on but still starts an older version. */
  older?: ReturnType<typeof useOlderTriggers>;
}) {
  const notify = useRunNotice();
  const publication = draftState?.versions.at(0)?.version;
  const [loadedControl, setLoadedControl] = useState<TriggerControl | null>(
    null,
  );
  const triggerControl = control ?? loadedControl;
  const [definition, setDefinition] = useState<WorkflowDefinition | null>(null);
  const [unpublished, setUnpublished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [armed, setArmed] = useState<
    Awaited<ReturnType<TriggerControl["list"]>>
  >([]);
  const [failures, setFailures] = useState<readonly SwitchFailure[]>([]);
  const [failedVerb, setFailedVerb] = useState<"on" | "off">("on");
  const [apps, setApps] = useState<
    Awaited<ReturnType<WorkflowClient["catalog"]>>["apps"]
  >([]);
  const [appBindings, setAppBindings] = useState<Record<string, string>>({});
  const [chats, setChats] = useState<
    Awaited<ReturnType<WorkflowClient["listChats"]>>
  >([]);
  const [chatsUnavailable, setChatsUnavailable] = useState(false);
  const [reportTo, setReportTo] = useState("");
  const [sender, setSender] = useState<WebhookSender>("standard-webhooks");
  const [pending, setPending] = useState(false);
  const [ahead, setAhead] = useState(false);
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    generation.current++;
    setDefinition(null);
    setLoadedControl(null);
    setError(null);
    setFailures([]);
    setUnpublished(false);
    setArmed([]);
    setPending(false);
    setApps([]);
    setAppBindings({});
    setChats([]);
    setChatsUnavailable(false);
    setReportTo("");
    setNow(Date.now());
    if (workflowId)
      void client
        .listVersions(workflowId)
        .then(async (versions) => {
          const latest = [...versions]
            .sort((a, b) => b.version - a.version)
            .at(0);
          if (!latest) {
            if (active) setUnpublished(true);
            return;
          }
          const doc = await client.loadWorkflow(workflowId, {
            commit: latest.commit,
          });
          if (!doc) throw new Error("Published workflow missing");
          const nextControl =
            control ??
            createTriggerControl(client, doc.definition, {
              workflowId,
              commit: latest.commit,
            });
          const [catalog, rows, available] = await Promise.all([
            Object.keys(doc.definition.apps).length
              ? client.catalog()
              : Promise.resolve({ apps: [] }),
            // Read even without triggers: an older version may still be on.
            nextControl.list(),
            client.chatChoices(),
          ]);
          const defaults = Object.fromEntries(
            Object.entries(doc.definition.apps).map(([alias, spec]) => {
              const matches = catalog.apps.filter(
                (app) => app.appId === spec.appId,
              );
              return [
                alias,
                matches.length === 1 ? matches[0].installationId : "",
              ];
            }),
          );
          if (active) {
            setDefinition(doc.definition);
            setLoadedControl(nextControl);
            setArmed(rows);
            setApps(catalog.apps);
            setAppBindings(defaults);
            setChats(available.kind === "ready" ? available.chats : []);
            setChatsUnavailable(available.kind === "unavailable");
          }
        })
        .catch((cause: unknown) => {
          if (active)
            setError(
              cause instanceof Error
                ? cause.message
                : "Triggers could not be loaded.",
            );
        });
    return () => {
      active = false;
      generation.current++;
    };
  }, [client, workflowId, control, attempt, publication, older?.moved]);
  const triggers = definition?.triggers ?? [];
  const state = switchState(triggers, armed);
  // An older version keeps its own times; the published ones would mislead.
  const stale = older?.older != null;
  const status = !definition
    ? undefined
    : stale
      ? switchLabel(state)
      : switchStatus(triggers, armed, now);
  useChrome(
    "triggers",
    status === undefined
      ? null
      : {
          status: [
            {
              id: "switch",
              label: status,
              tone: state.kind === "on" ? "success" : "neutral",
            },
          ],
        },
  );
  useEffect(() => {
    if (chatsUnavailable)
      return notify(
        "Chats could not be loaded, so triggers switched on now will not report to a chat.",
      );
    return undefined;
  }, [chatsUnavailable, notify]);
  useEffect(() => {
    if (error)
      return notify(error, () => {
        setAttempt((value) => value + 1);
      });
    return undefined;
  }, [error, notify]);
  useEffect(() => {
    if (failures.length) return notify(failureWords(failures, failedVerb));
    return undefined;
  }, [failures, failedVerb, notify]);
  useEffect(() => {
    const errors = armed.flatMap((row) =>
      row.lastError ? [row.lastError] : [],
    );
    if (errors.length) return notify(errors.join(" "));
    return undefined;
  }, [armed, notify]);
  /** Turn every trigger on or off, then read the real state back. */
  async function setOn(on: boolean) {
    if (!triggerControl || !definition || pending) return;
    const current = generation.current;
    const chat = chats.find((item) => chatKey(item) === reportTo);
    const delivery =
      chat === undefined
        ? undefined
        : { agentId: chat.agentId, sessionId: chat.sessionId };
    setPending(true);
    setError(null);
    setFailures([]);
    try {
      const missed = on
        ? await switchOn(triggerControl, triggers, armed, appBindings, {
            delivery,
            sender,
          })
        : await switchOff(triggerControl, triggers, armed);
      const rows = await triggerControl.list();
      if (current !== generation.current) return;
      setArmed(rows);
      setFailures(missed);
      setFailedVerb(on ? "on" : "off");
      setNow(Date.now());
      older?.refresh();
    } catch {
      if (current === generation.current)
        setError(
          "Trigger could not be updated. Retry to read its current state.",
        );
    } finally {
      if (current === generation.current) setPending(false);
    }
  }
  /** Change one webhook, or only read its deliveries; a shown key stays shown. */
  async function changeWebhook(
    act?: (
      control: TriggerControl,
    ) => Promise<{ kind: string; reason?: string }>,
  ) {
    if (!triggerControl || pending) return;
    const current = generation.current;
    setPending(true);
    try {
      const result = await act?.(triggerControl);
      const rows = await triggerControl.list();
      if (current !== generation.current) return;
      setArmed((previous) => rows.map((row) => keepSecret(row, previous)));
      if (result?.kind === "refused")
        notify(result.reason ?? "The webhook could not be changed.");
    } catch (cause) {
      console.error("The webhook could not be read or changed", cause);
      if (current === generation.current)
        notify("Trellis could not reach the webhook service. Try again.");
    } finally {
      if (current === generation.current) setPending(false);
    }
  }
  const bindingsByAlias = new Map(Object.entries(appBindings));
  const missingBinding = definition
    ? Object.keys(definition.apps).some((alias) => !bindingsByAlias.get(alias))
    : false;
  const appName = (trigger: Trigger & { on: "event" }) =>
    apps.find(
      (app) =>
        app.appId ===
        new Map(Object.entries(definition?.apps ?? {})).get(trigger.app)?.appId,
    )?.displayName ?? trigger.app;
  // Only schedules that are on will fire; with none on, show what would run.
  const onIds = new Set(
    armed.filter((row) => row.state === "active").map((row) => row.triggerId),
  );
  const anyOn = triggers.some(
    (trigger) => trigger.on === "schedule" && onIds.has(trigger.id),
  );
  const upcoming = triggers
    .flatMap((trigger) =>
      !stale && trigger.on === "schedule" && (!anyOn || onIds.has(trigger.id))
        ? nextRuns(trigger.cron, 3, now).map((at) => ({ at, trigger }))
        : [],
    )
    .sort((a, b) => a.at - b.at)
    .slice(0, 3);
  const settings = draftState ? (
    <TriggerSettings
      state={draftState}
      published={definition ? triggers : null}
      onAhead={setAhead}
    />
  ) : null;
  const switchDisabled =
    !triggerControl ||
    missingBinding ||
    error !== null ||
    pending ||
    ahead ||
    state.kind === "unavailable";
  return (
    <section
      aria-label="Start triggers"
      className="wf-start-triggers flex flex-col gap-sm"
    >
      {!workflowId ? (
        <p>Choose a workflow to see its triggers.</p>
      ) : unpublished ? (
        <>
          <p>Manual · Run this workflow by hand.</p>
          <p role="status" className="text-sm text-(--stipe-fg-muted)">
            Publish this draft to run manually or switch on what starts it by
            itself.
          </p>
          {settings}
        </>
      ) : !definition ? (
        !error && <LoadingState message="Loading published triggers…" />
      ) : (
        <>
          <section data-workflow-switch>
            <div className="flex items-start gap-md">
              <span className="wf-switch" data-mixed={state.kind === "partly"}>
                <Switch
                  aria-label="Workflow on"
                  aria-busy={pending}
                  aria-checked={state.kind === "partly" ? "mixed" : undefined}
                  checked={state.kind === "on" || state.kind === "partly"}
                  disabled={switchDisabled}
                  onCheckedChange={(checked) => {
                    // A partly-on workflow retries what is off, never turns the rest off.
                    void setOn(state.kind === "partly" ? true : checked);
                  }}
                />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-2xs">
                <h2 className="flex flex-wrap items-center gap-xs">
                  <span>{switchLabel(state)}</span>
                  {state.kind === "partly" ? (
                    <Status label="Some triggers off" tone="warning" />
                  ) : null}
                </h2>
                <p className="text-sm text-(--stipe-fg-muted)">
                  {state.kind === "on"
                    ? older?.older
                      ? `Every trigger below is on, but still starts ${older.older.running}.`
                      : "Every trigger below starts this workflow by itself."
                    : state.kind === "partly"
                      ? `${state.notOn.join(", ")} ${state.notOn.length === 1 ? "is" : "are"} off. Check the trigger below, choose an available App installation, then switch on again.`
                      : state.kind === "unavailable"
                        ? "Add a schedule, an App event or a webhook below to switch this workflow on."
                        : "Nothing starts this workflow by itself. You can still run it by hand."}
                </p>
                {older?.older ? (
                  <div
                    role="status"
                    className="flex flex-col items-start gap-xs"
                  >
                    <p className="text-sm">
                      {older.older.latest} is published, but{" "}
                      {older.older.running} still starts by itself.
                    </p>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={older.moving || ahead}
                      onClick={() => {
                        void older.move();
                      }}
                      loading={older.moving}
                      loadingLabel="Switching…"
                    >
                      {`Switch to ${older.older.latest}`}
                    </Button>
                  </div>
                ) : null}
                {ahead ? (
                  <p role="status" className="text-sm text-(--stipe-fg-muted)">
                    Publish your trigger changes first; the switch uses the
                    published version.
                  </p>
                ) : null}
              </div>
            </div>
          </section>
          {Object.keys(definition.apps).length ? (
            <FieldSet
              className={sectionHeading}
              legend="Apps for arming"
              description="Choose the installations this published workflow will use."
            >
              {Object.entries(definition.apps).map(([alias, spec]) => {
                const matches = apps.filter((app) => app.appId === spec.appId);
                const name = matches.at(0)?.displayName ?? spec.appId;
                const label =
                  Object.values(definition.apps).filter(
                    (app) => app.appId === spec.appId,
                  ).length > 1
                    ? `${name} (${alias})`
                    : name;
                return (
                  <Field
                    key={alias}
                    label={label}
                    description={
                      matches.length
                        ? undefined
                        : "No available installation of this App."
                    }
                  >
                    <Select
                      className="select-sm"
                      required
                      value={bindingsByAlias.get(alias) ?? ""}
                      disabled={pending}
                      onChange={(event) => {
                        const installationId = event.currentTarget.value;
                        setAppBindings((current) => ({
                          ...current,
                          [alias]: installationId,
                        }));
                      }}
                    >
                      <option value="" disabled>
                        Choose an installation
                      </option>
                      {matches.map((app) => (
                        <option
                          key={app.installationId}
                          value={app.installationId}
                        >
                          {matches.length > 1
                            ? `${app.displayName} · ${app.installationId}`
                            : app.displayName}
                        </option>
                      ))}
                    </Select>
                  </Field>
                );
              })}
            </FieldSet>
          ) : null}
          {chats.length ? (
            <Field
              label="Report to chat"
              description="Post each triggered run's result to a chat when it ends. Applies when you switch it on."
            >
              <Select
                className="select-sm"
                value={reportTo}
                disabled={pending}
                onChange={(event) => {
                  setReportTo(event.currentTarget.value);
                }}
              >
                <option value="">Don't report</option>
                {chats.map((chat) => (
                  <option key={chatKey(chat)} value={chatKey(chat)}>
                    {chat.title || "Untitled chat"}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {triggers.some(
            (trigger) => trigger.on === "webhook" && !onIds.has(trigger.id),
          ) ? (
            <WebhookSenderField
              value={sender}
              disabled={pending}
              onChange={setSender}
            />
          ) : null}
          <FieldSet className={sectionHeading} legend="Starts when">
            <div>
              <DataList className="@container">
                <DataRow className="wf-trigger-row">
                  <strong>Manual</strong>
                  <Status label="Always available" tone="neutral" />
                </DataRow>
                {triggers.map((trigger) => {
                  const row = armed.find(
                    (item) => item.triggerId === trigger.id,
                  );
                  const summary =
                    trigger.on === "schedule"
                      ? `Schedule · ${scheduleSummary(trigger.cron)}`
                      : trigger.on === "event"
                        ? `App event · ${appName(trigger)} · ${eventLabel(trigger.event)}`
                        : "Webhook · signed requests from outside";
                  return (
                    <Fragment key={trigger.id}>
                      <DataRow
                        data-trigger-id={trigger.id}
                        className="wf-trigger-row"
                      >
                        <span className="wf-trigger-copy">
                          <strong>{triggerName(trigger)}</strong>
                          <span className="wf-muted" title={summary}>
                            {summary}
                          </span>
                        </span>
                        <Status
                          label={
                            row?.state === "paused"
                              ? "Paused"
                              : row?.state === "active"
                                ? "On"
                                : "Off"
                          }
                          tone={
                            row?.state === "paused"
                              ? "error"
                              : row?.state === "active"
                                ? "success"
                                : "neutral"
                          }
                        />
                      </DataRow>
                      {row?.webhook ? (
                        <WebhookDetails
                          name={triggerName(trigger)}
                          webhook={row.webhook}
                          disabled={pending}
                          onNewKey={() => {
                            void changeWebhook((control) =>
                              control.rotate(trigger.id),
                            );
                          }}
                          onRefresh={() => {
                            void changeWebhook();
                          }}
                        />
                      ) : null}
                    </Fragment>
                  );
                })}
              </DataList>
            </div>
          </FieldSet>
          {upcoming.length ? (
            <FieldSet
              className={sectionHeading}
              legend={anyOn ? "Next 3 runs" : "Would run once it is on"}
            >
              <ol
                aria-label={anyOn ? "Next 3 runs" : "Would run once it is on"}
                className="text-sm"
              >
                {upcoming.map(({ at, trigger }) => (
                  <li key={`${trigger.id}-${String(at)}`}>
                    {runWords(at, trigger.cron.timeZone)} ·{" "}
                    {triggerName(trigger)}
                  </li>
                ))}
              </ol>
            </FieldSet>
          ) : null}
          {settings}
        </>
      )}
    </section>
  );
}
