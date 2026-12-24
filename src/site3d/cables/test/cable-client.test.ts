import type { BufferGeometry } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { roundEdges } from '../../../cctv/indoor/round-edges';
import galwayFile from '../../layout/gw-01.json';
import galwayChoices from '../../layout/gw-01-cables.json';
import type { SiteLayout } from '../../layout/site-layout';
import vermontFile from '../../layout/vt-01.json';
import vermontChoices from '../../layout/vt-01-cables.json';
import { CableClient, type Open } from '../cable-client';
import { buffersIn, CableWork } from '../cable-work';
import { HungCables } from '../hung-cables';
import { bend, between, spread } from '../quick-form';
import { type CableChoices, CableRouter } from '../route-cables';
import { stationInput } from '../station-input';
import { finish } from '../steps';

/** Another thread as far as data goes: everything is copied on the way, and buffers move */
const beside: Open = (onReply) => {
  const work = new CableWork((reply) => onReply(structuredClone(reply, { transfer: buffersIn(reply) })));

  return { send: (m) => work.receive(structuredClone(m)), end: () => undefined };
};
const never: Open = () => {
  throw new Error('must not start');
};
const quiet = (): void => undefined;

const vermont = vermontFile as unknown as SiteLayout;
const galway = galwayFile as unknown as SiteLayout;

/** A piece of Vermont that is laid in no time */
const small: SiteLayout = { ...vermont, cables: vermont.cables.slice(0, 6) };
const moved: SiteLayout = { ...small, cables: small.cables.slice(1) };
const input = (layout: SiteLayout) => ({ kind: 'station', layout }) as const;

