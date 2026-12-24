import { ActionRow } from "@fungi.computer/caps/components/action-row";
import { DataList, DataRow } from "@fungi.computer/caps/components/data-list";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@fungi.computer/caps/components/dialog";
import { versionRelativeTime } from "../history/relative-time.js";

export type HistoryVersion = Readonly<{
  version: number;
  title: string;
  createdAt: string;
}>;

/**
 * The published versions of this workflow, as a list to open one from. It
 * replaces the header's version crumb: a version is something you open from
 * the menu, never a place in the path.
 */
export function VersionHistory({
  open,
  onOpenChange,
  versions,
  viewing,
  onChoose,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  versions: readonly HistoryVersion[];
  /** The version open read-only, or undefined while the draft is open. */
  viewing: number | undefined;
  /** "draft" or a published version number. */
  onChoose: (value: string) => void;
}) {
  const choose = (value: string) => {
    onChoose(value);
    onOpenChange(false);
  };
  if (!open) return null;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader closeLabel="Close version history">
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription>
            Open a published version to read it. Restore it from there.
          </DialogDescription>
        </DialogHeader>
        <DataList density="compact" aria-label="Versions">
          <DataRow>
            <ActionRow
              appearance="plain"
              density="compact"
              variant="ghost"
              aria-current={viewing === undefined ? "true" : undefined}
              onClick={() => {
                choose("draft");
              }}
              label="Current draft"
            />
          </DataRow>
          {versions.map((item) => (
            <DataRow key={item.version} data-version={item.version}>
              <ActionRow
                appearance="plain"
                density="compact"
                variant="ghost"
                aria-current={viewing === item.version ? "true" : undefined}
                onClick={() => {
                  choose(String(item.version));
                }}
                label={`v${String(item.version)} · ${item.title}`}
                trailing={
                  <time dateTime={item.createdAt}>
                    {versionRelativeTime(item.createdAt)}
                  </time>
                }
              />
            </DataRow>
          ))}
        </DataList>
      </DialogContent>
    </Dialog>
  );
}
