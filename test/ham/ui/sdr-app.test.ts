import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';
import type { EngineReading } from '../../../src/ham/engine-reading';
import type { RadioSettings, ReceptionResult } from '../../../src/ham/ham-types';
import { SDR_FILTER_PRESETS, SdrApp } from '../../../src/ham/ui/bench/sdr-app';
import type { SdrAudioParams, SdrAudioPort } from '../../../src/ham/ui/sdr/sdr-audio-port';
import { engineStatus, liveStatus } from '../../../src/ham/ui/sdr/sdr-status';
import { HamSdrConsoleTab } from '../../../src/pages/mission-control/tabs/ham-sdr-console-tab';
import { sdrEngine } from '../../../src/sdr/engine/engine-client';
import type { VirtualTransmitter } from '../../../src/sdr/engine/sim/sim-scene';
import { baseConfig, harness } from '../manager/harness';

const q = <T extends HTMLElement = HTMLElement>(testId: string): T => document.querySelector<T>(`[data-testid="${testId}"]`)!;

describe('SignalBench receiver view', () => {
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

  it('shows the leading digit above 1 GHz, and none below', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    const shown = (): string =>
      [...q('ham-sdr-sdr-freq').querySelectorAll<HTMLElement>('.ham-sdr-digit:not([hidden]) .ham-sdr-digit-face, .ham-sdr-dot')].map((e) => e.textContent).join('');
    const input = q<HTMLInputElement>('ham-sdr-sdr-freq-input');
    const tune = (mhz: string): void => {
      input.value = mhz;
      q('ham-sdr-sdr-freq-enter').click();
    };
    tune('146.55');
    expect(shown()).toBe('146.5500');
    tune('1296');
    expect(m.radio('sdr')?.vfoMHz).toBe(1296);
    expect(shown()).toBe('1296.0000');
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
    expect(document.querySelector('[data-section="earlier"]')?.textContent).toContain('Not what the receiver hears now');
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

describe('experiment receiver view', () => {
  const stoppable = (): SdrAudioPort & { running: boolean } => {
    const port = {
      running: false,
      start: () => {
        port.running = true;

        return Promise.resolve(true);
      },
      stop: () => {
        port.running = false;
      },
      setParams: () => undefined,
      captionAt: () => 'words from the audio',
      repeatPassage: () => undefined,
      dispose: () => undefined,
    } satisfies SdrAudioPort & { running: boolean };

    return port;
  };

  it('says audio is off beside the button and on the status line until the learner starts it', async () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    (tab as unknown as { app_: SdrApp }).app_.setAudioPort(stoppable());
    EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
    expect(document.querySelector('.sdr-audio-lamp')?.textContent).toBe('AUDIO OFF');
    expect(document.querySelector('.sdr-audio-note')?.textContent).toContain('Press Start audio');
    expect(q('ham-sdr-sdr-audio-start').classList.contains('is-cta')).toBe(true);
    expect(q('ham-sdr-sdr-audio').textContent).toMatch(/^Audio is off\./u);
    expect(document.querySelector('.sdr-live-numbers')?.textContent).toContain('audio off');
    q('ham-sdr-sdr-audio-start').click();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector('.sdr-audio-lamp')?.textContent).toBe('AUDIO ON');
    expect(q('ham-sdr-sdr-audio-start').classList.contains('is-cta')).toBe(false);
    expect(q('ham-sdr-sdr-audio').textContent).not.toContain('Audio is off');
    tab.dispose();
  });

  it('keeps a receiver with no audio quiet about audio state', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    expect(q('ham-sdr-sdr-audio').textContent).not.toContain('Audio is off');
    expect((document.querySelector('.sdr-audio-lamp') as HTMLElement).hidden).toBe(true);
    tab.dispose();
  });

  it('describes reception only while the setting is on (missions: on; an owner can start it off)', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    let on = false;
    const app = new SdrApp(
      { manager: m, journal: [], act: (a) => m.act(a), feedback: () => undefined },
      { descriptions: { get: () => on, set: (v) => (on = v) }, history: 'recorded' }
    );
    document.body.append(app.el);
    app.show(m.devices().find((d) => d.kind === 'laptop')!.id);
    const status = (): string => q('ham-sdr-sdr-audio').textContent ?? '';
    expect(status()).not.toMatch(/clear|muffled|readable|words/u);
    const box = q<HTMLInputElement>('ham-sdr-sdr-describe');
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(on).toBe(true);
    app.dispose();
  });

  it('starts "Heard earlier" empty and fills it only from recorded readings', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const totals: number[] = [];
    const app = new SdrApp({ manager: m, journal: [], act: (a) => m.act(a), feedback: () => undefined }, { history: 'recorded', onRecorded: (n) => totals.push(n) });
    document.body.append(app.el);
    app.show(m.devices().find((d) => d.kind === 'laptop')!.id);
    // A perfect transcript the station has already collected must not show up by itself
    (m.transcripts() as Record<string, { text: string; intelligibility: number }>).bulletin = { text: 'perfect words', intelligibility: 1 };
    app.update(m);
    expect(q('ham-sdr-sdr-heard').textContent).toBe('Nothing recorded yet.');
    q('ham-sdr-sdr-record').click();
    expect(totals).toEqual([1]);
    expect(q('ham-sdr-sdr-heard').textContent).toContain('Reading 1');
    expect(q('ham-sdr-sdr-heard').textContent).not.toContain('perfect words');
    app.dispose();
  });
});

