const pad = (value: number) => value.toString().padStart(2, '0');

/** Elapsed milliseconds as a HH:MM:SS clock, e.g. 3_723_000 -> "01:02:03". */
export function formatElapsed(ms: number): string {
  const hours = Math.floor(ms / (1000 * 60 * 60));
  const minutes = Math.floor((ms % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((ms % (1000 * 60)) / 1000);
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** Duration of a drive as "2h 5m", or "In Progress" while it has no end time. */
export function formatDuration(startTime: string, endTime?: string | null): string {
  if (!endTime) return 'In Progress';
  const duration = new Date(endTime).getTime() - new Date(startTime).getTime();
  const hours = Math.floor(duration / (1000 * 60 * 60));
  const minutes = Math.floor((duration % (1000 * 60 * 60)) / (1000 * 60));
  return `${hours}h ${minutes}m`;
}
