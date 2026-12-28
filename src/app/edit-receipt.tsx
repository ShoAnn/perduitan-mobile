import { TransactionForm } from '@/components/form/transaction-form';

/** Kind-neutral edit form for a shared receipt; saving returns to shared-receipt. */
export default function EditReceiptScreen() {
  return <TransactionForm receiptEdit />;
}
