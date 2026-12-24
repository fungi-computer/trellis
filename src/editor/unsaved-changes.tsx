import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@fungi.computer/caps/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@fungi.computer/caps/components/dialog";

/** What a window asks an open editor before the editor goes away. */
export type EditorGuard = Readonly<{
  unsaved: () => boolean;
  /** Save, or ask the person; `true` when the editor may go. */
  leave: () => Promise<boolean>;
}>;

/**
 * Keeps edits from being dropped with the editor. Leaving saves them first; only
 * when that fails is the person asked, and a browser reload asks in its own words.
 */
export function useUnsavedGuard(
  state: Readonly<{ unsaved: boolean; saveNow: () => Promise<boolean> }>,
  onGuard: ((guard: EditorGuard | null) => void) | undefined,
) {
  const { unsaved, saveNow } = state;
  const dirty = useRef(unsaved);
  dirty.current = unsaved;
  const answer = useRef<((leave: boolean) => void) | null>(null);
  const [asking, setAsking] = useState(false);
  const settle = useCallback((leave: boolean) => {
    setAsking(false);
    answer.current?.(leave);
    answer.current = null;
  }, []);
  useEffect(() => {
    if (!onGuard) return;
    onGuard({
      unsaved: () => dirty.current,
      leave: async () => {
        if (!dirty.current || (await saveNow())) return true;
        // Asked twice (close, then close again): the newest question stands.
        answer.current?.(false);
        return new Promise<boolean>((resolve) => {
          answer.current = resolve;
          setAsking(true);
        });
      },
    });
    return () => {
      onGuard(null);
      answer.current?.(true);
      answer.current = null;
    };
  }, [onGuard, saveNow]);
  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => {
      window.removeEventListener("beforeunload", ask);
    };
  }, [unsaved]);
  return { asking, settle };
}

export function LeaveDialog({
  asking,
  settle,
}: ReturnType<typeof useUnsavedGuard>) {
  return (
    <Dialog
      open={asking}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
    >
      <DialogContent keepMounted={false}>
        <DialogHeader>
          <DialogTitle>Leave without saving?</DialogTitle>
          <DialogDescription>
            Your latest changes to this workflow could not be saved. If you
            leave now, they are lost.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              settle(true);
            }}
          >
            Leave without saving
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              settle(false);
            }}
          >
            Keep editing
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The draft was saved elsewhere while this window had edits: pick one version. */
export function ConflictDialog({
  open,
  onOpenChange,
  byAgent,
  onKeep,
  onUseNewer,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  byAgent: boolean;
  onKeep: () => void;
  onUseNewer: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent keepMounted={false}>
        <DialogHeader>
          <DialogTitle>Which version do you want to keep?</DialogTitle>
          <DialogDescription>
            {byAgent
              ? "An Agent saved a newer version of this draft"
              : "This draft was saved in another window"}{" "}
            while you were editing here. The version you don’t choose is
            replaced.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
              onUseNewer();
            }}
          >
            Use the other version
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onOpenChange(false);
              onKeep();
            }}
          >
            Keep my version
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
