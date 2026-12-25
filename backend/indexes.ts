import { workflowIdSchema } from "@fungi.computer/braid";
import * as z from "zod";
import * as Schema from "effect/Schema";
import { canonicalJson, workflowDefinitionSchema } from "@fungi.computer/braid";
import { createReadCopies } from "@fungi.computer/agar/read-copy";
import type { HostActor } from "@fungi.computer/puffball/app-method-runtime";
import { createWorkflowLibraryStore } from "./library-store.js";
import { createWorkflowFrontier } from "./workflow-frontier.js";
import { createPublicationJobs } from "./publication-job.js";
import { versionRefs } from "@fungi.computer/workflows-wire";
import type { GitBinding } from "@fungi.computer/agar/git";
import {
  document,
  publishedDocument,
  draftDocument,
  version,
  listings,
  draftHeadRead,
} from "@fungi.computer/workflows-wire";

/** The facet SQL boundary; rows are decoded rather than asserted into domain types. */
export type WorkflowSql = {
  exec(
    query: string,
    ...bindings: (string | number | null | ArrayBuffer)[]
  ): { toArray(): readonly unknown[] };
};
const issueSchema = z.object({
  code: z.string(),
  message: z.string(),
  graph: z.string().optional(),
  node: z.string().optional(),
  trigger: z.string().optional(),
  port: z.string().optional(),
  edge: z.number().optional(),
});
const pushRowSchema = z.strictObject({
  eventId: z.string(),
  commit: z.string(),
  workflowId: z.string(),
  issues: z.string(),
});
export type WorkflowPushIssue = z.output<typeof issueSchema>;

const copiedDocument = document.transform((raw) => ({
  ...raw,
  definition: Schema.decodeUnknownSync(workflowDefinitionSchema)(
    raw.definition,
  ),
}));

/** The draft revision a publication carried, and who published it. */
export type Publisher = Readonly<{ actor: HostActor; revision: number }>;
const actorColumns = (actor: HostActor) =>
  actor.kind === "member"
    ? (["member", actor.memberId] as const)
    : actor.kind === "agent"
      ? (["agent", actor.agentId] as const)
      : (["team-key", actor.keyId] as const);
const changeRow = z.strictObject({
  revision: z.number().int().positive(),
  actor_kind: z.enum(["member", "agent", "team-key"]),
  actor_id: z.string(),
  saved_at: z.number().int().nonnegative(),
});
const publishedRevisionRow = z.strictObject({
  revision: z.number().int().positive(),
});
const draftChangeLimit = 100;

