import type { Translate } from '../../i18n/messages';
import { SETTINGS_TABS } from '../../shared/settings-tabs';
import type { Field } from '../models/types';
import { childLocks } from './child-locks';
import { ChildNode, ContainerDraft, fieldView } from './container-draft';
import { allowsOptions, contentKindOf, descriptorOf } from './cedar-template';
import { isBlank } from './cedar-model/text-policy';

/**
 * A setting CEDAR would store as it is, although nobody could answer the field or see what it shows.
 *
 * These are the designer's own rules, apart from the validator's verdict. A setting that cannot be
 * meant stops a save. One that is still to be filled in is only pointed out.
 */
export interface UnfinishedSetting {
  readonly node: ChildNode;
  /** The document's own container first, then each element down to the child. */
  readonly path: readonly number[];
  readonly setting: 'options' | 'content' | 'controlledTerms' | 'occurrences' | 'placement';
  readonly tab: string;
  readonly message: string;
  readonly severity: 'error' | 'warning';
  /** Identifies the state itself, so one that came with a stored artifact is told from one made here. */
  readonly mark: string;
}

type Finding = Pick<UnfinishedSetting, 'setting' | 'tab' | 'message' | 'severity'> & { readonly state: string };

/** An address a browser can load an image from. */
function imageAddress(content: string): boolean {
  if (/^data:image\//i.test(content)) return true;
  try {
    const url = new URL(content);
    return /^https?:$/.test(url.protocol) && /^https?:\/\/[^/\s]/i.test(content);
  } catch {
    return false;
  }
}

export function termsChosen(field: Field): boolean {
  if (field.valueConstraintBinding) return true;
  const terms = field.controlledTermConstraints;
  return !!terms && (terms.constraints.length > 0 || !!terms.composed);
}

function fieldFindings(field: Field, t: Translate): Finding[] {
  if (allowsOptions(field.type))
    return field.valueConstraintBinding || field.options.length
      ? []
      : [
          {
            setting: 'options',
            tab: SETTINGS_TABS.constraints,
            message: t('validation.unfinished.options'),
            severity: 'error',
            state: 'none',
          },
        ];
  if (field.type === 'controlledTerms')
    return termsChosen(field)
      ? []
      : [
          {
            setting: 'controlledTerms',
            tab: SETTINGS_TABS.constraints,
            message: t('validation.unfinished.terms'),
            severity: 'warning',
            state: 'none',
          },
        ];
  const kind = contentKindOf(field.type);
  if (kind !== 'url' && kind !== 'videoId') return [];
  const content = (field.content ?? '').trim();
  const at = { setting: 'content', tab: SETTINGS_TABS.content } as const;
  if (isBlank(content))
    return [
      {
        ...at,
        message: t(kind === 'url' ? 'validation.unfinished.image' : 'validation.unfinished.video'),
        severity: 'warning',
        state: 'none',
      },
    ];
  return kind === 'url' && !imageAddress(content)
    ? [{ ...at, message: t('validation.unfinished.address'), severity: 'error', state: content }]
    : [];
}

/** Every unfinished setting the author can still change, in document order. */
export function unfinishedSettings(document: ContainerDraft, t: Translate, fieldDocument = false): UnfinishedSetting[] {
  const found: UnfinishedSetting[] = [];
  const visit = (container: ContainerDraft, ancestors: readonly number[]) => {
    const path = [...ancestors, container.id];
    for (const node of container.children) {
      const locks = childLocks(document, node.id);
      const own = [...path, node.id];
      const add = ({ state, ...finding }: Finding) =>
        found.push({ ...finding, node, path: own, mark: `${node.id}:${finding.setting}:${state}` });
      if (node.kind === 'field' && !locks.definition) fieldFindings(fieldView(node), t).forEach(add);
      const multiple =
        node.placement.allowMultiple ||
        (node.kind === 'field' && descriptorOf(node.definition.type).deployment === 'alwaysMultiple');
      if (!fieldDocument && !locks.placement && multiple && node.placement.maxItems === 0)
        add({
          setting: node.kind === 'field' ? 'occurrences' : 'placement',
          tab: SETTINGS_TABS.configuration,
          message: t('validation.unfinished.maximum'),
          severity: 'error',
          state: '0',
        });
      if (node.kind === 'element') visit(node.definition, path);
    }
  };
  visit(document, []);
  return found;
}
