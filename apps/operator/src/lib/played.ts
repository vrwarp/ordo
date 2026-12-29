/** "Played last Sunday", "Last played March 3" (PLAN-4, W1.b). */
export function playedText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const days = Math.round(
    (new Date(now).setHours(12, 0, 0, 0) - new Date(at).setHours(12, 0, 0, 0)) / 86_400_000,
  );
  if (days <= 0) return 'Played today';
  if (days < 8) return `Played last ${d.toLocaleDateString([], { weekday: 'long' })}`;
  const far = days > 300;
  return `Last played ${d.toLocaleDateString([], { month: 'long', day: 'numeric', ...(far ? { year: 'numeric' as const } : {}) })}`;
}
