import Link from 'next/link';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger';

const base =
  'inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-lg font-semibold text-[0.98rem] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55 select-none';
const variants: Record<Variant, string> = {
  primary: 'bg-ink text-sheet hover:bg-[#22355a] active:bg-[#0f1a2c]',
  secondary: 'bg-sheet text-ink border border-rule-strong hover:border-ink',
  quiet: 'text-cond underline underline-offset-4 px-1 min-h-11 hover:text-ink',
  danger: 'bg-unmet text-sheet hover:bg-[#8a2725]',
};

export function buttonClass(variant: Variant = 'primary', extra = '') {
  return `${variant === 'quiet' ? 'inline-flex items-center gap-2 min-h-11 px-1 font-semibold' : base} ${variants[variant]} ${extra}`;
}

export function Button({ variant = 'primary', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type="button" {...rest} className={buttonClass(variant, className)} />;
}

export function LinkButton({ href, variant = 'primary', className = '', children }: { href: string; variant?: Variant; className?: string; children: ReactNode }) {
  return (
    <Link href={href} className={buttonClass(variant, `no-underline ${className}`)}>
      {children}
    </Link>
  );
}
