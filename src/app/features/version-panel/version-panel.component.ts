import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  untracked,
} from '@angular/core';
import { TranslatePipe } from '../../i18n/i18n';
import type { CedArtifactVersion } from '../../ced-public-api';
import { containerArtifactMetadata, fieldArtifactMetadata } from '../../core/model/cedar-template';
import { pathTo } from '../../core/model/child-locks';
import { ChildNode, ContainerDraft, fieldView } from '../../core/model/container-draft';
import { elementDisplayName, fieldDisplayName } from '../../core/model/field-display-name';
import {
  blockedByInstances,
  childVersion,
  OriginLookup,
  originVersion,
  otherPlaces,
  VersionAction,
  versionActions,
  VersionState,
  versionState,
} from '../../core/model/version-state';
import { ChildVersionService } from '../../core/services/child-versions.service';
import { TemplateService } from '../../core/services/template.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { countKey } from '../../i18n/messages';
import { publicationStatusLabel } from '../../shared/publication-status';

/** A sentence of the tab, as a translation key and the values it interpolates. */
interface Note {
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
}

/** What a Version tab's lookups were made for. */
interface LookupContext {
  readonly generation: number;
  readonly document: ContainerDraft;
  readonly id: number;
  readonly ownTab: boolean;
}

/** How long an edit must rest before a child's verdict is asked for again. */
const LOOKUP_AFTER_EDIT_MS = 400;

function displayName(node: ChildNode): string {
  return node.kind === 'field' ? fieldDisplayName(fieldView(node)) : elementDisplayName(node);
}

/** What the lookup says about the newest version, as the sentences that report it. */
function lookupNotes(state: VersionState, lookup: OriginLookup, kind: ContainerDraft['kind']): Note[] {
  switch (lookup.status) {
    case 'unavailable':
      return [];
    case 'pending':
      return [{ key: 'version.note.pending' }];
    case 'unreadable':
      return [{ key: 'version.note.unreadable' }];
    case 'failed':
      return [{ key: 'version.note.failed' }];
  }
  const candidate = lookup.candidate;
  if (!candidate) return state.kind === 'linked' ? [{ key: 'version.note.newest' }] : [];
  const version = { version: candidate.version ?? '' };
  const newest: Note =
    state.kind !== 'forked'
      ? { key: 'version.note.newer', params: version }
      : candidate.id === state.origin
        ? { key: 'version.note.originNewest' }
        : { key: 'version.note.originNewer', params: version };
  switch (lookup.verdict.status) {
    case 'unchecked':
      return [newest];
    case 'pending':
      return [newest, { key: 'version.note.checking' }];
    // The host answered, and its answer is that it does not judge this change. That is no failure to report.
    case 'unknown':
      return [newest];
    case 'failed':
      return [newest, { key: 'version.note.uncheckable' }];
    case 'compatible':
      return [newest, { key: 'version.note.compatible' }];
    case 'breaking':
      return blockedByInstances(lookup)
        ? [
            newest,
            {
              key: countKey(
                kind === 'element' ? 'version.note.blockedElement' : 'version.note.blocked',
                lookup.verdict.invalidatedInstances,
              ),
              params: { count: lookup.verdict.invalidatedInstances },
            },
          ]
        : [newest, { key: 'version.note.breaking' }];
  }
}

/** The label of an upgrade or replacement, naming its verdict where the host gave one. */
function candidateLabel(action: 'upgrade' | 'replace', lookup: OriginLookup): Note {
  if (lookup.status !== 'found' || !lookup.candidate) return { key: `version.action.${action}` };
  const params = { version: lookup.candidate.version ?? '' };
  const verdict = lookup.verdict.status;
  const suffix = verdict === 'compatible' ? 'Compatible' : verdict === 'breaking' ? 'Breaking' : '';
  return { key: `version.action.${action}${suffix}`, params };
}

/**
 * A Version tab: the version and publication status of a child or of the document, how the child
 * relates to stored artifacts, and the actions that relation allows. Buttons appear only for
 * actions that are possible, so a tab can have none.
 */
