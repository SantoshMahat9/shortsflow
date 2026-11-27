const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Value for an <input type="datetime-local"> in the viewer's own time zone.
 * (Date.toISOString() is UTC, so using it here shifted the default time by the UTC offset.)
 */
export function toLocalInputValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Calendar-day key (YYYY-MM-DD) in the viewer's time zone. */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
