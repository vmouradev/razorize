import "@angular/compiler";
import { Component } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { BuildCard, Frame, Option } from "./controls";

@Component({
  selector: "main",
  standalone: true,
  imports: [BuildCard, Frame, Option],
  template: `
    <ui-build-card (onPanelToggle)="record('panel', $event)"></ui-build-card>
    <ui-frame><strong>Entrega de hoje</strong></ui-frame>
    <ui-option label="Avisar" [selected]="accepted" [variant]="accepted ? 'strong' : 'plain'"
      (onSelectedChanged)="record('option', $event)"></ui-option>
    <ui-option label="Bloqueada" [disabled]="true" [selected]="true"
      (onSelectedChanged)="record('disabled', $event)"></ui-option>
    <button id="accept" (click)="accepted = !accepted">Alterar pelo pai</button>
    <output id="log">{{ log }}</output>`
})
class AngularProbe {
  accepted = false;
  log = "";
  record(name: string, value: boolean) {
    this.log += name + Number(value);
  }
}

bootstrapApplication(AngularProbe).then(() => document.body.dataset.ready = "true");
