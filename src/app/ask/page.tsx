import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import AskChat from '@/components/ask/AskChat';
import { askEnabled } from '@/lib/ask/access';

// Private test page. Not in the nav, not indexed, and a 404 unless ASK_ACCESS_CODE is set on the server.
export const metadata: Metadata = { title: 'Ask', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default function AskPage() {
  if (!askEnabled()) notFound();
  return <AskChat testMode={process.env.ASK_MOCK === '1'} />;
}
