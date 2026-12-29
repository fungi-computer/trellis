import * as z from "zod";
import * as S from "effect/Schema";
import { appMethods } from "@fungi.computer/agar/backend";
import type { CapabilityDirectory } from "@fungi.computer/agar";
import {
  agentList,
  type AppAgentListHandle,
} from "@fungi.computer/agar/agents";
import {
  listAgentSchedulesInputSchema,
  agentScheduleTargetSchema,
  agentSchedulesReplySchema,
  agentScheduleControlReplySchema,
  decodeAgentSchedulePage,
  decodeAgentScheduleControl,
} from "../shared/agent-schedules.js";
import type { AgentScheduleTarget } from "@fungi.computer/shiitake-extensions/schedules";
import {
  catalogSchema,
  workflowDefinitionSchema,
  workflowIdSchema,
  type reviewAnswerSchema,
} from "@fungi.computer/braid";
import { catalogReplySchema } from "../backend/catalog.js";
import * as contract from "@fungi.computer/workflows-wire";
import * as triggers from "@fungi.computer/workflows-wire";
import {
  cancelReplySchema,
  runListItemSchema,
  viewerReplySchema,
} from "@fungi.computer/workflows-wire";
import {
  askInputSchema,
  askReplySchema,
  type AskInput,
} from "../shared/ask-agent.js";
import type { createWorkflowShare } from "../backend/share.js";
import type { Draft } from "./editor/draft-store.js";
import {
  LoadFailure,
  workflowRefusal,
  type LoadCause,
} from "./editor/load-cause.js";
import { runStatusSchema } from "./runs/run-state.js";

/** Access never granted, or granted and since changed: both are missing access. */
const deniedRefusal = S.Struct({
  code: S.Literals(["CAPABILITY_DENIED", "CAPABILITY_REVOKED"]),
});
const isDeniedRefusal = S.is(deniedRefusal);
/** A method the App itself refused; its message is the App's own sentence. */
const methodRefusal = S.Struct({
  code: S.Literal("METHOD_REFUSED"),
  message: S.String,
});
const isMethodRefusal = S.is(methodRefusal);

const oversize = S.Struct({
  reason: S.Literal("request_too_large"),
  size: S.optional(S.Struct({ limit: S.optional(S.Finite) })),
});
const isOversize = S.is(oversize);

/**
 * Run a call whose failure the editor explains to the person: a refused or
 * unreachable transport and a reply that does not decode become typed causes.
 */
