import { useEffect, useRef, type ReactNode } from 'react';
export function Panel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    const d = ref.current;
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="workspace-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-label={title}
    >
      <div className="dialog-heading">
        <strong>{title}</strong>
        <button onClick={onClose} aria-label={'关闭' + title}>
          ×
        </button>
      </div>
      <div className="dialog-content">{children}</div>
    </dialog>
  );
}
