// Tells one player something: a push to their phones, or an email when they have none (website users).
// Only ever called about the player's own requests and pairs.

import { ApnsClient, apnsConfigured } from './apns';
import { SITE_URL } from './brand';
import { pool } from './db';
import { sendEmail } from './email';
import { deleteDeviceToken, listUserDevices, rememberDeviceEnv } from './push-devices';

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function notifyUser(userId: string, title: string, body: string): Promise<void> {
  try {
    let delivered = 0;
    // One line per notice, so "I never got it" can be answered. User ids only: no names, emails or tokens.
    const log = (what: string) => console.log(`[partners] notice user=${userId} ${what}`);
    const devices = apnsConfigured() ? await listUserDevices(userId) : [];
    if (devices.length) {
      const client = new ApnsClient();
      try {
        for (const device of devices) {
          const outcome = await client.send(device.token, { title, body, url: '/partners' }, device.env);
          if (outcome.ok) {
            delivered += 1;
            log(`push accepted env=${outcome.env}`);
            if (outcome.env !== device.env) await rememberDeviceEnv(device.token, outcome.env);
          } else {
            log(`push failed status=${outcome.status} reason=${outcome.reason}`);
            if (outcome.gone) await deleteDeviceToken(device.token);
          }
        }
      } finally {
        client.close();
      }
    }
    if (delivered) return;
    const email = (await pool.query<{ email: string }>('select email from users where id = $1', [userId])).rows[0]?.email;
    if (!email) return log('no push and no email address');
    const link = `${SITE_URL}/partners`;
    const sent = await sendEmail({
      to: email,
      subject: title,
      text: `${body}\n\n${link}`,
      html: `<p>${escape(body)}</p><p><a href="${link}">Open Find partner</a></p>`,
    });
    log(sent.ok ? 'email accepted' : `email failed: ${String(sent.error).replace(/[^\s<>]+@[^\s<>]+/g, '[address]')}`);
  } catch (error) {
    console.error('[partners] notify failed', error);
  }
}

export const weekLabel = (week: string) =>
  new Date(`${week}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export async function notifyCancelled(ended: Array<{ notify: string; from: string; week: string }>): Promise<void> {
  for (const gone of ended) {
    await notifyUser(gone.notify, `${gone.from} cancelled`, `${gone.from} cancelled your pairing for the week of ${weekLabel(gone.week)}.`);
  }
}

/** A report goes to the operator, who can remove the player from the Find partner screen. */
export async function notifyReport(name: string, reason: 'not_them' | 'abuse', reporterEmail: string, adminEmails: string[]): Promise<void> {
  const what = reason === 'not_them' ? 'not really them' : 'abusive behaviour';
  const title = `Partner report: ${name}`;
  const body = `${name} was reported as ${what} by ${reporterEmail}. Open Find partner to remove them.`;
  try {
    const ids = await pool.query<{ id: string }>('select id from users where email = any($1::text[])', [adminEmails]);
    for (const { id } of ids.rows) await notifyUser(id, title, body);
    if (!ids.rows.length) {
      await sendEmail({ to: process.env.PARTNER_REPORT_EMAIL || 'josh@tenniscuts.com', subject: title, text: body, html: `<p>${escape(body)}</p>` });
    }
  } catch (error) {
    console.error('[partners] report notice failed', error);
  }
}
