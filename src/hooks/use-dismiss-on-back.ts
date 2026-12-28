import { usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

/**
 * Permanent back rule: while a custom picker/selector/panel is open, the
 * first back press (hardware, header, or gesture) only dismisses it; the
 * next press navigates. Every screen with a custom panel must route its
 * open state through this hook instead of hand-rolling `usePreventRemove`
 * or a hardware-only `BackHandler`. React Native `Modal`s satisfy the rule
 * via `onRequestClose`; the system keyboard is exempt (Android dismisses
 * it natively).
 *
 * The returned dismiss must be used for imperative closes (save flows):
 * it flips the open state to false and calls `disablePrevention` in the
 * same handler, per the Expo Router contract. Calling `repeat()` or
 * navigating while the `preventRemove` prop is still true desyncs the
 * prevention registry and warns ("screen is no longer protected").
 */
export function useDismissOnBack(isOpen: boolean, onDismiss: () => void) {
  // Mirrors for the removal-prevention callback: it must tell a user back
  // press apart from programmatic navigation dispatched synchronously
  // right after the returned dismiss runs.
  const isOpenRef = useRef(isOpen);
  const onDismissRef = useRef(onDismiss);
  const disablePreventionRef = useRef<() => void>(() => {});

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  const dismiss = useCallback(() => {
    isOpenRef.current = false;
    onDismissRef.current();
    disablePreventionRef.current();
  }, []);

  const disablePrevention = usePreventRemove(isOpen, ({ data: { action }, repeat }) => {
    const isBackAction =
      action.type === 'GO_BACK' ||
      action.type === 'POP' ||
      action.type === 'POP_TO_TOP';
    if (!isBackAction || !isOpenRef.current) {
      // Non-back removal (or a panel already dismissed imperatively):
      // sync state/prevention first, then let the action proceed.
      dismiss();
      repeat();
      return;
    }
    dismiss();
  });

  useEffect(() => {
    disablePreventionRef.current = disablePrevention;
  }, [disablePrevention]);

  return dismiss;
}
