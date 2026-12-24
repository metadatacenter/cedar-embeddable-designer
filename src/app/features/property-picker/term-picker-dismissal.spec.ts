import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Field } from '../../core/models/types';
import { TemplateService } from '../../core/services/template.service';
import { ControlledTermConfigComponent } from '../controlled-term-config/controlled-term-config.component';
import { TypesPickerComponent } from '../types-picker/types-picker.component';
import { PropertyPickerComponent } from './property-picker.component';

/** One of the three dialogs that hold a term picker, and how to drive it. */
interface Overlay {
  fixture: ComponentFixture<unknown>;
  open(): void;
  isOpen(): boolean;
  lock(): void;
}

const overlays: Record<string, () => Overlay> = {
  constraints: () => {
    const service = TestBed.inject(TemplateService);
    const field = {
      id: 1,
      name: 'Terms',
      type: 'controlledTerms',
      status: 'optional',
      options: [],
      allowMultiple: false,
      defaultValue: { kind: 'none' },
    } as Field;
    service.templateName.set('Study');
    service.fields.set([field]);
    const fixture = TestBed.createComponent(ControlledTermConfigComponent);
    fixture.componentRef.setInput('field', field);
    return {
      fixture,
      open: () => fixture.componentInstance.openPicker(),
      isOpen: () => fixture.componentInstance.pickerOpen(),
      lock: () => {
        vi.spyOn(service, 'definitionLocked').mockReturnValue(true);
        fixture.componentRef.setInput('field', { ...field });
      },
    };
  },
  types: () => {
    const service = TestBed.inject(TemplateService);
    const fixture = TestBed.createComponent(TypesPickerComponent);
    fixture.componentRef.setInput('container', service.document());
    return {
      fixture,
      open: () => fixture.componentInstance.open(),
      isOpen: () => fixture.componentInstance.opened(),
      lock: () => {
        vi.spyOn(service, 'definitionLocked').mockReturnValue(true);
        fixture.componentRef.setInput('container', { ...service.document() });
      },
    };
  },
  property: () => {
    const fixture = TestBed.createComponent(PropertyPickerComponent);
    return {
      fixture,
      open: () => fixture.componentInstance.open(),
      isOpen: () => fixture.componentInstance.opened(),
      lock: () => fixture.componentRef.setInput('disabled', true),
    };
  },
};

for (const [name, create] of Object.entries(overlays)) {
  describe(`dismissing the ${name} dialog`, () => {
    let overlay: Overlay;
    let dialog: HTMLElement;
    let picker: HTMLElement;
    let header: HTMLElement;
    let reachedPage: ReturnType<typeof vi.fn<(event: Event) => void>>;

    beforeEach(() => {
      localStorage.clear();
      overlay = create();
      overlay.fixture.detectChanges();
      overlay.open();
      overlay.fixture.detectChanges();
      const root = overlay.fixture.nativeElement as HTMLElement;
      dialog = root.querySelector<HTMLElement>('dialog, [role="dialog"]')!;
      picker = dialog.querySelector<HTMLElement>('cedar-embeddable-term-picker')!;
      header = dialog.querySelector<HTMLElement>('.dialog-close')!;
      reachedPage = vi.fn<(event: Event) => void>();
      document.addEventListener('keydown', reachedPage);
    });
    afterEach(() => {
      document.removeEventListener('keydown', reachedPage);
      vi.restoreAllMocks();
    });

    const escape = (target: HTMLElement, init: KeyboardEventInit = {}): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        composed: true,
        cancelable: true,
        ...init,
      });
      target.dispatchEvent(event);
      return event;
    };

    it('closes on Escape from the header when nothing is pending', () => {
      expect(escape(header).defaultPrevented).toBe(true);
      expect(overlay.isOpen()).toBe(false);
      expect(reachedPage).not.toHaveBeenCalled();
    });

    it('keeps pending edits on Escape from the header, and closes once they are undone', () => {
      picker.setAttribute('cetp-pending', '');
      expect(escape(header).defaultPrevented).toBe(true);
      expect(escape(dialog).defaultPrevented).toBe(true);
      expect(overlay.isOpen()).toBe(true);
      expect(dialog.contains(picker)).toBe(true);
      expect(reachedPage).not.toHaveBeenCalled();

      picker.removeAttribute('cetp-pending');
      escape(header);
      expect(overlay.isOpen()).toBe(false);
    });

    it('ignores a pending picker outside the dialog', () => {
      const other = document.createElement('cedar-embeddable-term-picker');
      other.setAttribute('cetp-pending', '');
      dialog.parentElement!.append(other);
      escape(header);
      expect(overlay.isOpen()).toBe(false);
      other.remove();
    });

    for (const pending of [false, true])
      it(`leaves a used or composing Escape alone when ${pending ? 'pending' : 'clean'}`, () => {
        picker.toggleAttribute('cetp-pending', pending);
        expect(escape(header, { isComposing: true }).defaultPrevented).toBe(false);
        expect(overlay.isOpen()).toBe(true);
        expect(reachedPage).not.toHaveBeenCalled();

        picker.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
        escape(picker);
        expect(overlay.isOpen()).toBe(true);
      });

    it('lets the header button and the picker Cancel discard pending edits', () => {
      picker.setAttribute('cetp-pending', '');
      header.click();
      expect(overlay.isOpen()).toBe(false);

      overlay.fixture.detectChanges();
      overlay.open();
      overlay.fixture.detectChanges();
      const reopened = (overlay.fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        '[role="dialog"] cedar-embeddable-term-picker, dialog cedar-embeddable-term-picker',
      )!;
      reopened.setAttribute('cetp-pending', '');
      reopened.dispatchEvent(new CustomEvent('cancelled'));
      expect(overlay.isOpen()).toBe(false);
    });

    it('lets Apply close with the pending attribute still set', async () => {
      picker.setAttribute('cetp-pending', '');
      picker.dispatchEvent(new CustomEvent('constraintsSelected', { detail: { constraints: [], actions: [] } }));
      await vi.waitFor(() => expect(overlay.isOpen()).toBe(false));
    });

    it('closes when the definition locks, whatever is pending', () => {
      picker.setAttribute('cetp-pending', '');
      overlay.lock();
      overlay.fixture.detectChanges();
      expect(overlay.isOpen()).toBe(false);
    });

    // The constraints dialog is not a native dialog, so the browser sends it no cancel or close.
    if (name === 'constraints') return;

    it('closes on a native cancel only when nothing is pending', () => {
      const cancel = () => {
        const event = new Event('cancel', { cancelable: true });
        dialog.dispatchEvent(event);
        return event.defaultPrevented;
      };
      picker.setAttribute('cetp-pending', '');
      expect(cancel()).toBe(true);
      expect(overlay.isOpen()).toBe(true);
      expect((dialog as HTMLDialogElement).open).toBe(true);

      picker.removeAttribute('cetp-pending');
      expect(cancel()).toBe(true);
      expect(overlay.isOpen()).toBe(false);
    });

    it('reopens around pending edits after a close the browser forced, and otherwise finishes closing', () => {
      const native = dialog as HTMLDialogElement;
      const force = () => {
        native.close();
        native.dispatchEvent(new Event('close'));
      };
      picker.setAttribute('cetp-pending', '');
      force();
      expect(overlay.isOpen()).toBe(true);
      expect(native.open).toBe(true);

      picker.removeAttribute('cetp-pending');
      force();
      expect(overlay.isOpen()).toBe(false);
      expect(native.open).toBe(false);
    });
  });
}
