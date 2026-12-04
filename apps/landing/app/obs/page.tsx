import type { Metadata } from 'next';
import Link from 'next/link';
import { brand, urls } from '@versefloo/config';
import { MIN_OBS_VERSION, OBS_OS_NAMES, type ObsOs } from '@versefloo/api-types';
import { ButtonLink, Card, IconBook, IconMonitor, IconMusic, Pill, SectionHead } from '@versefloo/ui';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import { FaqList } from '@/components/home/Interactive';
import { Section } from '@/components/home/Sections';
import { getObsRelease, type ReleaseResult } from '@/lib/obs';

export const metadata: Metadata = {
  title: 'OBS Studio plugin',
  description: `Show ${brand.name} scriptures and lyrics in your OBS Studio live stream.`,
  alternates: { canonical: '/obs' },
};
/** Same refresh time as the release check, so a new release appears without a new deployment. */
export const revalidate = 300;

const sources = [
  [IconBook, 'Scripture', 'Shows the verse, its reference and the translation.'],
  [IconMusic, 'Lyrics', 'Shows the current stanza, with the title and credits if you want them.'],
  [IconMonitor, 'Presentation', 'Shows scripture or lyrics, whichever is live, and clears when you clear the screen.'],
] as const;

const how = [
  ['Connect once', `In OBS, choose Connect Account. Your browser opens, you sign in to ${brand.name} with an email code, and you approve the connection. You never type a password into OBS.`],
  ['Add a source', `Add a ${brand.name} source to any scene. The background is transparent, so it works over your camera.`],
  ['Go live', 'Use the web console or the dock in OBS. A change in one appears in the other, and on your audience screen.'],
] as const;

const install = [
  'Close OBS Studio.',
  'Download the plugin for your computer. If a checksum is shown, compare it with your file.',
  'Run the installer. On Linux, follow the instructions for your distribution.',
  `Open OBS Studio and choose ${brand.name} from the Docks menu.`,
  'Choose Connect Account, then approve the connection in your browser. Check that both codes match.',
  `In Sources, choose the plus button and add a ${brand.name} source.`,
] as const;

const systems: Array<[ObsOs, string]> = [
  ['windows', 'Windows 10 or 11, 64-bit (x64). Windows on ARM is not supported yet.'],
  ['macos', 'macOS 13 or newer on Apple silicon. Intel Macs are not supported yet.'],
  ['linux', 'Ubuntu first. Each supported version needs its own download. On other distributions, the plugin must be built from source. The Flatpak version of OBS needs its own build.'],
];

const troubleshooting = [
  { q: `${brand.name} is missing from the Docks menu`, a: `Check that you have OBS Studio ${MIN_OBS_VERSION} or newer, and that OBS is not in Safe Mode, which turns plugins off. OBS 33 uses a different plugin folder, so run the installer again after updating from OBS 32. Then restart OBS.` },
  { q: 'The dock says “Authentication required”', a: 'The connection was removed, or its sign-in expired. Choose Connect Account and approve it again.' },
  { q: 'The source is blank', a: 'Check that a live service is running, the dock says Connected, and something is on screen. If the connection drops, the source shows its disconnected setting instead of an old verse. It updates again when the connection returns.' },
  { q: 'OBS cannot send audio', a: 'Only one device or app can send audio during a service. If the web console is already listening, OBS tells you and lets you take over.' },
  { q: 'Listening will not start', a: 'You need an active plan and some talk time left. A service that is already running is never stopped because talk time runs out.' },
] as const;

const questions = [
  { q: `Do I need OBS to use ${brand.name}?`, a: `No, you do not need OBS. The ${brand.name} live console and audience screen work without it. The plugin is an optional extra for churches that stream with OBS Studio.` },
  { q: 'Does it cost more or use extra talk time?', a: `The plugin uses your existing ${brand.name} account and plan. Talk time is counted once for each service, however many OBS scenes or sources you use.` },
  { q: 'Is our audio stored?', a: 'No. Audio is processed live and is not stored, whether it comes from the web console or OBS.' },
  { q: 'Can I remove a computer’s access?', a: 'Yes. In your account settings, open OBS Studio to disconnect one computer or all of them.' },
  { q: 'Is this plugin made by the OBS team?', a: `No. ${brand.name} makes it. It is not affiliated with the OBS Project, and the OBS Project has not reviewed it. OBS and OBS Studio are names of the OBS Project.` },
] as const;

