import * as z from "zod";
import * as Schema from "effect/Schema";
import { workflowDefinitionSchema } from "@fungi.computer/braid";
import { document, listings, version } from "@fungi.computer/workflows-wire";
import { gitSha1Schema } from "@fungi.computer/puffball/git-representation";
import type { createReadCopies } from "@fungi.computer/agar/read-copy";
import type { WorkflowStorage } from "./indexes.js";

const reference = z.strictObject({ name: z.string(), hash: gitSha1Schema });
const rebuildingRow = z.strictObject({
  workflowId: z.string(),
  main: document
    .transform((raw) => ({
      ...raw,
      definition: Schema.decodeUnknownSync(workflowDefinitionSchema)(
        raw.definition,
      ),
    }))
    .nullable(),
  versions: z.array(version).max(1000),
  versionOffset: z.number().int().nonnegative(),
});
const progressSchema = z.strictObject({
  epoch: z.number().int().nonnegative(),
  ids: z.array(z.string()).max(100),
  offset: z.number().int().nonnegative(),
  items: listings,
  current: rebuildingRow.nullable(),
  queue: z.array(rebuildingRow).max(4),
});
const frontierSchema = progressSchema.extend({ refs: z.array(reference) });
type WorkflowFrontier = z.output<typeof frontierSchema>;

/** A rebuild keeps bounded work progress in agar and its unbounded Git ref
 * inventory in indexed rows, so yielding does not impose a repository-size cap. */
export function createWorkflowFrontier(
  storage: WorkflowStorage,
  copies: ReturnType<typeof createReadCopies>,
) {
  const { sql } = storage;
  const progress = copies.open("workflow.frontier", progressSchema);
  function writeRefs(key: string, refs: WorkflowFrontier["refs"]) {
    const names = new Set(refs.map((ref) => ref.name));
    for (const raw of sql
      .exec("SELECT name,hash FROM workflow_frontier_refs WHERE cursor=?", key)
      .toArray()) {
      const previous = reference.parse(raw);
      if (!names.has(previous.name))
        sql.exec(
          "DELETE FROM workflow_frontier_refs WHERE cursor=? AND name=?",
          key,
          previous.name,
        );
    }
    for (const ref of refs)
      sql.exec(
        "INSERT INTO workflow_frontier_refs(cursor,name,hash) VALUES(?,?,?) ON CONFLICT(cursor,name) DO UPDATE SET hash=excluded.hash WHERE hash!=excluded.hash",
        key,
        ref.name,
        ref.hash,
      );
  }
  storage.transactionSync(() => {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS workflow_frontier_refs(cursor TEXT NOT NULL,name TEXT NOT NULL,hash TEXT NOT NULL,PRIMARY KEY(cursor,name))",
    );
    sql.exec(
      "CREATE TRIGGER IF NOT EXISTS workflow_frontier_refs_evicted AFTER DELETE ON app_read_copy WHEN OLD.copy='workflow.frontier' BEGIN DELETE FROM workflow_frontier_refs WHERE cursor=OLD.key; END",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS workflow_frontier_migration(id INTEGER PRIMARY KEY CHECK(id=1))",
    );
    if (
      sql
        .exec("SELECT id FROM workflow_frontier_migration WHERE id=1")
        .toArray().length
    )
      return;
    for (const raw of sql
      .exec(
        "SELECT key,version,value FROM app_read_copy WHERE copy='workflow.frontier' AND value IS NOT NULL",
      )
      .toArray()) {
      const old = z
        .object({
          key: z.string(),
          version: z.number().int(),
          value: z.string(),
        })
        .parse(raw);
      if (old.version !== 2) continue;
      const { refs, ...state } = frontierSchema.parse(JSON.parse(old.value));
      writeRefs(old.key, refs);
      sql.exec(
        "UPDATE app_read_copy SET value=? WHERE copy='workflow.frontier' AND key=?",
        JSON.stringify(state),
        old.key,
      );
    }
    sql.exec("INSERT INTO workflow_frontier_migration(id) VALUES(1)");
  });
  return {
    read(key: string) {
      const saved = progress.read(key);
      if (saved.kind !== "ready") return saved;
      return {
        ...saved,
        value: {
          ...saved.value,
          refs: sql
            .exec(
              "SELECT name,hash FROM workflow_frontier_refs WHERE cursor=? ORDER BY name",
              key,
            )
            .toArray()
            .map((raw) => reference.parse(raw)),
        },
      };
    },
    write(key: string, head: string | null, value: WorkflowFrontier) {
      const { refs, ...state } = frontierSchema.parse(value);
      storage.transactionSync(() => {
        writeRefs(key, refs);
        progress.write(key, head, state);
      });
    },
    stale(key: string) {
      storage.transactionSync(() => {
        progress.stale(key);
        sql.exec("DELETE FROM workflow_frontier_refs WHERE cursor=?", key);
      });
    },
  };
}
