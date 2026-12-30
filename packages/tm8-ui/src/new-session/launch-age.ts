/** "just now", "4 minutes ago": how old an answer is, for one that is remembered for a while. */
export function formatAge(at: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (!(minutes >= 1)) return 'just now';
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  return `${String(hours)} hour${hours === 1 ? '' : 's'} ago`;
}
