import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { displayScale } from '@app/game-menu/display-viewport';
import { Logger } from '@app/logging/logger';
import { Sfx } from '@app/sound/sfx-enum';
import SoundManager from '@app/sound/sound-manager';
import { arrowTurn, type KnobAccess, setAttributeIfChanged } from './knob-access';
import './rotary-knob.css';

/**
 * A knob with two end stops. Mouse: drag or wheel. Keyboard: the arrow keys turn it one step, Page Up and
 * Page Down ten steps, Home and End to the stops.
 */
export class RotaryKnob {
  protected html_: string;
  private readonly uniqueId: string;
  private dom_?: HTMLInputElement;
  private value: number = 0;
  valueOverride?: string;
  private readonly min: number;
  private readonly max: number;
  private readonly step: number;
  private angle: number = 0; // -135° to +135° (270° total range)
  private isDragging: boolean = false;
  private readonly boundDragMove_ = this.onDragMove.bind(this);
  private readonly boundDragEnd_ = this.onDragEnd.bind(this);
  private isEnabled_: boolean = true;
  private startY: number = 0;
  private startValue: number = 0;
  private readonly callback?: (value: number) => void;
  private readonly access_: KnobAccess;

  constructor(
    uniqueId: string,
    initialValue: number = 0,
    min: number = 0,
    max: number = 100,
    step: number = 1,
    callback?: (value: number) => void,
    valueOverride?: string,
    access: KnobAccess = { label: 'Knob' }
  ) {
    this.access_ = access;
    this.value = initialValue;
    this.min = min;
    this.max = max;
    this.step = step;
    this.callback = callback;
    this.valueOverride = valueOverride;
    this.html_ = html`
      <div class="rotary-knob" id="${uniqueId}" role="slider" tabindex="0" aria-label="${access.label}"
        aria-valuemin="${min}" aria-valuemax="${max}" aria-valuenow="${this.value}" aria-valuetext="${this.spokenValue_}">
        <div class="knob-body">
          <div class="knob-indicator"></div>
        </div>
        <div class="knob-value">${this.valueOverride ?? this.value.toFixed(1)}</div>
      </div>
    `;

    const container = document.createElement('div');
    container.className = 'rotary-knob-container';
    container.innerHTML = this.html_;

    this.uniqueId = uniqueId;
    this.updateAngleFromValue_();

    EventBus.getInstance().on(Events.DOM_READY, this.onDomReady_.bind(this));
  }

  private onDomReady_(): void {
    const knobBody = qs('.knob-body', this.dom);

    knobBody.addEventListener('mousedown', this.onDragStart.bind(this));

    knobBody.addEventListener('wheel', this.onWheel_.bind(this), { passive: false });

    this.dom.addEventListener('keydown', this.onKeyDown_);

    this.updateDisplay();
  }

  private readonly onKeyDown_ = (e: KeyboardEvent): void => {
    if (!this.isEnabled_ || e.ctrlKey || e.altKey || e.metaKey) return;
    const turn = arrowTurn(e.key);
    if (turn) this.setValue_(this.value + turn * this.step);
    else if (e.key === 'PageUp') this.setValue_(this.value + 10 * this.step);
    else if (e.key === 'PageDown') this.setValue_(this.value - 10 * this.step);
    else if (e.key === 'Home') this.setValue_(this.min);
    else if (e.key === 'End') this.setValue_(this.max);
    else return;
    // Neither the page nor the room behind it moves
    e.preventDefault();
    e.stopPropagation();
  };

  private onDragStart(e: MouseEvent): void {
    if (!this.isEnabled_) return;
    this.isDragging = true;
    // Only while the knob is held: a listener that stays keeps the knob and its whole page alive after the mission
    document.addEventListener('mousemove', this.boundDragMove_);
    document.addEventListener('mouseup', this.boundDragEnd_);
    this.startY = e.clientY;
    this.startValue = this.value;
    e.preventDefault();
  }

