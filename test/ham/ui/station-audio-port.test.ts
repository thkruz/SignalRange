import { afterEach, describe, expect, it } from 'vitest';
import { fmVoiceReceiveBandwidth } from '../../../src/experiments/fm-voice-receive-bandwidth';
import { StationReceiverAudio, type StationTransmission } from '../../../src/ham/audio/station-receiver-audio';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { liveStatus } from '../../../src/ham/ui/sdr/sdr-status';
import { CARRIER_ONLY_CAPTION, StationSdrAudioPort } from '../../../src/ham/ui/sdr/station-audio-port';
import { harness } from '../manager/harness';

const def = fmVoiceReceiveBandwidth;
const tx: StationTransmission = {
  emitterId: def.transmission.id,
  carrierHz: def.transmission.frequencyHz,
  recording: def.transmission.recording ?? { url: '', captions: [] },
  schedule: def.transmission.schedule,
};

function setup() {
  const h = harness(def.stationFactory(def.defaultParams));
  const rx = new StationReceiverAudio(h.m, 'sdr', tx, { createContext: () => null, onPageHide: () => () => undefined });
  const port = new StationSdrAudioPort(h.m, 'sdr', tx, () => undefined, rx);

  return { h, port };
}

const status = (h: ReturnType<typeof setup>['h'], port: StationSdrAudioPort) => {
  const r = h.m.radio('sdr');
  if (!r) throw new Error('no radio');

  return liveStatus(r, h.m.liveReception('sdr'), () => 'Pine Ridge', { betweenRepeats: port.betweenRepeats() }).text;
};

afterEach(() => {
  HamStationManager.destroy();
});

describe('StationSdrAudioPort (audio not started)', () => {
  it('captions follow the on-air schedule phrase by phrase, then carrier only in the pause', () => {
    const { h, port } = setup();
    h.advance(2);
    expect(port.running).toBe(false);
    expect(port.captionAt()).toBe(tx.recording.captions[0].text);
    h.advance(4); // t = 6 s
    expect(port.captionAt()).toBe(tx.recording.captions[1].text);
    h.advance(10); // t = 16 s, loop pause
    expect(port.captionAt()).toBe(CARRIER_ONLY_CAPTION);
    expect(status(h, port)).toMatch(/carrier only, between repeats\./u);
    h.advance(3); // t = 19 s, next repetition
    expect(port.captionAt()).toBe(tx.recording.captions[0].text);
    expect(status(h, port)).toMatch(/voice clear/u);
    port.dispose();
  });

  it('keeps the timed source transcript at narrow filter widths without inventing speech in pauses', () => {
    const { h, port } = setup();
    h.advance(2);
    for (const filterHz of [15000, 12500, 9000, 6000, 3000]) {
      h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { filterHz } });
      expect(port.captionAt()).toBe(tx.recording.captions[0].text);
    }
    h.advance(3);
    expect(port.captionAt()).toBe('(pause)');
    h.advance(1);
    expect(port.captionAt()).toBe(tx.recording.captions[1].text);
    h.advance(10);
    expect(port.captionAt()).toBe(CARRIER_ONLY_CAPTION);
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 147 } });
    expect(port.captionAt()).toBeNull();
    port.dispose();
  });
});

describe('StationSdrAudioPort start and stop', () => {
  it('stop releases the audio, keeps captions, and a later start plays one instance again', async () => {
    const h = harness(def.stationFactory(def.defaultParams));
    let live = 0;
    const handle = () => {
      live++;
      let disposed = false;

      return {
        passageS: 14,
        get isDisposed() {
          return disposed;
        },
        status: null,
        setParams: () => undefined,
        repeatPassage: () => undefined,
        seek: () => undefined,
        currentCaption: () => null,
        onCaption: () => () => undefined,
        dispose: () => {
          if (!disposed) live--;
          disposed = true;
        },
      };
    };
    const rx = new StationReceiverAudio(h.m, 'sdr', tx, {
      createContext: () => null,
      onPageHide: () => () => undefined,
      loadRecording: () => Promise.resolve({ samples: new Float32Array(48000 * 14), sampleRate: 48000 }),
      startAudio: () => Promise.resolve(handle()),
    });
    let changes = 0;
    const port = new StationSdrAudioPort(h.m, 'sdr', tx, () => changes++, rx);
    h.advance(2);
    expect(await port.start()).toBe(true);
    expect(port.running).toBe(true);
    port.stop();
    expect(port.running).toBe(false);
    expect(live).toBe(0);
    expect(changes).toBeGreaterThan(0);
    expect(port.captionAt()).toBe(tx.recording.captions[0].text);
    expect(await port.start()).toBe(true);
    expect(live).toBe(1);
    port.dispose();
    expect(live).toBe(0);
    expect(await port.start()).toBe(false);
  });
});
