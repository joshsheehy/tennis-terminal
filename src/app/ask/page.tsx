import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import AskChat from '@/components/ask/AskChat';
import { accountAudience, accountsActive, askEnabled, codeConfigured } from '@/lib/ask/access';
import { currentUserFromCookies } from '@/lib/auth-request';

// Not indexed. A 404 unless the visitor is a signed-in account that is allowed (the owner, or anyone signed in when
// ASK_OPEN_TO_ALL=1) or, when an access code is configured for local testing, holds the code.
export const metadata: Metadata = { title: 'Ask', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function AskPage() {
  if (!askEnabled()) notFound();
  const user = accountsActive() ? await currentUserFromCookies() : null;
  const audience = accountAudience(user?.email);
  if (!audience && !codeConfigured()) notFound();
  return <AskChat testMode={process.env.ASK_MOCK === '1'} byAccount={audience !== null} owner={audience !== 'public'} />;
}