describe('the cables of a station, laid beside the page', () => {
  it.each([
    ['VT-01', vermont, vermontChoices as CableChoices, undefined],
    ['GW-01', galway, galwayChoices as CableChoices, roundEdges],
  ] as const)(
    'gives the same routes, lengths, findings and shapes for %s',
    async (_, layout, choices, smooth: ((g: BufferGeometry) => BufferGeometry) | undefined) => {
      const laid = await new CableClient(beside, never).room().request('settle', { kind: 'station', layout, choices }, smooth !== undefined);
      const from = stationInput({ kind: 'station', layout, choices });
      const plan = new CableRouter().route(from);
      const drawing = finish(new HungCables(smooth).settling(plan, from));

      expect(JSON.stringify(laid?.plan)).toBe(JSON.stringify(plan));
      expect(laid?.plan).toEqual(plan);
      expect(JSON.stringify(laid?.drawing?.cables)).toBe(JSON.stringify(drawing.cables));
      expect(laid?.drawing?.built.size).toBe(plan.cables.length);
      const bytes = (d: typeof drawing | undefined): Buffer[] =>
        [...(d?.built.values() ?? [])]
          .flatMap((b) => [...b.values()])
          .concat(d?.straps ?? [])
          .flatMap((s) => [s.position, s.normal, s.uv, s.index].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
      const [there, here] = [bytes(laid?.drawing), bytes(drawing)];
      expect(there.length).toBe(here.length);
      expect(there.every((b, i) => b.equals(here[i]))).toBe(true);
    },
    20000
  );
});

describe('requests', () => {
  it('drops the answer to an old request, and the next one has what the old one changed', async () => {
    const room = new CableClient(beside, never).room();
    const first = await room.request('settle', input(small));

    const [old, latest] = await Promise.all([room.request('settle', input(moved)), room.request('settle', input(small))]);
    expect(old).toBeUndefined();
    expect(JSON.stringify(latest?.plan)).toBe(JSON.stringify(first?.plan));
  });

  it('hands out shapes that came with a void answer', async () => {
    const replies: (() => void)[] = [];
    // Answers wait until the test lets them go
    const slow: Open = (onReply) => beside((reply) => replies.push(() => onReply(reply)), quiet);
    const room = new CableClient(slow, never).room();
    const a = room.request('settle', input(small));
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    const b = room.request('settle', input(small));
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    for (const go of replies) go();

    expect(await a).toBeUndefined();
    const laid = await b;
    // The second answer itself had no new shape
    expect(laid?.plan.cables.length).toBeGreaterThan(0);
    expect(laid?.drawing?.built.size).toBe(laid?.plan.cables.length);
    expect(laid?.drawing?.straps).not.toBeUndefined();
  });

  it('ends with its room', async () => {
    const client = new CableClient(beside, never);
    const room = client.room();
    const other = client.room();
    const asked = room.request('settle', input(small));
    const still = other.request('route', input(small));
    room.end();

    expect(await asked).toBeUndefined();
    expect(await room.request('settle', input(small))).toBeUndefined();
    expect((await still)?.plan.cables.length).toBeGreaterThan(0);
  });
});

describe('without a worker', () => {
  const broken: [string, Open][] = [
    ['does not start', never],
    ['fails later', (_, onFailure) => ({ send: () => void setTimeout(() => onFailure('no file')), end: quiet })],
    ['cannot do a piece of work', (onReply) => ({ send: (m) => void setTimeout(() => 'id' in m && onReply({ id: m.id, error: 'broken' })), end: quiet })],
  ];

  it.each(broken)('lays the cables on the page and says so once when it %s', async (_, open) => {
    const warn = vi.fn();
    const client = new CableClient(open, beside, warn);
    const [a, b] = [client.room(), client.room()];
    const [one, two] = await Promise.all([a.request('settle', input(small)), b.request('drag', input(small))]);
    const three = await a.request('settle', input(moved));

    expect(one?.drawing?.built.size).toBe(one?.plan.cables.length);
    expect(two?.plan.cables.map((c) => c.id)).toEqual(one?.plan.cables.map((c) => c.id));
    expect(three?.plan.cables.length).toBe((one?.plan.cables.length ?? 0) - 1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('gives an error when the page cannot lay them either', async () => {
    const client = new CableClient(never, (onReply) => ({ send: (m) => 'id' in m && onReply({ id: m.id, error: 'broken' }), end: quiet }), quiet);

    await expect(client.room().request('settle', input(small))).rejects.toThrow('broken');
  });
});

describe('the quick form', () => {
  const line = Array.from({ length: 11 }, (_, i): [number, number, number] => [i / 10, 1 + Math.sin((i / 10) * Math.PI) / 5, 0]);
  const from = [
    { at: [0, 1, 0], out: [1, 0, 0] },
    { at: [1, 1, 0], out: [-1, 0, 0] },
  ] as const;

  it('takes each end to where it is now', () => {
    const to = [from[0], { at: [0.5, 1.2, 0.4], out: [0, 0, -1] }] as const;
    const now = bend(line, from, to, 0.9);
    expect(now[0]).toEqual([0, 1, 0]);
    for (const [i, v] of (now.at(-1) ?? []).entries()) expect(v).toBeCloseTo(to[1].at[i], 9);
    // The straight piece behind a plug goes with that plug alone
    expect(now[2]).toEqual(spread(line, now.length)[2]);
    expect(bend(line, from, from, 0).flat()).toEqual(
      spread(line, now.length)
        .flat()
        .map((v) => expect.closeTo(v, 9))
    );
    expect(Math.min(...bend(line, from, [from[0], { at: [1, 1, 0], out: [0, 1, 0] }], 0.95).map((p) => p[1]))).toBeGreaterThanOrEqual(0.95);
  });

  it('goes over into another line of any number of points', () => {
    const more = spread(line, 25);
    expect(more).toHaveLength(25);
    expect(more[0]).toEqual(line[0]);
    for (const [i, v] of (more.at(-1) ?? []).entries()) expect(v).toBeCloseTo(line[10][i], 9);
    expect(between(line, line, 0.5)).toEqual(line);
  });
});
