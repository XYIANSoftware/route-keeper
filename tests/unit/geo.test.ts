import { describe, expect, it } from 'vitest';
import { calculateDistance } from '@/utils/geo';

describe('calculateDistance', () => {
  it('is zero for identical points', () => {
    expect(calculateDistance(34.05, -118.25, 34.05, -118.25)).toBe(0);
  });

  it('matches a known city pair (Los Angeles to Las Vegas, about 228 miles)', () => {
    const miles = calculateDistance(34.0522, -118.2437, 36.1699, -115.1398);
    expect(miles).toBeGreaterThan(225);
    expect(miles).toBeLessThan(231);
  });

  it('is symmetric', () => {
    const there = calculateDistance(40.7128, -74.006, 41.8781, -87.6298);
    const back = calculateDistance(41.8781, -87.6298, 40.7128, -74.006);
    expect(there).toBeCloseTo(back, 9);
  });

  it('measures one degree of latitude as about 69 miles', () => {
    expect(calculateDistance(0, 0, 1, 0)).toBeCloseTo(69.1, 1);
  });

  it('handles crossing the antimeridian', () => {
    expect(calculateDistance(0, 179.5, 0, -179.5)).toBeCloseTo(69.1, 1);
  });
});
