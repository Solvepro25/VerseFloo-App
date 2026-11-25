import Link from 'next/link';
import { ButtonLink, Card } from '@versefloo/ui';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import type { LegalDoc } from '@/lib/legal';
import { LegalToc, LegalTocSelect } from './LegalToc';

/** Privacy (78/79/80), Terms (81/82/83) and Refund (84/85/86) share this layout. */
export function LegalPage({ doc }: { doc: LegalDoc }) {
  const toc = doc.sections.map((s) => ({ id: s.id, label: s.heading }));
  return (
    <>
      <SiteHeader />
      <main id="main">
        <section className="box-border min-h-[270px] border-b border-line bg-white px-[24px] py-[36px] md:min-h-[250px] md:px-[40px] md:py-[44px] lg:min-h-[270px] lg:px-[80px] lg:py-[56px]">
          <nav aria-label="Breadcrumb" className="vf-muted mb-[12px] text-[13px]">
            <Link href="/" className="text-muted no-underline hover:underline">
              Home
            </Link>{' '}
            / <span aria-current="page">{doc.title}</span>
          </nav>
          <h1 className="m-0 text-[30px] font-bold leading-[1.15] md:text-[38px] lg:text-[44px]">{doc.title}</h1>
          <div className="vf-muted mb-[12px] mt-[8px] text-[14px]">Last updated {doc.updated}</div>
          <p className="m-0 max-w-full text-[16px] leading-[24px] text-muted-2 lg:max-w-[640px]">{doc.intro}</p>
        </section>
        <section className="box-border bg-page px-[24px] py-[40px] md:px-[40px] md:py-[64px] lg:px-[80px] lg:py-[56px]">
          <div className="lg:flex lg:items-start lg:gap-[40px]">
            <Card className="mb-[16px] px-[20px] py-[16px] md:hidden">
              <LegalTocSelect items={toc} />
            </Card>
            <Card className="mb-[20px] hidden md:block lg:sticky lg:top-[96px] lg:mb-0 lg:w-[280px] lg:flex-none">
              <h2 className="m-0 mb-[8px] text-[14px] font-bold">On this page</h2>
              <LegalToc items={toc} />
            </Card>
            <Card as="article" className="p-[20px] md:p-[32px] lg:flex-1 lg:p-[40px]">
              {doc.sections.map((s, i) => (
                <section
                  key={s.id}
                  id={s.id}
                  aria-labelledby={`${s.id}-h`}
                  className={
                    'box-border min-h-[260px] scroll-mt-[96px] md:min-h-[176px] lg:min-h-[168px] ' +
                    (i > 0 ? 'border-t border-line pt-[22px]' : '')
                  }
                >
                  <h2 id={`${s.id}-h`} className="m-0 text-[20px] font-bold leading-[28px]">
                    {s.heading}
                  </h2>
                  {s.paragraphs.map((p, j) => (
                    <p key={j} className="m-0 mt-[10px] text-[16px] leading-[24px] text-muted-2 md:leading-[26px]">
                      {p}
                    </p>
                  ))}
                </section>
              ))}
            </Card>
          </div>
          <Card className="mt-[24px] flex min-h-[140px] flex-col justify-center gap-[12px] px-[28px] py-[20px] md:min-h-[120px] md:flex-row md:items-center md:justify-between">
            <div>
              <div className="text-[18px] font-bold">Questions about this page?</div>
              <div className="vf-muted text-[14px]">Our support team will help.</div>
            </div>
            <ButtonLink href="/#support" variant="dark" className="h-[44px] rounded-[12px] px-[24px] text-[15px] max-md:self-start">
              Contact support
            </ButtonLink>
          </Card>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
