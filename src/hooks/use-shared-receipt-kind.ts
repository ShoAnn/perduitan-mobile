import { useState } from 'react';
import Storage from 'expo-sqlite/kv-store';

import type { ReceiptKind } from '@/utils/receipt-parser';

/** `ask` keeps the expense/income prompt; the others import automatically. */
export const SHARED_RECEIPT_KINDS = ['ask', 'expense', 'income'] as const;
export type SharedReceiptKind = (typeof SHARED_RECEIPT_KINDS)[number];

/** Key under which the shared-receipt import mode is persisted. */
export const APP_SHARED_RECEIPT_KIND_KEY = 'app.sharedReceiptKind';

function isSharedReceiptKind(value: unknown): value is SharedReceiptKind {
  return value === 'ask' || value === 'expense' || value === 'income';
}

/** Persisted choice, defaulting to asking which transaction type it is. */
function initialSharedReceiptKind(): SharedReceiptKind {
  try {
    const saved = Storage.getItemSync(APP_SHARED_RECEIPT_KIND_KEY);
    if (isSharedReceiptKind(saved)) {
      return saved;
    }
  } catch (error) {
    console.error('Failed to load the shared receipt mode', error);
  }

  return 'ask';
}

/** Persisted shared-receipt import mode and its setter. */
export function useSharedReceiptKind(): [
  SharedReceiptKind,
  (kind: SharedReceiptKind) => void,
] {
  const [kind, setKindState] = useState<SharedReceiptKind>(initialSharedReceiptKind);

  const setKind = (next: SharedReceiptKind) => {
    setKindState(next);
    Storage.setItem(APP_SHARED_RECEIPT_KIND_KEY, next).catch((error: unknown) => {
      console.error('Failed to save the shared receipt mode', error);
    });
  };

  return [kind, setKind];
}

/** The receipt kind to import without asking, or null when the prompt is wanted. */
export function sharedReceiptKindToImport(kind: SharedReceiptKind): ReceiptKind | null {
  return kind === 'ask' ? null : kind;
}
