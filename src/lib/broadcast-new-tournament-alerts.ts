import { pool } from './db';
import { ApnsClient, apnsConfigured, type PushMessage } from './apns';
import {
  claimDeviceSend,
  deleteDeviceToken,
  listPushTargets,
  listStandalonePushTargets,
  releaseDeviceSend,
  rememberDeviceEnv,
  type PushDevice,
} from './push-devices';
import { claimSend, releaseSend } from './subscribers';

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
