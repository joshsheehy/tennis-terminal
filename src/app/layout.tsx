import type { Metadata, Viewport } from 'next';
import { Archivo } from 'next/font/google';
import { Suspense } from 'react';
import './globals.css';
import SiteNav from '@/components/SiteNav';
import AppTabBar from '@/components/AppTabBar';
import AppPushBoot from '@/components/AppPushBoot';
import { APP_USER_AGENT_TOKEN } from '@/lib/nav';
import ServiceWorkerRegister from '@/components/ServiceWorkerRegister';
import OfflineBar from '@/components/OfflineBar';
import OfflineSync from '@/components/OfflineSync';
import { APP_STORE_ID, SITE_NAME, SITE_URL, SITE_DESCRIPTION } from '@/lib/brand';

// Self-hosted at build time by next/font — no runtime request to Google.
// Variable weight + width: body text runs at normal width, headings use a
// slightly condensed cut (see h1–h3 in globals.css).
const archivo = Archivo({
  subsets: ['latin'],
  display: 'swap',
  axes: ['wdth'],
  variable: '--font-sans',
});

const TITLE = `${SITE_NAME} — Entry Cutoffs & Schedule for Pro Tennis`;

export const metadata: Metadata = {
  // Lets relative OG/Twitter image + canonical URLs resolve to the live domain.
  metadataBase: new URL(SITE_URL),
  title: {
    default: TITLE,
    template: `%s · ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  // Safari on iPhone shows Apple's dismissible "open in the App Store" banner.
  itunes: { appId: APP_STORE_ID },
  keywords: [
    'tennis entry cutoffs',
    'tennis cut ranking',
    'ATP Tour schedule',
    'Challenger Tour schedule',
    'ITF World Tennis Tour',
    'main draw cutoff',
    'qualifying cutoff',
    'tennis swing planner',
    'pro tennis schedule',
  ],
  category: 'sports',
  // No site-wide canonical: an inherited '/' told Google that /alerts,
  // /privacy and /support were copies of the homepage. Pages that need one
  // (home, tournaments, /cuts) set their own; the rest self-canonicalize.
  // Standalone-mode presentation for "Add to Home Screen" on iOS Safari
  // (manifest.ts covers Android/Chrome's install prompt).
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: SITE_NAME,
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: SITE_URL,
    siteName: SITE_NAME,
    title: TITLE,
    description: SITE_DESCRIPTION,
    // og:image is supplied automatically by app/opengraph-image.tsx.
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: SITE_DESCRIPTION,
    // twitter:image is supplied automatically by app/twitter-image.tsx.
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large' },
  },
};

export const viewport: Viewport = {
  // Extend under the home indicator on notched phones; safe-area env() insets
  // in the CSS keep interactive elements clear of it.
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#151412' },
  ],
};

// Brand signals for search: Google tends to read "tenniscuts" as a typo of a
// bigger site, so spell out the name, its variants and the logo.
const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      name: SITE_NAME,
      alternateName: ['Tennis Cuts', 'tenniscuts.com'],
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      publisher: { '@id': `${SITE_URL}/#organization` },
    },
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: SITE_NAME,
      alternateName: 'Tennis Cuts',
      url: SITE_URL,
      logo: `${SITE_URL}/icons/icon-512.png`,
    },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning className={archivo.variable}>
      <head>
        {/* Runs before React hydrates to prevent a flash of the wrong theme */}
        {/* (The iOS app skips the stored choice and follows the iPhone's light/dark setting.) */}
        <script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem('theme');if((t==='dark'||t==='light')&&navigator.userAgent.indexOf(${JSON.stringify(APP_USER_AGENT_TOKEN)})===-1)document.documentElement.setAttribute('data-theme',t);}catch(e){}` }} />
        {/* Same timing for app mode: the iOS app tags its user agent, and .in-app
            swaps the top links for the bottom tab bar before anything paints. */}
        <script dangerouslySetInnerHTML={{ __html: `if(navigator.userAgent.indexOf(${JSON.stringify(APP_USER_AGENT_TOKEN)})!==-1)document.documentElement.classList.add('in-app');` }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      </head>
      <body>
        <ServiceWorkerRegister />
        <SiteNav />
        {children}
        <AppTabBar />
        <AppPushBoot />
        <OfflineBar />
        {/* Reads the query string, which needs its own boundary. */}
        <Suspense fallback={null}>
          <OfflineSync />
        </Suspense>
      </body>
    </html>
  );
}