/** Facet-local draft rows, immutable publication copies and run identities. */
export type WorkflowStorage = {
  sql: WorkflowSql;
  transactionSync<T>(operation: () => T): T;
};
export function createWorkflowIndexes(storage: WorkflowStorage) {
  const { sql } = storage;
  sql.exec(
    "CREATE TABLE IF NOT EXISTS workflow_drafts (workflow_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL)",
  );
  // Additive facet tables: a facet that predates them boots with no rows, so an
  // existing draft shows no attribution until its next save records an actor.
  sql.exec(
    "CREATE TABLE IF NOT EXISTS workflow_draft_changes (workflow_id TEXT NOT NULL, revision INTEGER NOT NULL, actor_kind TEXT NOT NULL, actor_id TEXT NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY (workflow_id, revision))",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS workflow_publishers (workflow_id TEXT NOT NULL, version INTEGER NOT NULL, revision INTEGER NOT NULL, actor_kind TEXT NOT NULL, actor_id TEXT NOT NULL, published_at INTEGER NOT NULL, PRIMARY KEY (workflow_id, version))",
  );
  // The draft as it stood before the Agent's newest run of saves, so Undo can
  // take back those saves and nothing a person wrote.
  sql.exec(
    "CREATE TABLE IF NOT EXISTS workflow_draft_before_agent (workflow_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL)",
  );
  /** The draft revision of the newest publication; 0 when never published. */
  function publishedRevision(workflowId: string) {
    const row = sql
      .exec(
        "SELECT revision FROM workflow_publishers WHERE workflow_id = ? ORDER BY version DESC LIMIT 1",
        workflowId,
      )
      .toArray()[0];
    return row === undefined ? 0 : publishedRevisionRow.parse(row).revision;
  }
  /** Keep the draft an Agent is about to change, at the start of its run. */
  function keepBeforeAgent(workflowId: string, revision: number) {
    const agentSaved =
      sql
        .exec(
          "SELECT revision FROM workflow_draft_changes WHERE workflow_id = ? AND revision = ? AND actor_kind = 'agent'",
          workflowId,
          revision,
        )
        .toArray().length > 0;
    // A publication starts a new run too: Undo never reaches behind it.
    if (agentSaved && revision > publishedRevision(workflowId)) return;
    sql.exec(
      "INSERT OR REPLACE INTO workflow_draft_before_agent (workflow_id, revision, body) SELECT workflow_id, revision, body FROM workflow_drafts WHERE workflow_id = ?",
      workflowId,
    );
  }
  /** The kept draft, while every save after it is an Agent's. */
  function beforeAgent(workflowId: string) {
    const raw = sql
      .exec(
        "SELECT revision, body FROM workflow_draft_before_agent AS kept WHERE workflow_id = ? AND NOT EXISTS (SELECT 1 FROM workflow_draft_changes AS later WHERE later.workflow_id = kept.workflow_id AND later.revision > kept.revision AND later.actor_kind <> 'agent')",
        workflowId,
      )
      .toArray()[0];
    if (raw === undefined) return null;
    const row = draftRow.parse(raw);
    return row.revision < publishedRevision(workflowId) ? null : row;
  }
  function recordPublisher(
    workflowId: string,
    version: number,
    publisher: Publisher,
  ) {
    const [kind, id] = actorColumns(publisher.actor);
    sql.exec(
      "INSERT OR REPLACE INTO workflow_publishers (workflow_id, version, revision, actor_kind, actor_id, published_at) VALUES (?, ?, ?, ?, ?, ?)",
      workflowId,
      version,
      publisher.revision,
      kind,
      id,
      Date.now(),
    );
  }
  const draftRow = z.strictObject({
    revision: z.number().int().positive(),
    body: z.string(),
  });
  const decodeDraft = (raw: unknown) => {
    const row = draftRow.parse(raw);
    const value = draftDocument.parse({
      ...z.record(z.string(), z.json()).parse(JSON.parse(row.body)),
      revision: row.revision,
    });
    return {
      ...value,
      definition: Schema.decodeUnknownSync(workflowDefinitionSchema)(
        value.definition,
      ),
    };
  };
  function readDraft(workflowId: string) {
    workflowIdSchema.parse(workflowId);
    const raw = sql
      .exec(
        "SELECT revision, body FROM workflow_drafts WHERE workflow_id = ?",
        workflowId,
      )
      .toArray()[0];
    return raw === undefined ? null : decodeDraft(raw);
  }
  sql.exec(
    'CREATE TABLE IF NOT EXISTS workflow_push_issues (eventId TEXT NOT NULL, "commit" TEXT NOT NULL, workflowId TEXT NOT NULL, issues TEXT NOT NULL, PRIMARY KEY (eventId, "commit", workflowId))',
  );
  const copies = createReadCopies(sql, {
    version: 2,
    maxRows: 4096,
    maxValueBytes: 1048576,
    maxBlobBytes: 1048576,
    maxBlobTotalBytes: 8388608,
  });
  const library = createWorkflowLibraryStore(storage);
  const generation = copies.open(
    "workflow.revision",
    z.number().int().nonnegative(),
  );
  const documents = copies.open("workflow.document", copiedDocument.nullable());
  const publications = copies.open(
    "workflow.publication",
    publishedDocument.transform((raw) => ({
      ...raw,
      definition: Schema.decodeUnknownSync(workflowDefinitionSchema)(
        raw.definition,
      ),
    })),
  );
  const versionCopies = copies.open(
    "workflow.versions",
    z.array(version).max(1000),
  );
  const frontier = createWorkflowFrontier(storage, copies);
  function mergeDraftListings(items: z.output<typeof listings>) {
    const saved = new Map(items.map((item) => [item.workflowId, item]));
    for (const raw of sql
      .exec(
        "SELECT workflow_id, revision, body FROM workflow_drafts ORDER BY workflow_id LIMIT 100",
      )
      .toArray()) {
      const row = z
        .object({
          workflow_id: workflowIdSchema,
          revision: z.number().int().positive(),
          body: z.string(),
        })
        .parse(raw);
      const draft = decodeDraft({ revision: row.revision, body: row.body });
      const previous = saved.get(row.workflow_id);
      saved.set(row.workflow_id, {
        workflowId: row.workflow_id,
        title: draft.definition.title,
        draftRevision: row.revision,
        published: previous?.published ?? null,
      });
    }
    return [...saved.values()]
      .sort((a, b) => a.workflowId.localeCompare(b.workflowId))
      .slice(0, 100);
  }
  function libraryRevision() {
    const epoch = generation.read("all");
    return epoch.kind === "ready" ? epoch.value : 0;
  }
  function librarySnapshot() {
    const saved = library.read();
    return {
      revision: libraryRevision(),
      snapshot: saved.kind === "ready" ? saved.value : null,
    };
  }
  const indexes = {
    drafts: {
      read: readDraft,
      save(
        workflowId: string,
        body: Omit<z.output<typeof draftDocument>, "revision">,
        expectedRevision: number,
        actor: HostActor,
      ) {
        workflowIdSchema.parse(workflowId);
        return storage.transactionSync(() => {
          const current = readDraft(workflowId);
          if ((current?.revision ?? 0) !== expectedRevision)
            return { kind: "conflict" as const, current };
          const revision = expectedRevision + 1;
          const saved = draftDocument.parse({ ...body, revision });
          const { revision: savedRevision, ...content } = saved;
          const kept = beforeAgent(workflowId);
          if (actor.kind === "agent") {
            if (current !== null) keepBeforeAgent(workflowId, current.revision);
          } else if (
            kept !== null &&
            canonicalJson(z.json().parse(content)) ===
              canonicalJson(z.json().parse(JSON.parse(kept.body)))
          ) {
            // The person put the draft back as it was before the Agent: its
            // saves since are no longer changes to the draft.
            sql.exec(
              "DELETE FROM workflow_draft_changes WHERE workflow_id = ? AND revision > ?",
              workflowId,
              kept.revision,
            );
            sql.exec(
              "DELETE FROM workflow_draft_before_agent WHERE workflow_id = ?",
              workflowId,
            );
          }
          sql.exec(
            "INSERT INTO workflow_drafts (workflow_id, revision, body, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workflow_id) DO UPDATE SET revision = excluded.revision, body = excluded.body, updated_at = excluded.updated_at",
            workflowId,
            savedRevision,
            JSON.stringify(content),
            Date.now(),
          );
          const [kind, id] = actorColumns(actor);
          sql.exec(
            "INSERT INTO workflow_draft_changes (workflow_id, revision, actor_kind, actor_id, saved_at) VALUES (?, ?, ?, ?, ?)",
            workflowId,
            savedRevision,
            kind,
            id,
            Date.now(),
          );
          library.saveDraft({
            workflowId,
            title: Schema.decodeUnknownSync(workflowDefinitionSchema)(
              content.definition,
            ).title,
            draftRevision: revision,
            published: library.item(workflowId)?.published ?? null,
          });
          return { kind: "saved" as const, revision };
        });
      },
    },
    /** Saves since the newest publication's draft revision, newest first. */
    draftHead(workflowId: string): z.output<typeof draftHeadRead> {
      workflowIdSchema.parse(workflowId);
      const current = readDraft(workflowId);
      if (current === null) return null;
      const since = publishedRevision(workflowId);
      const kept = beforeAgent(workflowId);
      const changedSince = sql
        .exec(
          "SELECT revision, actor_kind, actor_id, saved_at FROM workflow_draft_changes WHERE workflow_id = ? AND revision > ? ORDER BY revision DESC LIMIT ?",
          workflowId,
          since,
          draftChangeLimit,
        )
        .toArray()
        .map((raw) => {
          const row = changeRow.parse(raw);
          return {
            actor:
              row.actor_kind === "member"
                ? { kind: "member" as const, memberId: row.actor_id }
                : row.actor_kind === "agent"
                  ? { kind: "agent" as const, agentId: row.actor_id }
                  : { kind: "team-key" as const },
            revision: row.revision,
            at: row.saved_at,
          };
        });
      const live = library.ready() ? library.item(workflowId)?.published : null;
      return {
        revision: current.revision,
        changedSince,
        liveVersion: live?.version ?? null,
        ...(kept !== null && { beforeAgent: kept.revision }),
      };
    },
    /** The draft Undo restores: what it was before the Agent's saves. */
    draftBeforeAgent(workflowId: string) {
      workflowIdSchema.parse(workflowId);
      const kept = beforeAgent(workflowId);
      return kept === null ? null : decodeDraft(kept);
    },
    libraryList: () => library.read(),
    documents,
    versionCopies,
    publications,
    recordPublication(
      value: Parameters<typeof publications.write>[2],
      epoch: number,
      publisher: Publisher,
    ) {
      storage.transactionSync(() => {
        const { workflowId, version: number, commit } = value;
        recordPublisher(workflowId, number, publisher);
        const saved: Pick<
          typeof value,
          "definition" | "layout" | "frames" | "commit" | "provenance"
        > = { definition: value.definition, layout: value.layout, commit };
        if (value.frames !== undefined) saved.frames = value.frames;
        if (value.provenance !== undefined) saved.provenance = value.provenance;
        publications.write(`${workflowId}:v${String(number)}`, commit, value);
        publications.write(`${workflowId}:${commit}`, commit, value);
        documents.write(`main:${workflowId}`, commit, saved);
        documents.write(`at:${workflowId}:${commit}`, commit, saved);
        const previous = versionCopies.read(workflowId);
        versionCopies.write(
          workflowId,
          commit,
          [
            {
              version: number,
              commit,
              committedAt: Math.floor(Date.now() / 1000),
              message: `Publish ${workflowId}`,
            },
            ...(previous.kind === "ready" ? previous.value : []),
          ].slice(0, 1000),
        );
        if (libraryRevision() === epoch && library.ready())
          library.publish(
            workflowId,
            { commit, version: number },
            commit,
            {
              "refs/heads/main": commit,
              [`refs/tags/${workflowId}@v${String(number)}`]: commit,
            },
            false,
          );
      });
    },
    recordBackgroundPublication(
      value: Parameters<typeof publications.write>[2],
      epoch: number,
      references: Awaited<ReturnType<GitBinding["refs"]>>,
      publisher: Publisher,
    ) {
      storage.transactionSync(() => {
        const { workflowId, version: number, commit } = value;
        recordPublisher(workflowId, number, publisher);
        const saved: Pick<
          typeof value,
          "definition" | "layout" | "frames" | "commit" | "provenance"
        > = { definition: value.definition, layout: value.layout, commit };
        if (value.frames !== undefined) saved.frames = value.frames;
        if (value.provenance !== undefined) saved.provenance = value.provenance;
        publications.write(`${workflowId}:v${String(number)}`, commit, value);
        publications.write(`${workflowId}:${commit}`, commit, value);
        documents.write(`at:${workflowId}:${commit}`, commit, saved);
        const previous = versionCopies.read(workflowId);
        const retained = previous.kind === "ready" ? previous.value : [];
        const next = [
          {
            version: number,
            commit,
            committedAt: Math.floor(Date.now() / 1000),
            message: `Publish ${workflowId}`,
          },
          ...retained.filter((version) => version.version !== number),
        ]
          .sort((a, b) => b.version - a.version)
          .slice(0, 1000);
        versionCopies.write(workflowId, next[0]?.commit ?? commit, next);
        const main =
          references.find((ref) => ref.name === "refs/heads/main")?.hash ??
          null;
        const copiedMain = documents.read(`main:${workflowId}`);
        if (main === commit && (retained[0]?.version ?? 0) <= number)
          documents.write(`main:${workflowId}`, commit, saved);
        else if (copiedMain.kind === "ready" && copiedMain.head !== main)
          documents.stale(`main:${workflowId}`);
        if (libraryRevision() === epoch && library.ready()) {
          const latest = versionRefs(workflowId, references)[0];
          const previous = library.item(workflowId)?.published;
          library.publish(
            workflowId,
            latest && (previous?.version ?? 0) <= latest.version
              ? { commit: latest.commit, version: latest.version }
              : (previous ?? null),
            main,
            Object.fromEntries(references.map((ref) => [ref.name, ref.hash])),
            true,
          );
        }
      });
    },
    frontier,
    librarySnapshot,
    recordLibrary(
      revision: number,
      snapshot: {
        refs: Record<string, string>;
        items: z.output<typeof listings>;
      },
    ) {
      if (libraryRevision() === revision)
        library.replace({
          ...snapshot,
          items: mergeDraftListings(snapshot.items),
        });
    },
    invalidateLibrary(updates?: readonly { ref: string; after: string }[]) {
      if (updates && library.matches(updates)) return;
      generation.write("all", null, libraryRevision() + 1);
      library.stale();
    },
    recordIssues(
      eventId: string,
      commit: string,
      workflowId: string,
      issues: readonly WorkflowPushIssue[],
    ) {
      sql.exec(
        'INSERT INTO workflow_push_issues (eventId, "commit", workflowId, issues) VALUES (?, ?, ?, ?) ON CONFLICT(eventId, "commit", workflowId) DO NOTHING',
        eventId,
        commit,
        workflowId,
        JSON.stringify(issues),
      );
    },
    issues(eventId: string) {
      return sql
        .exec(
          'SELECT eventId, "commit", workflowId, issues FROM workflow_push_issues WHERE eventId = ? ORDER BY workflowId, "commit"',
          eventId,
        )
        .toArray()
        .map((raw) => {
          const row = pushRowSchema.parse(raw);
          return {
            ...row,
            issues: z.array(issueSchema).parse(JSON.parse(row.issues)),
          };
        });
    },
  };
  const publicationJobs = createPublicationJobs(storage, {
    readDraft: (workflowId) => {
      const draft = readDraft(workflowId);
      return draft === null ? null : draftDocument.parse(draft);
    },
    revision: libraryRevision,
    publish: (value, epoch, refs, publisher) => {
      indexes.recordBackgroundPublication(
        {
          ...value,
          definition: Schema.decodeUnknownSync(workflowDefinitionSchema)(
            value.definition,
          ),
        },
        epoch,
        refs,
        publisher,
      );
    },
  });
  return { ...indexes, publicationJobs };
}
export type WorkflowIndexes = ReturnType<typeof createWorkflowIndexes>;
