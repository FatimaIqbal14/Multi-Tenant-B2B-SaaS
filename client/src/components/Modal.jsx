import { useEffect, useId, useRef } from 'react';

/**
 * Accessible dialog built on the native <dialog> element: focus trapping, Esc to close and the
 * backdrop come from the browser. Bottom sheet on phones, centred card from `sm` up.
 */
export default function Modal({ title, onClose, children, footer, canClose }) {
  const ref = useRef(null);
  const closing = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      closing.current = true;
      document.body.style.overflow = '';
      if (dialog.open) dialog.close();
    };
  }, []);

  const close = () => { if (!closing.current) onClose(); };
  // `canClose` (optional) can veto closing, e.g. to confirm before discarding unsynced work.
  const requestClose = () => { if (!canClose || canClose()) close(); };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={close}
      onCancel={(e) => { if (canClose && !canClose()) e.preventDefault(); }}   // Escape
      onClick={(e) => { if (e.target === ref.current) requestClose(); }}       // click on the backdrop
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none flex-col rounded-t-2xl bg-white p-0 text-ink shadow-2xl
                 backdrop:bg-ink/50 open:flex sm:m-auto sm:max-w-lg sm:rounded-2xl"
    >
      <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
        <h2 id={titleId} className="text-lg font-semibold leading-snug">{title}</h2>
        <button type="button" onClick={requestClose} aria-label="Close"
          className="-mr-2 -mt-1 rounded-lg px-2.5 py-1 text-2xl leading-none text-ink/50 hover:bg-mist hover:text-ink">×</button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
      {footer && <div className="border-t border-line px-5 py-4 sm:px-6">{footer}</div>}
    </dialog>
  );
}
