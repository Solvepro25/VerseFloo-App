'use client';

import { useEffect, useState } from 'react';
import { cx } from '@versefloo/ui';

type Item = { id: string; label: string };

/** Tracks which section is in view (the design highlights the current entry in maroon). */
function useActiveSection(items: Item[]) {
  const [active, setActive] = useState(items[0]?.id ?? '');
  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '-96px 0px -60% 0px' },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [items]);
  return [active, setActive] as const;
}

/** Desktop list / tablet two-column grid. */
export function LegalToc({ items }: { items: Item[] }) {
  const [active, setActive] = useActiveSection(items);
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-x-[24px] p-0 lg:block">
      {items.map((i) => (
        <li key={i.id}>
          <a
            href={`#${i.id}`}
            onClick={() => setActive(i.id)}
            aria-current={active === i.id ? 'location' : undefined}
            className={cx(
              'block text-[14px] leading-[36px] no-underline hover:underline',
              active === i.id ? 'font-bold text-maroon' : 'text-muted-2',
            )}
          >
            {i.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Mobile: a select that jumps to the chosen section (design 80/83/86). */
export function LegalTocSelect({ items }: { items: Item[] }) {
  const [active, setActive] = useActiveSection(items);
  return (
    <label className="vf-field">
      On this page
      <select
        value={active}
        onChange={(e) => {
          setActive(e.target.value);
          document.getElementById(e.target.value)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      >
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {i.label}
          </option>
        ))}
      </select>
    </label>
  );
}
