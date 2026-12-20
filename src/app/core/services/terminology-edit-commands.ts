import { JsonSourcePolicy } from '../model/cedar-template';
import { fieldToJson } from '../model/cedar-template';
import { fieldView, parentOf } from '../model/container-draft';
import type { ControlledTermSet, Field } from '../models/types';
import type { CedLanguageService } from '../../i18n/ced-language.service';
import type { TemplateService } from './template.service';
import type { TerminologyService } from './terminology.service';

type Outcome = 'applied' | 'rejected' | 'stale' | 'needs-clear';

/** The kinds of constraint in the order the dialog lists them. */
const KINDS: readonly string[] = ['ontology-branch', 'ontology', 'value-set', 'ontology-term'];

/**
 * Whether a set holds the same constraints and actions as the field's, and admits inactive terms
 * exactly when the field's does.
 *
 * Constraints of different kinds are stored apart, so their order across kinds says nothing. The
 * reader lists a field's ontologies first and the dialog lists its branches first, so compared as
 * written, a Done that changed nothing read as a change and checked the field's default against
 * the terminology server again. Within a kind the order is the author's and is compared.
 */
function sameConstraints(set: ControlledTermSet, current: ControlledTermSet | undefined): boolean {
  if (current === undefined) return false;
  const rank = (kind: string) => (KINDS.includes(kind) ? KINDS.indexOf(kind) : KINDS.length);
  const grouped = (of: ControlledTermSet) =>
    JSON.stringify([
      [...of.constraints].sort((a, b) => rank(a.sourceType) - rank(b.sourceType)),
      of.actions,
      of.includeInactive === true,
    ]);
  return grouped(set) === grouped(current);
}
export interface TerminologyEdit {
  readonly result: Promise<Outcome>;
  cancel(): void;
  clearDefaultAndApply(): boolean;
}

/** Membership, recovery and commit policy shared by both terminology controls. */
export class TerminologyEditCommands {
  constructor(
    private readonly service: TemplateService,
    private readonly terminology: TerminologyService,
    private readonly language: CedLanguageService,
  ) {}

  selectDefault(id: number, value: { iri: string; label: string }): TerminologyEdit {
    const selected = JsonSourcePolicy.clone(value);
    return this.run(id, 'defaultValue', async (field, signal) => {
      const allowed = await this.terminology.allowsDefault(
        fieldToJson({ ...field, defaultValue: { kind: 'none' }, importedChoiceDefault: undefined }),
        selected.iri,
        selected.label,
        signal,
      );
      return allowed
        ? { changes: { defaultValue: { kind: 'iri' as const, ...selected }, importedChoiceDefault: undefined } }
        : { error: this.language.t('defaultValue.termNotPermitted') };
    });
  }

  /**
   * Whether a controlled-term field's default term stays permitted under the constraints a binding to a
   * published value constraint gives the field. The policy is the one a change of constraints follows:
   * a refusal blocks the default, while an unavailable or unconfigured terminology server does not. A
   * composed constraint is `unconfirmed` without a request, since its term set leaves out the
   * references, intersections and exclusions that decide membership.
   */
  async boundDefaultVerdict(
    field: Field,
    composed: boolean,
    signal: AbortSignal,
  ): Promise<'permitted' | 'refused' | 'unconfirmed'> {
    const value = field.defaultValue;
    if (value.kind !== 'iri') return 'permitted';
    if (composed) return 'unconfirmed';
    if (!field.controlledTermConstraints?.constraints.length) return 'refused';
    const allowed = await this.terminology.allowsDefault(
      fieldToJson({ ...field, defaultValue: { kind: 'none' }, importedChoiceDefault: undefined }),
      value.iri,
      value.label ?? value.iri,
      signal,
    );
    return allowed ? 'permitted' : 'refused';
  }

  changeConstraints(id: number, constraints: ControlledTermSet): TerminologyEdit {
    const set = JsonSourcePolicy.clone(constraints);
    return this.run(id, 'controlledTerms', async (field, signal) => {
      const artifact = fieldToJson({ ...field, controlledTermConstraints: set, defaultValue: { kind: 'none' } });
      if (field.defaultValue.kind === 'iri' && !sameConstraints(set, field.controlledTermConstraints)) {
        const allowed =
          set.constraints.length > 0 &&
          (await this.terminology.allowsDefault(
            artifact,
            field.defaultValue.iri,
            field.defaultValue.label ?? field.defaultValue.iri,
            signal,
          ));
        if (!allowed)
          return {
            error: this.language.t('controlledTerms.defaultNotPermitted'),
            recovery: { defaultValue: { kind: 'none' as const }, controlledTermConstraints: set },
          };
      }
      return { changes: { controlledTermConstraints: set } };
    });
  }

  private run(
    id: number,
    setting: 'defaultValue' | 'controlledTerms',
    decide: (
      field: Field,
      signal: AbortSignal,
    ) => Promise<{
      changes?: Partial<Field>;
      error?: string;
      recovery?: Partial<Field>;
    }>,
  ): TerminologyEdit {
    const validation = this.service.validation;
    const node = parentOf(this.service.session.document(), id)?.children.find((child) => child.id === id);
    if (node?.kind !== 'field' || !validation.canEdit(id))
      return {
        result: Promise.resolve('stale'),
        cancel: () => {},
        clearDefaultAndApply: () => false,
      };
    validation.setInputError(id, setting, null, 'Constraints');
    const check = validation.beginCheck(id, setting, this.language.t('controlledTerms.checkingConstraints'));
    let cancelled = false;
    let recovery: Partial<Field> | undefined;
    let recoveryCurrent = () => false;
    const result = (async (): Promise<Outcome> => {
      try {
        const verdict = await decide(fieldView(node), check.signal);
        if (cancelled || !check.active()) return 'stale';
        if (verdict.error) {
          recovery = verdict.recovery;
          validation.setInputError(id, setting, verdict.error, 'Constraints');
          recoveryCurrent = validation.captureIntent(id);
          return recovery ? 'needs-clear' : 'rejected';
        }
        return this.service.updateFieldSettings(id, verdict.changes!) === null ? 'applied' : 'rejected';
      } catch (error) {
        if (cancelled || !check.active()) return 'stale';
        validation.setInputError(id, setting, this.language.describe(error), 'Constraints');
        return 'rejected';
      } finally {
        check.cancel();
      }
    })();
    return {
      result,
      cancel: () => {
        cancelled = true;
        check.cancel();
      },
      clearDefaultAndApply: () => {
        if (cancelled || !recovery || !recoveryCurrent()) return false;
        // Clearing the default and changing its vocabulary is one document edit.
        validation.setInputError(id, setting, null, 'Constraints');
        const changes = recovery;
        recovery = undefined;
        return this.service.updateFieldSettings(id, changes) === null;
      },
    };
  }
}
