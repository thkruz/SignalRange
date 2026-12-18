/**
 * @file real-radio-controls - The SDR program's controls for a real radio
 * @description A real SDR program lists the radios plugged into the computer. This block does that for the player's own
 * radio: pick a HackRF or an RTL-SDR (a KerberosSDR tuner too) on USB, or play a recording made with one. While one is attached, the program's spectrum,
 * waterfall and audio come from it, and its tuning, filter, span and volume controls drive it. Receive only.
 *
 * Test ids: ham-real-radio, ham-real-connect, ham-real-recording, ham-real-recording-files, ham-real-disconnect,
 * ham-real-lna, ham-real-vga, ham-real-tuner-gain, ham-real-status.
 */

import { biasTeeNote, plainStartError } from '@app/sdr/engine/bias-tee';
import { RTL_GAIN_STEPS_DB } from '@app/sdr/engine/radio-kinds';
import type { SdrAudioPort } from '../ui/sdr/sdr-audio-port';
import { button, h } from '../ui/ui-kit';
import { requestUsbRadio, webUsbAvailable } from './hackrf-radio';
import { fileBytes, parseSigmfMeta, RecordingRadio } from './real-radio';
import type { RealReceiver } from './real-receiver';

const LNA_STEPS = [0, 8, 16, 24, 32, 40];
const VGA_STEPS = Array.from({ length: 32 }, (_, i) => i * 2);

/** Receiver audio from the real radio, behind the SDR program's Start audio button */
export class RealAudioPort implements SdrAudioPort {
  constructor(private readonly real_: RealReceiver) {}

  get running(): boolean {
    return this.real_.audioRunning;
  }

  start(): Promise<boolean> {
    return this.real_.startAudio();
  }

  setParams(): void {
    // The receiver follows the program's settings through RealReceiver.follow
  }

  captionAt(): string | null {
    return null;
  }

  stop(): void {
    this.real_.stopAudio();
  }

  repeatPassage(): void {
    // Live reception has no passage to repeat
  }

  dispose(): void {
    this.real_.stopAudio();
  }
}

export interface RealRadioControls {
  el: HTMLElement;
  /** Refresh the status line and the buttons (call on every view update) */
  sync(): void;
}

