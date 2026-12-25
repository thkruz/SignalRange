import { createDraft } from '@app/feedback/feedback-form';
import { ErrorReporter } from '@app/logging/error-reporter';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Safari before 15.4, and every page that is not HTTPS or localhost, has no `crypto.randomUUID` */
describe('a browser without crypto.randomUUID', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('still starts the error reporter and a feedback draft', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array<ArrayBuffer>) => real.getRandomValues(a) });
    expect(() => new ErrorReporter('https://example.test')).not.toThrow();
    expect(createDraft({} as Parameters<typeof createDraft>[0]).id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/u);
  });
});
