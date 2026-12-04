import Link from 'next/link';
import { brand, isPlaceholder } from '@versefloo/config';
import { Logo } from '@versefloo/ui';

const linkClass = 'block text-[14px] leading-[28px] text-mist no-underline hover:text-white';

function Col({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-[8px] text-[14px] font-bold text-white">{title}</div>
      <ul className="m-0 list-none p-0">{children}</ul>
    </div>
  );
}

export function SiteFooter() {
  const help = brand.helpCentreUrl;
  return (
    <footer className="box-border min-h-[620px] bg-navy px-[24px] py-[56px] md:min-h-[500px] md:px-[40px] lg:min-h-[380px] lg:px-[80px] lg:py-[64px]">
      <div className="flex flex-col lg:flex-row lg:justify-between">
        <div className="lg:w-[360px]">
          <Logo tone="light" />
          <p className="m-0 mt-[12px] max-w-[320px] text-[14px] leading-[22px] text-mist">{brand.tagline}</p>
          <a href={`mailto:${brand.supportEmail}`} className="mt-[12px] inline-block text-[14px] text-white no-underline">
            {brand.supportEmail}
          </a>
        </div>
        <div className="h-[24px] md:h-[28px] lg:hidden" />
        <nav aria-label="Footer" className="grid grid-cols-2 gap-[24px] md:flex md:justify-between lg:gap-[64px]">
          <Col title="Product">
            <li><Link className={linkClass} href="/#features">Features</Link></li>
            <li><Link className={linkClass} href="/#how-it-works">How it works</Link></li>
            <li><Link className={linkClass} href="/#bible-versions">Bible versions</Link></li>
            <li><Link className={linkClass} href="/#pricing">Pricing</Link></li>
          </Col>
          <Col title="Support">
            <li>
              {isPlaceholder(help) ? (
                <span className={linkClass} title="Help centre link not set yet">Help centre</span>
              ) : (
                <a className={linkClass} href={help} rel="noopener">Help centre</a>
              )}
            </li>
            <li><Link className={linkClass} href="/#support">Contact us</Link></li>
            <li><Link className={linkClass} href="/#faq">FAQ</Link></li>
            <li><Link className={linkClass} href="/obs">OBS Studio</Link></li>
          </Col>
          <Col title="Legal">
            <li><Link className={linkClass} href="/privacy">Privacy Policy</Link></li>
            <li><Link className={linkClass} href="/terms">Terms of Service</Link></li>
            <li><Link className={linkClass} href="/refund">Refund policy</Link></li>
          </Col>
        </nav>
      </div>
      <div className="mt-[32px] border-t border-[rgba(255,255,255,.14)] pt-[20px] text-[13px] text-subtle">
        © {brand.copyrightYear} {brand.companyName}. All rights reserved.
      </div>
    </footer>
  );
}
