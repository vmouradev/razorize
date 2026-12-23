import { Component, EventEmitter, Output } from "@angular/core";
import { ActionButton } from "./action-button.component";
import { Activity } from "./activity.component";
import { Disclosure } from "./disclosure.component";

@Component({
  standalone: true,
  selector: "ui-build-card",
  imports: [ActionButton, Activity, Disclosure],
  template: `<article>
    <h1>Publicação #128</h1>
    <ui-activity></ui-activity>
    <ui-action-button [open]="open" (toggle)="change()"></ui-action-button>
    <ui-disclosure [open]="open"></ui-disclosure>
  </article>`
})
export class BuildCard {
  open = false;
  @Output() onPanelToggle = new EventEmitter<boolean>();

  change() {
    this.open = !this.open;
    this.onPanelToggle.emit(this.open);
  }
}
