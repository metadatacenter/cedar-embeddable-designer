import { TERM_PICKER_TAG, focusPickerDialog, termPickerAvailable } from './term-picker';

describe('offering the picker', () => {
  it('is offered when the host has registered it', () => {
    expect(termPickerAvailable({ get: () => class extends HTMLElement {} })).toBe(true);
  });

  it('is not offered when the host has not', () => {
    // The picker is a sibling component the host loads, not a dependency this
    // bundle carries, so its absence is a normal state rather than a fault.
    expect(termPickerAvailable({ get: () => undefined })).toBe(false);
  });
});

describe('starting the keyboard in a picker dialog', () => {
  it('focuses the dialog and then the picker, so the dialog is announced first', () => {
    const dialog = document.createElement('div');
    const picker = document.createElement(TERM_PICKER_TAG);
    const order: string[] = [];
    dialog.focus = () => order.push('dialog');
    picker.focus = () => order.push('picker');
    dialog.append(picker);
    focusPickerDialog(dialog);
    expect(order).toEqual(['dialog', 'picker']);
  });

  it('leaves focus on the dialog where the picker is not there to take it', () => {
    const dialog = document.createElement('div');
    dialog.tabIndex = -1;
    document.body.append(dialog);
    focusPickerDialog(dialog);
    expect(document.activeElement).toBe(dialog);
    dialog.remove();
    expect(() => focusPickerDialog(undefined)).not.toThrow();
  });
});
