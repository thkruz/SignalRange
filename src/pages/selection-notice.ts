import './selection-notice.css';

const ID = 'selection-notice';

/** One line over a selection page. It stays until it is closed or another page opens. */
export function showSelectionNotice(text: string): void {
  clearSelectionNotice();
  const notice = document.createElement('div');
  notice.id = ID;
  notice.setAttribute('role', 'status');
  const line = document.createElement('p');
  line.textContent = text;
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.addEventListener('click', clearSelectionNotice);
  notice.append(line, close);
  document.body.append(notice);
}

export function clearSelectionNotice(): void {
  document.getElementById(ID)?.remove();
}