describe('SignalBench receiver view: typed frequency range', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('passes a simulated-radio entry above the old 1766 MHz limit to the tuner, as it always did', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    const input = q<HTMLInputElement>('ham-sdr-sdr-freq-input');
    input.value = '2400';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(q('ham-sdr-sdr-freq-input').parentElement?.textContent ?? '').not.toMatch(/1 to 1766 MHz/u);
    tab.dispose();
  });
});

describe('SignalBench receiver view: engine listeners', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('leaves exactly one engine listener after any number of rebuilds, and none after dispose', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const engine = sdrEngine();
    let live = 0;
    const real = engine.onChange.bind(engine);
    vi.spyOn(engine, 'onChange').mockImplementation((fn: () => void) => {
      live++;
      const off = real(fn);
      let done = false;

      return () => {
        if (!done) live--;
        done = true;
        off();
      };
    });
    const app = new SdrApp({ manager: m, journal: [], act: (a) => m.act(a), feedback: () => undefined });
    document.body.append(app.el);
    const laptop = m.devices().find((d) => d.kind === 'laptop')!.id;
    app.show(laptop);
    expect(live).toBe(1);
    const sdr = m.devices().find((d) => d.kind === 'sdr')?.id ?? null;
    const build = (app as unknown as { build_: (mm: unknown, on: boolean, sdr: string | null, ready: boolean) => void }).build_.bind(app);
    for (let i = 0; i < 3; i++) build(m, true, sdr, true);
    expect(live).toBe(1);
    app.dispose();
    expect(live).toBe(0);
  });

  it.each([
    { name: 'keeps a Start audio press that was still starting', source: 'hackrf', press: true, starts: 1, note: 'Audio on.' },
    { name: 'starts nothing without a press', source: 'hackrf', press: false, starts: 0, note: 'Sound comes from the wideband receiver.' },
    { name: 'names the USB receiver when that one runs', source: 'rtlsdr', press: false, starts: 0, note: 'Sound comes from the USB receiver.' },
  ] as const)('when a running receiver takes over the sound: $name', async ({ source, press, starts, note }) => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const engine = sdrEngine();
    let active = false;
    vi.spyOn(engine, 'active', 'get').mockImplementation(() => active);
    vi.spyOn(engine, 'source', 'get').mockReturnValue(source as never);
    let running = false;
    vi.spyOn(engine, 'audioRunning', 'get').mockImplementation(() => running);
    const startAudio = vi.spyOn(engine, 'startAudio').mockImplementation(() => {
      running = true;

      return Promise.resolve(true);
    });
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    const port: SdrAudioPort = {
      running: false,
      // Still starting when the receiver takes over
      start: () => new Promise<boolean>(() => undefined),
      stop: () => undefined,
      setParams: () => undefined,
      captionAt: () => null,
      repeatPassage: () => undefined,
      dispose: () => undefined,
    };
    (tab as unknown as { app_: SdrApp }).app_.setAudioPort(port);
    if (press) q('ham-sdr-sdr-audio-start').click();
    active = true;
    EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
    await Promise.resolve();
    await Promise.resolve();
    EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
    expect(startAudio).toHaveBeenCalledTimes(starts);
    expect(document.querySelector('.sdr-audio-note')?.textContent).toBe(note);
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

  it('measurements only when descriptions are off: no verdict words, no percent, no reasons', () => {
    const off = { describe: false };
    const narrow = liveStatus(radio, [rx({ intelligibility: 0.02, impairments: ['filter-too-narrow'] })], () => 'Club', off).text;
    expect(narrow).toBe('Now: Club, tuned on the carrier.');
    expect(liveStatus({ ...radio, filterHz: 15000 }, [rx({ offsetHz: 2500 })], () => 'Club', off).text).toBe('Now: Club, tuned 2.5 kHz below the carrier.');
    expect(liveStatus(radio, [rx({})], () => 'Club', { describe: false, betweenRepeats: true }).text).toBe('Now: Club, carrier only, between repeats.');
    expect(liveStatus({ ...radio, squelch: 10 }, [rx({ audible: false, squelchOpen: false })], () => 'Club', off).text).toBe('Now: squelch closed (10/10), speaker silent.');
    expect(liveStatus(radio, [], () => 'Club', off).text).toBe('Now: squelch open.');
    expect(liveStatus(radio, [rx({})], () => 'Club', { describe: false, audio: 'off' }).text).toMatch(/^Audio is off\. Now: /u);
  });

  it('reports clear voice, closed squelch and zero volume', () => {
    expect(liveStatus({ ...radio, filterHz: 15000 }, [rx({})], () => 'Club').text).toBe('Now: Club, voice clear.');
    expect(liveStatus({ ...radio, squelch: 10 }, [rx({ audible: false, squelchOpen: false })], () => 'Club').text).toContain('squelch closed');
    expect(liveStatus({ ...radio, volume: 0 }, [rx({})], () => 'Club').text).toContain('Volume is at zero');
  });
});

