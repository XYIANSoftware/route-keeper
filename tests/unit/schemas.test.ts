import { describe, expect, it } from 'vitest';
import { loginSchema, signupSchema } from '@/lib/schemas';

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.success ? [] : result.error!.issues.map(issue => issue.message);

describe('loginSchema', () => {
  it('accepts a valid email and password', () => {
    expect(loginSchema.safeParse({ email: 'driver@example.com', password: 'secret1' }).success).toBe(true);
  });

  it('rejects a malformed email', () => {
    const result = loginSchema.safeParse({ email: 'driver@', password: 'secret1' });
    expect(messages(result)).toEqual(['Please enter a valid email']);
  });

  it('requires at least 6 password characters', () => {
    expect(loginSchema.safeParse({ email: 'driver@example.com', password: '12345' }).success).toBe(false);
    expect(loginSchema.safeParse({ email: 'driver@example.com', password: '123456' }).success).toBe(true);
  });

  it('rejects missing fields', () => {
    expect(loginSchema.safeParse({}).success).toBe(false);
  });
});

describe('signupSchema', () => {
  const valid = { username: 'bob', email: 'bob@example.com', password: 'secret1' };

  it('accepts a valid signup', () => {
    expect(signupSchema.safeParse(valid).success).toBe(true);
  });

  it('requires at least 3 username characters', () => {
    const result = signupSchema.safeParse({ ...valid, username: 'bo' });
    expect(messages(result)).toEqual(['Username must be at least 3 characters']);
  });

  it('reports every invalid field at once', () => {
    const result = signupSchema.safeParse({ username: '', email: 'nope', password: '1' });
    expect(messages(result)).toHaveLength(3);
  });

  it('strips unknown keys', () => {
    const result = signupSchema.safeParse({ ...valid, role: 'admin' });
    expect(result.success && result.data).toEqual(valid);
  });
});
