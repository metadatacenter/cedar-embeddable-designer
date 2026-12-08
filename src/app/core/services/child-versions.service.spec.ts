/**
 * The Version tab's exchanges with a host, against a host that answers from a small repository.
 *
 * The repository holds a field's version line, 1.1.0 and 1.2.0 published and 1.3.0 either
 * published or not, and a judge that calls each replacement compatible or breaking. The matrix
 * crosses how the child arrived (linked at 1.2.0, or copied from 1.1.0) with what the host can
 * answer, and asserts what the lookup reports; the remaining cases cover the changes the tab can
 * make and the answers that arrive too late to apply.
 */
import { TestBed } from '@angular/core/testing';
import type {
  CedArtifactReference,
  CedArtifactVersion,
  CedChildSource,
  CedCompatibility,
  CedJsonObject,
} from '../../ced-public-api';
import { fieldToJson, newFieldIdentity } from '../model/cedar-template';
import { newNodeId } from '../model/container-draft';
import { Field } from '../models/types';
import { childDerivedFrom, childIdentifier, childVersion, versionState } from '../model/version-state';
import { ChildVersionService } from './child-versions.service';
import { TemplateService } from './template.service';

const LINE = ['v110', 'v120', 'v130'] as const;
type Id = (typeof LINE)[number];

function artifact(id: Id, number: string, published: boolean): CedJsonObject {
  const field: Field = {
    id: newNodeId(),
    ...newFieldIdentity(),
    atId: `https://repo.metadatacenter.org/template-fields/${id}`,
    type: 'text',
    name: 'Sample',
    status: 'optional',
    options: [],
    defaultValue: { kind: 'none' },
    allowMultiple: false,
  };
  const json = fieldToJson(field) as CedJsonObject;
  return { ...json, 'pav:version': number, 'bibo:status': published ? 'bibo:published' : 'bibo:draft' };
}

const iri = (id: Id) => `https://repo.metadatacenter.org/template-fields/${id}`;

interface Repository {
  readonly newestPublished: boolean;
  readonly readable: boolean;
  readonly lookupFails: boolean;
  readonly verdict: CedCompatibility | 'fails' | 'none';
}

