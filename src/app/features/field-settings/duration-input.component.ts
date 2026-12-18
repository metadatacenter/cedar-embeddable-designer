import { ChangeDetectionStrategy, Component, Input, OnChanges, output } from '@angular/core';
import { TranslatePipe } from '../../i18n/i18n';
import { DurationPolicy } from '../../core/model/cedar-template';
import { DurationSettings } from '../../core/models/types';

export const durationUnits = ['year', 'month', 'day', 'hour', 'minute', 'second', 'decimalSecond'] as const;
const components = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;
type Unit = (typeof components)[number];
const factors = { year: 12n, month: 1n, day: 86400n, hour: 3600n, minute: 60n, second: 1n };

/** The two bounds are unrestricted amounts. Only the default uses the chosen endpoints. */
@Component({
  selector: 'app-duration-input',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset [disabled]="locked">
      <legend>{{ label }}</legend>
      @for (unit of units; track unit) {
        <label class="unit-field"
          >{{ 'fieldSettings.duration.' + unit | translate }}
          <input
            type="text"
            autocomplete="off"
            spellcheck="false"
            [attr.data-unit]="unit"
            [attr.inputmode]="decimal(unit) ? 'decimal' : 'numeric'"
            [value]="parts[unit] ?? ''"
            [attr.aria-invalid]="!valid(unit)"
            (input)="parts[unit] = box.value; emit()"
            #box
          />
        </label>
      }
      <label class="check negative-check">
        <input
          type="checkbox"
          spellcheck="false"
          [disabled]="unrepresentable"
          [checked]="negative"
          (change)="negative = sign.checked; emit()"
          #sign
        />
        {{ 'fieldSettings.duration.negative' | translate }}
      </label>
    </fieldset>
    @if (invalid()) {
      <p role="alert">{{ 'fieldSettings.duration.invalid' | translate }}</p>
    }
    @if (unrepresentable) {
      <p role="alert">{{ value }} — {{ 'fieldSettings.duration.inexact' | translate }}</p>
    }
  `,
  styles: [
    `
      @use '@org.metadatacenter/cedar-design-tokens/authoring';
      @use '@org.metadatacenter/cedar-design-tokens/controls';
      :host {
        display: block;
        margin-top: var(--cedar-space-3);
      }
      legend,
      label.unit-field {
        @include authoring.label-text;
      }
      legend {
        margin-bottom: var(--cedar-space-1);
      }
      fieldset {
        display: flex;
        flex-wrap: wrap;
        align-items: end;
        gap: var(--cedar-space-2);
        padding: 0;
        border: 0;
        margin: 0;
        min-width: 0;
      }
      label.unit-field {
        display: flex;
        flex-direction: column;
        gap: var(--cedar-space-1);
        flex: 0 0 auto;
        width: 4.75rem;
        min-width: 0;
      }
      label.unit-field input {
        width: 100%;
        box-sizing: border-box;
        @include authoring.compact-control;
      }
      label.negative-check {
        display: inline-flex;
        flex-direction: row;
        align-items: center;
        gap: var(--cedar-space-1);
        min-height: var(--cedar-control-height, var(--cedar-control-height-default));
        margin-left: var(--cedar-space-1);
        @include controls.choice-text;
      }
      label.negative-check input {
        width: auto;
        min-height: 0;
        @include controls.native-choice;
      }
    `,
  ],
})
export class DurationInputComponent implements OnChanges {
  @Input({ required: true }) label = '';
  @Input() locked = false;
  @Input() value: string | null = null;
  @Input() rules?: DurationSettings;
  @Input() draft?: string;
  readonly invalidDraft = output<string>();
  readonly changed = output<string | null>();
  units: readonly Unit[] = components;
  negative = false;
  parts: Partial<Record<Unit, string>> = {};
  unrepresentable = false;
  private lastKey = '';
  private key(value: string | null) {
    return JSON.stringify([value, this.rules?.coarsestGranularity, this.rules?.finestGranularity]);
  }
  ngOnChanges() {
    if (!this.draft && this.key(this.value) === this.lastKey) return;
    this.lastKey = this.key(this.value);
    const index = (unit: string) => components.findIndex((u) => u === (unit === 'decimalSecond' ? 'second' : unit));
    this.units = components.slice(
      index(this.rules?.coarsestGranularity ?? 'year'),
      index(this.rules?.finestGranularity ?? 'decimalSecond') + 1,
    );
    this.negative = !!this.value?.startsWith('-');
    this.parts = {};
    this.unrepresentable = false;
    if (this.draft) {
      const { parts, negative } = JSON.parse(this.draft);
      this.parts = parts;
      this.negative = negative;
      return;
    }
    if (!this.value) return;
    if (
      DurationPolicy.validate(this.value, {
        coarsestGranularity: this.rules?.coarsestGranularity,
        finestGranularity: this.rules?.finestGranularity,
      }).length
    ) {
      this.unrepresentable = true;
      return;
    }
    const amount = DurationPolicy.parse(this.value);
    const abs = (n: bigint) => (n < 0n ? -n : n);
    let months = abs(amount.months),
      seconds = abs(amount.seconds);
    for (const unit of this.units) {
      const calendar = unit === 'year' || unit === 'month';
      const factor = factors[unit] * (calendar ? 1n : amount.scale);
      const count = (calendar ? months : seconds) / factor;
      if (calendar) months %= factor;
      else seconds %= factor;
      if (unit === 'second' && seconds)
        this.parts[unit] = count + '.' + seconds.toString().padStart(String(amount.scale).length - 1, '0');
      else if (count) this.parts[unit] = String(count);
    }
    if (!Object.keys(this.parts).length && this.units.length) this.parts[this.units[this.units.length - 1]] = '0';
  }
  decimal(unit: Unit) {
    return unit === 'second' && this.rules?.finestGranularity !== 'second';
  }
  valid(unit: Unit) {
    const text = this.parts[unit];
    return !text || (this.decimal(unit) ? /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/ : /^\d+$/).test(text);
  }
  invalid() {
    return this.units.some((unit) => !this.valid(unit));
  }
  emit() {
    this.unrepresentable = false;
    if (this.invalid()) {
      this.invalidDraft.emit(JSON.stringify({ parts: this.parts, negative: this.negative }));
      return;
    }
    const part = (unit: Unit) => (this.units.includes(unit) ? this.parts[unit]?.replace(',', '.') : undefined);
    const literal = DurationPolicy.fromComponents({
      negative: this.negative,
      years: part('year'),
      months: part('month'),
      days: part('day'),
      hours: part('hour'),
      minutes: part('minute'),
      seconds: part('second'),
    });
    this.lastKey = this.key(literal);
    this.changed.emit(literal);
  }
}