function Downloads({ result }: { result: ReleaseResult }) {
  const release = result.status === 'ok' ? result.release : null;
  return (
    <ul className="m-0 grid list-none grid-cols-1 gap-[16px] p-0 md:grid-cols-3">
      {systems.map(([os]) => {
        const files = release?.artifacts.filter((a) => a.os === os) ?? [];
        return (
          <li key={os} data-testid={`download-${os}`} className="vf-card min-w-0 p-[20px]">
            <h3 className="m-0 text-[18px] font-bold">{OBS_OS_NAMES[os]}</h3>
            {files.length === 0 ? (
              <p className="vf-muted m-0 mt-[8px] text-[14px]">{result.status === 'ok' ? 'Not available yet' : 'We could not check for downloads. Please try again later.'}</p>
            ) : (
              files.map((f) => (
                <div key={f.url} className="mt-[12px]">
                  <ButtonLink href={f.url} rel="noopener" variant="dark">
                    Download {release!.version} ({f.variant ? `${f.variant}, ` : ''}
                    {f.arch})
                  </ButtonLink>
                  <p className="vf-muted m-0 mt-[8px] break-all text-[12px] leading-[18px]">
                    {(f.sizeBytes / 1_000_000).toFixed(1)} MB · {f.signed ? 'Signed' : 'Not signed, so your computer may show a warning'} · SHA-256 {f.sha256}
                  </p>
                </div>
              ))
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default async function ObsPage() {
  const result = await getObsRelease();
  const release = result.status === 'ok' ? result.release : null;
  return (
    <>
      <SiteHeader />
      <main id="main">
        <section className="box-border border-b border-line bg-white px-[24px] py-[40px] md:px-[40px] md:py-[56px] lg:px-[80px]">
          <nav aria-label="Breadcrumb" className="vf-muted mb-[12px] text-[13px]">
            <Link href="/" className="text-muted no-underline hover:underline">
              Home
            </Link>{' '}
            / <span aria-current="page">OBS Studio</span>
          </nav>
          <Pill tone="rose" className="px-[14px] py-[6px] text-[13px]">
            Optional plugin for live streams
          </Pill>
          <h1 className="mb-[12px] mt-[14px] text-[30px] font-bold leading-[1.15] md:text-[38px] lg:text-[44px]">
            {brand.name} for <span className="text-maroon">OBS Studio</span>
          </h1>
          <p className="m-0 text-[16px] leading-[26px] text-muted-2 lg:max-w-[680px]">
            Add scriptures and lyrics to your stream, and control them from OBS or the {brand.name} web console. You do not need OBS to use {brand.name}.
          </p>
          <div className="mt-[24px] flex flex-col gap-[12px] md:flex-row">
            <ButtonLink href="#downloads" variant="dark" size="xl">
              Downloads
            </ButtonLink>
            <ButtonLink href={`${urls.app}/integrations/obs`} size="xl">
              Manage OBS Studio
            </ButtonLink>
          </div>
        </section>

        <Section tone="page" labelledBy="sources-h">
          <SectionHead id="sources-h" eyebrow="In your scenes" title="Three sources and one dock" lead="Choose the fonts, colours, alignment, margins and transitions. Control your service from the dock without leaving OBS." />
          <div className="h-[24px]" />
          <ul className="m-0 grid list-none grid-cols-1 gap-[16px] p-0 md:grid-cols-3">
            {sources.map(([Icon, title, body]) => (
              <li key={title} className="vf-card p-[20px]">
                <div aria-hidden="true" className="flex h-[44px] w-[44px] items-center justify-center rounded-[12px] bg-rose-bg text-maroon">
                  <Icon size={22} />
                </div>
                <h3 className="mb-[4px] mt-[12px] text-[18px] font-bold">
                  {brand.name} {title}
                </h3>
                <p className="m-0 text-[14px] leading-[22px] text-muted-2">{body}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section labelledBy="obs-how-h">
          <SectionHead id="obs-how-h" eyebrow="Live together" title="How it works" lead="One account and one live service, in sync everywhere." />
          <div className="h-[24px]" />
          <ol className="m-0 grid list-none grid-cols-1 gap-[16px] p-0 md:grid-cols-3">
            {how.map(([title, body], i) => (
              <li key={title} className="vf-card p-[20px]">
                <div aria-hidden="true" className="flex h-[36px] w-[36px] items-center justify-center rounded-full bg-navy font-bold text-white">
                  {i + 1}
                </div>
                <h3 className="mb-[6px] mt-[12px] text-[18px] font-bold">{title}</h3>
                <p className="m-0 text-[14px] leading-[22px] text-muted-2">{body}</p>
              </li>
            ))}
          </ol>
        </Section>

        <Section id="downloads" tone="page" labelledBy="obs-dl-h">
          <SectionHead id="obs-dl-h" eyebrow="Get the plugin" title="Downloads" lead="Download it only from versefloo.com. The plugin tells you about updates, but never installs them by itself." />
          <div className="h-[24px]" />
          <Downloads result={result} />
          {release && (release.notes || release.knownIssues) ? (
            <Card className="mt-[16px] p-[20px]">
              {release.notes ? (
                <>
                  <h3 className="m-0 text-[16px] font-bold">What’s new in {release.version}</h3>
                  <p className="m-0 mt-[6px] whitespace-pre-line text-[14px] leading-[22px] text-muted-2">{release.notes}</p>
                </>
              ) : null}
              {release.knownIssues ? (
                <>
                  <h3 className="m-0 mt-[14px] text-[16px] font-bold">Known issues</h3>
                  <p className="m-0 mt-[6px] whitespace-pre-line text-[14px] leading-[22px] text-muted-2">{release.knownIssues}</p>
                </>
              ) : null}
            </Card>
          ) : null}
        </Section>

        <Section labelledBy="obs-install-h">
          <div className="lg:flex lg:gap-[80px]">
            <SectionHead id="obs-install-h" className="lg:w-[340px] lg:flex-none" eyebrow="Set up" title="Install guide" lead="You only need to connect each computer once." />
            <ol className="m-0 pl-[22px] text-[16px] leading-[30px] text-muted-2 lg:flex-1">
              {install.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        </Section>

        <Section tone="page" labelledBy="obs-sys-h">
          <SectionHead id="obs-sys-h" eyebrow="Requirements" title="Supported systems" lead={`The plugin is designed for OBS Studio ${MIN_OBS_VERSION} or newer.`} />
          <div className="h-[24px]" />
          <p className="m-0 mb-[16px] text-[14px] leading-[22px] text-muted-2">These are the systems we are building for. You can install the plugin on a system once its download appears above.</p>
          <dl className="vf-card m-0 px-[20px] py-[8px]">
            {systems.map(([os, text]) => (
              <div key={os} className="border-t border-line py-[14px] first:border-t-0 md:flex md:gap-[24px]">
                <dt className="font-bold md:w-[120px] md:flex-none">{OBS_OS_NAMES[os]}</dt>
                <dd className="m-0 text-[15px] leading-[24px] text-muted-2">{text}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section labelledBy="obs-trouble-h">
          <SectionHead id="obs-trouble-h" eyebrow="Help" title="Troubleshooting" lead={<>Still stuck? Email <a className="text-maroon" href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>.</>} />
          <div className="h-[24px]" />
          <FaqList items={troubleshooting} />
        </Section>

        <Section tone="page" labelledBy="obs-faq-h">
          <SectionHead id="obs-faq-h" eyebrow="FAQ" title="Questions" lead="What churches may want to know first." />
          <div className="h-[24px]" />
          <FaqList items={questions} />
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
