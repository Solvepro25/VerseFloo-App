'use client';

import { Button } from '@versefloo/ui';

export function RetryButton() {
  return (
    <Button variant="dark" size="lg" block onClick={() => window.location.reload()}>
      Try again
    </Button>
  );
}
