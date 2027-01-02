import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, input, viewChild } from '@angular/core';
import { getIcon, iconStyle } from '@org.metadatacenter/cedar-design-tokens/icons';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface CachedIcon {
  readonly name: string;
  readonly fragment: DocumentFragment;
}

const iconCache = new WeakMap<Document, Map<string, CachedIcon>>();

function cachedIcon(doc: Document, key: string): CachedIcon {
  let byKey = iconCache.get(doc);
  if (!byKey) {
    byKey = new Map();
    iconCache.set(doc, byKey);
  }
  let entry = byKey.get(key);
  if (!entry) {
    const def = getIcon(key);
    // Only geometry from the shared, build-validated registry is parsed, once per document and icon.
    const holder = doc.createElementNS(SVG_NS, 'svg');
    holder.innerHTML = def.body;
    const fragment = doc.createDocumentFragment();
    while (holder.firstChild) {
      fragment.appendChild(holder.firstChild);
    }
    entry = { name: def.name, fragment };
    byKey.set(key, entry);
  }
  return entry;
}

@Component({
  selector: 'app-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg
    #svg
    [attr.viewBox]="style.viewBox"
    [attr.width]="box()"
    [attr.height]="box()"
    fill="none"
    stroke="currentColor"
    [attr.stroke-width]="style.strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    [attr.data-cedar-icon]="definition().name"
    [class]="className()"
  ></svg>`,
  styles: [
    ':host { display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; } svg { display: block; }',
  ],
})
export class IconComponent {
  readonly key = input('artifact-field');
  readonly className = input('');
  /** A shared icon size, or `fill` for a host element whose own stylesheet sizes it. */
  readonly size = input<'small' | 'default' | 'large' | 'fill'>('default');
  readonly style = iconStyle;
  protected readonly box = computed(() => {
    const size = this.size();
    return size === 'fill' ? '100%' : this.style[size];
  });
  protected readonly definition = computed(() => getIcon(this.key()));
  private readonly svg = viewChild.required<ElementRef<SVGSVGElement>>('svg');
  private renderedKey: string | null = null;

  constructor() {
    effect(() => {
      const key = this.key();
      const svg = this.svg().nativeElement;
      if (this.renderedKey === key && svg.childNodes.length > 0) return;
      this.renderedKey = key;
      const entry = cachedIcon(svg.ownerDocument, key);
      svg.replaceChildren(entry.fragment.cloneNode(true));
    });
  }
}
