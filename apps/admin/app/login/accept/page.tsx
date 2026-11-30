import type { Metadata } from 'next';
import { Suspense } from 'react';
import { brand } from '@versefloo/config';
import { AcceptInviteForm } from './AcceptInviteForm';

export const metadata: Metadata = { title: 'Accept invitation' };

/** Invitation link from the "Admin team" invite email: set a name and password, then set up the authenticator. */
export default function AcceptInvitePage() {
  return (
    <div className="flex min-h-dvh flex-col bg-page nav:flex-row">
      <aside className="box-border flex flex-col bg-maroon p-[24px] text-white nav:min-h-dvh nav:w-[520px] nav:flex-none nav:p-[48px]">
        <div className="flex items-center gap-[10px]">
          <div className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-white font-bold text-maroon" aria-hidden="true">
            {brand.logoLetter}
          </div>
          <span className="text-[18px] font-bold">{brand.name}</span>
        </div>
        <div className="mt-[24px] nav:mt-auto">
          <div className="text-[28px] font-bold leading-[1.2] nav:text-[36px]">Admin console</div>
          <p className="m-0 mt-[12px] max-w-[380px] text-[15px] leading-[1.5]">You were invited to help run {brand.name}. Choose a password, then set up your authenticator app.</p>
        </div>
      </aside>
      <main id="main" className="flex flex-1 items-center justify-center p-[16px]">
        <Suspense>
          <AcceptInviteForm />
        </Suspense>
      </main>
    </div>
  );
}
