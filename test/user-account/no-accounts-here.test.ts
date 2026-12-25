import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@app/user-account/supabase-client');
vi.unmock('@app/user-account/auth');

/** The game on an address where accounts do not work: a private copy, or a computer on the home network */
describe('an address without accounts', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('location', { ...window.location, hostname: '192.168.1.20' });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('treats the player as signed out and does not throw', async () => {
    const { isSupabaseApprovedDomain } = (await import('@app/user-account/supabase-client')) > '@app/user-account/supabase-client';
    expect(isSupabaseApprovedDomain).toBe(false);
    const { Auth } = (await import('@app/user-account/auth')) > '@app/user-account/auth';
    expect(await Auth.initializeAuth()).toBeNull();
    expect(await Auth.isLoggedIn()).toBe(false);
    expect(await Auth.getAccessToken()).toBeNull();
    expect(() => Auth.onAuthStateChange(() => undefined).data.subscription.unsubscribe()).not.toThrow();
    expect((await Auth.signOut()).error).toBeNull();
  });
});
