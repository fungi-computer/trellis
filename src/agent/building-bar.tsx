import { Button } from "@fungi.computer/caps/components/button";
import { Loader } from "@fungi.computer/caps/components/loader";

/** One line while an Agent builds: who, how many saves, and Stop (or Done once it goes quiet after saving). */
export function BuildingBar({
  who,
  saves,
  quiet,
  onOpenChat,
  onEnd,
}: {
  who: string;
  saves: number;
  quiet: boolean;
  /** Open the Agent's chats, where a question it asked waits. */
  onOpenChat?: (() => void) | undefined;
  onEnd: () => void;
}) {
  const done = quiet && saves > 0;
  const stuck = quiet && saves === 0;
  return (
    <p
      className="wf-ask-building"
      role="status"
      data-stuck={stuck || undefined}
    >
      {done ? null : <Loader decorative size="sm" />}
      <strong>{`${who} ${done ? "seems done" : "is building"}`}</strong>
      <span className="wf-muted">
        {saves === 0
          ? stuck
            ? "No saves yet · it may be waiting for you in its chat"
            : "Waiting for its first save"
          : `${String(saves)} ${saves === 1 ? "save" : "saves"}${quiet ? "" : " so far"}`}
      </span>
      {stuck && onOpenChat ? (
        <Button size="sm" variant="outline" onClick={onOpenChat}>
          Open Grove
        </Button>
      ) : null}
      <Button
        className="wf-ask-end"
        size="sm"
        variant="outline"
        onClick={onEnd}
      >
        {done ? "Done" : "Stop"}
      </Button>
    </p>
  );
}
