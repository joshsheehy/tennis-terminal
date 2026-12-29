import { beforeEach, describe, expect, it } from 'vitest';
import { EMAILS_PER_DAY, REQUESTS_PER_IP_PER_HOUR, allowRequest, resetSignupLimits, takeEmail, takeManageLink } from './signup-limits';

beforeEach(() => resetSignupLimits());

describe('signup limits', () => {
  it('limits one address per hour, then lets it back in', () => {
    for (let i = 0; i < REQUESTS_PER_IP_PER_HOUR; i++) expect(allowRequest('a', 0)).toBe(true);
    expect(allowRequest('a', 0)).toBe(false);
    expect(allowRequest('b', 0)).toBe(true);
    expect(allowRequest('a', 3_600_000)).toBe(true);
  });

  it('caps emails per day', () => {
    for (let i = 0; i < EMAILS_PER_DAY; i++) expect(takeEmail(0)).toBe(true);
    expect(takeEmail(0)).toBe(false);
    expect(takeEmail(86_400_000)).toBe(true);
  });

  it('sends one settings link per address per day', () => {
    expect(takeManageLink('x@example.com', 0)).toBe(true);
    expect(takeManageLink('x@example.com', 1000)).toBe(false);
    expect(takeManageLink('x@example.com', 86_400_000)).toBe(true);
  });
});
