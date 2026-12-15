export const minute = 60000;
export const day = 1440 * minute;
export const clockNow = () => Math.floor(Date.now() / 1000) * 1000;

// Workbench dates and form inputs use Beijing time, including on other hosts.
export function dateTime(ms) {
  return new Date(ms + 8 * 60 * minute).toISOString().slice(0, 19);
}

export function timestamp(local) {
  return local ? Date.parse(local + '+08:00') : NaN;
}

export function when(ms, now, seconds = false) {
  const value = dateTime(ms);
  const date = value.slice(0, 10);
  const time = value.slice(11, seconds ? 19 : 16);
  if (date === dateTime(now).slice(0, 10)) return time;
  if (date === dateTime(now + day).slice(0, 10)) return '明天 ' + time;
  return (date.startsWith(dateTime(now).slice(0, 4)) ? date.slice(5) : date) + ' ' + time;
}

export function remaining(ms) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  const days = Math.floor(seconds / 86400);
  const clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
  return (days ? days + ' 天 ' : '') + clock.map(n => String(n).padStart(2, '0')).join(':');
}

// A meter advances in whole ticks. A short first tick preserves an in-game
// countdown observed partway through its current interval.
export function recoveryAt(item, at) {
  const { base, delay, interval, value, cap, amount } = item;
  if (value >= cap) return { value, fullAt: null, next: null };
  const period = interval * minute;
  const first = base + delay;
  const ticks = at < first ? 0 : 1 + Math.floor((at - first) / period);
  const fullAt = first + (Math.ceil((cap - value) / amount) - 1) * period;
  return {
    value: Math.min(cap, value + ticks * amount),
    next: at < fullAt ? first + ticks * period : null,
    fullAt,
  };
}