function repository({ newestPublished, readable, lookupFails, verdict }: Repository) {
  const artifacts: Record<string, CedJsonObject> = {
    [iri('v110')]: artifact('v110', '1.1.0', true),
    [iri('v120')]: artifact('v120', '1.2.0', true),
    [iri('v130')]: artifact('v130', '1.3.0', newestPublished),
  };
  const listing: CedArtifactVersion[] = [...LINE].reverse().map((id) => ({
    id: iri(id),
    name: 'Sample',
    version: artifacts[iri(id)]['pav:version'] as string,
    publicationStatus: artifacts[iri(id)]['bibo:status'] as 'bibo:draft' | 'bibo:published',
    owner: 'test1',
    folder: 'Shared',
  }));
  const stored: CedJsonObject[] = [];
  const opened: string[] = [];
  const source: CedChildSource = {
    search: async () => ({ results: [] }),
    load: async (result) => artifacts[result.id],
    versions: async () => {
      if (lookupFails) throw new Error('offline');
      return readable ? listing : null;
    },
    ...(verdict === 'none'
      ? {}
      : {
          compatibility: async () => {
            if (verdict === 'fails') throw new Error('offline');
            return verdict;
          },
        }),
    save: async (child, { publish }) => {
      const id = `https://repo.metadatacenter.org/template-fields/stored-${stored.length}`;
      const result = { ...child, '@id': id, 'bibo:status': publish ? 'bibo:published' : 'bibo:draft' };
      stored.push(result);
      return result;
    },
    open: (reference) => opened.push(reference.id),
  };
  return { source, artifacts, stored, opened };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/**
 * Run the pending promise callbacks and nothing else. Angular applies a signal change in a later task,
 * so an answer handled this way arrives before the service's reset effect runs.
 */
const microtasks = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('ChildVersionService', () => {
  let service: TemplateService;
  let versions: ChildVersionService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
    versions = TestBed.inject(ChildVersionService);
  });

  /** A template holding one child imported from the repository, as a link or as a copy. */
  function holding(how: 'linked' | 'copied', source: CedChildSource): number {
    service.childSource.set(source);
    TestBed.tick();
    const json =
      how === 'linked' ? artifact('v120', '1.2.0', true) : { ...artifact('v110', '1.1.0', false), '@id': iri('v110') };
    const [id] = service.importChildren([{ type: 'field', artifact: json }], service.session.document().id, 0);
    return id;
  }

  const HOWS = ['linked', 'copied'] as const;
  const VERDICTS: Repository['verdict'][] = [
    'none',
    'fails',
    { compatible: true },
    { compatible: false },
    { compatible: false, invalidatedInstances: 0 },
    { compatible: false, invalidatedInstances: 4 },
  ];
  const cases = HOWS.flatMap((how) =>
    [true, false].flatMap((newestPublished) =>
      [true, false].flatMap((readable) =>
        [true, false].flatMap((lookupFails) =>
          VERDICTS.map((verdict) => [how, newestPublished, readable, lookupFails, verdict] as const),
        ),
      ),
    ),
  );

  it.each(cases)(
    'a %s child; newest published %s; readable %s; lookup fails %s; verdict %j',
    async (how, newestPublished, readable, lookupFails, verdict) => {
      const { source } = repository({ newestPublished, readable, lookupFails, verdict });
      const id = holding(how, source);
      versions.refresh(id);
      expect(versions.lookup(id)).toEqual({ status: 'pending' });
      await settle();
      await settle();
      const lookup = versions.lookup(id);
      if (lookupFails) return expect(lookup).toEqual({ status: 'failed' });
      if (!readable) return expect(lookup).toEqual({ status: 'unreadable' });
      if (lookup.status !== 'found') throw new Error(`expected a found lookup, not ${lookup.status}`);
      expect(lookup.versions.map((entry) => entry.version)).toEqual(['1.3.0', '1.2.0', '1.1.0']);
      // Both use published releases. A copy may return to an older release in its origin's line.
      const candidate =
        how === 'linked' ? (newestPublished ? iri('v130') : null) : iri(newestPublished ? 'v130' : 'v120');
      expect(lookup.candidate?.id ?? null).toBe(candidate);
      if (!candidate || verdict === 'none') return expect(lookup.verdict).toEqual({ status: 'unchecked' });
      if (verdict === 'fails') return expect(lookup.verdict).toEqual({ status: 'failed' });
      expect(lookup.verdict).toEqual(
        verdict.compatible
          ? { status: 'compatible' }
          : verdict.invalidatedInstances === undefined
            ? { status: 'failed' }
            : { status: 'breaking', invalidatedInstances: verdict.invalidatedInstances },
      );
    },
  );

  it('reports a host that cannot list versions as unavailable, at once', () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    const id = holding('linked', { search: source.search, load: source.load });
    versions.refresh(id);
    expect(versions.lookup(id)).toEqual({ status: 'unavailable' });
    expect(versions.capabilities()).toEqual({ open: false, save: false });
  });

  it('drops an answer for a document that was replaced while it was on its way', async () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    const id = holding('linked', source);
    versions.refresh(id);
    service.resetTemplate('template', false);
    TestBed.tick();
    await settle();
    expect(versions.lookup(id)).toEqual({ status: 'pending' });
  });

  it('drops an answer for a child that changed while it was on its way', async () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    const id = holding('linked', source);
    versions.refresh(id);
    expect(service.detachChild(id)).toBe(true);
    await settle();
    expect(versions.lookup(id)).toEqual({ status: 'pending' });
  });

  it('upgrades a linked child to the newer version and keeps its key', async () => {
    const { source } = repository({
      newestPublished: true,
      readable: true,
      lookupFails: false,
      verdict: { compatible: true },
    });
    const id = holding('linked', source);
    const key = service.childKey(id);
    versions.refresh(id);
    await settle();
    await settle();
    await versions.replace([id]);
    const node = service.session.document().children.find((child) => child.id === id)!;
    expect(childIdentifier(node)).toBe(iri('v130'));
    expect(childVersion(node)).toBe('1.3.0');
    expect(service.childKey(id)).toBe(key);
    expect(versionState(service.session.document(), id)?.kind).toBe('linked');
  });

  it('replaces a copy with its origin, which is then linked', async () => {
    const { source } = repository({
      newestPublished: true,
      readable: true,
      lookupFails: false,
      verdict: { compatible: true },
    });
    const id = holding('copied', source);
    versions.refresh(id);
    await settle();
    await settle();
    await versions.replace([id]);
    expect(versionState(service.session.document(), id)).toEqual({ kind: 'linked', identifier: iri('v130') });
  });

  it.each([
    null,
    {},
    { compatible: 'false' },
    { compatible: false },
    { compatible: false, invalidatedInstances: null },
    { compatible: false, invalidatedInstances: -1 },
    { compatible: false, invalidatedInstances: 0.5 },
    { compatible: false, invalidatedInstances: Number.NaN },
    { compatible: false, invalidatedInstances: Number.POSITIVE_INFINITY },
    { compatible: false, invalidatedInstances: Number.MAX_SAFE_INTEGER + 1 },
    { compatible: true, invalidatedInstances: 1 },
  ])('does not authorize replacement from an incomplete or inconsistent assessment: %j', async (answer) => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    const id = holding('copied', { ...source, compatibility: async () => answer as CedCompatibility });
    versions.refresh(id);
    await settle();
    const before = service.session.document();
    expect(versions.lookup(id)).toMatchObject({ verdict: { status: 'failed' } });
    await versions.replace([id]);
    expect(service.session.document()).toBe(before);
  });

  it.each([
    [
      { compatible: null, invalidatedInstances: 0 },
      { status: 'unknown', invalidatedInstances: 0 },
    ],
    [{ compatible: null }, { status: 'failed' }],
    [{ compatible: null, invalidatedInstances: 2 }, { status: 'failed' }],
    [{ compatible: true }, { status: 'compatible' }],
    [{ compatible: true, invalidatedInstances: 0 }, { status: 'compatible' }],
    [
      { compatible: false, invalidatedInstances: 3 },
      { status: 'breaking', invalidatedInstances: 3 },
    ],
  ])('reads the assessment %j as the verdict %j', async (answer, verdict) => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    const id = holding('copied', { ...source, compatibility: async () => answer as CedCompatibility });
    versions.refresh(id);
    await settle();
    expect(versions.lookup(id)).toMatchObject({ verdict });
  });

  it('keeps an unchecked verdict unchecked after an edit, since there is nothing to weigh again', async () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    const id = holding('copied', source);
    versions.refresh(id);
    await settle();
    expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'unchecked' } });
    service.updateFieldName(id, 'Changed definition');
    expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'unchecked' } });
  });

  it('allows a breaking replacement only when the host explicitly reports no affected instances', async () => {
    const { source } = repository({
      newestPublished: true,
      readable: true,
      lookupFails: false,
      verdict: { compatible: false, invalidatedInstances: 0 },
    });
    const id = holding('copied', source);
    versions.refresh(id);
    await settle();
    expect(versions.lookup(id)).toMatchObject({ verdict: { status: 'breaking', invalidatedInstances: 0 } });
    await versions.replace([id]);
    expect(childIdentifier(service.session.document().children[0])).toBe(iri('v130'));
  });

  it.each(['child', 'sibling'] as const)(
    'retires a verdict after a %s edit, even when all version identifiers stay the same',
    async (target) => {
      const { source } = repository({
        newestPublished: true,
        readable: true,
        lookupFails: false,
        verdict: { compatible: true },
      });
      const id = holding('copied', source);
      versions.refresh(id);
      await settle();
      expect(versions.lookup(id)).toMatchObject({ verdict: { status: 'compatible' } });
      const edited = target === 'child' ? id : service.fields().find((field) => field.id !== id)!.id;
      service.updateFieldName(edited, 'Changed definition');
      const before = service.session.document();
      // The versions found stay shown; the verdict is pending until it is asked for again.
      expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'pending' } });
      await versions.replace([id]);
      expect(service.session.document()).toBe(before);
    },
  );

  it('ignores a late compatibility answer after the copy was edited', async () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    const reply = deferred<CedCompatibility>();
    const id = holding('copied', { ...source, compatibility: () => reply.promise });
    versions.refresh(id);
    await settle();
    service.updateFieldName(id, 'Local changes');
    reply.resolve({ compatible: true });
    await settle();
    expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'pending' } });
    const before = service.session.document();
    await versions.replace([id]);
    expect(service.session.document()).toBe(before);
  });

  it('reloads a candidate on refresh and applies the exact snapshot assessed, isolated from host mutation', async () => {
    const { source, artifacts } = repository({
      newestPublished: true,
      readable: true,
      lookupFails: false,
      verdict: 'none',
    });
    const load = vi.fn(source.load);
    const names: unknown[] = [];
    const id = holding('linked', {
      ...source,
      load,
      compatibility: async (_current, candidate) => {
        names.push(candidate['schema:name']);
        candidate['schema:name'] = 'Mutated by the host';
        return { compatible: true };
      },
    });
    versions.refresh(id);
    await settle();
    artifacts[iri('v130')] = { ...artifacts[iri('v130')], 'schema:name': 'Refreshed candidate' };
    versions.refresh(id);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(names).toEqual(['Sample', 'Refreshed candidate']);
    artifacts[iri('v130')]['schema:name'] = 'Changed after assessment';
    await versions.replace([id]);
    expect(service.session.document().children[0].definition.name).toBe('Refreshed candidate');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not apply a late candidate after its source is replaced, even if the host ignores cancellation', async () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    const reply = deferred<CedJsonObject>();
    const id = holding('linked', { ...source, load: () => reply.promise });
    versions.refresh(id);
    await settle();
    const replacing = versions.replace([id]);
    service.childSource.set({ ...source });
    TestBed.tick();
    const before = service.session.document();
    reply.resolve(artifact('v130', '1.3.0', true));
    await replacing;
    expect(service.session.document()).toBe(before);
  });

  it('never replaces a copy with an unpublished candidate', async () => {
    const { source } = repository({
      newestPublished: false,
      readable: true,
      lookupFails: false,
      verdict: { compatible: true },
    });
    const id = holding('copied', source);
    versions.refresh(id);
    await settle();
    expect(versions.lookup(id)).toMatchObject({ candidate: { id: iri('v120'), publicationStatus: 'bibo:published' } });
    await versions.replace([id]);
    expect(versionState(service.session.document(), id)).toEqual({ kind: 'linked', identifier: iri('v120') });
  });

  it.each([false, true])(
    'stores a local child, published %s, and puts the stored artifact in its place',
    async (publish) => {
      const { source, stored } = repository({
        newestPublished: true,
        readable: true,
        lookupFails: false,
        verdict: 'none',
      });
      service.childSource.set(source);
      TestBed.tick();
      const id = service.fields()[0].id;
      expect(versionState(service.session.document(), id)).toEqual({ kind: 'local' });
      await versions.save(id, publish);
      expect(stored).toHaveLength(1);
      const node = service.session.document().children.find((child) => child.id === id)!;
      if (publish) {
        expect(versionState(service.session.document(), id)).toEqual({ kind: 'linked', identifier: stored[0]['@id'] });
      } else {
        // A stored draft is copied, never linked, so the child becomes a copy of the stored draft.
        expect(childDerivedFrom(node)).toBe(stored[0]['@id']);
        expect(childIdentifier(node)).not.toBe(stored[0]['@id']);
      }
    },
  );

  it('reports a failed save on the child and leaves it as it was', async () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    service.childSource.set({
      ...source,
      save: async () => {
        throw new Error('The repository refused the field.');
      },
    });
    TestBed.tick();
    const id = service.fields()[0].id;
    const before = service.session.document();
    await versions.save(id, true);
    expect(service.session.document()).toBe(before);
    expect(versions.failures().get(id)).toContain('The repository refused the field.');
    expect(versions.busy().has(id)).toBe(false);
  });

  it('refuses a host answer that is not an artifact', async () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    service.childSource.set({ ...source, save: async () => null as unknown as CedJsonObject });
    TestBed.tick();
    const id = service.fields()[0].id;
    await versions.save(id, false);
    expect(versions.failures().get(id)).toBe('The host returned something other than an artifact.');
  });

  it('asks the host to open the stored artifact a linked child is', () => {
    const { source, opened } = repository({
      newestPublished: true,
      readable: true,
      lookupFails: false,
      verdict: 'none',
    });
    const id = holding('linked', source);
    versions.open(id);
    expect(opened).toEqual([iri('v120')]);
  });

  it.each(['template', 'element'] as const)(
    'looks for no versions of a new %s, including after draft recovery',
    (kind) => {
      service.resetTemplate(kind, false);
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      service.childSource.set(source);
      TestBed.tick();
      const lookup = vi.spyOn(source, 'versions');
      versions.refreshDocument();
      expect(versions.documentLookup()).toEqual({ status: 'unavailable' });
      expect(lookup).not.toHaveBeenCalled();
      const identifier = service.templateJson()['@id'];
      expect(identifier).toContain(kind === 'element' ? '/template-elements/' : '/templates/');
      service.templateName.set('Unsaved specimen');
      expect(service.templateJson()['@id']).toBe(identifier);
      const draft = service.captureDraft();
      service.resetTemplate(kind, false);
      service.restoreDraft(draft);
      TestBed.tick();
      versions.refreshDocument();
      expect(versions.documentLookup()).toEqual({ status: 'unavailable' });
      expect(lookup).not.toHaveBeenCalled();
      expect(service.templateJson()['@id']).toBe(identifier);
    },
  );

  it('looks up the versions of the document itself', async () => {
    const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
    service.childSource.set(source);
    service.session.document.update((root) => ({
      ...root,
      identifier: 'https://repo.metadatacenter.org/templates/t1',
    }));
    TestBed.tick();
    versions.refreshDocument();
    expect(versions.documentLookup()).toEqual({ status: 'pending' });
    await settle();
    expect(versions.documentLookup()).toMatchObject({ status: 'found', candidate: null });
  });

  /*
   * The lifecycle of a lookup and of a save: what abandons one, what a late answer may still change,
   * and what the service asks the host. The host here answers when the test says so.
   */
  describe('the lifecycle of a lookup', () => {
    const base = () =>
      repository({ newestPublished: true, readable: true, lookupFails: false, verdict: { compatible: true } }).source;
    /** A host whose answers to `versions` wait, each with the signal and reference it was asked with. */
    function waiting(source: CedChildSource) {
      const calls: {
        reference: CedArtifactReference;
        signal: AbortSignal;
        reply: ReturnType<typeof deferred<CedArtifactVersion[] | null>>;
      }[] = [];
      const listing = source.versions!;
      const answer = (index: number) => listing(calls[index].reference, { signal: calls[index].signal });
      return {
        calls,
        answer,
        source: {
          ...source,
          versions: (reference: CedArtifactReference, { signal }: { signal: AbortSignal }) => {
            const reply = deferred<CedArtifactVersion[] | null>();
            calls.push({ reference, signal, reply });
            return reply.promise;
          },
        } satisfies CedChildSource,
      };
    }
    const release = async (host: ReturnType<typeof waiting>, index: number) => {
      host.calls[index].reply.resolve(await host.answer(index));
      await settle();
      await settle();
    };

    it.each(['child source', 'document'] as const)(
      'abandons a lookup in flight when the %s is replaced, and counts the reset',
      async (replaced) => {
        const host = waiting(base());
        const id = holding('linked', host.source);
        const generation = versions.generation();
        versions.refresh(id);
        if (replaced === 'child source') service.childSource.set(base());
        else service.resetTemplate('template', false);
        TestBed.tick();
        expect(host.calls[0].signal.aborted).toBe(true);
        expect(versions.generation()).toBe(generation + 1);
        await release(host, 0);
        expect(versions.lookup(id)).toEqual({ status: 'pending' });
      },
    );

    it('a second lookup for a child abandons the first, whose late answer changes nothing', async () => {
      const host = waiting(base());
      const id = holding('linked', host.source);
      versions.refresh(id);
      versions.refresh(id);
      expect(host.calls.map((call) => call.signal.aborted)).toEqual([true, false]);
      host.calls[1].reply.resolve(null);
      await settle();
      expect(versions.lookup(id)).toEqual({ status: 'unreadable' });
      await release(host, 0);
      expect(versions.lookup(id)).toEqual({ status: 'unreadable' });
    });

    it('asks for the versions of what a child links to or was copied from', () => {
      const host = waiting(base());
      versions.refresh(holding('linked', host.source));
      versions.refresh(holding('copied', host.source));
      expect(host.calls.map((call) => call.reference)).toEqual([
        { id: iri('v120'), type: 'field' },
        { id: iri('v110'), type: 'field' },
      ]);
      expect(host.calls.every((call) => call.signal instanceof AbortSignal)).toBe(true);
    });

    it('looks up nothing for a child that was never stored, or that the document does not hold', () => {
      const host = waiting(base());
      holding('linked', host.source);
      service.addField('text', 0);
      const local = service.selectedField()!;
      versions.refresh(local);
      versions.refresh(-1);
      expect(host.calls).toEqual([]);
      expect(versions.lookup(local)).toEqual({ status: 'pending' });
    });

    it('keeps the versions found on screen while it looks again, with the verdict pending', async () => {
      const host = waiting(base());
      const id = holding('linked', host.source);
      versions.refresh(id);
      await release(host, 0);
      expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'compatible' } });
      versions.refresh(id);
      expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'pending' } });
    });

    it('keeps a failed lookup failed after an edit, since it found nothing to carry', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: true, verdict: 'none' });
      const id = holding('linked', source);
      versions.refresh(id);
      await settle();
      service.updateFieldName(service.fields().find((field) => field.id !== id)!.id, 'Sibling edit');
      expect(versions.lookup(id)).toEqual({ status: 'failed' });
    });

    it('holds nothing found for a child once it is replaced by another version', async () => {
      const id = holding('linked', base());
      versions.refresh(id);
      await settle();
      await settle();
      await versions.replace([id]);
      expect(childVersion(service.session.document().children.find((child) => child.id === id)!)).toBe('1.3.0');
      expect(versions.lookup(id)).toEqual({ status: 'pending' });
    });

    it.each(['answers', 'fails'] as const)(
      'drops a version list that %s after the child source changed, before the reset runs',
      async (outcome) => {
        const host = waiting(base());
        const id = holding('linked', host.source);
        versions.refresh(id);
        const listing = await host.answer(0);
        service.childSource.set(base());
        if (outcome === 'answers') host.calls[0].reply.resolve(listing);
        else host.calls[0].reply.reject(new Error('offline'));
        await microtasks();
        expect(versions.lookup(id)).toEqual({ status: 'pending' });
      },
    );

    it('shows a pending verdict while the host weighs the candidate, and gives the host what it weighs', async () => {
      const reply = deferred<CedCompatibility>();
      const asked: Parameters<NonNullable<CedChildSource['compatibility']>>[] = [];
      const id = holding('linked', {
        ...base(),
        compatibility: (...args) => {
          asked.push(args);
          return reply.promise;
        },
      });
      versions.refresh(id);
      await settle();
      expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'pending' } });
      const [[current, candidate, options]] = asked;
      expect(current['@id']).toBe(iri('v120'));
      expect(candidate['@id']).toBe(iri('v130'));
      expect(options.type).toBe('field');
      expect(options.signal).toBeInstanceOf(AbortSignal);
      expect(JSON.stringify(options.document)).toContain(iri('v120'));
      expect(JSON.stringify(options.replacement)).toContain(iri('v130'));
      expect(JSON.stringify(options.replacement)).not.toContain(iri('v120'));
      reply.resolve({ compatible: true });
      await settle();
      expect(versions.lookup(id)).toMatchObject({ verdict: { status: 'compatible' } });
    });

    it.each(['answers', 'fails'] as const)(
      'drops a verdict that %s after the child source changed, before the reset runs',
      async (outcome) => {
        const reply = deferred<CedCompatibility>();
        const id = holding('linked', { ...base(), compatibility: () => reply.promise });
        versions.refresh(id);
        await settle();
        service.childSource.set(base());
        if (outcome === 'answers') reply.resolve({ compatible: true });
        else reply.reject(new Error('offline'));
        await microtasks();
        expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'pending' } });
      },
    );

    it('weighs no candidate that arrives after the document changed', async () => {
      const reply = deferred<CedJsonObject>();
      const compatibility = vi.fn(async () => ({ compatible: true }));
      const load = vi.fn(() => reply.promise);
      const id = holding('linked', { ...base(), load, compatibility });
      versions.refresh(id);
      await settle();
      expect(load).toHaveBeenCalledWith(expect.objectContaining({ id: iri('v130') }), {
        signal: expect.any(AbortSignal),
      });
      service.updateFieldName(service.fields().find((field) => field.id !== id)!.id, 'Edited while loading');
      reply.resolve(artifact('v130', '1.3.0', true));
      await settle();
      expect(compatibility).not.toHaveBeenCalled();
    });

    it.each<[string, (candidate: CedJsonObject) => unknown]>([
      ['something other than an artifact', () => 'artifact'],
      ['another artifact', (candidate) => ({ ...candidate, '@id': iri('v110') })],
      ['an unpublished artifact', (candidate) => ({ ...candidate, 'bibo:status': 'bibo:draft' })],
      ['another version', (candidate) => ({ ...candidate, 'pav:version': '1.2.0' })],
    ])('weighs no candidate when the host loads %s', async (_name, loaded) => {
      const source = base();
      const compatibility = vi.fn(async () => ({ compatible: true }));
      const id = holding('linked', {
        ...source,
        compatibility,
        load: async (result, options) => loaded(await source.load(result, options)) as CedJsonObject,
      });
      versions.refresh(id);
      await settle();
      expect(versions.lookup(id)).toMatchObject({ status: 'found', verdict: { status: 'failed' } });
      expect(compatibility).not.toHaveBeenCalled();
    });

    it('reports no capabilities without a child source, and opens nothing without a way to', () => {
      expect(versions.capabilities()).toEqual({ open: false, save: false });
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const open = vi.fn();
      const id = holding('linked', { ...source, open: undefined });
      expect(() => versions.open(id)).not.toThrow();
      service.childSource.set({ ...source, open });
      versions.open(-1);
      expect(open).not.toHaveBeenCalled();
    });

    it('replaces nothing unless every child asked for has a candidate to take', async () => {
      const id = holding('linked', base());
      service.addField('text', 1);
      const local = service.selectedField()!;
      versions.refresh(id);
      await settle();
      await settle();
      const before = service.session.document();
      await versions.replace([id, local]);
      expect(service.session.document()).toBe(before);
      await versions.replace([]);
      expect(service.session.document()).toBe(before);
      expect(versions.failures().size).toBe(0);
    });

    it('forgets what it found when the child source is replaced, or when there is none', async () => {
      const id = holding('linked', base());
      versions.refresh(id);
      await settle();
      await settle();
      expect(versions.lookup(id)).toMatchObject({ status: 'found' });
      service.childSource.set(base());
      TestBed.tick();
      expect(versions.lookup(id)).toEqual({ status: 'pending' });
      service.childSource.set(null);
      TestBed.tick();
      versions.refresh(id);
      expect(versions.lookup(id)).toEqual({ status: 'unavailable' });
      expect(() => versions.open(id)).not.toThrow();
    });

    it('looks again from nothing after a lookup that failed', async () => {
      const failing = repository({ newestPublished: true, readable: true, lookupFails: true, verdict: 'none' });
      const host = waiting(failing.source);
      const id = holding('linked', host.source);
      versions.refresh(id);
      host.calls[0].reply.reject(new Error('offline'));
      await settle();
      expect(versions.lookup(id)).toEqual({ status: 'failed' });
      versions.refresh(id);
      expect(versions.lookup(id)).toEqual({ status: 'pending' });
    });

    it('marks a child busy while its replacement loads, and reports a candidate the host loads wrongly', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const id = holding('linked', source);
      versions.refresh(id);
      await settle();
      const reply = deferred<CedJsonObject>();
      service.childSource.set({ ...source, load: () => reply.promise });
      // Applying the new source resets the lookups, so look again under it.
      TestBed.tick();
      versions.refresh(id);
      await settle();
      const replacing = versions.replace([id]);
      expect([...versions.busy()]).toEqual([id]);
      reply.resolve({ ...artifact('v130', '1.3.0', true), '@id': iri('v110') });
      await replacing;
      expect(versions.busy().size).toBe(0);
      expect(versions.failures().get(id)).toBe('The host returned something other than an artifact.');
    });

    it('replaces nothing for a child that is being saved', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const reply = deferred<CedJsonObject>();
      const id = holding('linked', { ...source, save: () => reply.promise });
      versions.refresh(id);
      await settle();
      const saving = versions.save(id, true);
      const before = service.session.document();
      await versions.replace([id]);
      expect(service.session.document()).toBe(before);
      reply.reject(new Error('refused'));
      await saving;
    });

    it('detaches a linked child into a copy', () => {
      const id = holding('linked', base());
      expect(versions.detach(id)).toBe(true);
      expect(versionState(service.session.document(), id)?.kind).not.toBe('linked');
    });

    it.each(['document', 'child source'] as const)(
      'replaces nothing when the %s changes while the candidate loads',
      async (changed) => {
        const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
        const reply = deferred<CedJsonObject>();
        const id = holding('linked', source);
        versions.refresh(id);
        await settle();
        service.childSource.set({ ...source, load: () => reply.promise });
        // The new source resets every lookup once it is applied, so look again under it.
        TestBed.tick();
        versions.refresh(id);
        await settle();
        const replacing = versions.replace([id]);
        if (changed === 'document')
          service.updateFieldName(service.fields().find((field) => field.id !== id)!.id, 'Sibling edit');
        else service.childSource.set({ ...source });
        const before = service.session.document();
        reply.resolve(artifact('v130', '1.3.0', true));
        await replacing;
        expect(service.session.document()).toBe(before);
      },
    );
  });

  describe('the lifecycle of a save', () => {
    /** A host whose saves wait until the test answers them. */
    function saving() {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const replies: ReturnType<typeof deferred<CedJsonObject>>[] = [];
      const save = vi.fn((child: CedJsonObject) => {
        const reply = deferred<CedJsonObject>();
        replies.push(reply);
        return reply.promise.then((stored) => ({ ...child, ...stored }));
      });
      service.childSource.set({ ...source, save });
      TestBed.tick();
      return { source, save, replies };
    }
    const stored = (n: number) => ({ '@id': `https://repo.metadatacenter.org/template-fields/stored-${n}` });

    it('marks a child busy while it is saved, refuses a second save meanwhile, and keeps other children busy', async () => {
      const { save, replies } = saving();
      const [first, second] = service.fields().map((field) => field.id);
      const saves = [versions.save(first, false), versions.save(first, false), versions.save(second, false)];
      expect(save).toHaveBeenCalledTimes(2);
      expect([...versions.busy()]).toEqual([first, second]);
      replies[0].resolve(stored(0));
      await saves[0];
      expect([...versions.busy()]).toEqual([second]);
      replies[1].resolve(stored(1));
      await Promise.all(saves);
      expect(versions.busy().size).toBe(0);
    });

    it('saves nothing without a host that stores, or for a child the document does not hold', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      service.childSource.set({ ...source, save: undefined });
      const before = service.session.document();
      await versions.save(service.fields()[0].id, false);
      service.childSource.set(source);
      const save = vi.spyOn(source, 'save');
      await versions.save(-1, false);
      expect(save).not.toHaveBeenCalled();
      expect(service.session.document()).toBe(before);
      expect(versions.failures().size).toBe(0);
      service.childSource.set(null);
      await expect(versions.save(service.fields()[0].id, false)).resolves.toBeUndefined();
    });

    it('clears a failure it showed when the child source is replaced', async () => {
      const { replies } = saving();
      const id = service.fields()[0].id;
      const failing = versions.save(id, false);
      replies[0].reject(new Error('refused'));
      await failing;
      expect(versions.failures().has(id)).toBe(true);
      service.childSource.set(
        repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' }).source,
      );
      TestBed.tick();
      expect(versions.failures().size).toBe(0);
    });

    it('leaves a newer save of a child busy when an abandoned one finishes', async () => {
      const first = saving();
      const id = service.fields()[0].id;
      const abandoned = versions.save(id, false);
      const second = saving();
      const current = versions.save(id, false);
      expect(second.save).toHaveBeenCalledTimes(1);
      first.replies[0].resolve(stored(0));
      await abandoned;
      expect(versions.busy().has(id)).toBe(true);
      second.replies[0].resolve(stored(1));
      await current;
      expect(versions.busy().has(id)).toBe(false);
    });

    it('keeps a lookup in flight cancellable after a save of the same child finishes', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const signals: AbortSignal[] = [];
      const id = holding('linked', {
        ...source,
        versions: (_reference, { signal }) => {
          signals.push(signal);
          return new Promise(() => undefined);
        },
        save: async (child) => ({ ...child, ...stored(3) }),
      });
      versions.refresh(id);
      await versions.save(id, false);
      versions.refresh(id);
      expect(signals[0].aborted).toBe(true);
    });

    it('clears an earlier failure when the child is saved again', async () => {
      const { replies } = saving();
      const id = service.fields()[0].id;
      const failing = versions.save(id, false);
      replies[0].reject(new Error('refused'));
      await failing;
      expect(versions.failures().get(id)).toContain('refused');
      const again = versions.save(id, false);
      expect(versions.failures().has(id)).toBe(false);
      replies[1].resolve(stored(1));
      await again;
    });

    it('refuses a stored answer that is text rather than an artifact', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      service.childSource.set({ ...source, save: async () => 'stored' as unknown as CedJsonObject });
      TestBed.tick();
      const id = service.fields()[0].id;
      await versions.save(id, false);
      expect(versions.failures().get(id)).toBe('The host returned something other than an artifact.');
    });

    it.each(['a sibling is edited', 'the child source changes'] as const)(
      'puts nothing in place when %s while the child is saved',
      async (change) => {
        const { source, replies } = saving();
        const [id, sibling] = service.fields().map((field) => field.id);
        const saved = versions.save(id, false);
        if (change === 'a sibling is edited') service.updateFieldName(sibling, 'Sibling edit');
        else service.childSource.set({ ...source });
        const before = service.session.document();
        replies[0].resolve(stored(0));
        await saved;
        expect(service.session.document()).toBe(before);
      },
    );

    it('records no failure that arrives after another document opened', async () => {
      const { replies } = saving();
      const id = service.fields()[0].id;
      const saved = versions.save(id, false);
      service.resetTemplate('template', false);
      replies[0].reject(new Error('refused'));
      await saved;
      expect(versions.failures().size).toBe(0);
    });

    it('abandons a save when the child source is replaced, and clears what it showed', async () => {
      const { replies } = saving();
      const id = service.fields()[0].id;
      const saved = versions.save(id, false);
      service.childSource.set(
        repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' }).source,
      );
      TestBed.tick();
      expect(versions.busy().size).toBe(0);
      const before = service.session.document();
      replies[0].resolve(stored(0));
      await saved;
      expect(service.session.document()).toBe(before);
      expect(versions.failures().size).toBe(0);
    });

    it('keeps a save of a linked child when its lookup is refreshed meanwhile', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const reply = deferred<CedJsonObject>();
      const id = holding('linked', {
        ...source,
        save: (child) => reply.promise.then((answer) => ({ ...child, ...answer })),
      });
      const saved = versions.save(id, true);
      versions.refresh(id);
      reply.resolve({ ...stored(7), 'bibo:status': 'bibo:published' });
      await saved;
      expect(childIdentifier(service.session.document().children.find((child) => child.id === id)!)).toBe(
        stored(7)['@id'],
      );
    });
  });

  describe('the lifecycle of a document lookup', () => {
    const stored = 'https://repo.metadatacenter.org/templates/t1';
    /** Open a stored template, under a host whose version lists wait until the test answers them. */
    function storedDocument(overrides: Partial<CedChildSource> = {}) {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const replies: ReturnType<typeof deferred<CedArtifactVersion[] | null>>[] = [];
      const signals: AbortSignal[] = [];
      const listing = vi.fn((_reference: CedArtifactReference, { signal }: { signal: AbortSignal }) => {
        const reply = deferred<CedArtifactVersion[] | null>();
        replies.push(reply);
        signals.push(signal);
        return reply.promise;
      });
      service.childSource.set({ ...source, versions: listing, ...overrides });
      service.session.document.update((root) => ({ ...root, identifier: stored, version: '1.0.0' }));
      TestBed.tick();
      return { source, listing, replies, signals };
    }
    const entries = (): CedArtifactVersion[] => [
      {
        id: stored,
        name: 'Study',
        version: '1.0.0',
        publicationStatus: 'bibo:published',
        owner: 'test1',
        folder: 'Shared',
      },
    ];

    it('asks for the versions of the stored template, and keeps them until it becomes another artifact', async () => {
      const { listing, replies } = storedDocument();
      const signature = versions.documentSignature();
      versions.refreshDocument();
      expect(listing).toHaveBeenCalledWith({ id: stored, type: 'template' }, { signal: expect.any(AbortSignal) });
      replies[0].resolve(entries());
      await settle();
      expect(versions.documentLookup()).toEqual({
        status: 'found',
        versions: entries(),
        candidate: null,
        verdict: { status: 'unchecked' },
      });
      service.templateName.set('Edited content');
      expect(versions.documentLookup()).toMatchObject({ status: 'found' });
      expect(versions.documentSignature()).toBe(signature);
      service.session.document.update((root) => ({ ...root, version: '2.0.0' }));
      expect(versions.documentSignature()).not.toBe(signature);
      expect(versions.documentLookup()).toEqual({ status: 'pending' });
    });

    it('keeps the versions found while it looks again, and lets the newest lookup decide', async () => {
      const { replies, signals } = storedDocument();
      versions.refreshDocument();
      replies[0].resolve(entries());
      await settle();
      versions.refreshDocument();
      expect(versions.documentLookup()).toMatchObject({ status: 'found' });
      versions.refreshDocument();
      expect(signals.map((signal) => signal.aborted)).toEqual([true, true, false]);
      replies[2].resolve(null);
      await settle();
      expect(versions.documentLookup()).toEqual({ status: 'unreadable' });
      replies[1].resolve(entries());
      await settle();
      expect(versions.documentLookup()).toEqual({ status: 'unreadable' });
    });

    it('reports a failed lookup, and a host that cannot list versions as unavailable', async () => {
      const { replies } = storedDocument();
      versions.refreshDocument();
      replies[0].reject(new Error('offline'));
      await settle();
      expect(versions.documentLookup()).toEqual({ status: 'failed' });
      versions.refreshDocument();
      expect(versions.documentLookup()).toEqual({ status: 'pending' });
      service.childSource.set(null);
      versions.refreshDocument();
      expect(versions.documentLookup()).toEqual({ status: 'unavailable' });
      storedDocument({ versions: undefined });
      versions.refreshDocument();
      expect(versions.documentLookup()).toEqual({ status: 'unavailable' });
    });

    it('forgets the versions found when the child source is replaced', async () => {
      const { replies } = storedDocument();
      versions.refreshDocument();
      replies[0].resolve(entries());
      await settle();
      expect(versions.documentLookup()).toMatchObject({ status: 'found' });
      storedDocument();
      expect(versions.documentLookup()).toEqual({ status: 'pending' });
    });

    it('asks for the stored field a field document is', () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      service.resetTemplate('template', false);
      holding('linked', source);
      service.fieldDocumentMode.set(true);
      const listing = vi.spyOn(source, 'versions');
      versions.refreshDocument();
      expect(listing).toHaveBeenCalledWith({ id: iri('v120'), type: 'field' }, expect.anything());
      expect(versions.documentSignature()).toContain('1.2.0');
    });

    it('refuses to save a child with validation errors and rejects an unpublished answer to publish', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const save = vi.fn(async (child: CedJsonObject) => ({
        ...child,
        '@id': 'https://repo.metadatacenter.org/template-fields/stored-draft',
        'bibo:status': 'bibo:draft',
      }));
      service.childSource.set({ ...source, save });
      TestBed.tick();

      const id = service.fields()[0].id;
      service.setSettingsError(id, 'regex', 'Bad regex');
      expect(versions.canSave(id)).toBe(false);
      await versions.save(id, false);
      expect(save).not.toHaveBeenCalled();

      service.setSettingsError(id, 'regex', null);
      expect(versions.canSave(id)).toBe(true);
      await versions.save(id, true);
      expect(save).toHaveBeenCalledTimes(1);
      expect(versions.failures().get(id)).toBe('The host returned something other than an artifact.');
    });

    it('passes matching minted @id in document and replacement during compatibility assessment', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const seen: { docId: unknown; repId: unknown }[] = [];
      const id = holding('linked', {
        ...source,
        compatibility: async (_current, _candidate, options) => {
          seen.push({ docId: options.document['@id'], repId: options.replacement['@id'] });
          return { compatible: true };
        },
      });
      versions.refresh(id);
      await settle();
      expect(seen).toHaveLength(1);
      expect(seen[0].docId).toBe(seen[0].repId);
    });

    it('resets lookups on preserveView reload and aborts in-flight lookups on destroy', async () => {
      const { source } = repository({ newestPublished: true, readable: true, lookupFails: false, verdict: 'none' });
      const signals: AbortSignal[] = [];
      const id = holding('linked', {
        ...source,
        versions: (_ref, { signal }) => {
          signals.push(signal);
          return new Promise(() => undefined);
        },
      });
      versions.refresh(id);
      expect(signals).toHaveLength(1);
      expect(signals[0].aborted).toBe(false);

      const snapshot = service.templateJson();
      service.loadTemplate(snapshot, true);
      TestBed.tick();
      expect(signals[0].aborted).toBe(true);

      versions.refresh(id);
      expect(signals).toHaveLength(2);
      TestBed.resetTestingModule();
      expect(signals[1].aborted).toBe(true);
    });
  });
});
