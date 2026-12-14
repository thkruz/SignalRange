import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';
import type { RadioSettings, ReceptionResult } from '../../../src/ham/ham-types';
import { SDR_FILTER_PRESETS, SdrApp } from '../../../src/ham/ui/bench/sdr-app';
import type { SdrAudioParams, SdrAudioPort } from '../../../src/ham/ui/sdr/sdr-audio-port';
import { liveStatus } from '../../../src/ham/ui/sdr/sdr-status';
import { HamSdrConsoleTab } from '../../../src/pages/mission-control/tabs/ham-sdr-console-tab';
import { baseConfig, harness } from '../manager/harness';

const q = <T extends HTMLElement = HTMLElement>(testId: string): T => document.querySelector<T>(`[data-testid="${testId}"]`)!;

describe('SkyWatcher receiver view', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps the presets Technician missions use and adds 3 and 9 kHz', () => {
    for (const hz of [500, 2400, 3000, 6000, 9000, 12500, 15000, 25000]) expect(SDR_FILTER_PRESETS).toContain(hz);
  });

  it('tunes by typed entry (Enter), cancels with Escape, sets filter and span from presets', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    const input = q<HTMLInputElement>('ham-sdr-sdr-freq-input');
    input.value = '146520 kHz';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(m.radio('sdr')?.vfoMHz).toBe(146.52);
    input.value = '147.1';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(input.value).toBe('');
    expect(m.radio('sdr')?.vfoMHz).toBe(146.52);
    q('ham-sdr-sdr-bw-9000').click();
    expect(m.radio('sdr')?.filterHz).toBe(9000);
    expect(q('ham-sdr-sdr-filter').textContent).toBe('9 kHz');
    q('ham-sdr-sdr-span-100000').click();
    expect(m.radio('sdr')?.spanHz).toBe(100_000);
    expect(q('ham-sdr-sdr-span-readout').textContent).toBe('100 kHz');
    tab.dispose();
  });

  it('tunes inside the span without moving the display centre, and re-centres past the edge', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    q('ham-sdr-sdr-span-100000').click();
    const input = q<HTMLInputElement>('ham-sdr-sdr-freq-input');
    input.value = '146.55';
    q('ham-sdr-sdr-freq-enter').click();
    const centre = m.radio('sdr')?.displayCenterHz;
    q('ham-sdr-sdr-digit-10000-up').click();
    expect(m.radio('sdr')?.vfoMHz).toBeCloseTo(146.56, 6);
    expect(m.radio('sdr')?.displayCenterHz).toBe(centre);
    q('ham-sdr-sdr-digit-1000000-up').click();
    expect(m.radio('sdr')?.displayCenterHz).toBe(147_560_000);
    q('ham-sdr-sdr-pan-up').click();
    expect(m.radio('sdr')?.displayCenterHz).toBe(147_585_000);
    q('ham-sdr-sdr-centre').click();
    expect(m.radio('sdr')?.displayCenterHz).toBe(147_560_000);
    tab.dispose();
  });

  it('labels stored transcripts as earlier recordings and passes settings to the audio port', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const params: SdrAudioParams[] = [];
    const port: SdrAudioPort = {
      running: false,
      start: () => Promise.resolve(false),
      setParams: (p) => params.push(p),
      captionAt: () => 'caption from audio',
      repeatPassage: () => undefined,
      dispose: () => undefined,
    };
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    const app = (tab as unknown as { app_: SdrApp }).app_;
    app.setAudioPort(port);
    EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
    expect(q('ham-sdr-sdr-caption').textContent).toBe('caption from audio');
    q('ham-sdr-sdr-bw-3000').click();
    expect(params.at(-1)?.filterHz).toBe(3000);
    expect(q('ham-sdr-sdr-audio-start')).not.toBeNull();
    expect(q('ham-sdr-sdr-audio-repeat')).not.toBeNull();
    expect(document.querySelector('.sdr-earlier')?.textContent).toContain('Not what the receiver hears now');
    tab.dispose();
  });

  it('turns Start audio into Stop audio, stops with captions running, and starts again with one instance', async () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    let instances = 0;
    let starts = 0;
    const port = {
      running: false,
      start: () => {
        starts++;
        instances++;
        port.running = true;

        return Promise.resolve(true);
      },
      stop: () => {
        instances--;
        port.running = false;
      },
      setParams: () => undefined,
      captionAt: () => 'caption from audio',
      repeatPassage: () => undefined,
      dispose: () => undefined,
    } satisfies SdrAudioPort & { running: boolean };
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    (tab as unknown as { app_: SdrApp }).app_.setAudioPort(port);
    const btn = q<HTMLButtonElement>('ham-sdr-sdr-audio-start');
    expect(btn.textContent).toBe('Start audio');
    btn.click();
    expect(btn.textContent).toBe('Stop audio');
    await Promise.resolve();
    await Promise.resolve();
    expect(btn.getAttribute('aria-label')).toBe('Stop receiver audio');
    expect(q('ham-sdr-sdr-audio-repeat').hasAttribute('disabled')).toBe(false);
    btn.click();
    expect(instances).toBe(0);
    expect(btn.textContent).toBe('Start audio');
    expect(btn.getAttribute('aria-label')).toBe('Start receiver audio');
    expect(document.querySelector('.sdr-audio-note')?.textContent).toBe('Audio off. The live caption and status continue.');
    expect(q('ham-sdr-sdr-caption').textContent).toBe('caption from audio');
    expect(q('ham-sdr-sdr-audio-repeat').hasAttribute('disabled')).toBe(true);
    btn.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(starts).toBe(2);
    expect(instances).toBe(1);
    expect(btn.textContent).toBe('Stop audio');
    tab.dispose();
  });

  it('offers no Stop for a port that cannot stop', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    q<HTMLButtonElement>('ham-sdr-sdr-audio-start').click();
    expect(q('ham-sdr-sdr-audio-start').textContent).toBe('Start audio');
    tab.dispose();
  });
});

describe('live status text', () => {
  const radio = { filterHz: 500, mode: 'FM', squelch: 0, volume: 6, monitor: false } as unknown as RadioSettings;
  const rx = (over: Partial<ReceptionResult>): ReceptionResult =>
    ({
      emissionId: 'bulletin',
      emitterId: 'bulletin',
      rssiDbm: -100,
      snrDb: 20,
      offsetHz: 0,
      squelchOpen: true,
      intelligibility: 1,
      audible: true,
      impairments: [],
      ...over,
    }) as ReceptionResult;

  it('names a narrow filter as the reason, never the stored best copy', () => {
    const s = liveStatus(radio, [rx({ intelligibility: 0.02, impairments: ['filter-too-narrow'] })], () => 'Pine Ridge ARC');
    expect(s.text).toContain('no words come through');
    expect(s.text).toContain('500 Hz receive filter is narrower than the signal');
  });

  it('reports clear voice, closed squelch and zero volume', () => {
    expect(liveStatus({ ...radio, filterHz: 15000 }, [rx({})], () => 'Club').text).toBe('Now: Club, voice clear.');
    expect(liveStatus({ ...radio, squelch: 10 }, [rx({ audible: false, squelchOpen: false })], () => 'Club').text).toContain('squelch closed');
    expect(liveStatus({ ...radio, volume: 0 }, [rx({})], () => 'Club').text).toContain('Volume is at zero');
  });
});
