'use client';

import { useI18n } from '@/components/i18n';
import { LinkButton } from '@/components/ui/Button';

export default function NotFound() {
  const { m, href } = useI18n();
  return (
    <div className="max-w-xl">
      <h1 className="text-[2rem] font-extrabold">{m.errors.notFound}</h1>
      <LinkButton href={href('/')} className="mt-6">
        {m.nav.home}
      </LinkButton>
    </div>
  );
}
