"use client";

import { useFormStatus } from "react-dom";

/** Submit button that disables itself while its form's server action runs, so a slow request is never sent twice. */
export function PendingButton({ label, pendingLabel, className, disabled }: { label: string; pendingLabel?: string; className?: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={disabled || pending} aria-busy={pending}>
      {pending ? (
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
          {pendingLabel ?? "Working…"}
        </span>
      ) : (
        label
      )}
    </button>
  );
}
