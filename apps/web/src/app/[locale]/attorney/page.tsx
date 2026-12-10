import { Suspense } from 'react';
import { AttorneyShare } from '@/components/attorney/AttorneyShare';

export default function Attorney() {
  return (
    <Suspense>
      <AttorneyShare />
    </Suspense>
  );
}
