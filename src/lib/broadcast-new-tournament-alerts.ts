import { pool } from './db';
import { ApnsClient, apnsConfigured, type PushMessage } from './apns';
import {
  claimDeviceSend,
  deleteDeviceToken,
  listPushTargets,
  listStandalonePushTargets,
  ensurePushTables,
  releaseDeviceSend,
  rememberDeviceEnv,
  type PushDevice,
} from './push-devices';
import { SITE_URL } from './brand';
import { managePrefsUrl, unsubscribeUrl } from './alert-email';
import { emailConfigured, listUnsubscribeHeaders, sendEmail } from './email';
import { claimSend, ensureSubscriberTables, releaseSend } from './subscribers';

// One-time announcement for the "new ATP & Challenger tournaments added"
// option: everyone who has push on gets it switched on (they can turn it off
// in Alerts) and one notification saying new tournaments are listed, whatever
// tours they follow. Accounts with no phone registered have it switched on
// quietly (it only matters once they add push). Claimed per person under
// BROADCAST_KEY, so running it twice, or retrying after a failure, never tells
// anyone twice and never turns the option back on for someone who switched it
// off afterwards.

export const BROADCAST_KEY = 'push:feature:new-tournament-alerts:v1';

export const TITLE = 'New Challengers added for 2027';
const NEWS = 'Challengers for February–April 2027 are now on TennisCuts.';

/** The notification, worded for whether the option was just turned on for them. */
export function broadcastMessage(justTurnedOn: boolean): PushMessage {
  return {
    title: TITLE,
    body: justTurnedOn
      ? `${NEWS} We turned on alerts for new ATP & Challenger tournaments. Change it anytime in Alerts.`
      : NEWS,
    url: '/cuts?year=2027',
    collapseId: 'feature:new-tournament-alerts:v1',
  };
}

export type BroadcastReport = {
  skipped?: string;
  dryRun: boolean;
  /** Everyone with push on (accounts + signed-out phones): they get the notification. */
  pushUsers: number;
  /** Of those, who already had the option on (they get the news only). */
  alreadyOn: number;
  /** Of those, who the option will be / was turned on for. */
  turnedOn: number;
  /** Accounts with no phone registered, switched on without a notification. */
  quietlyEnabled: number;
  notified: number;
  failed: Array<{ recipient: string; reason: string }>;
  devicesRemoved: number;
};

type Person = {
  label: string;
  alreadyOn: boolean;
  devices: PushDevice[];
  claim: () => Promise<boolean>;
  release: () => Promise<void>;
  turnOn: () => Promise<void>;
};

async function everyone(): Promise<Person[]> {
  const [accounts, phones] = await Promise.all([listPushTargets(), listStandalonePushTargets()]);
  return [
    ...accounts.map((t) => ({
      label: t.email,
      alreadyOn: t.new_tournament_push,
      devices: t.devices,
      claim: () => claimSend(t.id, BROADCAST_KEY),
      release: () => releaseSend(t.id, BROADCAST_KEY),
      turnOn: async () => {
        await pool.query(`update alert_subscribers set new_tournament_push = true where id = $1`, [t.id]);
      },
    })),
    ...phones.map((p) => ({
      label: `phone ${p.id.slice(0, 8)}`,
      alreadyOn: p.new_tournament_push,
      devices: [{ token: p.token, env: p.env }],
      claim: () => claimDeviceSend(p.id, BROADCAST_KEY),
      release: () => releaseDeviceSend(p.id, BROADCAST_KEY),
      turnOn: async () => {
        await pool.query(`update push_devices set new_tournament_push = true where id = $1`, [p.id]);
      },
    })),
  ];
}

