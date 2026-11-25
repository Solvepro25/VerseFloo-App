import type { ReactNode } from 'react';
import { appLinks, brand, isPlaceholder } from '@versefloo/config';
import {
  ButtonLink,
  Card,
  IconBook,
  IconHelp,
  IconMail,
  IconMonitor,
  IconMusic,
  IconPhone,
  IconShield,
  IconSliders,
  Pill,
  SectionHead,
  cx,
} from '@versefloo/ui';
import { ContactForm } from './ContactForm';

/** Section wrapper: padding 56/24 (390) · 64/40 (820) · 72/80 (1280). */
export function Section({
  id,
  tone = 'white',
  className,
  children,
  labelledBy,
}: {
  id?: string;
  tone?: 'white' | 'page' | 'navy' | 'maroon';
  className?: string;
  children: ReactNode;
  labelledBy?: string;
}) {
  const bg = { white: 'bg-white', page: 'bg-page', navy: 'bg-navy', maroon: 'bg-maroon' }[tone];
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={cx('box-border scroll-mt-[64px] px-[24px] py-[56px] md:px-[40px] md:py-[64px] lg:px-[80px] lg:py-[72px]', bg, className)}
    >
      {children}
    </section>
  );
}

/* ───────────── Hero ───────────── */

export function Hero() {
  return (
    <section className="box-border min-h-[840px] bg-white px-[24px] py-[56px] md:min-h-[880px] md:px-[40px] lg:min-h-[660px] lg:px-[80px] lg:py-[40px]">
      <div className="flex h-full flex-col md:items-center md:text-center lg:min-h-[580px] lg:flex-row lg:justify-between lg:text-left">
        <div className="md:w-full md:max-w-[660px] lg:w-[520px]">
          <Pill tone="rose" className="px-[14px] py-[6px] text-[13px]">
            Bible scriptures and worship lyrics
          </Pill>
          <h1 className="mb-[16px] mt-[18px] text-[34px] font-bold leading-[1.1] md:text-[46px] lg:text-[56px]">
            Your church presentation, <span className="text-maroon">automatically.</span>
          </h1>
          <p className="m-0 text-[16px] leading-[1.6] text-muted-2 lg:text-[18px]">
            Let AI listen, understand and display Bible scriptures and worship lyrics on your church screen, while you focus on the ministry.
          </p>
          <div className="mt-[24px] flex flex-col gap-[12px] md:mt-[28px] md:flex-row md:justify-center lg:justify-start">
            <ButtonLink href={appLinks.startTrial} variant="dark" size="xl" className="max-md:w-full">
              Start free trial
            </ButtonLink>
            <ButtonLink href="#how-it-works" size="xl" className="max-md:w-full">
              See how it works
            </ButtonLink>
          </div>
          <div className="vf-muted mt-[16px] text-[13px]">7-day free trial · No card · No password</div>
        </div>
        <div className="h-[32px] md:h-[40px] lg:hidden" />
        <HeroVisual />
      </div>
    </section>
  );
}

/**
 * Overlapping scripture + lyric cards. Sizes are percentages of the design canvas at each
 * breakpoint (342×300 · 700×380 · 540×440) so the composition scales instead of overflowing.
 */
