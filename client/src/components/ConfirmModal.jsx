import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";
export default function ConfirmModal({
  open,
  title = "Are you sure?",
  message,
  children,
  confirmText = "Confirm",
  cancelText = "Cancel",
  loading = false,
  danger = false,
  confirmDisabled = false,
  manageFocus = false,
  onConfirm,
  onCancel,
}) {
  const dialogRef = useRef(null);
  useEffect(() => {
    if (!open || !manageFocus || typeof document === "undefined") return;
    const previous = document.activeElement;
    dialogRef.current?.focus();
    return () => { if (previous?.isConnected) previous.focus?.(); };
  }, [open, manageFocus]);

  function handleDialogKeyDown(event) {
    if (!manageFocus) return;
    if (event.key === "Escape" && !loading) {
      event.preventDefault();
      event.stopPropagation();
      onCancel?.();
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(dialogRef.current?.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    ) || []).filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0 && !element.matches(':disabled'));
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  }

  if (!open || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[99998] bg-slate-900/40 backdrop-blur-[2px]"
        onClick={() => {
          if (!loading) {
            onCancel?.();
          }
        }}
      />

      <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          onKeyDown={handleDialogKeyDown}
          className="max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div
                className={`rounded-xl p-2 ${
                  danger ? "bg-red-50 text-red-600" : "bg-blue-50 text-blue-600"
                }`}
              >
                <AlertTriangle size={22} />
              </div>

              <div>
                <h3 className="text-lg font-bold text-slate-900">{title}</h3>

                {message && (
                  <div className="mt-2 text-sm font-medium text-slate-600">
                    {message}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                if (!loading) {
                  onCancel?.();
                }
              }}
              disabled={loading}
              aria-label="Close dialog"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X size={18} />
            </button>
          </div>

          {children && <div className="mt-5">{children}</div>}

          <div className="mt-6 flex justify-end gap-3">
            {cancelText && (
              <button
                type="button"
                onClick={() => {
                  if (!loading) {
                    onCancel?.();
                  }
                }}
                disabled={loading}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
              >
                {cancelText}
              </button>
            )}

            <button
              type="button"
              onClick={onConfirm}
              disabled={loading || confirmDisabled}
              className={`rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
                danger
                  ? "bg-red-600 hover:bg-red-700"
                  : "bg-blue-600 hover:bg-blue-700"
              }`}
            >
              {loading ? "Please wait..." : confirmText}
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