  private onDragMove(e: MouseEvent): void {
    if (!this.isDragging) return;

    const scale = displayScale();
    const deltaY = (this.startY - e.clientY) / scale;
    const rect = this.dom.getBoundingClientRect();
    const deltaX = (e.clientX - (rect.left + rect.width / 2)) / scale;

    // Combine vertical and horizontal movement: up/right increases, down/left decreases
    const movement = deltaY + deltaX;
    const range = this.max - this.min;
    const deltaValue = (movement / 100) * range; // 100px = full range

    this.setValue_(this.startValue + deltaValue);
  }

  private onDragEnd(): void {
    this.isDragging = false;
    document.removeEventListener('mousemove', this.boundDragMove_);
    document.removeEventListener('mouseup', this.boundDragEnd_);
  }

  private onWheel_(e: WheelEvent): void {
    e.preventDefault();
    if (!this.isEnabled_) return;
    const delta = -Math.sign(e.deltaY) * this.step;

    Logger.warn('RotaryKnob', `Wheel event delta: ${delta}`);

    this.setValue_(this.value + delta);
  }

  private setValue_(newValue: number): void {
    // Round to step, then clamp: an end stop need not be a whole number of steps
    newValue = Math.round(newValue / this.step) * this.step;
    newValue = Math.max(this.min, Math.min(this.max, newValue));

    // Round to 3 decimal places to avoid floating point issues
    newValue = Number(newValue.toFixed(3));

    if (newValue === this.value) return; // No change

    SoundManager.getInstance().play(Sfx.KNOB);
    this.value = newValue;

    this.updateAngleFromValue_();
    this.updateDisplay();

    if (this.callback) {
      this.callback(this.value);
    }
  }

  private updateAngleFromValue_(): void {
    const normalized = (this.value - this.min) / (this.max - this.min);
    this.angle = -135 + normalized * 270; // -135° to +135°
  }

  updateDisplay(): void {
    qs('.knob-body', this.dom).style.transform = `rotate(${this.angle}deg)`;
    const text = this.valueOverride ?? this.value.toFixed(1);
    const label = qs('.knob-value', this.dom);
    // Called every frame: writing the same words again would still style the page
    if (label.textContent !== text) label.textContent = text;
    setAttributeIfChanged(this.dom, 'aria-valuenow', String(this.value));
    setAttributeIfChanged(this.dom, 'aria-valuetext', this.spokenValue_);
  }

  private get spokenValue_(): string {
    const { unit, valueText } = this.access_;

    return valueText?.() ?? this.valueOverride ?? `${this.value.toFixed(1)}${unit ? ` ${unit}` : ''}`;
  }

  getValue(): number {
    return this.value;
  }

  get html(): string {
    return this.html_;
  }

  get dom(): HTMLInputElement {
    this.dom_ ??= qs(`#${this.uniqueId}`);

    return this.dom_;
  }

  /**
   * Sync the knob display to match an externally-set value.
   * Does NOT trigger callback or sounds - this is for updating the visual
   * to match state that was set elsewhere.
   */
  sync(newValue: number): void {
    // Clamp to valid range
    newValue = Math.max(this.min, Math.min(this.max, newValue));

    // Round to 3 decimal places to avoid floating point issues
    newValue = Number(newValue.toFixed(3));

    // Update internal value and display without callback
    this.value = newValue;
    this.updateAngleFromValue_();
    this.updateDisplay();
  }

  /** A disabled knob does not turn; `reason` is its tooltip, so the player can see why. */
  setEnabled(isEnabled: boolean, reason = ''): void {
    this.isEnabled_ = isEnabled;
    if (!isEnabled) this.isDragging = false;
    this.dom.classList.toggle('rotary-knob--disabled', !isEnabled);
    this.dom.title = isEnabled ? '' : reason;
    setAttributeIfChanged(this.dom, 'aria-disabled', String(!isEnabled));
  }

  static create(
    id: string,
    initialValue: number,
    min: number,
    max: number,
    step: number = 1,
    callback?: (value: number) => void,
    valueOverride?: string,
    access?: KnobAccess
  ): RotaryKnob {
    return new RotaryKnob(id, initialValue, min, max, step, callback, valueOverride, access);
  }
}
