// Small stroke icons for the Ask screen. Inline SVG so there is nothing to download and they follow the text colour.

import type { ReactNode } from 'react';

type P = { size?: number; className?: string };

function Svg({ size = 20, className, children, fill = 'none', strokeWidth = 1.9 }: P & { children: ReactNode; fill?: string; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const IconMenu = (p: P) => (
  <Svg {...p}>
    <path d="M4 7h16M4 12h10M4 17h16" />
  </Svg>
);
export const IconNewChat = (p: P) => (
  <Svg {...p}>
    <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <path d="M18.4 2.6a1.9 1.9 0 0 1 3 3L12.4 14.6l-4 1 1-4Z" />
  </Svg>
);
export const IconArrowUp = (p: P) => (
  <Svg {...p} strokeWidth={2.4}>
    <path d="M12 19V5M5 12l7-7 7 7" />
  </Svg>
);
export const IconStop = (p: P) => (
  <Svg {...p} fill="currentColor" strokeWidth={0}>
    <rect x="6" y="6" width="12" height="12" rx="2.5" />
  </Svg>
);
export const IconCopy = (p: P) => (
  <Svg {...p}>
    <rect x="9" y="9" width="12" height="12" rx="2.5" />
    <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
  </Svg>
);
export const IconCheck = (p: P) => (
  <Svg {...p} strokeWidth={2.4}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);
export const IconChevron = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="m9 18 6-6-6-6" />
  </Svg>
);
export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="M18 6 6 18M6 6l12 12" />
  </Svg>
);
export const IconArrowDown = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="M12 5v14M19 12l-7 7-7-7" />
  </Svg>
);
export const IconArrowUpRight = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="M7 17 17 7M8 7h9v9" />
  </Svg>
);
export const IconPencil = (p: P) => (
  <Svg {...p}>
    <path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
  </Svg>
);
export const IconRetry = (p: P) => (
  <Svg {...p}>
    <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
    <path d="M21 3v5h-5" />
    <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
    <path d="M3 21v-5h5" />
  </Svg>
);

// topic icons
export const IconTrend = (p: P) => (
  <Svg {...p}>
    <path d="m22 7-8.5 8.5-5-5L2 17" />
    <path d="M16 7h6v6" />
  </Svg>
);
export const IconTarget = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9.5" />
    <circle cx="12" cy="12" r="5.5" />
    <circle cx="12" cy="12" r="1.5" fill="currentColor" />
  </Svg>
);
export const IconBars = (p: P) => (
  <Svg {...p}>
    <path d="M3 3v16a2 2 0 0 0 2 2h16" />
    <path d="M18 17V9M13 17V5M8 17v-3" />
  </Svg>
);
export const IconClock = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9.5" />
    <path d="M12 6.5V12l3.5 2" />
  </Svg>
);
export const IconUsers = (p: P) => (
  <Svg {...p}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />
  </Svg>
);
export const IconInfo = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9.5" />
    <path d="M12 16v-4.5M12 8h.01" />
  </Svg>
);

/** The brand mark: a tennis ball. */
export function BallMark({ size = 28, className }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="askBall" x1="4" y1="3" x2="28" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6fdc7a" />
          <stop offset="1" stopColor="#22863b" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="10" fill="url(#askBall)" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="#fff" strokeOpacity=".95" strokeWidth="1.6" />
      <path d="M9.4 9.6c3.6 3.4 3.6 9.4 0 12.8M22.6 9.6c-3.6 3.4-3.6 9.4 0 12.8" fill="none" stroke="#fff" strokeOpacity=".95" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export const TOPIC_ICONS: Record<string, (p: P) => ReactNode> = {
  ranking: IconTrend,
  entries: IconTarget,
  cutoffs: IconBars,
  deadlines: IconClock,
  doubles: IconUsers,
  about: IconInfo,
};
