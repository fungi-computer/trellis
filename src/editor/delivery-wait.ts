import * as S from "effect/Schema";
import { appDeliveryPendingSchema } from "@fungi.computer/agar/delivery-pending";

/** Waits between asks while an approved App is still being delivered. */
const deliveryWaits = [500, 1000, 2000, 3000, 5000] as const;

const isDeliveryPending = S.is(appDeliveryPendingSchema);

/**
 * Run a read that may land just after the owner approved access, while the
 * Hub is still delivering it: that is a wait, not a failure. Anything else, and
 * a delivery still pending after the last wait, is rethrown for the caller to
 * word once.
 */
export async function whileDeliveryPending<T>(
  run: () => Promise<T>,
  isActive: () => boolean,
  waits: readonly number[] = deliveryWaits,
): Promise<T> {
  for (const wait of waits) {
    try {
      return await run();
    } catch (cause) {
      if (!isDeliveryPending(cause) || !isActive()) throw cause;
    }
    await new Promise<void>((resolve) => {
      globalThis.setTimeout(resolve, wait);
    });
    if (!isActive()) break;
  }
  return run();
}
