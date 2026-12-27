/**
 * @file experiment-code-field - The "Enter experiment code" control
 * @description A discreet, collapsed field. Checking a code only reads the registry: nothing about
 * the current session, sandbox or progress changes until the learner presses Start. It never lists
 * or suggests experiments; it only names the one whose code was typed.
 */

import type { ExperimentDefinition } from './experiment-types';
import './experiment.css';

export interface ExperimentCodeFieldOptions {
  /** Text under the recognised title; say here what Start replaces, if anything */
  replaceNotice?: string;
  /** Start the recognised experiment */
  onStart: (experiment: ExperimentDefinition, code: string) => void;
  /** Open with the field expanded and this code filled in */
  initialCode?: string;
  /** Requested revision (from a companion-app link) */
  revision?: number;
  /** Render expanded, without the disclosure toggle (the experiment page) */
  expanded?: boolean;
}

let fieldCount_ = 0;

export class ExperimentCodeField {
  readonly element: HTMLDetailsElement | HTMLDivElement;
  private readonly input_: HTMLInputElement;
  private readonly status_: HTMLElement;
  private readonly confirm_: HTMLElement;
  private recognised_: { experiment: ExperimentDefinition; code: string } | null = null;

  constructor(private readonly opts: ExperimentCodeFieldOptions) {
    const n = ++fieldCount_;
    const inputId = `experiment-code-input-${n}`;
    const statusId = `experiment-code-status-${n}`;
    const root = document.createElement(opts.expanded ? 'div' : 'details');
    root.className = 'experiment-code-field';
    root.innerHTML = `
      ${opts.expanded ? '' : '<summary class="experiment-code-field__toggle">Enter experiment code</summary>'}
      <form class="experiment-code-field__form" novalidate>
        <label class="experiment-code-field__label" for="${inputId}">Experiment code</label>
        <div class="experiment-code-field__row">
          <input id="${inputId}" class="experiment-code-field__input" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="16" aria-describedby="${statusId}" />
          <button type="submit" class="experiment-code-field__check">Check code</button>
        </div>
        <p id="${statusId}" class="experiment-code-field__status" role="status" aria-live="polite"></p>
        <div class="experiment-code-field__confirm" hidden>
          <p class="experiment-code-field__title"></p>
          <p class="experiment-code-field__notice"></p>
          <div class="experiment-code-field__actions">
            <button type="button" class="experiment-code-field__start">Start experiment</button>
            <button type="button" class="experiment-code-field__cancel">Cancel</button>
          </div>
        </div>
      </form>`;
    this.element = root;
    this.input_ = root.querySelector<HTMLInputElement>('input') as HTMLInputElement;
    this.status_ = root.querySelector<HTMLElement>('.experiment-code-field__status') as HTMLElement;
    this.confirm_ = root.querySelector<HTMLElement>('.experiment-code-field__confirm') as HTMLElement;

    root.querySelector('form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.check();
    });
    // Typing again withdraws an earlier confirmation
    this.input_.addEventListener('input', () => this.clearConfirm_());
    root.querySelector('.experiment-code-field__start')?.addEventListener('click', () => {
      if (this.recognised_) {
        this.opts.onStart(this.recognised_.experiment, this.recognised_.code);
      }
    });
    root.querySelector('.experiment-code-field__cancel')?.addEventListener('click', () => {
      this.clearConfirm_();
      this.status_.textContent = '';
      this.input_.focus();
    });

    if (opts.initialCode) {
      this.input_.value = opts.initialCode;
      if (root instanceof HTMLDetailsElement) {
        root.open = true;
      }
      this.check();
    }
  }

  get value(): string {
    return this.input_.value;
  }

  focus(): void {
    this.input_.focus();
  }

  /** Validate the typed code and, when it is known, ask for confirmation. Changes nothing else. */
  async check(): Promise<void> {
    const code = this.input_.value;
    this.clearConfirm_();
    let registry: typeof import('./experiment-registry');
    try {
      registry = await import('./experiment-registry');
    } catch {
      this.status_.textContent = 'Could not check the code. Check your connection and try again.';
      this.status_.dataset.state = 'error';
      return;
    }
    // The player typed on while the list of experiments was fetched
    if (code !== this.input_.value) return;
    const result = registry.experimentRegistry().lookup(code, this.opts.revision);

    if (result.status !== 'found') {
      this.status_.textContent = result.message;
      this.status_.dataset.state = 'error';
      this.input_.setAttribute('aria-invalid', 'true');

      return;
    }

    this.input_.removeAttribute('aria-invalid');
    this.input_.value = result.code;
    this.status_.textContent = `Code ${result.code} recognised.`;
    this.status_.dataset.state = 'ok';
    this.recognised_ = { experiment: result.experiment, code: result.code };
    (this.confirm_.querySelector('.experiment-code-field__title') as HTMLElement).textContent = result.experiment.title;
    (this.confirm_.querySelector('.experiment-code-field__notice') as HTMLElement).textContent = this.opts.replaceNotice ?? '';
    this.confirm_.hidden = false;
    (this.confirm_.querySelector('.experiment-code-field__start') as HTMLButtonElement).focus();
  }

  private clearConfirm_(): void {
    this.recognised_ = null;
    this.confirm_.hidden = true;
    delete this.status_.dataset.state;
  }
}
