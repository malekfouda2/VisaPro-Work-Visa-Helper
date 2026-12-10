import { Suspense } from 'react';
import { ConsentForm } from '@/components/consent/ConsentForm';

export default function Start() {
  return (
    <Suspense>
      <ConsentForm />
    </Suspense>
  );
}
