import { Component, EventEmitter, Input, Output } from "@angular/core";

@Component({
  standalone: true,
  selector: "ui-action-button",
  template: `<button type="button" aria-controls="steps" [attr.aria-expanded]="open"
    [disabled]="disabled" (click)="toggle.emit()">{{ open ? 'Ocultar etapas' : 'Ver etapas' }}</button>`
})
export class ActionButton {
  @Input({ required: true }) open!: boolean;
  @Input() disabled = false;
  @Output() toggle = new EventEmitter<void>();
}
