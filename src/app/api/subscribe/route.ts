import { NextRequest, NextResponse } from 'next/server';
import { normalizeReminderHours } from '@/lib/entry-deadlines';
import { addSubscriber, getSubscriberByEmail, isValidEmail, parseSelection, upsertSubscriber } from '@/lib/subscribers';
import { renderManageLink, renderWelcome, unsubscribeUrl } from '@/lib/alert-email';
import { clientIp, currentUser, rejectUnsafeWrite } from '@/lib/auth-request';
import { allowRequest, takeEmail, takeManageLink } from '@/lib/signup-limits';
import { listUnsubscribeHeaders, sendEmail } from '@/lib/email';
import { SITE_URL } from '@/lib/brand';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts) that the /alerts signup
// form posts to. Accepts JSON { email, categories: string[] } or a form-encoded
// body (categories as repeated fields).
export async function POST(request: NextRequest) {
  const ip = request.headers.get('cf-connecting-ip') ?? clientIp(request) ?? 'unknown';
  if (!allowRequest(ip)) {
    return NextResponse.json({ ok: false, error: 'Too many signups from this connection. Try again in an hour.' }, { status: 429 });
  }

  let email = '';
  let categoriesInput: unknown = [];
  let doublesFlag: unknown = undefined;
  let reminderInput: unknown = [];
  const contentType = request.headers.get('content-type') || '';
  try {
    if (contentType.includes('application/json')) {
      const body = (await request.json()) as {
        email?: string;
        categories?: unknown;
        doubles?: unknown;
        reminderHours?: unknown;
      };
      email = (body.email ?? '').toString();
      categoriesInput = body.categories ?? [];
      doublesFlag = body.doubles;
      reminderInput = body.reminderHours ?? [];
    } else {
      const form = await request.formData();
      email = (form.get('email') ?? '').toString();
      categoriesInput = form.getAll('categories');
      doublesFlag = form.get('doubles') === 'on' || undefined;
      reminderInput = form.getAll('reminderHours');
    }
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid request body' }, { status: 400 });
  }

  email = email.trim();
  if (!isValidEmail(email)) {
    return NextResponse.json(
      { ok: false, error: 'Please enter a valid email address.' },
      { status: 400 }
    );
  }

  const { categories, includeDoubles } = parseSelection(categoriesInput, doublesFlag);
  const reminderHours = normalizeReminderHours(reminderInput);

  const windows = reminderHours.map((h) => (h === 1 ? '1 hour' : `${h} hours`)).join(', ');
  const signedUp = () =>
    NextResponse.json({
      ok: true,
      categories,
      includeDoubles,
      reminderHours,
      message: `You're signed up. We'll email you ${windows} before each entry deadline.`,
    });
  // Always the canonical public URL in emails, never the Railway host.
  const origin = SITE_URL;

  try {
    // Signed in with this very address: it is theirs, so the form may change it.
    const user = rejectUnsafeWrite(request) ? null : await currentUser(request);
    const owns = user?.email.toLowerCase() === email.toLowerCase();

    const added = await addSubscriber(email, categories, includeDoubles, reminderHours);

    // Single opt-in: a welcome on first signup. Fire-and-forget: a mail hiccup, or the daily email
    // ceiling, must not fail a signup that is already saved.
    if (added) {
      if (takeEmail()) {
        const welcome = renderWelcome({ origin, token: added.unsubscribe_token, categories, includeDoubles });
        sendEmail({
          to: added.email,
          subject: welcome.subject,
          html: welcome.html,
          text: welcome.text,
          headers: listUnsubscribeHeaders(unsubscribeUrl(origin, added.unsubscribe_token)),
        }).catch((err) => console.error('welcome email failed', err));
      }
      return signedUp();
    }

    if (owns) {
      await upsertSubscriber(email, categories, includeDoubles, reminderHours);
      return signedUp();
    }

    const existing = await getSubscriberByEmail(email);
    let message = 'That address already has alerts, so nothing changed. Use the Edit preferences link in a TennisCuts email to change them.';
    if (existing && takeManageLink(existing.email)) {
      const mail = renderManageLink(origin, existing.unsubscribe_token);
      sendEmail({
        to: existing.email,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        headers: listUnsubscribeHeaders(unsubscribeUrl(origin, existing.unsubscribe_token)),
      }).catch((err) => console.error('settings email failed', err));
      message = 'That address already has alerts, so nothing changed. We emailed it a link to change or restart them.';
    }
    return NextResponse.json({ ok: true, message });
  } catch (err) {
    console.error('subscribe failed', err);
    return NextResponse.json(
      { ok: false, error: 'Could not save your subscription. Please try again.' },
      { status: 500 }
    );
  }
}
