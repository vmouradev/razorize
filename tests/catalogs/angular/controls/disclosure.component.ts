import { Component, Input } from "@angular/core";

@Component({
  standalone: true,
  selector: "ui-disclosure",
  template: '<div id="steps" [hidden]="!open">Preparando arquivos</div>'
})
export class Disclosure {
  @Input({ required: true }) open!: boolean;
}