function HeroVisual() {
  return (
    <div
      aria-hidden="true"
      className="relative aspect-[342/300] w-full max-w-[342px] flex-none text-left md:aspect-[700/380] md:max-w-[700px] lg:aspect-[540/440] lg:w-[540px] lg:max-w-none"
    >
      <div className="absolute left-0 top-[9.33%] box-border flex h-[63.33%] w-[93.57%] flex-col justify-between rounded-[20px] bg-maroon p-[20px] text-white md:top-[7.89%] md:h-[71.05%] md:w-[80%] md:p-[28px] lg:top-[8.18%] lg:h-[68.18%] lg:w-[96.3%]">
        <div className="font-serif text-[15px] leading-[1.45] md:text-[20px] lg:text-[22px]">
          For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.
        </div>
        <div className="text-[14px] font-semibold">John 3:16 · KJV</div>
      </div>
      <span className="absolute left-[24px] top-0 z-[2] flex items-center gap-[8px] rounded-[999px] bg-success px-[14px] py-[7px] text-[13px] font-semibold text-white">
        <span className="h-[8px] w-[8px] rounded-full bg-white" />
        Listening
      </span>
      <div className="absolute bottom-0 right-0 box-border flex h-[40%] w-[67.25%] flex-col justify-between rounded-[16px] bg-deep p-[14px] text-white shadow-[0_0_0_6px_#fff] md:h-[36.84%] md:w-[38.57%] md:p-[20px] lg:h-[38.64%] lg:w-[55.56%]">
        <div className="text-[12px] text-mist">Stanza 2 of 4 · Matched 94%</div>
        <div className="font-serif text-[14px] leading-[1.4] md:text-[16px] lg:text-[18px]">’Twas grace that taught my heart to fear</div>
      </div>
    </div>
  );
}

/* ───────────── What it does ───────────── */

function FeatureCard({ icon, iconBg, title, body, chip }: { icon: ReactNode; iconBg: string; title: string; body: string; chip: [string, string] }) {
  return (
    <Card className="min-h-[356px] w-full p-[28px] md:min-h-[360px] md:flex-1 lg:min-h-[320px]">
      <div className={cx('flex h-[44px] w-[44px] items-center justify-center rounded-[12px] text-white', iconBg)}>{icon}</div>
      <h3 className="mb-[8px] mt-[16px] text-[22px] font-bold">{title}</h3>
      <p className="m-0 min-h-[88px] text-[15px] leading-[22px] text-muted-2 md:min-h-[72px] lg:min-h-[48px]">{body}</p>
      <div
        className={cx(
          'mt-[16px] flex h-[90px] items-center justify-between rounded-[12px] px-[20px] font-serif text-[18px] text-white md:h-[96px]',
          iconBg,
        )}
      >
        <span>{chip[0]}</span>
        <span className="font-sans text-[13px] font-semibold">{chip[1]}</span>
      </div>
    </Card>
  );
}

export function WhatItDoes() {
  return (
    <Section id="features" tone="page" labelledBy="features-title" className="min-h-[1054px] md:min-h-[660px] lg:min-h-[606px]">
      <SectionHead id="features-title" eyebrow="What it does" title="Scriptures and lyrics, on screen when you need them" lead="Two jobs, done well." />
      <div className="h-[24px] md:h-[32px]" />
      <div className="flex flex-col gap-[16px] md:flex-row md:gap-[24px]">
        <FeatureCard
          icon={<IconBook size={22} />}
          iconBg="bg-maroon"
          title="Scriptures"
          body={`Say a reference or quote a verse. ${brand.name} finds it, checks it against the Bible text, and shows it. Say “next verse” to move on.`}
          chip={['John 3:16', 'KJV']}
        />
        <FeatureCard
          icon={<IconMusic size={22} />}
          iconBg="bg-deep"
          title="Song lyrics"
          body={`${brand.name} recognises the song as your team sings and follows each stanza on screen. Search the shared library or add your own.`}
          chip={['Stanza 2 of 4', '94% match']}
        />
      </div>
    </Section>
  );
}

/* ───────────── How it works ───────────── */

const steps = [
  ['Open the app', `Open ${brand.name} and tap Speak now.`],
  ['Let it listen', `${brand.name} listens and finds the scripture or song.`],
  ['See it appear', 'It shows on your church screen, ready to read.'],
] as const;

