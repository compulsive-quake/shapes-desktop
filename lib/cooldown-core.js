// When is the plate cool enough to take a print off? (printer panel countdown; no node imports)
// The printer only reports the bed temperature, so the wait is worked out with Newton's cooling:
//   T(t) = room + (T0 - room) * e^(-t / tau)
// tau (minutes) comes from this cooldown's own readings once the bed has dropped a few degrees, until then from the
// last cooldown that was measured (viewer/cooldown.js keeps it), else DEFAULT_TAU.
export const ROOM = 24, DEFAULT_TAU = 15, UNKNOWN_TEMP = 35;
// Bed °C at which a print lets go by itself without bending it or tearing the PEI. Rules of thumb, not Bambu's numbers.
export const RELEASE = [
  [/^(ABS|ASA|PC|PA|PPA|PPS|PET-CF)/i, 50],   // stiff when warm, shrinks loose early
  [/^PETG|^PCTG/i, 40],                       // grips PEI hard while warm: pulling early can tear the coating
  [/^(PLA|TPU|PVA|BVOH)/i, 35],               // soft while warm: bends when pulled early
];
export const releaseTemp = type => RELEASE.find(([re]) => re.test(type || ''))?.[1] ?? UNKNOWN_TEMP;
// several filaments on one plate: the one that needs the coolest bed decides
export function releaseFor(types) {
  const l = (types || []).filter(Boolean).map(type => ({ type, temp: releaseTemp(type) })).sort((a, b) => a.temp - b.temp);
  return l[0] || { type: '', temp: UNKNOWN_TEMP };
}
// samples [{ t (ms), temp }], oldest first, heater off. null until the drop is big enough to trust.
export function fitTau(samples, room = ROOM) {
  const b = samples.at(-1); if (!b) return null;
  const a = samples.find(s => b.t - s.t <= 6 * 60e3);   // the last minutes: an opened door or a fan shows up in them
  if (!a || b.t - a.t < 60e3 || a.temp - b.temp < 3 || b.temp <= room + 8)   // whole degrees near room temperature say too little
    return null;
  const tau = (b.t - a.t) / 60e3 / Math.log((a.temp - room) / (b.temp - room));
  return tau >= 2 && tau <= 90 ? tau : null;
}
// seconds until a bed at `temp` is down to `release`
export function secondsTo(temp, release, tau = DEFAULT_TAU, room = ROOM) {
  if (temp <= release) return 0;
  return Math.round(tau * 60 * Math.log((temp - room) / (Math.max(release, room + 1) - room)));
}
