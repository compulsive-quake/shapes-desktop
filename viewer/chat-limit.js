// The Claude plan's usage limits in the chat (no imports): is this error the limit, which one, and when does it reset?
// The SDK says so twice: a rate_limit_event with the reset time, and the error text ("You've hit your 5-hour limit · resets
// 11:10pm (UTC)"), which is read when the event did not come. agent.js keeps what it finds as the transcript's "limit".
export const isLimitText = s => /(hit|reached) (your|the) [^.\n]*limit|usage limit reached|out of (extra )?usage/i.test(String(s || ''));

const NAMES = { five_hour: '5-hour limit', seven_day: 'weekly limit', seven_day_opus: 'weekly Opus limit', seven_day_sonnet: 'weekly Sonnet limit' };
export const limitName = (text, type) => /(?:hit|reached) (?:your|the) ([^.\n·]*?limit)/i.exec(String(text || ''))?.[1].trim() || NAMES[type] || 'usage limit';

// minutes a time zone is ahead of UTC at a moment
function offset(zone, at) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map(x => [x.type, +x.value]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(at / 60000) * 60000) / 60000);
}
// "resets 11:10pm (UTC)", "resets Dec 20, 8am (America/Los_Angeles)" -> ms, or null
export function parseReset(text, now = Date.now()) {
  const m = /resets\s+(?:at\s+)?(?:([A-Z][a-z]{2})[a-z]*\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)\s*(?:\(([^)]+)\))?/i.exec(String(text || ''));
  if (!m) return null;
  let off; try { off = offset(m[6] || 'UTC', now); } catch { return null; }
  const here = new Date(now + off * 60000), h = (+m[3] % 12) + (/pm/i.test(m[5]) ? 12 : 0), mon = m[1] ? 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3 : here.getUTCMonth();
  let t = Date.UTC(here.getUTCFullYear(), mon, m[2] ? +m[2] : here.getUTCDate(), h, +(m[4] || 0)) - off * 60000;
  if (!m[1] && t <= now) t += 864e5;                                          // a bare time is the next one
  if (m[1] && t < now - 30 * 864e5) t = Date.UTC(here.getUTCFullYear() + 1, mon, +m[2], h, +(m[4] || 0)) - off * 60000;   // "Jan 2" in December
  return t;
}
