import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const text = readFileSync('public/_headers', 'utf8');
const all = text.slice(text.indexOf('/*\n'), text.indexOf('/keeptrack/*'));
const policy = /Content-Security-Policy-Report-Only: (.*)/u.exec(all)?.[1] ?? '';
const sources = new Map(policy.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));

describe('public/_headers', () => {
  it('sets the fixed headers on every page, and only reports the policy', () => {
    expect(all).toContain('X-Content-Type-Options: nosniff');
    expect(all).toContain('Referrer-Policy: strict-origin-when-cross-origin');
    expect(text).not.toMatch(/^\s*Content-Security-Policy:/mu);
    expect(sources.get('frame-ancestors')).toEqual(["'self'"]);
  });

  it('allows no inline script and no eval', () => {
    expect(sources.get('script-src')).not.toContain("'unsafe-inline'");
    expect(sources.get('script-src')).not.toContain("'unsafe-eval'");
    expect(readFileSync('public/index.html', 'utf8')).not.toMatch(/<script(?![^>]*src=)|\son[a-z]+=/u);
  });

  it('keeps version.json out of every cache', () => {
    expect(text).toMatch(/^\/version\.json\n {2}Cache-Control: no-store$/mu);
  });

  it('keeps each line under the 2,000 characters the host accepts', () => {
    expect(Math.max(...text.split('\n').map((line) => line.length))).toBeLessThan(2000);
  });
});
