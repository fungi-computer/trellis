import { Button } from "@fungi.computer/caps/components/button";
import { CopyField } from "@fungi.computer/caps/components/copy-field";
import { Field } from "@fungi.computer/caps/components/field";
import { Select } from "@fungi.computer/caps/components/select";
import type { WebhookSender, WebhookState } from "./webhook-control.js";

const senders = [
  { id: "standard-webhooks", label: "Standard Webhooks" },
  { id: "github", label: "GitHub" },
] as const satisfies readonly { id: WebhookSender; label: string }[];
const senderLabel = (id: WebhookSender) =>
  senders.find((sender) => sender.id === id)?.label ?? id;
const outcomes = {
  started: "started a run",
  ignored: "was filtered out",
  refused: "did not start a run",
} as const;

/** Chosen before the first switch on: the key is made for this sender. */
export function WebhookSenderField({
  value,
  disabled,
  onChange,
}: Readonly<{
  value: WebhookSender;
  disabled: boolean;
  onChange: (sender: WebhookSender) => void;
}>) {
  return (
    <Field
      label="Webhook sender"
      description="How the service that calls this webhook signs its requests."
    >
      <Select
        className="select-sm"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const chosen = senders.find(
            (sender) => sender.id === event.currentTarget.value,
          );
          if (chosen) onChange(chosen.id);
        }}
      >
        {senders.map((sender) => (
          <option key={sender.id} value={sender.id}>
            {sender.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Where to send events, the new key once, and what became of the last one. */
export function WebhookDetails({
  name,
  webhook,
  disabled,
  onNewKey,
  onRefresh,
}: Readonly<{
  name: string;
  webhook: WebhookState;
  disabled: boolean;
  onNewKey: () => void;
  onRefresh: () => void;
}>) {
  const last = webhook.lastDelivery;
  // The host keeps one earlier key at a time, so the next change waits for it.
  const overlap =
    webhook.previousExpiresAt !== null && webhook.previousExpiresAt > Date.now()
      ? new Date(webhook.previousExpiresAt).toLocaleString()
      : null;
  return (
    <div
      role="group"
      aria-label={`${name} webhook`}
      className="flex flex-col gap-xs pb-sm"
    >
      <CopyField fieldLabel="Address" value={webhook.url} />
      {webhook.secret === undefined ? null : (
        <div role="status" className="flex flex-col gap-2xs">
          <CopyField fieldLabel="Signing key" value={webhook.secret} />
          <p className="text-sm">Save this key now. It is not shown again.</p>
        </div>
      )}
      <p className="text-sm text-(--stipe-fg-muted)">
        {`Signed by ${senderLabel(webhook.verifier)}. `}
        {last
          ? `Last request, ${new Date(last.receivedAt).toLocaleString()}: ${outcomes[last.status]}.`
          : "No accepted request in the last day. If the sender gets a 403, check its signing key."}
        {overlap === null
          ? ""
          : ` The earlier signing key also works until ${overlap}; you can make another one after that.`}
      </p>
      <div className="flex flex-wrap gap-xs">
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={onRefresh}
        >
          Check for requests
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || overlap !== null}
          onClick={onNewKey}
        >
          New signing key
        </Button>
      </div>
    </div>
  );
}
