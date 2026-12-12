import { ApnsClient, apnsConfigured } from './apns';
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
import {
  hasStarted,
  newTournamentKey,
  newTournamentPushMessage,
  wantsNewTournament,
  type FreshTournament,
} from './new-tournament-push';
import { claimSend, releaseSend } from './subscribers';

// Pushes "new tournaments were added" to the phones that opted in. Called by
// /api/announce-new-tournaments with the editions that just appeared, whichever
// importer added them. Each person is claimed per edition (push:newtour:<id>) in
// the same send logs the deadline pushes use, so a retried run (say Telegram
// failed and the workflow ran again) never buzzes anyone twice, and a push that
// reaches no device is released so the next run tries again.

export type NewTournamentPushReport = {
  skipped?: string;
  /** Opted-in accounts and phones. */
  optedIn: number;
  /** People who had at least one new tournament in their tours. */
  matched: number;
  notified: number;
  failed: Array<{ recipient: string; reason: string }>;
  devicesRemoved: number;
};

type Recipient = {
  label: string;
  categories: Category[];
  devices: PushDevice[];
  claim: (key: string) => Promise<boolean>;
  release: (key: string) => Promise<void>;
};

async function optedInRecipients(): Promise<Recipient[]> {
  const [accounts, phones] = await Promise.all([listPushTargets(), listStandalonePushTargets()]);
  return [
    ...accounts
      .filter((t) => t.new_tournament_push)
      .map((t) => ({
        label: t.email,
        categories: t.categories,
        devices: t.devices,
        claim: (key: string) => claimSend(t.id, key),
        release: (key: string) => releaseSend(t.id, key),
      })),
    ...phones
      .filter((p) => p.new_tournament_push)
      .map((p) => ({
        label: `phone ${p.id.slice(0, 8)}`,
        categories: p.categories,
        devices: [{ token: p.token, env: p.env }],
        claim: (key: string) => claimDeviceSend(p.id, key),
        release: (key: string) => releaseDeviceSend(p.id, key),
      })),
  ];
}

export async function sendNewTournamentPushes(
  fresh: FreshTournament[],
  opts: { dry: boolean; today: string }
): Promise<NewTournamentPushReport> {
  const report: NewTournamentPushReport = { optedIn: 0, matched: 0, notified: 0, failed: [], devicesRemoved: 0 };
  const upcoming = fresh.filter((t) => !hasStarted(t.startDate, opts.today));
  if (upcoming.length === 0) return { ...report, skipped: 'nothing new and upcoming' };
  if (!apnsConfigured() && !opts.dry) return { ...report, skipped: 'APNs is not configured (APNS_* env vars unset)' };

  let recipients: Recipient[];
  try {
    recipients = await optedInRecipients();
  } catch (err) {
    return { ...report, skipped: `could not load push devices: ${err instanceof Error ? err.message : 'error'}` };
  }
  report.optedIn = recipients.length;

  const client = opts.dry ? null : new ApnsClient();
  try {
    for (const person of recipients) {
      const eligible = upcoming.filter((t) => wantsNewTournament(person.categories, t.level));
      if (eligible.length === 0) continue;
      report.matched += 1;
      if (!client) continue; // dry run: count who would be told, claim nothing

      const won: FreshTournament[] = [];
      for (const t of eligible) {
        if (await person.claim(newTournamentKey(t.editionId))) won.push(t);
      }
      const message = newTournamentPushMessage(won);
      if (!message) continue;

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
      if (delivered) {
        report.notified += 1;
      } else {
        await Promise.all(won.map((t) => person.release(newTournamentKey(t.editionId))));
        report.failed.push({ recipient: person.label, reason: lastReason });
      }
    }
  } finally {
    client?.close();
  }
  return report;
}
