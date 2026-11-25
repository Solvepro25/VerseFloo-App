import { brand } from '@versefloo/config';
import { SectionHead } from '@versefloo/ui';
import faq from '@/content/faq.json';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import { FaqList, PricingCards } from '@/components/home/Interactive';
import {
  BibleVersions,
  ClosingCta,
  Hero,
  HowItWorks,
  LiveServices,
  Section,
  SongLibrary,
  Support,
  WhatItDoes,
} from '@/components/home/Sections';

/** Homepage: design screens 75 (1280) · 76 (820) · 77 (390). */
export default function HomePage() {
  const faqItems = faq.items.map((i) => ({ q: i.q.replaceAll('{brand}', brand.name), a: i.a.replaceAll('{brand}', brand.name) }));
  return (
    <>
      <SiteHeader onHome />
      <main id="main">
        <Hero />
        <WhatItDoes />
        <HowItWorks />
        <BibleVersions />
        <SongLibrary />
        <Section id="pricing" labelledBy="pricing-title" className="min-h-[1770px] md:min-h-[854px] lg:min-h-[810px]">
          <SectionHead
            id="pricing-title"
            eyebrow="Pricing"
            title="Pick the plan that fits your services"
            lead="Pay monthly, or annually and get two months free."
          />
          <div className="h-[24px]" />
          <PricingCards />
          <p className="vf-muted m-0 mt-[24px] text-[13px] leading-[20px]">
            Every plan starts with a 7-day free trial: 1 hour of talk time and 1 Bible version, no card. A running service is never cut off. Bible
            versions depend on the licences we hold.
          </p>
        </Section>
        <LiveServices />
        <Section id="faq" labelledBy="faq-title" className="min-h-[996px] md:min-h-[822px] lg:min-h-[674px]">
          <div className="lg:flex lg:gap-[80px]">
            <SectionHead id="faq-title" className="lg:w-[340px] lg:flex-none" eyebrow="FAQ" title="Questions, answered" lead="Can’t find yours? Ask us below." />
            <div className="h-[24px] lg:hidden" />
            <div className="lg:flex-1">
              <FaqList items={faqItems} />
            </div>
          </div>
        </Section>
        <Support />
        <ClosingCta />
      </main>
      <SiteFooter />
    </>
  );
}
