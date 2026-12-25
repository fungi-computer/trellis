import type { WorkflowDefinition } from "@fungi.computer/braid";
import type {
  RunDelivery,
  WorkflowTriggerTarget,
} from "@fungi.computer/workflows-wire";
import { nextRuns, runWords } from "./schedule.js";
import type { TriggerControl, TriggerRow } from "./triggers.js";
import type { WebhookSender } from "./webhook-control.js";

export type Triggers = NonNullable<WorkflowDefinition["triggers"]>;
export type Trigger = Triggers[number];

/** What the one On switch shows for a workflow. */
export type SwitchState =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "off" }>
  | Readonly<{ kind: "on" }>
  | Readonly<{ kind: "partly"; notOn: readonly string[] }>;

export const triggerName = (trigger: Pick<Trigger, "id" | "title">) =>
  trigger.title ?? trigger.id;

const activeIds = (rows: readonly TriggerRow[]) =>
  new Set(
    rows
      .filter((row) => row.state === "active" && row.retired !== true)
      .map((row) => row.triggerId),
  );

/** One switch for every trigger: on when all are armed, partly on when some are. */
export function switchState(
  triggers: readonly Trigger[],
  rows: readonly TriggerRow[],
): SwitchState {
  if (triggers.length === 0) return { kind: "unavailable" };
  const active = activeIds(rows);
  const notOn = triggers.filter((trigger) => !active.has(trigger.id));
  if (notOn.length === 0) return { kind: "on" };
  if (notOn.length === triggers.length) return { kind: "off" };
  return { kind: "partly", notOn: notOn.map(triggerName) };
}

/** The switch's label: Off, On, or Partly on. */
export const switchLabel = (state: SwitchState) =>
  state.kind === "on" ? "On" : state.kind === "partly" ? "Partly on" : "Off";

/** A trigger that did not change, and why. */
export type SwitchFailure = Readonly<{
  triggerId: string;
  title: string;
  reason: string;
}>;

async function applyEach<Item extends Pick<Trigger, "id" | "title">>(
  triggers: readonly Item[],
  act: (
    trigger: Item,
  ) => Promise<{ kind: string; reason?: string } | undefined>,
  fallback: string,
): Promise<readonly SwitchFailure[]> {
  const failures: SwitchFailure[] = [];
  for (const trigger of triggers) {
    try {
      const result = await act(trigger);
      if (result?.kind === "refused")
        failures.push({
          triggerId: trigger.id,
          title: triggerName(trigger),
          reason: result.reason ?? fallback,
        });
    } catch (cause) {
      // The person gets plain words; the cause stays in the log.
      console.error(`Trigger ${trigger.id} could not be changed`, cause);
      failures.push({
        triggerId: trigger.id,
        title: triggerName(trigger),
        reason: fallback,
      });
    }
  }
  return failures;
}

/**
 * Arm every trigger that is not already on, one at a time. A refusal
 * or an error on one never stops the others: the caller reads the new state
 * and names what failed.
 */
export function switchOn(
  control: TriggerControl,
  triggers: readonly Trigger[],
  rows: readonly TriggerRow[],
  bindings: Parameters<TriggerControl["arm"]>[1],
  options: Readonly<{
    delivery?: RunDelivery | undefined;
    sender?: WebhookSender;
  }> = {},
) {
  const active = activeIds(rows);
  return applyEach(
    triggers.filter((trigger) => !active.has(trigger.id)),
    (trigger) =>
      control.arm(
        trigger.id,
        bindings,
        options.delivery,
        trigger.on === "webhook" ? options.sender : undefined,
      ),
    "It could not be turned on.",
  );
}

/** Active registrations that start another version than the published one. */
export const olderRows = (rows: readonly TriggerRow[], commit: string) =>
  rows.filter(
    (row) =>
      row.state === "active" &&
      (row.retired === true ||
        (row.commit !== undefined && row.commit !== commit)),
  );

