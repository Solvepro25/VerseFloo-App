import type { Metadata } from 'next';
import { ButtonLink } from '@versefloo/ui';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

/** Design 87 · 88 · 89. */
export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main
        id="main"
        className="box-border flex min-h-[520px] items-center justify-center bg-page px-[24px] py-[56px] md:min-h-[560px] md:px-[40px] md:py-[64px] lg:min-h-[520px] lg:px-[80px] lg:py-[72px]"
      >
        <div className="text-center">
          <div className="text-[72px] font-bold leading-none text-maroon lg:text-[88px]" aria-hidden="true">
            404
          </div>
          <h1 className="mb-[8px] mt-[12px] text-[26px] font-bold">This page could not be found</h1>
          <p className="m-0 mb-[24px] text-[16px] text-muted-2">The link may be old, or the page may have moved.</p>
          <ButtonLink href="/" variant="dark" size="xl">
            Back to the homepage
          </ButtonLink>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
