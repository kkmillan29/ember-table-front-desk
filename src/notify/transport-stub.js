// Stub delivery transport (ARCHITECTURE §4, §6). No real channel: it only records what
// would have been sent. Logs ids and the outcome only, never the payload or text.
import { log } from '../log/index.js';

export const sent = [];

export function send(user, message) {
  let result;
  if (!user) result = { ok: false, error: 'unknown_recipient' };
  else if (user.notification_enabled === false) result = { ok: false, error: 'destination_disabled' };
  else result = { ok: true };

  if (result.ok) sent.push(structuredClone(message));
  log.info('delivery', {
    id: message?.id, recipient: message?.recipient, event: message?.event, ok: result.ok,
  });
  return result;
}
