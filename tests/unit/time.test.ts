import { describe, expect, it } from 'vitest';
import { formatDuration, formatElapsed } from '@/utils/time';

describe('formatElapsed', () => {
  it.each([
    [0, '00:00:00'],
    [999, '00:00:00'],
    [1_000, '00:00:01'],
    [61_000, '00:01:01'],
    [3_723_000, '01:02:03'],
    [11 * 3_600_000, '11:00:00'],
    [100 * 3_600_000 + 59_000, '100:00:59'],
  ])('%d ms -> %s', (ms, expected) => {
    expect(formatElapsed(ms)).toBe(expected);
  });
});

describe('formatDuration', () => {
  const start = '2025-07-07T08:00:00.000Z';

  it('reports a drive without an end time as in progress', () => {
    expect(formatDuration(start)).toBe('In Progress');
    expect(formatDuration(start, null)).toBe('In Progress');
  });

  it('formats hours and minutes, dropping seconds', () => {
    expect(formatDuration(start, '2025-07-07T10:05:59.000Z')).toBe('2h 5m');
  });

  it('handles drives shorter than a minute and longer than a day', () => {
    expect(formatDuration(start, '2025-07-07T08:00:30.000Z')).toBe('0h 0m');
    expect(formatDuration(start, '2025-07-08T09:30:00.000Z')).toBe('25h 30m');
  });
});
