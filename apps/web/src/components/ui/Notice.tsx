import type { ReactNode } from 'react';

type Tone = 'info' | 'warning' | 'error' | 'success';
const tones: Record<Tone, string> = {
  info: 'border-cond/40 bg-[#e8eef8]',
  warning: 'border-unknown/50 bg-[#f6efdc]',
  error: 'border-unmet/50 bg-[#f7e6e4]',
  success: 'border-met/40 bg-[#e3f0e8]',
};

/** Status messages. Errors are announced immediately; other notices politely. */
export function Notice({ tone = 'info', children, className = '' }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`border-s-4 rounded-md px-4 py-3 text-[0.97rem] ${tones[tone]} ${className}`}
    >
      {children}
    </div>
  );
}
