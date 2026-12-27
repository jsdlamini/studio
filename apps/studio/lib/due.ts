/** "Friday 17:00" this week, "12 Jan, 17:00" otherwise, in the reader's time. */
export function formatDue(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = (d.getTime() - now.getTime()) / 86_400_000;
  if (d.toDateString() === now.toDateString()) return `today ${time}`;
  if (days > 0 && days < 6) return `${d.toLocaleDateString("en-GB", { weekday: "long" })} ${time}`;
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })}, ${time}`;
}
