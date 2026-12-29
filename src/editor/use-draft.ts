import * as z from "zod";
import * as S from "effect/Schema";
import { canonicalJson, workflowDefinitionSchema } from "@fungi.computer/braid";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Draft,
  DraftDocument,
  DraftCatalog,
  DraftHead,
  DraftStore,
  WorkflowVersion,
} from "./draft-store.js";
import { diffDrafts } from "./draft-diff.js";
import { emptyDraft } from "./draft-store.js";
import { loadCause, type LoadCause } from "./load-cause.js";

type SaveResult = Awaited<ReturnType<DraftStore["save"]>>;

const AUTOSAVE_IDLE_MS = 800;
/** The canvas asks who saved the draft this often while it is on screen. */
const HEAD_POLL_MS = 2000;
/** A failed save is tried again after this long, twice as long each time. */
const SAVE_RETRY_MS = 5000;
const SAVE_RETRY_MAX_MS = 60_000;
/** Leaving waits this long for the last save before it asks the person. */
const LEAVE_SAVE_MS = 5000;

/** An unfinished definition is stored; one that is not a definition cannot be. */
const isDefinition = S.is(workflowDefinitionSchema);

/** One in-flight write; idle edits stay local until the last change settles. */
export function useDraft(store: DraftStore) {
  const [document, setDocument] = useState<DraftDocument | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [debouncedDraft, setDebouncedDraft] = useState<Draft | null>(null);
  const [versions, setVersions] = useState<readonly WorkflowVersion[]>([]);
  const [latestPublished, setLatestPublished] = useState<{
    version: number;
    draft: Draft;
  } | null>(null);
  const [error, setError] = useState<LoadCause | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<LoadCause | null>(null);
  const [historyError, setHistoryError] = useState<unknown>(null);
  /** Why the last save failed; it stays until a save succeeds. */
  const [saveError, setSaveError] = useState<LoadCause | null>(null);
  /** No save starts while a failed one waits for its next try. */
  const [retryWaiting, setRetryWaiting] = useState(false);
  const failedSaves = useRef(0);
  /** A draft the host refused for its size: only a different one is sent. */
  const [refused, setRefused] = useState<Draft | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [version, setVersion] = useState<number | undefined>();
  const [published, setPublished] = useState<DraftDocument | null>(null);
  const [versionError, setVersionError] = useState<LoadCause | null>(null);
  const discovery = useRef<Readonly<{
    store: DraftStore;
    value: DraftCatalog;
  }> | null>(null);
  const [head, setHead] = useState<DraftHead>(null);
  const [keptRevision, setKeptRevision] = useState<number | null>(null);
  const live = useRef(false);
  // What the adoption effect compares when a read of the newer draft returns.
  const latest = useRef<{
    document: DraftDocument | null;
    draft: Draft | null;
  }>({ document: null, draft: null });
  latest.current = { document, draft };
  const adopting = useRef<number | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setError(null);
    void store.load().then(
      (loaded) => {
        if (!active) return;
        if (!loaded) {
          setError({ kind: "not-found", subject: "workflow" });
          return;
        }
        const known = discovery.current;
        setDocument(
          known?.store === store ? { ...loaded, ...known.value } : loaded,
        );
        setDraft(loaded.draft);
        setConflict(false);
        setSaveError(null);
        setRetryWaiting(false);
      },
      (cause: unknown) => {
        if (active) setError(loadCause(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [store, loadAttempt]);
  useEffect(() => {
    let active = true;
    setHistoryError(null);
    void store.listVersions().then(
      (history) => {
        if (active) setVersions(history);
      },
      (cause: unknown) => {
        if (active) setHistoryError(cause);
      },
    );
    return () => {
      active = false;
    };
  }, [store, historyAttempt]);
  const latestVersion = versions.at(0)?.version;
  useEffect(() => {
    let active = true;
    setLatestPublished(null);
    if (latestVersion !== undefined)
      void store.load(latestVersion).then(
        (loaded) => {
          if (active && loaded)
            setLatestPublished({ version: latestVersion, draft: loaded.draft });
        },
        () => {
          // History can still be opened/retried; never claim an unread version matches.
        },
      );
    return () => {
      active = false;
    };
  }, [store, latestVersion]);
  useEffect(() => {
    let active = true;
    setPublished(null);
    setVersionError(null);
    if (version !== undefined)
      void store.load(version).then(
        (loaded) => {
          if (!active) return;
          if (loaded) setPublished(loaded);
          else setVersionError({ kind: "not-found", subject: "version" });
        },
        (cause: unknown) => {
          if (active) setVersionError(loadCause(cause));
        },
      );
    return () => {
      active = false;
    };
  }, [store, version]);
  const following = store.head !== undefined && document !== null;
  useEffect(() => {
    // Settle, then schedule: one read at a time, none while the tab is hidden.
    if (!following) return;
    let active = true;
    let timer: number | undefined;
    const schedule = () => {
      timer = window.setTimeout(tick, HEAD_POLL_MS);
    };
    function tick() {
      if (globalThis.document.hidden || !store.head) {
        schedule();
        return;
      }
      void store
        .head()
        .then(
          (next) => {
            if (active) setHead(next);
          },
          () => {
            // A missed read is retried on the next turn; the draft stays as it is.
          },
        )
        .finally(() => {
          if (active) schedule();
        });
    }
    tick();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [store, following]);
  useEffect(() => {
    // Something else saved a newer draft: adopt it only while this window has
    // no edit of its own, so the person's work is never replaced.
    if (!head || !document) return;
    if (
      draft !== document.draft ||
      saving ||
      restoring ||
      head.revision <= document.revision ||
      adopting.current === head.revision
    )
      return;
    const revision = head.revision;
    adopting.current = revision;
    void store.load().then(
      (loaded) => {
        const now = latest.current;
        if (!live.current || !loaded || loaded.revision < revision) {
          adopting.current = null;
          return;
        }
        // The window changed while the read was out: edits stay, nothing adopts.
        const { document: current, draft: currentDraft } = now;
        if (current === null) {
          adopting.current = null;
          return;
        }
        if (
          currentDraft !== current.draft ||
          loaded.revision <= current.revision
        ) {
          adopting.current = null;
          return;
        }
        const known = discovery.current;
        const next =
          known?.store === store ? { ...loaded, ...known.value } : loaded;
        setDocument(next);
        setDraft(next.draft);
        setDebouncedDraft(next.draft);
        setConflict(false);
      },
      () => {
        adopting.current = null;
      },
    );
  }, [store, head, document, draft, saving, restoring]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedDraft(draft);
    }, AUTOSAVE_IDLE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [draft]);
  useEffect(() => {
    if (
      !document ||
      !draft ||
      draft !== debouncedDraft ||
      document.draft === draft ||
      saving ||
      restoring ||
      conflict ||
      retryWaiting ||
      draft === refused ||
      !isDefinition(draft.definition)
    )
      return;
    setSaving(true);
    void store
      .save(draft, document.revision)
      .then(
        (result) => {
          if (!live.current) return;
          failedSaves.current = 0;
          setSaveError(null);
          if (result.status === "conflict") setConflict(true);
          else {
            setDocument((current) => ({
              ...result.document,
              catalog: current?.catalog ?? result.document.catalog,
              appDisplay: current?.appDisplay ?? result.document.appDisplay,
              palette: current?.palette ?? result.document.palette,
              draft,
            }));
          }
        },
        (cause: unknown) => {
          if (!live.current) return;
          failedSaves.current += 1;
          const next = loadCause(cause);
          // The same cause again is not a new message to the person.
          setSaveError((shown) =>
            JSON.stringify(shown) === JSON.stringify(next) ? shown : next,
          );
          if (next.kind === "too-large") setRefused(draft);
          else setRetryWaiting(true);
        },
      )
      .finally(() => {
        if (live.current) setSaving(false);
      });
  }, [
    store,
    document,
    draft,
    debouncedDraft,
    saving,
    restoring,
    conflict,
    retryWaiting,
    refused,
  ]);
  useEffect(() => {
    if (!retryWaiting) return;
    const timer = window.setTimeout(
      () => {
        setRetryWaiting(false);
      },
      Math.min(
        SAVE_RETRY_MS * 2 ** (failedSaves.current - 1),
        SAVE_RETRY_MAX_MS,
      ),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [retryWaiting]);
  // A new edit is worth trying at once; it still waits for the idle pause.
  useEffect(() => {
    setRetryWaiting(false);
  }, [draft]);
  const unsaved = document !== null && draft !== document.draft;
  const leaving = useRef(new Set<(saved: boolean) => void>());
  const [leaveAttempt, setLeaveAttempt] = useState(0);
  useEffect(() => {
    if (leaving.current.size === 0) return;
    // Still under way: a save is running, or the next one is about to start.
    if (
      unsaved &&
      !conflict &&
      !retryWaiting &&
      draft !== refused &&
      draft !== null &&
      isDefinition(draft.definition)
    )
      return;
    const waiting = [...leaving.current];
    leaving.current.clear();
    for (const settle of waiting) settle(!unsaved);
  }, [unsaved, conflict, retryWaiting, draft, refused, leaveAttempt]);
  /** Save what is on screen now, without the idle pause: whether it is saved. */
  const saveNow = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => {
          leaving.current.delete(settle);
          resolve(false);
        }, LEAVE_SAVE_MS);
        const settle = (saved: boolean) => {
          window.clearTimeout(timer);
          resolve(saved);
        };
        leaving.current.add(settle);
        setRetryWaiting(false);
        setDebouncedDraft(latest.current.draft);
        setLeaveAttempt((attempt) => attempt + 1);
      }),
    [],
  );
  useEffect(() => {
    const refresh = () => {
      setCatalogAttempt((attempt) => attempt + 1);
      setHistoryAttempt((attempt) => attempt + 1);
    };
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
    };
  }, []);
  // Full ports are fetched only for the Apps this open draft actually names;
  // adding or removing an App node changes this stable key, which re-fetches.
  // (The first read waits for the draft, so a fresh mount reads once.)
  const neededAppIdsKey = draft
    ? [...new Set(Object.values(draft.definition.apps).map((app) => app.appId))]
        .sort()
        .join(",")
    : "";
  const draftLoaded = draft !== null;
  const catalogRetry = useRef<string | null>(null);
  useEffect(() => {
    // Wait for the draft: it names the Apps whose ports are needed, so one
    // catalog read (the index, then each named App's ports in parallel)
    // replaces an index-only read followed by the same read again.
    if (!draftLoaded) return;
    let active = true;
    setCatalogError(null);
    setCatalogLoading(true);
    const neededAppIds =
      neededAppIdsKey === "" ? [] : neededAppIdsKey.split(",");
    void store.readCatalog(neededAppIds).then(
      (loaded) => {
        if (!active) return;
        catalogRetry.current = null;
        setCatalogLoading(false);
        discovery.current = { store, value: loaded };
        // Discovery refresh never replaces local edits or their revision.
        setDocument((current) =>
          current
            ? {
                ...current,
                catalog: loaded.catalog,
                appDisplay: loaded.appDisplay,
                palette: loaded.palette,
              }
            : current,
        );
      },
      (cause: unknown) => {
        if (!active) return;
        // A dropped connection often clears on its own: read once more
        // before telling the person the catalog is unavailable.
        if (catalogRetry.current !== neededAppIdsKey) {
          catalogRetry.current = neededAppIdsKey;
          setCatalogAttempt((attempt) => attempt + 1);
          return;
        }
        setCatalogError(loadCause(cause));
        setCatalogLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [store, catalogAttempt, neededAppIdsKey, draftLoaded]);
  const newestAgent = head?.changedSince.find(
    (change) => change.actor.kind === "agent",
  );
  const newestAgentRevision = newestAgent?.revision ?? null;
  const newestAgentId =
    newestAgent?.actor.kind === "agent" ? newestAgent.actor.agentId : null;
  // A draft never published has nothing live to compare with: an Agent's
  // build into it reads against an empty one, every step Added.
  const liveDraft =
    head?.liveVersion != null && latestPublished?.version === head.liveVersion
      ? latestPublished.draft
      : head !== null && head.liveVersion === null
        ? emptyDraft()
        : null;
  // Undo takes back the Agent's saves alone while the kept draft is current and
  // this window holds nothing newer. Otherwise it goes back to the live
  // version, and asks first when that would drop a person's edits too.
  const onlyAgent =
    document !== null &&
    head !== null &&
    draft === document.draft &&
    head.revision === document.revision &&
    head.beforeAgent !== undefined &&
    store.restoreBeforeAgent !== undefined;
  const losesEdits =
    !onlyAgent &&
    document !== null &&
    head !== null &&
    (draft !== document.draft ||
      document.revision > head.revision ||
      head.changedSince.some((change) => change.actor.kind !== "agent"));
  // The diff only counts when an Agent saved since the live version, and it
  // stays hidden after Keep until an Agent saves again.
  const agentChange =
    draft !== null &&
    liveDraft !== null &&
    newestAgentRevision !== null &&
    (keptRevision === null || newestAgentRevision > keptRevision)
      ? (() => {
          const diff = diffDrafts(liveDraft, draft);
          return Object.keys(diff.marks).length + diff.removed.length > 0
            ? {
                diff,
                live: liveDraft,
                revision: newestAgentRevision,
                agentId: newestAgentId,
                /** A first draft has no live version to fall back to. */
                canUndo: onlyAgent || head?.liveVersion != null,
                /** The live version Undo would return to, dropping your edits. */
                undoDropsEditsSince: losesEdits
                  ? (head.liveVersion ?? undefined)
                  : undefined,
              }
            : null;
        })()
      : null;
  // Newer on the server while this window has edits of its own: they will be
  // refused as a conflict, and the person is told who changed it.
  const remoteChange =
    head !== null &&
    document !== null &&
    draft !== document.draft &&
    !saving &&
    head.revision > document.revision
      ? {
          by: head.changedSince.at(0)?.actor.kind ?? ("member" as const),
        }
      : null;
  async function restoreTo(
    restore: ((expectedRevision: number) => Promise<SaveResult>) | undefined,
    notice: string,
    failed = "",
  ) {
    if (!restore || !document || saving || restoring) return false;
    setRestoring(true);
    setRestoreError(null);
    setRestoreNotice(null);
    try {
      const result = await restore(document.revision);
      if (!live.current) return false;
      if (result.status === "conflict") {
        setConflict(true);
        setRestoreError(
          "This draft changed elsewhere. Reload the draft before restoring.",
        );
        return false;
      }
      const known = discovery.current;
      const restored =
        known?.store === store
          ? { ...result.document, ...known.value }
          : result.document;
      setDocument(restored);
      setDraft(restored.draft);
      setDebouncedDraft(restored.draft);
      setConflict(false);
      setSaveError(null);
      setRetryWaiting(false);
      setVersion(undefined);
      setRestoreNotice(notice);
      return true;
    } catch (cause) {
      if (live.current)
        setRestoreError(
          failed +
            (cause instanceof Error
              ? cause.message
              : "The version could not be restored."),
        );
    } finally {
      if (live.current) setRestoring(false);
    }
    return false;
  }
  /** Keep this window's version: it is saved over the newer one. */
  async function keepLocal() {
    try {
      const newest = await store.load();
      if (!live.current || !newest) return;
      setDocument((current) =>
        current
          ? { ...current, draft: newest.draft, revision: newest.revision }
          : current,
      );
      setConflict(false);
      setRetryWaiting(false);
    } catch (cause) {
      console.error("The newer draft could not be read", cause);
      if (live.current) setSaveError(loadCause(cause));
    }
  }
  return {
    document,
    draft,
    setDraft,
    /** This window has changes that are not stored yet. */
    unsaved,
    saveNow,
    keepLocal,
    matchingPublishedVersion:
      draft &&
      latestPublished &&
      canonicalJson(z.json().parse(draft)) ===
        canonicalJson(z.json().parse(latestPublished.draft))
        ? latestPublished.version
        : undefined,
    confirmPublication: (version: number, publishedDraft: Draft) => {
      setLatestPublished({ version, draft: publishedDraft });
    },
    versions,
    error,
    saveError,
    /** The size refusal of the draft on screen; an edit ends it. */
    tooLarge:
      draft !== null && draft === refused && saveError?.kind === "too-large"
        ? saveError
        : null,
    conflict,
    saving,
    catalogError,
    catalogLoading,
    historyError,
    version,
    setVersion: (next: number | undefined) => {
      setVersion(next);
      setRestoreError(null);
      setRestoreNotice(null);
    },
    restoring,
    restoreError,
    restoreNotice,
    restoreVersion: async () => {
      if (version === undefined) return;
      await restoreTo(
        store.restore?.bind(store, version),
        `Restored v${String(version)} as a draft`,
      );
    },
    agentChange,
    remoteChange,
    keepAgentChanges: () => {
      if (newestAgentRevision !== null) setKeptRevision(newestAgentRevision);
    },
    undoAgentChanges: async () => {
      const failed = "Couldn't undo the Agent's changes: ";
      if (onlyAgent) {
        // The head still lists what was just undone until it is read again.
        if (
          await restoreTo(
            store.restoreBeforeAgent?.bind(store),
            "Undid the Agent's changes",
            failed,
          )
        )
          setKeptRevision(newestAgentRevision);
        return;
      }
      if (head?.liveVersion == null) return;
      await restoreTo(
        store.restore?.bind(store, head.liveVersion),
        `Undid the Agent's changes, back to v${String(head.liveVersion)}`,
        failed,
      );
    },
    published,
    versionError,
    retrySave: () => {
      setRetryWaiting(false);
    },
    refreshCatalog: () => {
      setCatalogAttempt((attempt) => attempt + 1);
    },
    refreshHistory: () => {
      setHistoryAttempt((attempt) => attempt + 1);
    },
    reload: () => {
      setVersion(undefined);
      setRestoreError(null);
      setRestoreNotice(null);
      setLoadAttempt((attempt) => attempt + 1);
    },
  };
}
