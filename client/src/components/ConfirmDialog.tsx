import { useId, useRef, type ReactNode } from 'react';

interface Props {
  trigger: string;
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  onOpen?: () => void;
  confirmDisabled?: boolean;
  children: ReactNode;
}

// A destructive action behind a native modal dialog, which handles focus, Esc and the backdrop.
// Cancel comes first, so it is what the dialog focuses when there is no field to type in.
export function ConfirmDialog(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  return (
    <>
      <button
        type="button"
        className="danger-outline-button"
        onClick={() => {
          props.onOpen?.();
          dialog.current!.showModal();
        }}
      >
        {props.trigger}
      </button>
      <dialog ref={dialog} className="confirm-dialog stack" aria-labelledby={titleId}>
        <h2 id={titleId}>{props.title}</h2>
        {props.children}
        <div className="dialog-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => dialog.current!.close()}
          >
            Cancel
          </button>
          <button
            type="button"
            className="danger-button"
            disabled={props.confirmDisabled}
            onClick={props.onConfirm}
          >
            {props.confirmLabel}
          </button>
        </div>
      </dialog>
    </>
  );
}
