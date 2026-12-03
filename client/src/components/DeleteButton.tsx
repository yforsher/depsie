import type { ReactNode } from 'react';
import { ConfirmDialog } from './ConfirmDialog';

interface Props {
  label: string;
  message: ReactNode;
  onConfirm: () => void;
  onOpen: () => void;
  pending: boolean;
  error: Error | null;
}

// Deleting a report cannot be undone, so it asks in a dialog first. The error shows in the dialog,
// since the modal covers the page; onOpen clears the last attempt's error.
export function DeleteButton({ label, message, onConfirm, onOpen, pending, error }: Props) {
  return (
    <ConfirmDialog
      trigger={label}
      title="Delete this report?"
      confirmLabel="Delete report"
      confirmDisabled={pending}
      onConfirm={onConfirm}
      onOpen={onOpen}
    >
      <p>{message}</p>
      {error && (
        <p className="error-text" role="alert">
          {error.message}
        </p>
      )}
    </ConfirmDialog>
  );
}
