import * as z from "zod";
import { listings } from "@fungi.computer/workflows-wire";
import { gitSha1Schema } from "@fungi.computer/puffball/git-representation";
import type { ReadCopyResult } from "@fungi.computer/agar/read-copy";
import type { WorkflowStorage } from "./indexes.js";

const snapshotSchema = z.strictObject({
  refs: z.record(z.string(), gitSha1Schema),
  items: listings,
});
type WorkflowLibrarySnapshot = z.output<typeof snapshotSchema>;
const listingSchema = listings.unwrap().element;
const bodyRow = z.object({ body: z.string() });
const refRow = z.object({ name: z.string(), hash: gitSha1Schema });
const stateRow = z.object({
  ready: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  head: gitSha1Schema.nullable(),
});

/** Library listings and Git refs have independent rows. A draft save never
 * serializes unrelated workflows or the repository's complete tag history. */
export function createWorkflowLibraryStore(storage: WorkflowStorage) {
  const { sql } = storage;
  const state = () =>
    stateRow.parse(
      sql
        .exec("SELECT ready,head FROM workflow_library_state WHERE id=1")
        .toArray()[0],
    );
  const item = (
    id: string,
  ): WorkflowLibrarySnapshot["items"][number] | undefined => {
    const raw = sql
      .exec("SELECT body FROM workflow_library_items WHERE workflow_id=?", id)
      .toArray()[0];
    return raw === undefined
      ? undefined
      : listingSchema.parse(JSON.parse(bodyRow.parse(raw).body));
  };
  const putItem = (value: WorkflowLibrarySnapshot["items"][number]) => {
    const checked = listingSchema.parse(value);
    sql.exec(
      "INSERT INTO workflow_library_items(workflow_id,body) VALUES(?,?) ON CONFLICT(workflow_id) DO UPDATE SET body=excluded.body",
      checked.workflowId,
      JSON.stringify(checked),
    );
  };
  const putRef = (name: string, hash: string) => {
    sql.exec(
      "INSERT INTO workflow_library_refs(name,hash) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET hash=excluded.hash WHERE hash!=excluded.hash",
      name,
      gitSha1Schema.parse(hash),
    );
  };
  const replaceRefs = (refs: WorkflowLibrarySnapshot["refs"]) => {
    const incoming = z.record(z.string(), gitSha1Schema).parse(refs);
    for (const raw of sql
      .exec("SELECT name,hash FROM workflow_library_refs")
      .toArray()) {
      const previous = refRow.parse(raw);
      if (!(previous.name in incoming))
        sql.exec(
          "DELETE FROM workflow_library_refs WHERE name=?",
          previous.name,
        );
    }
    for (const [name, hash] of Object.entries(incoming)) putRef(name, hash);
  };
  storage.transactionSync(() => {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS workflow_library_state(id INTEGER PRIMARY KEY CHECK(id=1),ready INTEGER NOT NULL CHECK(ready IN (-1,0,1)),head TEXT)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS workflow_library_items(workflow_id TEXT PRIMARY KEY,body TEXT NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS workflow_library_refs(name TEXT PRIMARY KEY,hash TEXT NOT NULL)",
    );
    if (
      sql.exec("SELECT id FROM workflow_library_state WHERE id=1").toArray()
        .length
    )
      return;
    // The marker and all copied rows commit together. Do not bump agar's copy
    // version: other documents and in-flight rebuilds must survive this upgrade.
    const raw = sql
      .exec(
        "SELECT head,version,value FROM app_read_copy WHERE copy='workflow.library' AND key='all'",
      )
      .toArray()[0];
    let head: string | null = null;
    let ready = -1;
    if (raw !== undefined) {
      const old = z
        .object({
          head: gitSha1Schema.nullable(),
          version: z.number().int(),
          value: z.string().nullable(),
        })
        .parse(raw);
      ready = 0;
      if (old.version === 2 && old.value !== null) {
        const snapshot = snapshotSchema.parse(JSON.parse(old.value));
        for (const value of snapshot.items) putItem(value);
        replaceRefs(snapshot.refs);
        head = old.head;
        ready = 1;
      }
    }
    sql.exec(
      "INSERT INTO workflow_library_state(id,ready,head) VALUES(1,?,?)",
      ready,
      head,
    );
    sql.exec(
      "DELETE FROM app_read_copy WHERE copy='workflow.library' AND key='all'",
    );
  });
  return {
    item,
    ready: () => state().ready === 1,
    read(): ReadCopyResult<WorkflowLibrarySnapshot> {
      const current = state();
      if (current.ready !== 1) return { kind: "missing" };
      return {
        kind: "ready",
        head: current.head,
        value: {
          refs: Object.fromEntries(
            sql
              .exec("SELECT name,hash FROM workflow_library_refs")
              .toArray()
              .map((raw) => {
                const ref = refRow.parse(raw);
                return [ref.name, ref.hash];
              }),
          ),
          items: listings.parse(
            sql
              .exec(
                "SELECT body FROM workflow_library_items ORDER BY workflow_id LIMIT 100",
              )
              .toArray()
              .map((raw) =>
                listingSchema.parse(JSON.parse(bodyRow.parse(raw).body)),
              ),
          ),
        },
      };
    },
    saveDraft(value: WorkflowLibrarySnapshot["items"][number]) {
      putItem(value);
      sql.exec(
        "UPDATE workflow_library_state SET ready=1 WHERE id=1 AND ready=-1",
      );
    },
    replace(snapshot: WorkflowLibrarySnapshot) {
      const checked = snapshotSchema.parse(snapshot);
      storage.transactionSync(() => {
        sql.exec("DELETE FROM workflow_library_items");
        for (const value of checked.items) putItem(value);
        replaceRefs(checked.refs);
        sql.exec(
          "UPDATE workflow_library_state SET ready=1,head=? WHERE id=1",
          checked.refs["refs/heads/main"] ?? null,
        );
      });
    },
    publish(
      workflowId: string,
      published: WorkflowLibrarySnapshot["items"][number]["published"],
      head: string | null,
      refs: WorkflowLibrarySnapshot["refs"],
      replace: boolean,
    ) {
      const previous = item(workflowId);
      if (previous) putItem({ ...previous, published });
      if (replace) replaceRefs(refs);
      else for (const [name, hash] of Object.entries(refs)) putRef(name, hash);
      sql.exec("UPDATE workflow_library_state SET head=? WHERE id=1", head);
    },
    matches(updates: readonly { ref: string; after: string }[]) {
      if (state().ready !== 1) return false;
      return updates.every(({ ref, after }) => {
        const raw = sql
          .exec("SELECT name,hash FROM workflow_library_refs WHERE name=?", ref)
          .toArray()[0];
        return (
          (raw === undefined ? "0".repeat(40) : refRow.parse(raw).hash) ===
          after
        );
      });
    },
    stale() {
      sql.exec("UPDATE workflow_library_state SET ready=0 WHERE id=1");
    },
  };
}
