import { readFileSync } from 'node:fs';
import { loadPayloadSession, type PayloadSession, type PayloadSessionOptions } from '@app/payload-checkout/payload-session-api';
import { describe, expect, it } from 'vitest';

const scene = new Uint8Array(readFileSync('lib/klsat/assets/test-pattern.jpg'));
/** 30 s before a pass that climbs to 52 degrees over northern Vermont. */
const options: PayloadSessionOptions = {
  startUtcMs: Date.UTC(2026, 11, 21, 2, 16, 10),
  hours: 3,
  station: { name: 'Vermont', latDeg: 44.5588, lonDeg: -72.5778, altM: 210, maskDeg: 5 },
  scene,
  seed: 7,
};

async function openInContact(): Promise<PayloadSession> {
  const session = await (await loadPayloadSession())(options);
  expect(session.runUntil(() => session.view().isInContact, 60_000)).toBe(true);
  expect(session.sendAndWait({ name: 'SET_MODE', mode: 1 })).toBe(true);
  return session;
}

function setCover(session: PayloadSession, cover: 'OPEN' | 'CLOSED'): void {
  expect(session.sendAndWait({ name: 'SET_EQUIPMENT', item: 4, setting: cover === 'OPEN' ? 0 : 1 })).toBe(true);
  expect(session.runUntil(() => session.view().cover === cover, 10_000)).toBe(true);
}

function takePicture(session: PayloadSession): number {
  const before = session.view().listed.map((image) => image.imageId);
  expect(session.sendAndWait({ name: 'CAPTURE' })).toBe(true);
  expect(session.sendAndWait({ name: 'LIST_IMAGES' })).toBe(true);
  const added = session.view().listed.filter((image) => !before.includes(image.imageId));
  expect(added).toHaveLength(1);
  return added[0].imageId;
}

function download(session: PayloadSession, imageId: number): Uint8Array | null {
  expect(session.sendAndWait({ name: 'GET_IMAGE', imageId })).toBe(true);
  session.runUntil(() => session.view().images.some((image) => image.imageId === imageId && image.status === 'ok'), 60_000);
  return session.picture(imageId);
}

describe('payload session', { timeout: 60_000 }, () => {
  it('takes no command before the spacecraft rises over the station', async () => {
    const session = await (await loadPayloadSession())(options);
    session.advanceTo(5_000);
    expect(session.view()).toMatchObject({ isInContact: false, cover: null, nextPass: { kind: 'rise' } });
    expect(session.view().refuseReason).toBeTruthy();
    expect(session.sendAndWait({ name: 'CAPTURE' })).toBe(false);
    // Refused at once: nothing waited for an answer
    expect(session.elapsedMs).toBeLessThan(6_000);
  });

  it('gives a black picture with the cover closed and the scene with it open', async () => {
    const session = await openInContact();
    setCover(session, 'CLOSED');
    const black = takePicture(session);
    const blackBytes = download(session, black);
    expect(blackBytes?.length).toBeGreaterThan(0);
    expect(blackBytes).not.toEqual(scene);
    // The same bytes again: downloading twice does not help
    expect(download(session, black)).toEqual(blackBytes);

    setCover(session, 'OPEN');
    const pattern = takePicture(session);
    expect(pattern).not.toBe(black);
    expect(session.picture(pattern)).toBeNull();
    expect(download(session, pattern)).toEqual(scene);
  });

  it('goes on from a saved session in the same state, and after the save itself', async () => {
    const session = await openInContact();
    setCover(session, 'CLOSED');
    const black = takePicture(session);
    const bytes = download(session, black);
    const text = JSON.stringify(session.save());
    setCover(session, 'OPEN');
    const pattern = takePicture(session);
    expect(download(session, pattern)).toEqual(scene);

    const second = JSON.stringify(session.save());
    let restored = await (await loadPayloadSession())({ ...options, saved: JSON.parse(text) });
    expect(restored.view().cover).toBeNull();
    expect(restored.runUntil(() => restored.view().isInContact && restored.view().cover !== null, 10_000)).toBe(true);
    expect(restored.view()).toMatchObject({ mode: 'NOMINAL', cover: 'CLOSED' });
    expect(restored.picture(black)).toEqual(bytes);
    setCover(restored, 'OPEN');
    expect(download(restored, takePicture(restored))).toEqual(scene);

    restored = await (await loadPayloadSession())({ ...options, saved: JSON.parse(second) });
    expect(restored.picture(pattern)).toEqual(scene);
  });

  it('keeps a save small through a whole pass', async () => {
    const session = await openInContact();
    session.advanceTo(620_000);
    expect(session.view()).toMatchObject({ isInContact: false, nextPass: { kind: 'rise' } });
    expect(JSON.stringify(session.save()).length).toBeLessThan(300_000);
  });

  it('stops at its budget of computer time and goes on later', async () => {
    const session = await (await loadPayloadSession())(options);
    expect(session.advanceTo(60_000, 0)).toBe(false);
    expect(session.elapsedMs).toBeLessThan(60_000);
    expect(session.advanceTo(1_000)).toBe(true);
    expect(session.elapsedMs).toBe(1_000);
  });
});
