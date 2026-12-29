import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DiscardQuestionComponent } from './discard-question.component';

@Component({
  imports: [DiscardQuestionComponent],
  template: `
    <button class="before">Before</button>
    @if (asking()) {
      <app-discard-question message="One edit would go." (kept)="answer('kept')" (discarded)="answer('discarded')" />
    }
  `,
})
class HostComponent {
  readonly asking = signal(false);
  readonly answers: string[] = [];
  /** Whether the host asks again as soon as it is answered. */
  again = false;
  answer(answer: string): void {
    this.answers.push(answer);
    this.asking.set(this.again);
  }
}

describe('the question before edits are discarded', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let before: HTMLElement;
  const dialog = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLDialogElement>('dialog');
  const button = (name: string) => dialog()!.querySelector<HTMLElement>(`.${name}`)!;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    document.body.append(fixture.nativeElement as HTMLElement);
    host = fixture.componentInstance;
    fixture.detectChanges();
    before = (fixture.nativeElement as HTMLElement).querySelector('.before')!;
    before.focus();
    host.asking.set(true);
    fixture.detectChanges();
  });
  afterEach(() => (fixture.nativeElement as HTMLElement).remove());

  it('is an alert dialog that says what would go, and starts at the button that keeps it', () => {
    expect(dialog()!.open).toBe(true);
    expect(dialog()!.getAttribute('role')).toBe('alertdialog');
    const text = (attribute: string) =>
      dialog()!
        .querySelector(`#${dialog()!.getAttribute(attribute)}`)!
        .textContent!.trim();
    expect(text('aria-labelledby')).toBe('Discard your changes?');
    expect(text('aria-describedby')).toBe('One edit would go.');
    expect(document.activeElement).toBe(button('keep'));
  });

  it('gives focus back when the edits are kept', () => {
    button('keep').click();
    fixture.detectChanges();
    expect(host.answers).toEqual(['kept']);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('answers once', () => {
    const asked = dialog()!;
    button('discard').click();
    asked.dispatchEvent(new Event('close'));
    asked.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(host.answers).toEqual(['discarded']);
  });

  it('keeps the edits on Escape, and lets no key reach the dialog it stands in', () => {
    const heard: string[] = [];
    const listen = (event: KeyboardEvent) => heard.push(event.key);
    document.addEventListener('keydown', listen);
    const press = (key: string) =>
      button('keep').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press('Enter');
    expect(host.answers).toEqual([]);
    expect(press('Escape')).toBe(false);
    document.removeEventListener('keydown', listen);
    expect(host.answers).toEqual(['kept']);
    expect(heard).toEqual([]);
  });

  it('takes the browser closing it as an answer that keeps the edits', () => {
    dialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(host.answers).toEqual(['kept']);
  });

  it('asks again when the dialog it stands in is still waiting', () => {
    host.again = true;
    button('keep').click();
    fixture.detectChanges();
    expect(dialog()!.open).toBe(true);
    host.again = false;
    button('discard').click();
    fixture.detectChanges();
    expect(host.answers).toEqual(['kept', 'discarded']);
    expect(dialog()).toBeNull();
  });
});
