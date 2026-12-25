import { Button } from "@fungi.computer/caps/components/button";
import { Skeleton } from "@fungi.computer/caps/components/skeleton";

const rows = [0, 1, 2, 3];

/**
 * Trellis's one wait, from its first frame to the list: a toolbar and rows at
 * the places the list draws them. `message` is for people who cannot see it;
 * a wait that is slow says so in words and offers Retry.
 */
export function WorkflowsHomeLoading({
  message,
  slow = false,
  onRetry,
}: {
  message: string;
  slow?: boolean;
  onRetry?: () => void;
}) {
  return (
    <main className="wf-page wf-home">
      <div role="status" data-workflows-loading>
        <span className="sr-only">{message}</span>
        <div className="wf-home-loading" aria-hidden="true">
          <Skeleton className="wf-home-loading-toolbar" />
          {rows.map((row) => (
            <div key={row} className="wf-home-loading-row">
              <Skeleton />
            </div>
          ))}
        </div>
        {slow ? <p>Loading is taking longer than usual.</p> : null}
      </div>
      {slow && onRetry ? (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </main>
  );
}
