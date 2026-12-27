import type { HamStationManager } from '../../ham-station-manager';
import { HamStationService } from '../../ham-station-service';
import { button, h } from '../ui-kit';
import './usb-devices.css';

const symbols = {
  keyboard: 'M2 5h20v14H2z M5 9h2m2 0h2m2 0h2m2 0h2M5 12h2m2 0h2m2 0h2m2 0h2M7 15h10',
  camera: 'M3 6h13v12H3z M16 10l5-3v10l-5-3',
  warning: 'M12 3L2 21h20z M12 9v5m0 2v2',
  receiver: 'M3 11h18v9H3z M6 11l6-9 M6 15h6m3 0h3m-12 2h6',
};

function icon(kind: keyof typeof symbols): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', symbols[kind]);
  svg.append(path);
  return svg;
}

/** A laptop system window. The receiver program opens on the next visit after installation. */
export function usbDevices(manager: HamStationManager, receiver: string, leave: () => void) {
  let timer: number | undefined;
  const status = h('p', { role: 'status', text: 'Select the device you just connected.' });
  const list = h('div', { class: 'usb-list', role: 'group', 'aria-label': 'Connected devices' });
  const row = (kind: keyof typeof symbols, name: string, state: string) => {
    const el = h('button', { type: 'button', 'aria-pressed': 'false', 'data-testid': `ham-usb-${kind}` }, icon(kind), h('strong', { text: name }), h('span', { text: state }));
    el.addEventListener('click', () => {
      for (const other of list.children) other.setAttribute('aria-pressed', String(other === el));
      install.disabled = false;
      status.textContent = el === unknown ? 'The receiver has power. Install its driver to read data.' : 'This device already works. Select the device with a warning mark.';
    });
    list.append(el);
    return el;
  };
  row('keyboard', 'Keyboard', 'Working');
  const unknown = row('warning', 'Unknown USB device', 'No driver');
  row('camera', 'Camera', 'Working');
  const progress = h('progress', { hidden: true, 'aria-label': 'Installing receiver driver' });
  const install = button(
    'ham-install-driver',
    'Install receiver driver',
    () => {
      if (unknown.getAttribute('aria-pressed') !== 'true') {
        status.textContent = 'That device already works. Changing its driver could stop it working. Check the warning mark.';
        return;
      }
      for (const device of list.querySelectorAll('button')) device.disabled = true;
      install.disabled = true;
      progress.hidden = false;
      status.textContent = 'Installing receiver driver…';
      timer = window.setTimeout(() => {
        if (manager.pendingDriver !== receiver) return;
        manager.act({ type: 'decision', id: 'usb-driver', choice: receiver });
        const service = HamStationService.getInstance();
        if (service?.manager === manager) service.flush();
        unknown.replaceChildren(icon('receiver'), h('strong', { text: 'USB SDR receiver' }), h('span', { text: 'Working' }));
        unknown.classList.remove('usb-warning');
        progress.hidden = true;
        install.hidden = true;
        status.textContent = 'USB SDR receiver connected';
        back.focus();
      }, 850);
    },
    'usb-install'
  );
  install.disabled = true;
  unknown.classList.add('usb-warning');
  const back = button('ham-console-bench', 'Station bench', leave, 'usb-back');
  const element = h(
    'section',
    { class: 'usb-settings', 'aria-label': 'USB devices' },
    h('header', {}, h('span', { text: 'System settings  /  Hardware' }), back),
    h(
      'div',
      { class: 'usb-content' },
      h('h2', { text: 'USB devices' }),
      h('p', { text: 'Use the receiver maker’s driver tool. Check the device name and status before installing.' }),
      h('div', { class: 'usb-columns' }, 'Connected device', h('span', { text: 'Status' })),
      list,
      h('footer', {}, status, progress, install)
    )
  );
  return { element, dispose: () => window.clearTimeout(timer) };
}
