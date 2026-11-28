const IST_TIMEZONE = 'Asia/Kolkata';

const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

const istClockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function toIsoUtc(input) {
  if (!input) return new Date().toISOString();
  const d = new Date(input);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function formatIst(utcIso) {
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return 'Invalid timestamp';
  return `${istFormatter.format(d)} IST`;
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

function isOutsideApprovedWindowIst(utcIso, startHhmm = '09:00', endHhmm = '21:00') {
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return false;
  const parts = istClockFormatter.format(d);
  const currentMins = toMinutes(parts);
  const startMins = toMinutes(startHhmm);
  const endMins = toMinutes(endHhmm);

  if (startMins <= endMins) {
    return currentMins < startMins || currentMins > endMins;
  }
  return currentMins < startMins && currentMins > endMins;
}

module.exports = {
  IST_TIMEZONE,
  toIsoUtc,
  formatIst,
  isOutsideApprovedWindowIst,
};
