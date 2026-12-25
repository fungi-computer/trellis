import * as S from "effect/Schema";
import * as z from "zod";
import {
  agentScheduleListInputSchema,
  agentScheduleTargetSchema,
  agentSchedulePageSchema,
  agentScheduleControlReceiptSchema,
} from "@fungi.computer/shiitake-extensions/schedules";

/** App-method arguments retain the native owner's page and identity grammar. */
export const listAgentSchedulesInputSchema =
  agentScheduleListInputSchema.extend({
    agentId: agentScheduleTargetSchema.options[0].shape.agentId,
  });
export { agentScheduleTargetSchema };

const sessionId = z.string().min(1).max(256);
const scheduleId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._:-]+$/u);
const prompt = z.string().min(1).max(262_144);
const count = z.number().int().min(0);
const cron = z.union([
  z.looseObject({
    expression: z.string().min(1).max(256),
    timeZone: z.string().min(1).max(128),
  }),
  z.null(),
]);
const nullableText = z.union([z.string(), z.null()]);
const nullableTime = z.union([z.number().int(), z.null()]);
const scheduleState = z.enum(["active", "paused", "cancelled", "finished"]);
const loopState = z.enum([
  "active",
  "paused",
  "finished",
  "failed",
  "cancelled",
]);

/**
 * The published replies, written in Zod. Converting the owner's schemas at run
 * time (`z.fromJSONSchema`) puts every Zod schema kind, about 27 KiB, into the
 * backend. A test holds these equal to the owner's schemas.
 */
export const agentSchedulesReplySchema: z.ZodType = z.looseObject({
  items: z
    .array(
      z.union([
        z.looseObject({
          agentId: z.string(),
          kind: z.literal("almanac"),
          schedule: z.looseObject({
            id: scheduleId,
            sessionId,
            prompt,
            cron,
            nextDueAt: count,
            state: scheduleState,
            lastCommandId: nullableText,
            lastError: nullableText,
            attempt: count,
          }),
        }),
        z.looseObject({
          agentId: z.string(),
          kind: z.literal("loop"),
          schedule: z.looseObject({
            loopId: z.string(),
            origin: z.enum(["human", "model"]),
            expiresAt: nullableTime,
            prompt,
            mode: z.enum(["self_paced", "fixed_interval"]),
            cron,
            state: loopState,
            commandId: z.string(),
            reason: nullableText,
            nextDueAt: nullableTime,
            lastError: nullableText,
            consecutiveFailures: count,
            sessionId,
          }),
        }),
      ]),
    )
    .max(64),
  next: z.union([
    z.looseObject({
      agentId: z.string(),
      kind: z.enum(["almanac", "loop"]),
      after: z.string().optional(),
    }),
    z.null(),
  ]),
});
export const agentScheduleControlReplySchema: z.ZodType = z.union([
  z.looseObject({
    agentId: z.string(),
    kind: z.literal("almanac"),
    scheduleId,
    state: scheduleState,
  }),
  z.looseObject({
    agentId: z.string(),
    kind: z.literal("loop"),
    sessionId,
    loopId: z.string(),
    state: loopState,
  }),
]);
export const decodeAgentSchedulePage = S.decodeUnknownSync(
  agentSchedulePageSchema,
  { onExcessProperty: "error" },
);
export const decodeAgentScheduleControl = S.decodeUnknownSync(
  agentScheduleControlReceiptSchema,
  { onExcessProperty: "error" },
);
