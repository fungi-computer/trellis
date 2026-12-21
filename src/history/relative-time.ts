const relativeTime = new Intl.RelativeTimeFormat("en", {
  style: "narrow",
  numeric: "auto",
});

const calendarDate = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
});

/** Recent labels use elapsed time; older labels use a readable calendar date. */
export function versionRelativeTime(createdAt: string, now = Date.now()) {
  const date = new Date(createdAt);
  const seconds = (date.getTime() - now) / 1000;
  const elapsed = Math.abs(seconds);
  if (elapsed >= 7 * 86400) return calendarDate.format(date);
  if (elapsed >= 86400)
    return relativeTime.format(Math.trunc(seconds / 86400), "day");
  if (elapsed >= 3600)
    return relativeTime.format(Math.trunc(seconds / 3600), "hour");
  if (elapsed >= 60)
    return relativeTime.format(Math.trunc(seconds / 60), "minute");
  return relativeTime.format(Math.trunc(seconds), "second");
}
