import { useSyncExternalStore } from "react";

/**
 * Where the mother's care-team note goes. The chat registers a slot above its composer so the note takes
 * real space there and can never cover the input or Send; on other pages the note is a toast at the top.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** Ref callback for the chat's slot element. */
export function setMotherNoteSlot(node: HTMLElement | null): void {
  slot = node;
  listeners.forEach((notify) => notify());
}

export function useMotherNoteSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => slot,
  );
}