@Component({
  selector: 'app-version-panel',
  imports: [TranslatePipe],
  templateUrl: './version-panel.component.html',
  styleUrl: './version-panel.component.scss',
})
export class VersionPanelComponent {
  /** The child, or the document root, whose versions the tab shows. */
  readonly nodeId = input.required<number>();
  /** Whether the tab is showing. Opening it looks the versions up. */
  readonly active = input(false);
  readonly service = inject(TemplateService);
  readonly versions = inject(ChildVersionService);
  private readonly i18n = inject(CedLanguageService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly document = computed<ContainerDraft>(() => this.service.session.document());
  /** Whether this is the document's own tab. A standalone field is its own document. */
  readonly ownTab = computed(() => this.nodeId() === this.document().id || this.service.fieldDocumentMode());
  private readonly node = computed<ChildNode | null>(() => pathTo(this.document(), this.nodeId())?.at(-1) ?? null);
  readonly state = computed<VersionState | null>(() =>
    this.ownTab() ? null : versionState(this.document(), this.nodeId()),
  );
  readonly lookup = computed<OriginLookup>(() =>
    this.ownTab() ? this.versions.documentLookup() : this.versions.lookup(this.nodeId()),
  );

  readonly artifact = computed(() => {
    const node = this.node();
    if (node?.kind === 'field') return fieldArtifactMetadata(fieldView(node));
    return containerArtifactMetadata(node?.kind === 'element' ? node.definition : this.document());
  });
  /** The version as stored, or as the writer would write it for an artifact that has none yet. */
  readonly version = computed(() => {
    const node = this.node();
    return (node ? childVersion(node) : this.document().version || null) ?? this.artifact().version ?? null;
  });
  readonly status = computed(() => publicationStatusLabel(this.artifact().publicationStatus));
  readonly origin = computed<CedArtifactVersion | null>(() => {
    const state = this.state();
    return state ? originVersion(state, this.lookup()) : null;
  });
  /** The stored artifact a linked child is, whose owner and folder are the child's own. */
  readonly linkedOrigin = computed(() => (this.state()?.kind === 'linked' ? this.origin() : null));
  readonly documentPublished = computed(
    () => this.document().metadata?.artifact.publicationStatus === 'bibo:published',
  );

  readonly actions = computed<VersionAction[]>(() => {
    const state = this.state();
    if (!state) return [];
    return versionActions({
      state,
      lookup: this.lookup(),
      editable: !this.service.placementLocked(this.nodeId()),
      host: this.versions.capabilities(),
    });
  });
  /**
   * The key of what the Reuse row says. A child made in this document lives only in its parent: an
   * element inside the document, or the template or element the document is.
   */
  readonly reuse = computed(() => {
    const state = this.state();
    if (!state) return null;
    if (state.kind !== 'local') return `version.state.${state.kind}`;
    const path = pathTo(this.document(), this.nodeId()) ?? [];
    const parent = path.length > 1 ? 'element' : this.document().kind;
    return parent === 'element' ? 'version.state.localElement' : 'version.state.localTemplate';
  });
  /** What storing the child as a draft or as a published version gives other templates, for each that the buttons offer. */
  readonly actionNotes = computed<Note[]>(() => {
    const actions = this.actions();
    return [
      ...(actions.includes('saveDraft') ? [{ key: 'version.note.draft' }] : []),
      ...(actions.includes('publish') ? [{ key: 'version.note.published' }] : []),
    ];
  });
  readonly busy = computed(() => this.versions.busy().has(this.nodeId()));
  /** Whether the child is still what its last reusable draft holds, so saving it again would only copy it. */
  readonly draftCurrent = computed(() => this.versions.savedDraft(this.nodeId()) === 'current');
  /** What became of the child's last reusable draft, said beside the button that would make another. */
  readonly draftNote = computed(() => {
    const saved = this.versions.savedDraft(this.nodeId());
    return saved === null || !this.actions().includes('saveDraft')
      ? null
      : saved === 'current'
        ? 'version.note.draftSaved'
        : 'version.note.draftChanged';
  });
  readonly canSave = computed(() => this.versions.canSave(this.nodeId()));
  readonly failure = computed(() => this.versions.failures().get(this.nodeId()) ?? null);

  /** The sentences under the version and status, in reading order. */
  readonly notes = computed<Note[]>(() => {
    const state = this.state();
    const node = this.node();
    if (!state || !node) return [];
    const lookup = this.lookup();
    const notes: Note[] = [];
    switch (state.kind) {
      case 'local':
        notes.push({ key: 'version.note.local' });
        if (this.actions().some((action) => action === 'saveDraft' || action === 'publish'))
          notes.push({ key: 'version.note.localReuse' });
        break;
      case 'contained':
        notes.push({
          key: 'version.note.contained',
          params: { name: elementDisplayName(state.owner), version: state.owner.definition.version },
        });
        break;
      case 'linked':
        notes.push({ key: 'version.note.linked', params: { name: displayName(node), version: this.version() ?? '' } });
        notes.push(...lookupNotes(state, lookup, this.document().kind));
        break;
      case 'forked': {
        const origin = this.origin();
        notes.push(
          origin
            ? { key: 'version.note.forked', params: { name: origin.name, version: origin.version ?? '' } }
            : { key: 'version.note.forkedUnlisted', params: { origin: state.origin } },
        );
        notes.push(...lookupNotes(state, lookup, this.document().kind));
        break;
      }
    }
    if (
      this.documentPublished() &&
      (state.kind === 'linked' || state.kind === 'forked') &&
      lookup.status === 'found' &&
      lookup.candidate
    ) {
      notes.push({ key: 'version.note.publishedDocument' });
    }
    const places = otherPlaces(this.document(), node.id);
    if (places.length)
      notes.push({ key: 'version.note.alsoUsed', params: { names: places.map(displayName).join(', ') } });
    return notes;
  });

  /** It names no version, because the repository chooses the one it stores. The announcement afterwards gives it. */
  readonly publishDescription = computed<Note>(() => {
    const node = this.node();
    return {
      key: `version.publishDialog.description.${this.document().kind}`,
      params: { name: node ? displayName(node) : '' },
    };
  });
  readonly upgradeLabel = computed(() => candidateLabel('upgrade', this.lookup()));
  readonly replaceLabel = computed(() => candidateLabel('replace', this.lookup()));
  readonly replaceTitle = computed<Note>(() => {
    const lookup = this.lookup();
    return {
      key: 'version.replaceDialog.title',
      params: { version: lookup.status === 'found' ? (lookup.candidate?.version ?? '') : '' },
    };
  });
  readonly replaceDescription = computed<Note>(() => {
    const lookup = this.lookup();
    const node = this.node();
    const candidate = lookup.status === 'found' ? lookup.candidate : null;
    return {
      key: 'version.replaceDialog.description',
      params: { name: node ? displayName(node) : '', origin: candidate?.name ?? '', version: candidate?.version ?? '' },
    };
  });

  /** What the document's own tab says of its own versions, when they could not be read. */
  readonly ownNotes = computed<Note[]>(() => {
    if (!this.ownTab()) return [];
    const notes: Note[] = [];
    const lookup = this.lookup();
    if (lookup.status === 'unreadable') notes.push({ key: 'version.note.notStored' });
    if (lookup.status === 'failed') notes.push({ key: 'version.note.failed' });
    return notes;
  });

  /** Bind assessments to the complete document, including parent placement and other children. */
  private readonly lookupContext = computed<LookupContext | null>(() => {
    if (!this.active()) return null;
    return {
      generation: this.versions.generation(),
      document: this.document(),
      id: this.nodeId(),
      ownTab: this.ownTab(),
    };
  });
  private lookedUp: LookupContext | null = null;

  constructor() {
    // The document's own versions belong to the stored artifact it is, so they are looked up when the
    // tab opens and when the document becomes another artifact, and not on every edit.
    effect(() => {
      if (!this.active() || !this.ownTab()) return;
      this.versions.generation();
      this.versions.documentSignature();
      untracked(() => this.versions.refreshDocument());
    });
    // A child's verdict weighs the whole document, so an edit asks again. It waits until typing
    // pauses: asking on every keystroke sent the host a request each time.
    effect((onCleanup) => {
      const context = this.lookupContext();
      const previous = this.lookedUp;
      this.lookedUp = context;
      if (context === null || context.ownTab) return;
      const lookUp = () => untracked(() => this.versions.refresh(context.id));
      const edited =
        previous !== null &&
        previous.id === context.id &&
        previous.ownTab === context.ownTab &&
        previous.generation === context.generation &&
        previous.document !== context.document;
      if (!edited) {
        lookUp();
        return;
      }
      const timer = setTimeout(lookUp, LOOKUP_AFTER_EDIT_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  async run(action: VersionAction, dialog?: HTMLDialogElement): Promise<void> {
    const id = this.nodeId();
    switch (action) {
      case 'open':
        this.versions.open(id);
        return;
      case 'upgrade':
        await this.versions.replace([id]);
        break;
      case 'replace':
      case 'publish':
        dialog?.showModal();
        return;
      case 'detach': {
        const name = this.name();
        if (this.versions.detach(id)) this.service.announce(this.i18n.t('announce.detached', { name }));
        break;
      }
      case 'saveDraft': {
        if (this.draftCurrent()) return;
        const name = this.name();
        if (await this.versions.save(id, false)) this.service.announce(this.i18n.t('announce.draftSaved', { name }));
        break;
      }
    }
    this.keepFocus(action);
  }

  async confirmReplace(dialog: HTMLDialogElement): Promise<void> {
    dialog.close();
    await this.versions.replace([this.nodeId()]);
    this.keepFocus('replace');
  }

  async confirmPublish(dialog: HTMLDialogElement): Promise<void> {
    dialog.close();
    const name = this.name();
    if (await this.versions.save(this.nodeId(), true))
      this.service.announce(this.i18n.t('announce.published', { name, version: this.version() ?? '' }));
    this.keepFocus('publish');
  }

  private name(): string {
    const node = this.node();
    return node ? displayName(node) : '';
  }

  /**
   * An action disables its button while it runs and can take it out of the tab, and either drops the
   * keyboard's place. It goes back to the button, else to another action, else to the tab's own button.
   * Focus the author moved elsewhere in the meantime stays there.
   */
  private keepFocus(action: VersionAction): void {
    afterNextRender(
      () => {
        const host = this.host.nativeElement;
        const root = host.getRootNode() as Document | ShadowRoot;
        const outside = host.ownerDocument.activeElement;
        const lost = root instanceof ShadowRoot ? !root.activeElement : outside === host.ownerDocument.body;
        if (!lost || (outside && outside !== host.ownerDocument.body && outside !== (root as ShadowRoot).host)) return;
        const tab = host.closest('[role="tabpanel"]')?.getAttribute('aria-labelledby');
        (
          host.querySelector<HTMLElement>(`.version-actions [data-action="${action}"]:not(:disabled)`) ??
          host.querySelector<HTMLElement>('.version-actions button:not(:disabled)') ??
          (tab ? root.getElementById(tab) : null)
        )?.focus();
      },
      { injector: this.injector },
    );
  }
}
