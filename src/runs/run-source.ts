import type { WorkflowRunListItem } from "@fungi.computer/workflows-wire";

const sourceLabel = {
  manual: "Manual",
  schedule: "Schedule",
  event: "Event",
  agent: "Agent",
  key: "Key",
  test: "Test",
} satisfies Record<WorkflowRunListItem["source"], string>;
/**
 * The trigger's own label, or the source's generic name while it loads.
 * An owner now sees every run in the installation, so a manual run's
 * "Started by" must name who actually ran it: "You" for the viewer's own
 * run, the other member's id otherwise. `viewerId` is null until the
 * viewer's own identity loads, so nothing is misreported as "You" early.
 */
export function startedByLabel(
  item: WorkflowRunListItem,
  definition:
    | { triggers?: readonly { id: string; on: string; event?: string }[] }
    | undefined,
  viewerId: string | null,
): string {
  if (item.source === "manual" || item.source === "test") {
    if (item.initiatedBy.kind !== "member") return "Unknown";
    return item.initiatedBy.memberId === viewerId ? "You" : "Another member";
  }
  if (item.source === "agent") return "An Agent";
  if (item.source === "key") return "An API key";
  const triggerId = "triggerId" in item ? item.triggerId : undefined;
  const trigger = definition?.triggers?.find((t) => t.id === triggerId);
  if (!trigger) return sourceLabel[item.source];
  if (trigger.on === "schedule") return "schedule";
  if (trigger.on === "event" && trigger.event !== undefined)
    return trigger.event;
  return trigger.on;
}
