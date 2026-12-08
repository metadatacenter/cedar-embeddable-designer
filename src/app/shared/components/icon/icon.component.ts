import { Component, Input, inject } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { getIcon, iconStyle } from '@org.metadatacenter/cedar-design-tokens/icons';

const trustedIconCache = new WeakMap<DomSanitizer, Map<string, SafeHtml>>();

@Component({
  selector: 'app-icon',
  standalone: true,
  template: `<svg
    [attr.viewBox]="style.viewBox"
    [attr.width]="box"
    [attr.height]="box"
    fill="none"
    stroke="currentColor"
    [attr.stroke-width]="style.strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    [attr.data-cedar-icon]="definition.name"
    [class]="className"
    [innerHTML]="body"
  ></svg>`,
  styles: [
    ':host { display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; } svg { display: block; }',
  ],
})
export class IconComponent {
  @Input() key = 'artifact-field';
  @Input() className = '';
  /** A shared icon size, or `fill` for a host element whose own stylesheet sizes it. */
  @Input() size: 'small' | 'default' | 'large' | 'fill' = 'default';
  readonly style = iconStyle;
  get box(): number | string {
    return this.size === 'fill' ? '100%' : this.style[this.size];
  }
  private readonly sanitizer = inject(DomSanitizer);
  get definition() {
    return getIcon(this.key);
  }
  get body(): SafeHtml {
    const raw = this.definition.body;
    let byBody = trustedIconCache.get(this.sanitizer);
    if (!byBody) {
      byBody = new Map();
      trustedIconCache.set(this.sanitizer, byBody);
    }
    let trusted = byBody.get(raw);
    if (!trusted) {
      // Only geometry from the shared, build-validated registry is trusted.
      trusted = this.sanitizer.bypassSecurityTrustHtml(raw);
      byBody.set(raw, trusted);
    }
    return trusted;
  }
}
