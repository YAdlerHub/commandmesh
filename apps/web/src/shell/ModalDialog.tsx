import { useEffect, useRef } from 'react';

/**
 * A modal built on the native <dialog>: the browser supplies the focus trap, the inert background
 * and Escape-to-close. Mount it to show it; unmount (or close it) to hide it.
 */
export function ModalDialog({
  label,
  onClose,
  children,
  className = '',
  testId,
}: {
  label: string;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    // Unmounting does not give focus back the way dialog.close() does, so do it by hand.
    const opener = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.open) dialog.showModal();
    return () => opener?.focus?.();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      data-testid={testId}
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop lands on the dialog element itself, not on its content.
        if (e.target === ref.current) ref.current?.close();
      }}
      className={`m-auto rounded-lg border border-line bg-gunmetal p-0 text-titanium backdrop:bg-black/60 ${className}`}
    >
      {children}
    </dialog>
  );
}
