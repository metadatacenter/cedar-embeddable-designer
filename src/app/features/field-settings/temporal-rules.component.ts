import { ChangeDetectionStrategy, Component, Input, output } from '@angular/core';
import { temporalGranularities } from '../../core/model/cedar-template';
import { TemporalSettings } from '../../core/models/types';
import { TranslatePipe } from '../../i18n/i18n';

/**
 * Shared temporal type, precision, optional time format, and timezone controls.
 *
 * The precision options depend on the type, so they are drawn after the select's own bindings are
 * set. A value bound to the select would then find no option to choose and fall back to the first,
 * Year for a date, while the field holds Day. Each option states whether it is chosen.
 */
@Component({
  selector: 'app-temporal-rules',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset [attr.aria-invalid]="invalid || null" [disabled]="locked" class="settings-fields">
      @if (!timeFormatOnly) {
        <label
          >{{ 'fieldSettings.temporal.type' | translate
          }}<select
            name="temporalType"
            [disabled]="locked || typeLocked"
            [attr.aria-label]="'fieldSettings.temporal.type' | translate"
            [value]="type"
            (change)="typeChange.emit($any($event.target).value)"
          >
            <option value="xsd:date">{{ 'fieldTypes.date.label' | translate }}</option>
            <option value="xsd:time">{{ 'fieldTypes.time.label' | translate }}</option>
            <option value="xsd:dateTime">{{ 'fieldTypes.dateTime.label' | translate }}</option>
          </select></label
        >
        <label
          >{{ 'fieldSettings.temporal.precision' | translate
          }}<select
            name="granularity"
            [disabled]="locked || precisionLocked"
            [attr.aria-label]="'fieldSettings.temporal.precision' | translate"
            (change)="granularityChange.emit($any($event.target).value)"
          >
            @for (value of granularities; track value) {
              <option [value]="value" [selected]="value === granularity">
                {{ 'fieldSettings.temporal.granularity.' + value | translate }}
              </option>
            }
          </select></label
        >
      }
      @if (type !== 'xsd:date') {
        @if (showTimeFormat || timeFormatOnly) {
          <label
            >{{ 'fieldSettings.temporal.timeFormat' | translate
            }}<select
              name="timeFormat"
              [attr.aria-label]="'fieldSettings.temporal.timeFormat' | translate"
              [value]="inputTimeFormat ?? ''"
              (change)="onTimeFormat($any($event.target).value)"
            >
              <option value="">{{ 'fieldSettings.temporal.defaultFormat' | translate }}</option>
              <option value="12h">{{ 'fieldSettings.temporal.twelveHour' | translate }}</option>
              <option value="24h">{{ 'fieldSettings.temporal.twentyFourHour' | translate }}</option>
            </select></label
          >
        }
        @if (!timeFormatOnly) {
          <label class="check"
            ><input
              spellcheck="false"
              type="checkbox"
              name="timezone"
              [disabled]="locked || precisionLocked || granularity === 'day'"
              [checked]="timezoneEnabled"
              (change)="timezoneChange.emit($any($event.target).checked)"
            />{{ 'fieldSettings.temporal.showTimezone' | translate }}</label
          >
        }
      }
    </fieldset>
  `,
  styles: [
    `
      @use '@org.metadatacenter/cedar-design-tokens/authoring';
      @use '@org.metadatacenter/cedar-design-tokens/controls';
      @use '@org.metadatacenter/cedar-design-tokens/spacing';

      :host {
        display: block;
        min-width: 0;
        width: 100%;
      }
      .settings-fields {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
        align-items: start;
        gap: var(--cedar-space-2);
        border: 0;
        margin: 0;
        padding: 0;
        min-width: 0;
        width: 100%;
      }
      label {
        display: flex;
        flex-direction: column;
        @include spacing.apply(gap, compact);
        @include authoring.label-text;
        min-width: 0;
        max-width: 100%;
      }
      select {
        width: 100%;
        min-width: 0;
        box-sizing: border-box;
        @include authoring.compact-control;
        @include authoring.select-arrow;
      }
      .check {
        flex-direction: row;
        align-items: center;
        align-self: end;
        gap: var(--cedar-space-2);
        min-height: var(--cedar-control-height, var(--cedar-control-height-default));
        @include controls.choice-text;
      }
      .check input {
        width: auto;
        min-height: 0;
        @include controls.native-choice;
      }
    `,
  ],
})
export class TemporalRulesComponent {
  @Input() type: TemporalSettings['type'] = 'xsd:date';
  @Input() granularity: TemporalSettings['granularity'] = 'day';
  @Input() timezoneEnabled = false;
  @Input() showTimeFormat = false;
  @Input() inputTimeFormat: TemporalSettings['inputTimeFormat'] = null;
  @Input() locked = false;
  @Input() typeLocked = false;
  @Input() precisionLocked = false;
  /** Show only the time format, which the field holds, for a field whose rules a value constraint sets. */
  @Input() timeFormatOnly = false;
  @Input() invalid = false;

  readonly typeChange = output<TemporalSettings['type']>();
  readonly granularityChange = output<TemporalSettings['granularity']>();
  readonly timezoneChange = output<boolean>();
  readonly timeFormatChange = output<TemporalSettings['inputTimeFormat']>();

  get granularities(): readonly TemporalSettings['granularity'][] {
    return temporalGranularities(this.type);
  }

  onTimeFormat(value: string): void {
    this.timeFormatChange.emit(value === '12h' || value === '24h' ? value : null);
  }
}
