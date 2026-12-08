import { Button } from "@fungi.computer/caps/components/button";
import { Status } from "@fungi.computer/caps/components/status";

/**
 * Trellis keeps and versions workflows in Git. Until that is approved the
 * templates still show; this one row says so and approves it in place, and the
 * same approval is asked when a workflow is first saved or run.
 */
export function GitAccessRow({
  pending,
  onApprove,
}: {
  pending: boolean;
  onApprove: () => void;
}): React.JSX.Element {
  return (
    <div className="wf-git-access" role="status">
      <Status glyph="dot" tone="warning" />
      <span className="wf-git-access-copy">
        Approve Git access to save and run workflows.
      </span>
      <Button size="sm" variant="outline" loading={pending} onClick={onApprove}>
        Approve
      </Button>
    </div>
  );
}
