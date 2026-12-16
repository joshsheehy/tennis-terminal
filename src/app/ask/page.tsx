import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import AskChat from '@/components/ask/AskChat';
import { accountsConfigured, askEnabled, codeConfigured, emailAllowed } from '@/lib/ask/access';
import { currentUserFromCookies } from '@/lib/auth-request';

// Private page: not indexed, and a 404 except for an allowed signed-in account (or, when an access code is
// configured for local testing, anyone who has it).
export const metadata: Metadata = { title: 'Ask', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function AskPage() {
  if (!askEnabled()) notFound();
  const user = accountsConfigured() ? await currentUserFromCookies() : null;
  const byAccount = emailAllowed(user?.email);
  if (!byAccount && !codeConfigured()) notFound();
  return <AskChat testMode={process.env.ASK_MOCK === '1'} byAccount={byAccount} />;
}