async function reading<T>(
  subject: "catalog" | "workflow",
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    if (cause instanceof LoadFailure) throw cause;
    // A refusal keeps its code across a Durable Object RPC as a plain Error,
    // so it is read by its code, never its class or words.
    let load: LoadCause = { kind: "transport" };
    if (cause instanceof z.ZodError) load = { kind: "decode", subject };
    else if (isDeniedRefusal(cause)) load = { kind: "denied" };
    else if (isMethodRefusal(cause))
      load = { kind: "refused", words: cause.message };
    throw new LoadFailure(load, { cause });
  }
}
function decodeCatalog(input: unknown) {
  try {
    return S.decodeUnknownSync(catalogSchema)(input, {
      onExcessProperty: "error",
    });
  } catch (cause) {
    throw new LoadFailure({ kind: "decode", subject: "catalog" }, { cause });
  }
}
export type WorkflowTransport = z.output<typeof appMethods.schema>;
export function openWorkflows(capabilities: CapabilityDirectory) {
  // Approving permissions replaces every capability handle, so each call reads
  // the current one rather than keeping the handle this client started with.
  return workflowClient(
    {
      call: (method, input) =>
        capabilities.require(appMethods).call(method, input),
    },
    {
      list: () => capabilities.require(agentList).list(),
    },
  );
}
/** The App method schemas decode the wire; the graph owner decodes definitions. */
export function workflowClient(
  transport: WorkflowTransport,
  agents?: AppAgentListHandle,
) {
  async function call<T>(
    method: string,
    input: S.Json,
    schema: z.ZodType<T>,
  ): Promise<T> {
    const body = JSON.stringify(input);
    let reply: unknown;
    try {
      reply = await transport.call(method, body);
    } catch (cause) {
      if (!isOversize(cause)) throw cause;
      // The body is ours, so its size is known even when the host states none.
      const limit = cause.size?.limit;
      throw new LoadFailure(
        {
          kind: "too-large",
          bytes: new TextEncoder().encode(body).byteLength,
          ...(limit !== undefined && { limit }),
        },
        { cause },
      );
    }
    return schema.parse(reply);
  }
  async function rebuild(
    target?: z.output<typeof contract.rebuildCopiesInput>["target"],
  ) {
    let cursor: string | null = null;
    for (let page = 0; page < 1024; page++) {
      let input: S.Json = { cursor };
      if (target !== undefined) input = { cursor, target };
      const reply: z.output<typeof contract.rebuildCopiesReply> = await call(
        "rebuildCopies",
        input,
        contract.rebuildCopiesReply,
      );
      if (reply.done) return;
      cursor = reply.cursor;
    }
    throw new LoadFailure({ kind: "rebuilding" });
  }
  async function listing() {
    const page = await call(
      "listWorkflows",
      { limit: 100 },
      contract.libraryListing,
    );
    return "kind" in page ? page : page.items;
  }
  async function listChats() {
    const reply = await call("listChats", {}, triggers.chatsReplySchema);
    return "chats" in reply ? reply.chats : [];
  }
  async function loadWorkflowRaw(
    workflowId: string,
    at: "draft" | "before-agent" | { commit: string } = "draft",
  ) {
    let doc = await call(
      "loadWorkflow",
      { workflowId, at },
      z.union([contract.documentRead, z.object({ error: z.string() })]),
    );
    if (doc && "error" in doc) throw workflowRefusal(doc.error, "workflow");
    if (doc && "kind" in doc) {
      if (at === "draft" || at === "before-agent")
        throw new LoadFailure({ kind: "rebuilding" });
      await rebuild({ workflowId, at });
      doc = await call(
        "loadWorkflow",
        { workflowId, at },
        z.union([contract.documentRead, z.object({ error: z.string() })]),
      );
      if (doc && "error" in doc) throw workflowRefusal(doc.error, "workflow");
    }
    if (doc && "kind" in doc) throw new LoadFailure({ kind: "rebuilding" });
    if (!doc) return null;
    const saved =
      at === "draft" || at === "before-agent"
        ? contract.draftDocument.parse(doc)
        : contract.document.parse(doc);
    try {
      return {
        ...saved,
        definition: S.decodeUnknownSync(workflowDefinitionSchema)(
          saved.definition,
        ),
      };
    } catch (cause) {
      throw new LoadFailure({ kind: "decode", subject: "workflow" }, { cause });
    }
  }
  async function catalogRaw(appIds: readonly string[] = []) {
    const index = await call("catalog", {}, catalogReplySchema);
    if (!("apps" in index))
      throw new LoadFailure({
        kind: "hub-index",
        code: "error" in index ? index.error : "unavailable",
      });
    const needed = new Set(appIds);
    const matches = index.apps.filter((app) => needed.has(app.appId));
    const details = await Promise.all(
      matches.map((match) =>
        call(
          "catalog",
          { installationId: match.installationId },
          catalogReplySchema,
        ),
      ),
    );
    return {
      apps: index.apps,
      catalog: decodeCatalog(
        Object.fromEntries(
          details.flatMap((detail) =>
            "app" in detail
              ? [
                  [
                    detail.app.appId,
                    detail.app.events === undefined
                      ? { methods: detail.app.methods }
                      : {
                          methods: detail.app.methods,
                          events: detail.app.events,
                        },
                  ] as const,
                ]
              : [],
          ),
        ),
      ),
    };
  }
  return {
    async listScheduleAgents() {
      if (agents === undefined)
        throw new Error("The Agent directory is unavailable or not granted.");
      return agents.list();
    },
    /** Send a build request, or a stop, into one of the person's chats. */
    askAgent: async (input: AskInput) =>
      call("askAgent", askInputSchema.parse(input), askReplySchema),
    listAgentSchedules: async (agentId: string) =>
      decodeAgentSchedulePage(
        await call(
          "listAgentSchedules",
          listAgentSchedulesInputSchema.parse({ agentId }),
          agentSchedulesReplySchema,
        ),
      ),
    pauseAgentSchedule: async (target: AgentScheduleTarget) =>
      decodeAgentScheduleControl(
        await call(
          "pauseAgentSchedule",
          agentScheduleTargetSchema.parse(target),
          agentScheduleControlReplySchema,
        ),
      ),
    resumeAgentSchedule: async (target: AgentScheduleTarget) =>
      decodeAgentScheduleControl(
        await call(
          "resumeAgentSchedule",
          agentScheduleTargetSchema.parse(target),
          agentScheduleControlReplySchema,
        ),
      ),
    deleteAgentSchedule: async (target: AgentScheduleTarget) =>
      decodeAgentScheduleControl(
        await call(
          "deleteAgentSchedule",
          agentScheduleTargetSchema.parse(target),
          agentScheduleControlReplySchema,
        ),
      ),
    /**
     * The palette index (every installation, no port schemas) plus a
     * `Catalog` with full ports for only the named `appIds` -- one extra
     * round trip per named App, never the whole installed set.
     */
    catalog: (appIds: readonly string[] = []) =>
      reading("catalog", () => catalogRaw(appIds)),
    /** Decode without retaining a malformed one-time secret in a thrown parse error. */
    async webhookControl(input: S.Json) {
      const raw = await transport.call("webhookControl", JSON.stringify(input));
      const parsed = triggers.webhookControlReplySchema.safeParse(raw);
      if (!parsed.success)
        throw new Error("Webhook control returned an invalid reply.");
      return parsed.data;
    },
    arm: (target: triggers.WorkflowTriggerTarget) =>
      call(
        "arm",
        triggers.triggerTargetSchema.parse(target),
        triggers.scheduleArmReplySchema,
      ),
    pause: (scheduleId: string) =>
      call(
        "pause",
        triggers.schedulePauseInputSchema.parse({ scheduleId }),
        triggers.schedulePauseReplySchema,
      ),
    resume: (scheduleId: string) =>
      call(
        "resume",
        triggers.scheduleResumeInputSchema.parse({ scheduleId }),
        triggers.scheduleResumeReplySchema,
      ),
    disarm: (scheduleId: string) =>
      call(
        "disarm",
        triggers.scheduleDisarmInputSchema.parse({ scheduleId }),
        triggers.triggerDisarmReplySchema,
      ),
    listTriggers: (input: triggers.ScheduleListInput = {}) =>
      call(
        "listTriggers",
        triggers.scheduleListInputSchema.parse(input),
        triggers.schedulesReplySchema,
      ),
    armEventTrigger: (target: triggers.WorkflowTriggerTarget) =>
      call(
        "armEventTrigger",
        triggers.triggerTargetSchema.parse(target),
        triggers.eventArmReplySchema,
      ),
    disarmEventTrigger: (eventTriggerId: string) =>
      call(
        "disarmEventTrigger",
        triggers.eventDisarmInputSchema.parse({ eventTriggerId }),
        triggers.triggerDisarmReplySchema,
      ),
    eventTriggers: () =>
      call(
        "eventTriggers",
        triggers.triggerListInputSchema.parse({}),
        triggers.eventTriggersReplySchema,
      ),
    listWorkflows: listing,
    async rebuildCopies() {
      await rebuild();
      const listed = await listing();
      if (!Array.isArray(listed)) throw new LoadFailure({ kind: "rebuilding" });
      return listed;
    },
    async createDraft(name: string, draft: Draft) {
      const listed = await listing();
      const existing = new Set(
        Array.isArray(listed) ? listed.map((item) => item.workflowId) : [],
      );
      // Workflow repository names are human-readable slugs, not opaque request IDs.
      for (let n = 1; n <= 100; n++) {
        const candidate = workflowIdSchema.parse(`${name}-${String(n)}`);
        if (existing.has(candidate)) continue;
        const result = await call(
          "saveDraft",
          { workflowId: candidate, draft, expectedRevision: 0 },
          contract.saveReply,
        );
        if (result.kind === "saved") return candidate;
        if (result.kind === "invalid")
          throw new Error(
            result.issues.map((issue) => issue.message).join("; "),
          );
      }
      throw new Error("No workflow name is available.");
    },
    loadWorkflow: (
      workflowId: string,
      at: "draft" | "before-agent" | { commit: string } = "draft",
    ) => reading("workflow", () => loadWorkflowRaw(workflowId, at)),
    saveDraft: (workflowId: string, draft: Draft, expectedRevision: number) =>
      reading("workflow", () =>
        call(
          "saveDraft",
          { workflowId, draft, expectedRevision },
          contract.saveReply,
        ),
      ),
    exportWorkflow: (
      input: Parameters<
        ReturnType<typeof createWorkflowShare>["exportWorkflow"]
      >[0],
    ) => call("exportWorkflow", input, contract.shareExportReply),
    importWorkflow: (
      input: Parameters<
        ReturnType<typeof createWorkflowShare>["importWorkflow"]
      >[0],
    ) => call("importWorkflow", input, contract.shareCopyReply),
    forkWorkflow: (input: {
      sourceWorkflowId: string;
      version: number;
      workflowId: string;
    }) => call("forkWorkflow", input, contract.shareCopyReply),
    publishWorkflow: (workflowId: string, expectedRevision: number) =>
      call(
        "publishWorkflow",
        { workflowId, expectedRevision },
        contract.publishReply,
      ),
    publicationStatus: (workflowId: string, publicationId: string) =>
      call(
        "publicationStatus",
        { workflowId, publicationId },
        contract.publicationStatus,
      ),
    async listVersions(workflowId: string) {
      let versions = await call(
        "listVersions",
        { workflowId },
        contract.versionsRead,
      );
      if (!Array.isArray(versions)) {
        await rebuild();
        versions = await call(
          "listVersions",
          { workflowId },
          contract.versionsRead,
        );
      }
      if (!Array.isArray(versions))
        throw new Error("Workflow versions changed during rebuild; retry.");
      return versions;
    },
    /** Chats the member may pick for run reports; empty when Inbox is not granted. */
    listChats,
    /** Reporting is optional: a failed read names itself instead of failing the page. */
    chatChoices: () =>
      listChats().then(
        (chats) => ({ kind: "ready" as const, chats }),
        (cause: unknown) => ({ kind: "unavailable" as const, cause }),
      ),
    runWorkflow: (
      input: z.input<typeof contract.runBase> & { version: number },
    ) => call("runWorkflow", input, contract.runReply),
    /** Runs the saved draft as a test; `step` narrows it to one step and what it needs. */
    testDraft: (input: z.input<typeof contract.testDraftInput>) =>
      call(
        "testDraft",
        contract.testDraftInput.parse(input),
        contract.testDraftReply,
      ),
    /** The draft's revision, who saved it since the live version, and the live version. */
    draftHead: (workflowId: string) =>
      call("draftHead", { workflowId }, contract.draftHeadRead),
    revertDraft: (
      workflowId: string,
      toCommit: string,
      expectedRevision: number,
    ) =>
      call(
        "revertDraft",
        { workflowId, toCommit, expectedRevision },
        contract.saveReply,
      ),
    async listRuns(workflowId?: string) {
      const result = await call(
        "listRuns",
        workflowId ? { workflowId } : {},
        z.union([
          z.array(runListItemSchema).max(50),
          z.object({ error: z.string() }),
        ]),
      );
      if ("error" in result) throw workflowRefusal(result.error);
      return result;
    },
    /** Who the Runs UI is showing to, so it can tell "You" from a teammate. */
    viewerId: () => call("viewerId", {}, viewerReplySchema),
    async cancel(runId: string) {
      const result = await call("cancel", { runId }, cancelReplySchema);
      if ("error" in result) throw workflowRefusal(result.error);
      return result;
    },
    async runStatus(runId: string) {
      const result = await call(
        "runStatus",
        { runId },
        z.union([runStatusSchema, z.object({ error: z.string() })]),
      );
      if (!("runId" in result)) throw workflowRefusal(result.error);
      return result;
    },
    answerReview: async (input: {
      runId: string;
      nodeId: string;
      iteration: string;
      answer: typeof reviewAnswerSchema.Type;
    }) => {
      const result = await call(
        "answerReview",
        input,
        z.union([
          z.object({
            result: z.enum(["accepted", "denied", "not_waiting", "invalid"]),
          }),
          z.object({ error: z.string() }),
        ]),
      );
      if ("error" in result) throw new Error(result.error);
      return result.result;
    },
  };
}
export type WorkflowClient = ReturnType<typeof workflowClient>;