describe('status of a receiver that plays the radio scene', () => {
  const radio = { memories: [], ritOn: false, vfoMHz: 89.7, filterHz: 180_000, mode: 'FM', squelch: 0, volume: 4 } as unknown as RadioSettings;
  const reading = (over: Partial<EngineReading>): EngineReading =>
    ({
      tunedHz: 89_700_000,
      gainDb: 8,
      levelDbfs: -40,
      noiseDbfs: -62,
      snrDb: 22,
      fullScaleFraction: 0,
      overloaded: false,
      demodulated: true,
      squelchOpen: true,
      ...over,
    }) as EngineReading;
  const station = { id: 'fm', kind: 'wbfm', frequencyHz: 89_700_000, deviationHz: 75_000 } as unknown as VirtualTransmitter;
  const beacon = { id: 'beacon', kind: 'carrier', frequencyHz: 144_290_000, deviationHz: 0 } as unknown as VirtualTransmitter;

  it('reports a clear station as heard, not as hiss', () => {
    const { text, tone } = engineStatus(radio, reading({}), [station]);
    expect(text).toContain('a station, voice clear');
    expect(text).not.toContain('hiss');
    expect(tone).toBe('voice');
  });

  it('says hiss only when there is only hiss, and silence with the squelch closed', () => {
    expect(engineStatus(radio, reading({ snrDb: 0.4 }), [station]).text).toBe('Now: no signal in the passband, hiss only.');
    expect(engineStatus(radio, reading({ squelchOpen: false }), [station]).text).toContain('speaker silent');
    expect(engineStatus(radio, null, [station]).text).toBe('Now: measuring the noise.');
  });

  it('does not tell a mark that no transmission makes from a real one', () => {
    const { text } = engineStatus({ ...radio, vfoMHz: 90.3 }, reading({ tunedHz: 90_300_000 }), [station]);
    expect(text).toBe('Now: a signal is in the passband, 22 dB above the noise.');
    expect(engineStatus(radio, reading({}), [station], { describe: false }).text).toBe(text);
  });

  it('tells what a carrier without a voice sounds like', () => {
    const at = { ...radio, vfoMHz: 144.29, filterHz: 15_000 };
    expect(engineStatus(at, reading({ tunedHz: 144_290_000 }), [beacon]).text).toContain('no voice, the hiss is gone');
    expect(engineStatus({ ...at, mode: 'CW' }, reading({ tunedHz: 144_290_000 }), [beacon]).text).toContain('a steady tone');
  });
});
