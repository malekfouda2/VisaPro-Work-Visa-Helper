'use client';

import type { ClassificationStatus } from '@visapath/schema';
import { STATUS_TONE } from '@/lib/results';
import { useI18n } from '../i18n';

const GLYPH: Record<string, string> = { met: '✓', cond: '→', review: '§', unknown: '?', unmet: '✕', muted: '–' };

export function StatusStamp({ status, index = 0, land = false }: { status: ClassificationStatus; index?: number; land?: boolean }) {
  const { m } = useI18n();
  const tone = STATUS_TONE[status];
  return (
    <span className="stamp" data-tone={tone} data-land={land} style={{ ['--i' as string]: index }}>
      <span aria-hidden="true">{GLYPH[tone]}</span>
      {m.results.stamps[status]}
    </span>
  );
}