// Accounts with no phone registered (email only, or signed up and never turned
// push on): nothing to notify, but the option is switched on so it is already
// on if they add push later. Each is recorded under BROADCAST_KEY so a later
// run never switches it back on for someone who turned it off. Dry run: count.
async function quietlyEnableAccounts(apply: boolean): Promise<number> {
  const noPhone = `
    not exists (select 1 from alert_sends a where a.subscriber_id = s.id and a.alert_key = $1)
    and not exists (select 1 from users u join push_devices d on d.user_id = u.id where u.email = s.email)`;
  if (!apply) {
    const result = await pool.query(`select count(*)::int as n from alert_subscribers s where ${noPhone}`, [BROADCAST_KEY]);
    return result.rows[0].n;
  }
  const result = await pool.query(
    `with todo as (select s.id from alert_subscribers s where ${noPhone}),
          claimed as (
            insert into alert_sends (subscriber_id, alert_key)
            select id, $1 from todo on conflict (subscriber_id, alert_key) do nothing
            returning subscriber_id)
     update alert_subscribers set new_tournament_push = true
      where id in (select subscriber_id from claimed)`,
    [BROADCAST_KEY]
  );
  return result.rowCount ?? 0;
}

export async function broadcastNewTournamentAlerts(opts: { send: boolean }): Promise<BroadcastReport> {
  const report: BroadcastReport = {
    dryRun: !opts.send,
    pushUsers: 0,
    alreadyOn: 0,
    turnedOn: 0,
    quietlyEnabled: 0,
    notified: 0,
    failed: [],
    devicesRemoved: 0,
  };
  if (opts.send && !apnsConfigured()) return { ...report, skipped: 'APNs is not configured (APNS_* env vars unset)' };

  const people = await everyone();
  report.pushUsers = people.length;
  report.alreadyOn = people.filter((p) => p.alreadyOn).length;
  report.turnedOn = people.length - report.alreadyOn;
  report.quietlyEnabled = await quietlyEnableAccounts(opts.send);
  if (!opts.send) return report;

  report.turnedOn = 0;
  const client = new ApnsClient();
  try {
    for (const person of people) {
      if (!(await person.claim())) continue; // already told (an earlier run)

      const message = broadcastMessage(!person.alreadyOn);
      let delivered = false;
      let lastReason = '';
      for (const device of person.devices) {
        const outcome = await client.send(device.token, message, device.env);
        if (outcome.ok) {
          delivered = true;
          if (outcome.env !== device.env) await rememberDeviceEnv(device.token, outcome.env);
        } else {
          lastReason = outcome.reason || `HTTP ${outcome.status}`;
          if (outcome.gone) {
            await deleteDeviceToken(device.token);
            report.devicesRemoved += 1;
          }
        }
      }
      if (!delivered) {
        await person.release();
        report.failed.push({ recipient: person.label, reason: lastReason });
        continue;
      }
      report.notified += 1;
      if (!person.alreadyOn) {
        try {
          await person.turnOn();
          report.turnedOn += 1;
        } catch (err) {
          report.failed.push({
            recipient: person.label,
            reason: `told them but could not turn the option on: ${err instanceof Error ? err.message : 'error'}`,
          });
        }
      }
    }
  } finally {
    client.close();
  }
  return report;
}

// ---------------------------------------------------------------------------
// The same news by email, for accounts with no phone registered (nothing to
// push to). Only people still subscribed to email alerts: someone who
// unsubscribed is never written to. Claimed per person under EMAIL_KEY, so a
// re-run never emails anyone twice.

export const EMAIL_KEY = 'email:feature:new-tournament-alerts:v1';

