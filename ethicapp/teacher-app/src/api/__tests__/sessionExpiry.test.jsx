import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createApiClient } from '../apiClient.js';
import SessionExpiredNotice from '../SessionExpiredNotice.jsx';
import { SESSION_EXPIRY_REDIRECT_DELAY_MS, SIGN_IN_PATH, createSessionExpiryFlow } from '../sessionExpiry.js';

function manualFlow() {
  const redirect = vi.fn();
  const scheduled = [];
  const flow = createSessionExpiryFlow({
    redirect,
    schedule: (callback, delayMs) => scheduled.push({ callback, delayMs })
  });
  return { flow, redirect, scheduled, runScheduled: () => scheduled.forEach(({ callback }) => callback()) };
}

describe('createSessionExpiryFlow', () => {
  it('schedules one redirect to a plain /auth/login, however many calls start it', () => {
    const { flow, redirect, scheduled, runScheduled } = manualFlow();

    expect(flow.start({ requestId: 'req-1' })).toBe(true);
    expect(flow.start({ requestId: 'req-2' })).toBe(false);
    expect(flow.start()).toBe(false);
    runScheduled();

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].delayMs).toBe(SESSION_EXPIRY_REDIRECT_DELAY_MS);
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith('/auth/login');
    expect(flow.getSnapshot()).toEqual({ requestId: 'req-1' });
    expect(flow.isStarted()).toBe(true);
  });

  it('waits 2.5 s with the default timer before redirecting', () => {
    vi.useFakeTimers();
    try {
      const redirect = vi.fn();
      const flow = createSessionExpiryFlow({ redirect });

      flow.start();
      vi.advanceTimersByTime(SESSION_EXPIRY_REDIRECT_DELAY_MS - 1);
      expect(redirect).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(redirect).toHaveBeenCalledWith(SIGN_IN_PATH);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells its subscribers once, and not after they unsubscribe', () => {
    const { flow } = manualFlow();
    const kept = vi.fn();
    const dropped = vi.fn();

    flow.subscribe(kept);
    flow.subscribe(dropped)();
    flow.start();
    flow.start();

    expect(kept).toHaveBeenCalledTimes(1);
    expect(dropped).not.toHaveBeenCalled();
  });

  it('redirects once when several API calls find the session expired', async () => {
    const { flow, redirect, runScheduled } = manualFlow();
    const client = createApiClient({
      fetch: async () => new Response('{"status":"expired"}', {
        status: 401,
        headers: { 'content-type': 'application/json' }
      }),
      onExpired: ({ requestId }) => flow.start({ requestId })
    });

    const results = await Promise.allSettled([client.get('/designs'), client.get('/cases'), client.get('/activities')]);
    runScheduled();

    expect(results.every(({ status }) => status === 'rejected')).toBe(true);
    expect(redirect).toHaveBeenCalledTimes(1);
  });
});

describe('SessionExpiredNotice', () => {
  const t = (key) => ({
    session_expired_notice: 'Your session expired. Redirecting you to sign in...',
    session_expired_sign_in_now: 'Sign in now'
  })[key] ?? key;

  it('shows nothing until the session expires, then the notice and the sign-in link', () => {
    const { flow } = manualFlow();

    render(
      <I18nContext.Provider value={{ locale: 'en_US', t }}>
        <SessionExpiredNotice flow={flow} />
      </I18nContext.Provider>
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    act(() => {
      flow.start();
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Your session expired. Redirecting you to sign in...');
    expect(screen.getByRole('link', { name: 'Sign in now' })).toHaveAttribute('href', '/auth/login');
  });
});
