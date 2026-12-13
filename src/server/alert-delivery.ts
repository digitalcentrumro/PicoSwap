/**
 * Sends one alert to an account's devices by web push (registered by push.ts when it loads; push respects the kinds
 * each device allows). Email alerts were removed on 23 Nov 2026 and Telegram alerts with the public Telegram bot on
 * 4 Dec 2026 (pico_alert_contacts.telegram_chat_id stays in the table, unread). Returns true if a device accepted it.
 */
export type AlertMessage = { subject: string; lines: string[]; url: string; pushTag?: string; pushKind?: string };
type Account = { address: string; namespace: string };
type PushSender = (account: Account, message: AlertMessage) => Promise<boolean>;

let pushSender: PushSender | null = null;
export function registerPushSender(sender: PushSender) { pushSender = sender; }

/** One alert to several accounts of the same person: every account's devices get the push. */
export async function deliverAlertToAccounts(accounts: Account[], message: AlertMessage) {
  if (!accounts.length || !pushSender) return false;
  let delivered = false;
  for (const account of accounts) {
    const sent = await pushSender(account, message).catch(() => false);
    delivered ||= sent;
  }
  return delivered;
}

export async function deliverAlert(account: Account, message: AlertMessage) {
  return deliverAlertToAccounts([account], message);
}
