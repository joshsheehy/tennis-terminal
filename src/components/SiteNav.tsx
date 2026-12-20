'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ASK_LINK, NAV_LINKS, isNavActive, screenTitle } from '@/lib/nav';
import { useAskAllowed } from './ask/useAskAllowed';
import FindPartnerButton from './partners/FindPartnerButton';

function showsBrandInApp(pathname: string) {
  return pathname === '/' || pathname.startsWith('/schedule');
}

export default function SiteNav() {
  const pathname = usePathname();
  const [isDark, setIsDark] = useState<boolean | null>(null);
  const links = useAskAllowed(pathname) ? [...NAV_LINKS, ASK_LINK] : NAV_LINKS;

  useEffect(() => {
    const stored = localStorage.getItem('theme');
    if (stored === 'dark' || stored === 'light') {
      setIsDark(stored === 'dark');
    } else {
      setIsDark(window.matchMedia('(prefers-color-scheme: dark)').matches);
    }
  }, []);

  function toggleTheme() {
    const next = !isDark;
    document.documentElement.setAttribute('data-theme', next ? 'dark' : 'light');
    localStorage.setItem('theme', next ? 'dark' : 'light');
    setIsDark(next);
  }

  const isActive = (href: string) => isNavActive(href, pathname);

  return (
    // In the iOS app, the home screen (Builder) and the shareable itinerary
    // keep the logo; other screens show their name instead.
    <nav className={`site-nav${showsBrandInApp(pathname) ? ' site-nav--brand' : ''}`} aria-label="Primary">
      {/* Shown only in the iOS app (CSS), where it replaces the logo. */}
      <span className="site-nav__title">{screenTitle(pathname)}</span>
      <Link href="/" className="site-nav__brand" aria-label="TennisCuts — home">
        {/* Unoptimized so it is one fixed file, which the offline copy can keep. */}
        <Image className="site-nav__logo" src="/logo-mark-v2.png" width={24} height={24} alt="" priority unoptimized />
        <span>
          Tennis<span className="site-nav__brand-cut">Cuts</span>
        </span>
      </Link>
      <div className="site-nav__links">
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            aria-current={isActive(l.href) ? 'page' : undefined}
            className={`site-nav__link${isActive(l.href) ? ' site-nav__link--on' : ''}`}
          >
            {l.label}
          </Link>
        ))}
      </div>
      <FindPartnerButton />
      {isDark !== null && (
        <button
          className="site-nav__theme"
          onClick={toggleTheme}
          aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {isDark ? '☀︎' : '☾︎'}
        </button>
      )}
    </nav>
  );
}
