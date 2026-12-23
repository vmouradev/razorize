import { Component } from "@angular/core";

@Component({
  standalone: true,
  selector: "ui-frame",
  template: "<section><ng-content></ng-content></section>"
})
export class Frame {}