export function broadcastEmail(origin: string, token: string): { subject: string; html: string; text: string } {
  const calendar = `${origin}/cuts?year=2027`;
  const subject = 'New Challengers added for 2027 on TennisCuts';
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;background:#f6f7f8;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#111">
  <div style="max-width:640px;margin:0 auto;padding:24px 16px">
    <div style="margin:0 0 16px;font-size:20px;font-weight:700;color:#111">Tennis<span style="color:#3CB043">Cuts</span></div>
    <h1 style="font-size:18px;margin:0 0 8px">New Challengers added for 2027</h1>
    <p style="color:#333;font-size:14px;margin:0 0 16px;line-height:1.5">
      Challengers for <strong>February&ndash;April 2027</strong> are now on TennisCuts.
    </p>
    <div style="margin:0 0 20px">
      <a href="${calendar}" style="display:inline-block;padding:9px 16px;border:1px solid #3CB043;border-radius:6px;color:#3CB043;text-decoration:none;font-size:14px;font-weight:600">See the 2027 calendar</a>
    </div>
    <p style="color:#555;font-size:13px;margin:0 0 20px;line-height:1.5">
      Want a heads-up the moment new ATP or Challenger tournaments are added? In the TennisCuts iPhone app,
      turn on notifications under Alerts. New-tournament alerts are already on for your account.
    </p>
    <p style="color:#999;font-size:12px;margin:0;line-height:1.5">
      You're receiving this because you subscribed to TennisCuts alerts.
      <a href="${managePrefsUrl(origin, token)}" style="color:#999">Edit preferences</a> &middot;
      <a href="${unsubscribeUrl(origin, token)}" style="color:#999">Unsubscribe</a>
    </p>
  </div>
</body>
</html>`;
  const text =
    `New Challengers added for 2027\n\n` +
    `Challengers for February-April 2027 are now on TennisCuts.\n${calendar}\n\n` +
    `Want a heads-up the moment new ATP or Challenger tournaments are added? In the TennisCuts iPhone app, ` +
    `turn on notifications under Alerts. New-tournament alerts are already on for your account.\n\n` +
    `Edit preferences: ${managePrefsUrl(origin, token)}\nUnsubscribe: ${unsubscribeUrl(origin, token)}\n\nTennisCuts`;
  return { subject, html, text };
}

export type EmailBroadcastReport = {
  skipped?: string;
  dryRun: boolean;
  /** Accounts with no phone registered. */
  noPhone: number;
  /** Of those, still subscribed to email and not yet emailed: they get it. */
  eligible: number;
  /** The rest: unsubscribed from email, or already emailed. Never written to. */
  notEmailed: number;
  sent: number;
  failed: Array<{ error: string }>;
};

export async function broadcastEmailToNoPhoneAccounts(opts: { send: boolean }): Promise<EmailBroadcastReport> {
  await Promise.all([ensureSubscriberTables(), ensurePushTables()]);
  const noPhone = `not exists (select 1 from users u join push_devices d on d.user_id = u.id where u.email = s.email)`;
  const total = await pool.query(`select count(*)::int as n from alert_subscribers s where ${noPhone}`);
  const rows = await pool.query<{ id: string; email: string; unsubscribe_token: string }>(
    `select s.id, s.email, s.unsubscribe_token from alert_subscribers s
      where s.active and ${noPhone}
        and not exists (select 1 from alert_sends a where a.subscriber_id = s.id and a.alert_key = $1)
      order by s.created_at`,
    [EMAIL_KEY]
  );
  const report: EmailBroadcastReport = {
    dryRun: !opts.send,
    noPhone: total.rows[0].n,
    eligible: rows.rows.length,
    notEmailed: total.rows[0].n - rows.rows.length,
    sent: 0,
    failed: [],
  };
  if (!opts.send) return report;
  if (!emailConfigured()) return { ...report, skipped: 'RESEND_API_KEY is not set' };

  for (const person of rows.rows) {
    if (!(await claimSend(person.id, EMAIL_KEY))) continue;
    const { subject, html, text } = broadcastEmail(SITE_URL, person.unsubscribe_token);
    const result = await sendEmail({
      to: person.email,
      subject,
      html,
      text,
      headers: listUnsubscribeHeaders(unsubscribeUrl(SITE_URL, person.unsubscribe_token)),
    });
    if (result.ok) report.sent += 1;
    else {
      await releaseSend(person.id, EMAIL_KEY);
      report.failed.push({ error: result.error ?? 'send failed' });
    }
  }
  return report;
}