export function buildRealRadioControls(real: RealReceiver, o: { tunedHz: () => number; say: (msg: string, kind: 'info' | 'warning') => void }): RealRadioControls {
  const status = h('div', { class: 'ham-real-status small', id: 'ham-real-status', 'data-testid': 'ham-real-status', role: 'status' });
  const files = h('input', {
    type: 'file',
    multiple: true,
    accept: '.sigmf-meta,.sigmf-data',
    class: 'd-none',
    'aria-label': 'SigMF recording: the .sigmf-meta and .sigmf-data files',
  });
  files.id = 'ham-real-recording-files';
  files.setAttribute('data-testid', files.id);
  const connect = button(
    'ham-real-connect',
    'Connect radio (USB)',
    () => {
      void (async () => {
        try {
          const radio = await requestUsbRadio({ centerHz: o.tunedHz(), gain: real.gain });
          if (radio) await real.attach(radio);
        } catch (e) {
          o.say(plainStartError(e instanceof Error ? e.message : String(e)), 'warning');
        }
        if (real.error) o.say(plainStartError(real.error), 'warning');
      })();
    },
    'ham-sdr-tool'
  );
  const play = button('ham-real-recording', 'Play a recording', () => files.click(), 'ham-sdr-tool');
  const disconnect = button('ham-real-disconnect', 'Disconnect', () => void real.detach(), 'ham-sdr-tool');
  files.addEventListener('change', () => {
    void (async () => {
      const picked = Array.from(files.files ?? []);
      files.value = '';
      const meta = picked.find((f) => f.name.endsWith('.sigmf-meta'));
      const data = picked.find((f) => f.name.endsWith('.sigmf-data'));
      if (!meta || !data) {
        o.say('Pick both files of the recording: the .sigmf-meta file and the .sigmf-data file.', 'warning');

        return;
      }
      try {
        await real.attach(new RecordingRadio(parseSigmfMeta(await meta.text()), fileBytes(data), data.name.replace(/\.sigmf-data$/u, '')));
        if (real.error) o.say(plainStartError(real.error), 'warning');
      } catch (e) {
        o.say(e instanceof Error ? e.message : String(e), 'warning');
      }
    })();
  });
  const gainPick = (id: string, label: string, steps: number[], get: () => number, set: (v: number) => void): HTMLElement => {
    const sel = h('select', { class: 'form-select form-select-sm', 'aria-label': `${label} gain, dB` });
    sel.id = id;
    sel.setAttribute('data-testid', id);
    for (const v of steps) sel.append(h('option', { value: v, text: `${v} dB` }));
    sel.value = String(get());
    sel.addEventListener('change', () => set(Number(sel.value)));

    return h('label', { class: 'ham-real-gain' }, h('span', { class: 'ham-sdr-tool-label', text: label }), sel);
  };
  const gains = h(
    'div',
    { class: 'ham-real-gains' },
    gainPick(
      'ham-real-lna',
      'RF (LNA)',
      LNA_STEPS,
      () => real.gain.lnaDb,
      (v) => void real.setGain({ ...real.gain, lnaDb: v })
    ),
    gainPick(
      'ham-real-vga',
      'Baseband (VGA)',
      VGA_STEPS,
      () => real.gain.vgaDb,
      (v) => void real.setGain({ ...real.gain, vgaDb: v })
    )
  );
  // RTL-SDR: one tuner gain, a list of table steps plus Auto
  const tunerSel = h('select', { class: 'form-select form-select-sm', 'aria-label': 'Tuner gain, dB' }) as HTMLSelectElement;
  tunerSel.id = 'ham-real-tuner-gain';
  tunerSel.setAttribute('data-testid', tunerSel.id);
  tunerSel.append(h('option', { value: 'auto', text: 'Auto' }));
  for (const v of RTL_GAIN_STEPS_DB) tunerSel.append(h('option', { value: String(v), text: `${v} dB` }));
  tunerSel.value = String(real.gain.tunerDb ?? 'auto');
  tunerSel.addEventListener('change', () => void real.setGain({ ...real.gain, tunerDb: tunerSel.value === 'auto' ? 'auto' : Number(tunerSel.value) }));
  const tunerGain = h('div', { class: 'ham-real-gains' }, h('label', { class: 'ham-real-gain' }, h('span', { class: 'ham-sdr-tool-label', text: 'Tuner gain' }), tunerSel));
  const el = h(
    'div',
    { class: 'ham-real-radio', id: 'ham-real-radio', 'data-testid': 'ham-real-radio' },
    status,
    h('div', { class: 'ham-real-buttons' }, connect, play, disconnect),
    gains,
    tunerGain,
    files
  );
  const sync = (): void => {
    const radio = real.radio;
    connect.hidden = radio !== null || !webUsbAvailable();
    play.hidden = radio !== null;
    disconnect.hidden = radio === null;
    gains.hidden = radio?.kind !== 'hackrf';
    tunerGain.hidden = radio?.kind !== 'rtlsdr';
    // The driver's own words stay on the element for the diagnostics and the log
    status.dataset.rawMessage = radio ? '' : real.error;
    if (!radio) {
      status.textContent =
        plainStartError(real.error) ||
        (webUsbAvailable()
          ? 'No real radio attached. The display shows the simulated station.'
          : 'This browser cannot reach USB radios (use Chrome or Edge). You can still play a recording.');

      return;
    }
    const lv = real.level();
    const centre = `${(radio.centerHz / 1e6).toFixed(3)} MHz`;
    const levels = lv ? ` Signal ${lv.channelDbfs.toFixed(0)} dBFS, noise ${lv.noiseDbfs.toFixed(0)} dBFS in the filter.` : '';
    const note = biasTeeNote(radio.biasTee);
    status.textContent = `${radio.label}. Receiving only, uncalibrated. Hardware centre ${centre}.${levels}${note ? ` ${note}` : ''}`;
  };
  sync();

  return { el, sync };
}
