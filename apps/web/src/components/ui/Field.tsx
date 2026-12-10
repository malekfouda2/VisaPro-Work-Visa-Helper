import { useId, type ReactNode } from 'react';

/** Visible label always; help and error are tied to the control with aria-describedby. */
export function Field({
  label,
  help,
  error,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  error?: string | null;
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [helpId, errId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      {help ? (
        <p id={helpId} className="text-ink-2 text-[0.94rem] -mt-0.5">
          {help}
        </p>
      ) : null}
      {children({ id, describedBy, invalid: !!error })}
      {error ? (
        <p id={errId} className="text-unmet text-[0.94rem] font-medium">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const inputClass =
  'w-full min-h-11 rounded-md border border-rule-strong bg-sheet px-3 py-2 text-ink placeholder:text-ink-2/70 aria-[invalid=true]:border-unmet';
