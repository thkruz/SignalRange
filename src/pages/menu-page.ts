import { BaseElement } from '@app/components/base-element';

/** A page that can be shown and hidden. A page that runs a mission extends `BasePage`. */
export abstract class MenuPage extends BaseElement {
  abstract id: string;

  show(): void {
    if (!this.dom_) {
      return;
    }
    this.dom_.style.display = 'flex';
  }

  hide(): void {
    if (!this.dom_) {
      return;
    }
    this.dom_.style.display = 'none';
  }
}