export function HowItWorks() {
  return (
    <Section id="how-it-works" labelledBy="how-title" className="min-h-[710px] md:min-h-[510px] lg:min-h-[476px]">
      <SectionHead id="how-title" eyebrow="How it works" title="Three steps to your first service" lead="No training, no operator." />
      <div className="h-[24px] md:h-[32px]" />
      <ol className="m-0 flex list-none flex-col gap-[12px] p-0 md:flex-row md:gap-[24px]">
        {steps.map(([title, body], i) => (
          <li key={title} className="vf-card flex min-h-[120px] gap-[14px] p-[20px] md:min-h-[210px] md:flex-1 md:flex-col md:gap-0 lg:min-h-[190px]">
            <div className="flex h-[36px] w-[36px] flex-none items-center justify-center rounded-full bg-navy font-bold text-white">{i + 1}</div>
            <div>
              <h3 className="m-0 mb-[4px] text-[18px] font-bold md:mb-[6px] md:mt-[12px]">{title}</h3>
              <p className="m-0 text-[14px] leading-[22px] text-muted-2">{body}</p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}

/* ───────────── Bible versions ───────────── */

const versions = [
  ['KJV', 'King James Version'],
  ['NKJV', 'New King James'],
  ['NIV', 'New International'],
  ['NLT', 'New Living'],
  ['ESV', 'English Standard'],
  ['NASB', 'New American Standard'],
  ['AMP', 'Amplified Bible'],
  ['MSG', 'The Message'],
  ['GNT', 'Good News'],
  ['CSB', 'Christian Standard'],
  ['NET', 'New English'],
  ['CEV', 'Contemporary English'],
] as const;

export function BibleVersions() {
  return (
    <Section id="bible-versions" tone="page" labelledBy="versions-title" className="min-h-[646px] md:min-h-[588px] lg:min-h-[486px]">
      <SectionHead id="versions-title" eyebrow="Bible versions" title="Read it in the version your church uses" lead="Switch version by voice or with one tap." />
      <div className="h-[24px] md:h-[32px]" />
      <ul className="m-0 grid list-none grid-cols-3 gap-[12px] p-0 md:grid-cols-4 md:gap-[16px] lg:grid-cols-6">
        {versions.map(([abbr, name]) => (
          <li
            key={abbr}
            title={name}
            className="vf-card flex h-[56px] min-w-0 flex-col items-center justify-center p-0 md:h-[72px] md:items-start md:px-[16px] md:py-[12px]"
          >
            <div className="text-[18px] font-bold">{abbr}</div>
            <div className="vf-muted hidden w-full truncate md:block">{name}</div>
            <span className="sr-only md:hidden">{name}</span>
          </li>
        ))}
      </ul>
      <div className="vf-muted mt-[20px] text-[13px]">Which versions your church gets depends on your plan and the licences we hold.</div>
    </Section>
  );
}

/* ───────────── Shared song library ───────────── */

const stats = [
  ['48,200', 'songs to search'],
  ['1,240', 'churches sharing'],
  ['Free', 'to search and use'],
] as const;

export function SongLibrary() {
  return (
    <Section tone="navy" labelledBy="library-title" className="min-h-[602px] md:min-h-[402px] lg:min-h-[384px]">
      <div className="lg:flex lg:h-full lg:min-h-[240px] lg:items-center lg:justify-between">
        <SectionHead
          id="library-title"
          tone="dark"
          className="lg:w-[520px]"
          eyebrow="Shared song library"
          title="Search a song. It’s probably already there."
          lead="Churches share songs once, and every church can find them."
        />
        <div className="h-[24px] lg:hidden" />
        <ul className="m-0 flex list-none flex-col gap-[12px] p-0 md:flex-row md:gap-[16px]">
          {stats.map(([n, label]) => (
            <li
              key={label}
              className="box-border h-[84px] rounded-[16px] border border-[rgba(255,255,255,.14)] bg-[rgba(255,255,255,.08)] p-[20px] md:h-[110px] md:flex-1 lg:h-[120px] lg:w-[180px] lg:flex-none"
            >
              <div className="text-[30px] font-bold text-white">{n}</div>
              <div className="text-[14px] text-mist">{label}</div>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

/* ───────────── Built for live services ───────────── */

const pillars = [
  { icon: <IconShield size={22} />, title: 'Verified scripture text', body: 'Verses come from licensed Bible text, never written by AI.' },
  { icon: <IconSliders size={22} />, title: 'You stay in control', body: 'Override anything with one tap, or switch to manual mode.' },
  { icon: <IconMonitor size={22} />, title: 'Works in your browser', body: 'Install it as an app. No password, no special hardware.' },
];

export function LiveServices() {
  return (
    <Section tone="page" labelledBy="live-title" className="min-h-[718px] md:min-h-[490px] lg:min-h-[436px]">
      <SectionHead id="live-title" eyebrow="Built for live services" title="Calm, accurate and in your hands" lead="Made for the people who run Sunday." />
      <div className="h-[24px] md:h-[32px]" />
      <ul className="m-0 flex list-none flex-col gap-[16px] p-0 md:flex-row md:gap-[24px] lg:gap-[40px]">
        {pillars.map((p) => (
          <li key={p.title} className="min-h-[120px] md:flex-1">
            <div className="flex h-[44px] w-[44px] items-center justify-center rounded-[12px] bg-active text-maroon">{p.icon}</div>
            <h3 className="mb-[6px] mt-[12px] text-[18px] font-bold">{p.title}</h3>
            <p className="m-0 text-[14px] leading-[22px] text-muted-2">{p.body}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/* ───────────── Support ───────────── */

function ContactRow({ icon, title, value, href }: { icon: ReactNode; title: string; value: string; href?: string | undefined }) {
  const body = (
    <>
      <div className="flex h-[40px] w-[40px] flex-none items-center justify-center rounded-[10px] bg-active text-maroon">{icon}</div>
      <div className="min-w-0">
        <div className="text-[14px] font-bold text-navy">{title}</div>
        <div className="vf-muted truncate">{value}</div>
      </div>
    </>
  );
  const cls =
    'box-border flex h-[56px] items-center gap-[14px] rounded-[14px] border border-line bg-white px-[16px] no-underline md:h-[90px] md:flex-1 md:flex-col md:items-start md:justify-center md:gap-[6px] lg:h-[56px] lg:flex-none lg:flex-row lg:items-center lg:gap-[14px]';
  return href ? (
    <a href={href} className={cls}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Support() {
  const phone = brand.supportPhone;
  const help = brand.helpCentreUrl;
  return (
    <Section id="support" tone="page" labelledBy="support-title" className="min-h-[990px] md:min-h-[814px] lg:min-h-[544px]">
      <div className="lg:flex lg:items-start lg:justify-between">
        <div className="lg:w-[440px]">
          <SectionHead id="support-title" eyebrow="Support" title="We’re here to help" lead="Talk to a real person about setup, billing or your service." />
          <div className="h-[24px]" />
          <div className="flex flex-col gap-[12px] md:flex-row lg:flex-col">
            <ContactRow icon={<IconMail size={20} />} title="Email us" value={brand.supportEmail} href={`mailto:${brand.supportEmail}`} />
            <ContactRow icon={<IconHelp size={20} />} title="Help centre" value={help} href={isPlaceholder(help) ? undefined : help} />
            <ContactRow icon={<IconPhone size={20} />} title="Call us" value={phone} href={isPlaceholder(phone) ? undefined : `tel:${phone.replace(/\s+/g, '')}`} />
          </div>
        </div>
        <div className="h-[24px] md:h-[32px] lg:hidden" />
        <ContactForm />
      </div>
    </Section>
  );
}

/* ───────────── Closing CTA ───────────── */

export function ClosingCta() {
  return (
    <section
      aria-labelledby="cta-title"
      className="box-border flex min-h-[320px] items-center justify-center bg-maroon px-[24px] py-[56px] md:min-h-[330px] md:px-[40px] md:py-[64px] lg:min-h-[300px] lg:px-[80px] lg:py-[72px]"
    >
      <div className="text-center text-white">
        <h2 id="cta-title" className="m-0 text-[28px] font-bold leading-[1.2] md:text-[34px] lg:text-[40px]">
          Start your free trial of {brand.name}
        </h2>
        <p className="mb-[24px] mt-[12px] text-[16px] text-pink-200">7 days free. No card, no password.</p>
        <ButtonLink href={appLinks.startTrial} variant="light" size="xl">
          Start free trial
        </ButtonLink>
      </div>
    </section>
  );
}
