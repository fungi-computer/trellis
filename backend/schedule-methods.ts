import {
  webhookControlInputSchema,
  webhookControlReplySchema,
  triggerTargetSchema,
  scheduleArmReplySchema,
  schedulePauseInputSchema,
  schedulePauseReplySchema,
  scheduleResumeInputSchema,
  scheduleResumeReplySchema,
  triggerDisarmReplySchema,
  schedulesReplySchema,
  scheduleDisarmInputSchema,
  scheduleListInputSchema,
  eventDisarmInputSchema,
  triggerListInputSchema,
  eventArmReplySchema,
  eventTriggersReplySchema,
  type WorkflowTriggerTarget,
} from "@fungi.computer/workflows-wire";
import * as z from "zod";
import { defineAppMethod } from "@fungi.computer/agar/backend-definition";
import { createWorkflowLibrary } from "./library.js";
import { readWorkflowCatalog } from "./catalog.js";
import type { WorkflowMethodContext } from "./methods.js";

const granted = (context: WorkflowMethodContext) => {
  if (!context.env.WORKFLOWS) throw new Error("Workflow access is not granted");
  return context.env.WORKFLOWS;
};

/** Read only this App's immutable publication rows; no Git repair occurs in arming. */
function publication(
  context: WorkflowMethodContext,
  target: WorkflowTriggerTarget,
) {
  if (context.indexes === undefined) return null;
  return createWorkflowLibrary({
    index: context.indexes,
    author: { name: "Trellis", email: "trellis@app.local" },
    catalog: async (appIds) => {
      const catalog = await readWorkflowCatalog(context.env.WORKFLOWS, appIds);
      if (catalog === null) throw new Error("Workflow catalog unavailable");
      return catalog;
    },
  }).publishedRow(target.workflowId, { commit: target.commit });
}

const unavailablePublication = {
  kind: "refused" as const,
  reason: "Workflow publication is unavailable; re-arm after publishing",
};

export const scheduleMethods = {
  webhookControl: defineAppMethod({
    description:
      "Manage this installation's signed published Workflow webhooks as its owner or admin. New signing keys are revealed once.",
    effect: "write",
    label: "Manage a workflow webhook",
    requires: ["workflow.run", "workflow.arm"],
    input: z.union([
      webhookControlInputSchema.options[0].extend({
        target: triggerTargetSchema,
      }),
      ...webhookControlInputSchema.options.slice(1),
    ]),
    output: webhookControlReplySchema,
    handler: async (input, context: WorkflowMethodContext) => {
      let command;
      if (input.operation === "create") {
        const stored = publication(context, input.target);
        if (stored === null) return unavailablePublication;
        command = {
          ...input,
          target: { ...input.target, digest: stored.digest },
        };
      } else command = input;
      return webhookControlReplySchema.parse(
        await granted(context).webhookControl(command),
      );
    },
  }),
  arm: defineAppMethod({
    description:
      "Arm a published Workflow schedule as you on the pinned Computer. An optional delivery chat receives every run's ending.",
    effect: "write",
    label: "Start a workflow schedule",
    requires: ["workflow.run", "workflow.arm"],
    input: triggerTargetSchema,
    output: scheduleArmReplySchema,
    handler: async (input, context: WorkflowMethodContext) => {
      const workflows = granted(context);
      const stored = publication(context, input);
      if (stored === null) return unavailablePublication;
      return scheduleArmReplySchema.parse(
        await workflows.armSchedule({ ...input, digest: stored.digest }),
      );
    },
  }),
  pause: defineAppMethod({
    description: "Pause future occurrences of an armed Workflow schedule.",
    effect: "write",
    label: "Pause a workflow schedule",
    requires: ["workflow.run", "workflow.arm"],
    input: schedulePauseInputSchema,
    output: schedulePauseReplySchema,
    handler: async (input, context: WorkflowMethodContext) =>
      schedulePauseReplySchema.parse(
        await granted(context).pauseSchedule(input),
      ),
  }),
  resume: defineAppMethod({
    description: "Resume future occurrences of a paused Workflow schedule.",
    effect: "write",
    label: "Resume a workflow schedule",
    requires: ["workflow.run", "workflow.arm"],
    input: scheduleResumeInputSchema,
    output: scheduleResumeReplySchema,
    handler: async (input, context: WorkflowMethodContext) =>
      scheduleResumeReplySchema.parse(
        await granted(context).resumeSchedule(input),
      ),
  }),
  disarm: defineAppMethod({
    description: "Cancel an armed Workflow schedule.",
    effect: "write",
    label: "Stop a workflow schedule",
    requires: ["workflow.run", "workflow.arm"],
    input: scheduleDisarmInputSchema,
    output: triggerDisarmReplySchema,
    handler: async (input, context: WorkflowMethodContext) =>
      triggerDisarmReplySchema.parse(
        await granted(context).disarmSchedule(input),
      ),
  }),
  listTriggers: defineAppMethod({
    description:
      "Read one bounded page of this installation's schedules, next run times and paused reasons.",
    effect: "read",
    requires: ["workflow.run"],
    input: scheduleListInputSchema,
    output: schedulesReplySchema,
    handler: async (input, context: WorkflowMethodContext) =>
      schedulesReplySchema.parse(await granted(context).schedules(input)),
  }),
  armEventTrigger: defineAppMethod({
    description:
      "Arm a published Workflow App-event trigger as you on the pinned Computer. An optional delivery chat receives every run's ending.",
    effect: "write",
    label: "Start a workflow event trigger",
    requires: ["workflow.run", "workflow.arm"],
    input: triggerTargetSchema,
    output: eventArmReplySchema,
    handler: async (input, context: WorkflowMethodContext) => {
      const workflows = granted(context);
      const stored = publication(context, input);
      if (stored === null) return unavailablePublication;
      return eventArmReplySchema.parse(
        await workflows.armEventTrigger({ ...input, digest: stored.digest }),
      );
    },
  }),
  disarmEventTrigger: defineAppMethod({
    description: "Disarm this installation's App-event trigger.",
    effect: "write",
    label: "Stop a workflow event trigger",
    requires: ["workflow.run", "workflow.arm"],
    input: eventDisarmInputSchema,
    output: triggerDisarmReplySchema,
    handler: async (input, context: WorkflowMethodContext) =>
      triggerDisarmReplySchema.parse(
        await granted(context).disarmEventTrigger(input),
      ),
  }),
  eventTriggers: defineAppMethod({
    description:
      "List this installation's App-event triggers and paused reasons.",
    effect: "read",
    requires: ["workflow.run"],
    input: triggerListInputSchema,
    output: eventTriggersReplySchema,
    handler: async (_input, context: WorkflowMethodContext) =>
      eventTriggersReplySchema.parse(await granted(context).eventTriggers({})),
  }),
};
