import { Component, EventEmitter, Input, Output } from "@angular/core";

@Component({
  standalone: true,
  selector: "ui-option",
  template: `<button type="button" [class]="variant === 'strong' ? 'option strong' : 'option'"
    [attr.aria-pressed]="selected" [disabled]="disabled"
    (click)="onSelectedChanged.emit(!selected)">{{ label }}</button>`
})
export class Option {
  @Input({ required: true }) label!: string;
  @Input() variant = "plain";
  @Input() disabled = false;
  @Input({ required: true }) selected!: boolean;
  @Output() onSelectedChanged = new EventEmitter<boolean>();
}
