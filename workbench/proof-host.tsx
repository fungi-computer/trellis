import { parseNavigationStateInput } from "@fungi.computer/agar/host-contract";
import { useSyncExternalStore } from "react";
import {
  type AppBackHandler,
  type AppForwardHandler,
  type AppNavigationActivationHandler,
  type AppNavigationState,
  type HostNavigation,
} from "@fungi.computer/agar";
import { WindowHeader } from "@fungi.computer/caps/components/window";

/**
 * The window header a host draws for Trellis, for browser proofs that mount
 * the App without a shell: the same Caps WindowHeader the Tourtois pane uses,
 * fed by what the App publishes and relaying crumb and command activations.
 */
export function createProofHost() {
  let state: AppNavigationState = { canGoBack: false, canGoForward: false };
  let back: AppBackHandler | undefined;
  let forward: AppForwardHandler | undefined;
  let activate: AppNavigationActivationHandler | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const rejected: AppNavigationState[] = [];
  const navigation: HostNavigation = {
    publish: (next) => {
      // As a real host does: a report it cannot read changes nothing.
      try {
        parseNavigationStateInput(next);
      } catch (cause) {
        rejected.push(next);
        return Promise.reject(
          cause instanceof Error ? cause : new Error("Header refused"),
        );
      }
      state = next;
      for (const listener of listeners) listener();
      return Promise.resolve();
    },
    onBack: (handler) => {
      back = handler;
      return () => {
        back = undefined;
      };
    },
    onForward: (handler) => {
      forward = handler;
      return () => {
        forward = undefined;
      };
    },
    onActivate: (handler) => {
      activate = handler;
      return () => {
        activate = undefined;
      };
    },
  };
  function ProofHeader() {
    // Tourtois keeps a tiled phone window's bar to one row; so does this one.
    const phone = useSyncExternalStore(
      (listener) => {
        const query = globalThis.matchMedia("(max-width: 640px)");
        query.addEventListener("change", listener);
        return () => {
          query.removeEventListener("change", listener);
        };
      },
      () => globalThis.matchMedia("(max-width: 640px)").matches,
    );
    const current = useSyncExternalStore(subscribe, () => state);
    return (
      <WindowHeader
        title="Trellis"
        data-phone-compact={phone || undefined}
        popover={document.body}
        {...(current.views === undefined ? {} : { views: current.views })}
        {...(current.view === undefined ? {} : { view: current.view })}
        onView={(viewId) => {
          void activate?.({ kind: "view", viewId });
        }}
        {...(current.crumbs === undefined ? {} : { crumbs: current.crumbs })}
        {...(current.primary === undefined ? {} : { primary: current.primary })}
        {...(current.menu === undefined ? {} : { menu: current.menu })}
        {...(current.status === undefined ? {} : { status: current.status })}
        {...(current.canGoBack || current.canGoForward
          ? {
              back: {
                label: "Back in Trellis",
                disabled: !current.canGoBack,
                onBack: () => {
                  void back?.();
                },
              },
              forward: {
                label: "Forward in Trellis",
                disabled: !current.canGoForward,
                onForward: () => {
                  void forward?.();
                },
              },
            }
          : {})}
        onCrumb={(crumbId, siblingId) => {
          void activate?.(
            siblingId === undefined
              ? { kind: "crumb", crumbId }
              : { kind: "crumb", crumbId, siblingId },
          );
        }}
        onAction={(actionId) => {
          void activate?.({ kind: "action", actionId });
        }}
      />
    );
  }
  return {
    navigation,
    /** Header reports the host refused. */
    rejected: () => rejected,
    ProofHeader,
    /** What the App last published to the header. */
    published: () => state,
    /** Press the header's Back, as the person does. */
    goBack: () => back?.(),
    /** Press the header's Forward, as the person does. */
    goForward: () => forward?.(),
    /** Do what the person does in the header: choose a crumb, sibling or command. */
    activate: (activation: Parameters<AppNavigationActivationHandler>[0]) =>
      activate?.(activation),
  };
}
