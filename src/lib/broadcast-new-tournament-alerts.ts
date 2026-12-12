import { pool } from './db';
import { ApnsClient, apnsConfigured, type PushMessage } from './apns';
import type { Category } from './entry-deadlines';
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
// option: everyone who already has push on gets it switched on (they can turn
// it off in Alerts) and one notification saying new tournaments are listed.
// Claimed per person under BROADCAST_KEY, so running it twice, or retrying
// after a failure, never tells anyone twice and never turns the option back on
// for someone who switched it off afterwards.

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

/** Only people who follow ATP or Challenger events have anything to hear about. */
export function followsTourEvents(categories: Category[]): boolean {
  return categories.includes('atp') || categories.includes('challenger');
}

export type BroadcastReport = {
  skipped?: string;
  dryRun: boolean;
  /** Everyone with push on (accounts + signed-out phones). */
  pushUsers: number;
  /** Of those, who follow ATP or Challenger events. */
  relevant: number;
  /** Relevant people who already had the option on (they get the news only). */
  alreadyOn: number;
  /** Relevant people the option will be / was turned on for. */
  turnedOn: number;
  notified: number;
  failed: Array<{ recipient: string; reason: string }>;
  devicesRemoved: number;
};

type Person = {
  label: string;
  categories: Category[];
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
      categories: t.categories,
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
      categories: p.categories,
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

export async function broadcastNewTournamentAlerts(opts: { send: boolean }): Promise<BroadcastReport> {
  const report: BroadcastReport = {
    dryRun: !opts.send,
    pushUsers: 0,
    relevant: 0,
    alreadyOn: 0,
    turnedOn: 0,
    notified: 0,
    failed: [],
    devicesRemoved: 0,
  };
  if (opts.send && !apnsConfigured()) return { ...report, skipped: 'APNs is not configured (APNS_* env vars unset)' };

  const people = await everyone();
  report.pushUsers = people.length;
  const relevant = people.filter((p) => followsTourEvents(p.categories));
  report.relevant = relevant.length;
  report.alreadyOn = relevant.filter((p) => p.alreadyOn).length;
  report.turnedOn = relevant.length - report.alreadyOn;
  if (!opts.send) return report;

  report.turnedOn = 0;
  const client = new ApnsClient();
  try {
    for (const person of relevant) {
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