/**
 * Move what still starts an older version to the published one, with the Apps
 * and chat it was switched on with. A trigger the new version dropped is
 * turned off. The old registration goes only once the new one stands.
 */
export async function moveToPublished(
  control: TriggerControl,
  triggers: readonly Trigger[],
  older: readonly TriggerRow[],
  apps: Readonly<{
    aliases: readonly string[];
    chosen: Partial<WorkflowTriggerTarget["bindings"]>;
  }>,
): Promise<readonly SwitchFailure[]> {
  const failures: SwitchFailure[] = [];
  for (const row of older) {
    const trigger = row.retired
      ? undefined
      : triggers.find((item) => item.id === row.triggerId);
    const bindings = Object.fromEntries(
      apps.aliases.map((alias) => [
        alias,
        row.bindings?.[alias] ?? apps.chosen[alias] ?? "",
      ]),
    );
    failures.push(
      ...(await applyEach(
        [trigger ?? { id: row.triggerId }],
        async () => {
          if (trigger) {
            const unchosen = apps.aliases.find((alias) => !bindings[alias]);
            if (unchosen !== undefined)
              return {
                kind: "refused",
                reason: `Choose which ${unchosen} to use on the Start step, then switch it on.`,
              };
            const armed = await control.arm(
              trigger.id,
              bindings,
              row.delivery,
              row.webhook?.verifier,
            );
            // The same person's registration is replaced in place.
            if (
              armed.kind === "refused" ||
              armed.registrationId === row.registrationId
            )
              return armed;
          }
          return control.disarm(row.triggerId, row.registrationId);
        },
        "It could not be moved to the new version.",
      )),
    );
  }
  return failures;
}

/** Disarm every registration that exists, active or paused. */
export async function switchOff(
  control: TriggerControl,
  triggers: readonly Trigger[],
  rows: readonly TriggerRow[],
) {
  const declared = rows.filter((row) => row.retired !== true);
  const present = new Set(declared.map((row) => row.triggerId));
  const off = await applyEach(
    triggers.filter((trigger) => present.has(trigger.id)),
    (trigger) => control.disarm(trigger.id),
    "It could not be turned off.",
  );
  const retired = await moveToPublished(
    control,
    triggers,
    rows.filter((row) => row.retired === true),
    { aliases: [], chosen: {} },
  );
  return [...off, ...retired];
}

/** Name what did not change: `"Weekly digest" did not turn on: reason`. */
export function failureWords(
  failures: readonly SwitchFailure[],
  verb: "on" | "off" | "move" = "on",
) {
  return failures
    .map(
      (failure) =>
        `"${failure.title}" did not ${verb === "move" ? "move to the new version" : `turn ${verb}`}: ${failure.reason}`,
    )
    .join(" ");
}

/** The next time any armed schedule fires, in its own zone. */
function nextRunWords(
  triggers: readonly Trigger[],
  rows: readonly TriggerRow[],
  now: number,
): string | undefined {
  const active = activeIds(rows);
  const soonest = triggers
    .flatMap((trigger) =>
      trigger.on === "schedule" && active.has(trigger.id)
        ? nextRuns(trigger.cron, 1, now).map((at) => ({
            at,
            zone: trigger.cron.timeZone,
          }))
        : [],
    )
    .sort((a, b) => a.at - b.at)
    .at(0);
  return soonest ? runWords(soonest.at, soonest.zone) : undefined;
}

/** The status in the window header: "On · next: Mon 9 Nov, 09:00". */
export function switchStatus(
  triggers: readonly Trigger[],
  rows: readonly TriggerRow[],
  now: number,
): string | undefined {
  const state = switchState(triggers, rows);
  if (state.kind === "unavailable") return undefined;
  const next = nextRunWords(triggers, rows, now);
  const label = switchLabel(state);
  return next === undefined || state.kind === "off"
    ? label
    : `${label} · next: ${next}`;
}
