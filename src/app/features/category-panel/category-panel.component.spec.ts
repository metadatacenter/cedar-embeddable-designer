import { vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { CedCategorySource, CedCategoryState } from '../../ced-public-api';
import { buildContainer, templateToJson } from '../../core/model/cedar-template';
import { TemplateService } from '../../core/services/template.service';
import { CedLanguageService } from '../../i18n/ced-language.service';
import { ContainerSettingsComponent } from '../container-settings/container-settings.component';
import { ElementCardComponent } from '../element-card/element-card.component';
import { FieldSettingsComponent } from '../field-settings/field-settings.component';
import { CategoryPanelComponent } from './category-panel.component';

const TEMPLATE = 'https://repo.metadatacenter.org/templates/11111111-1111-4111-8111-111111111111';
const OTHER = 'https://repo.metadatacenter.org/templates/22222222-2222-4222-8222-222222222222';
const HEART = { id: 'c:heart', label: 'Studies / Heart' };
const LUNG = { id: 'c:lung', label: 'Studies / Lung' };

/** A host that keeps one artifact's categories, and offers what the artifact does not have. */
function host(overrides: Partial<CedCategorySource> = {}, editable = true) {
  const all = [HEART, LUNG];
  const has = new Set([HEART.id]);
  const asked: string[][] = [];
  const state = (): CedCategoryState => ({
    attached: all.filter(({ id }) => has.has(id)).map((category) => ({ ...category, removable: editable })),
    available: editable ? all.filter(({ id }) => !has.has(id)) : [],
    editable,
  });
  const source: CedCategorySource = {
    load: async (artifact) => (asked.push(['load', artifact]), state()),
    add: async (artifact, category) => (asked.push(['add', artifact, category]), has.add(category), state()),
    remove: async (artifact, category) => (asked.push(['remove', artifact, category]), has.delete(category), state()),
    ...overrides,
  };
  return { source, asked };
}

const settle = async (fixture: ComponentFixture<unknown>) => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
};

describe('the Categories tab', () => {
  let service: TemplateService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(TemplateService);
  });

  const document = () => templateToJson(buildContainer(service.session.document())) as object;

  function stored(id = TEMPLATE) {
    service.loadTemplate({ ...document(), '@id': id });
  }

  async function panel(source: CedCategorySource | null, active = true) {
    service.categorySource.set(source);
    const fixture = TestBed.createComponent(CategoryPanelComponent);
    fixture.componentRef.setInput('active', active);
    fixture.detectChanges();
    await settle(fixture);
    const element = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      element,
      text: (selector: string) => [...element.querySelectorAll(selector)].map((node) => node.textContent!.trim()),
      search: () => element.querySelector<HTMLInputElement>('[role="combobox"]')!,
      type(value: string) {
        const input = element.querySelector<HTMLInputElement>('[role="combobox"]')!;
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      },
      press(key: string) {
        element.querySelector('[role="combobox"]')!.dispatchEvent(new KeyboardEvent('keydown', { key }));
        fixture.detectChanges();
      },
    };
  }

  it('lists what the artifact has and offers the rest', async () => {
    stored();
    const { source, asked } = host();
    const { text, type } = await panel(source);
    expect(text('li span')).toEqual([HEART.label]);
    expect(asked).toEqual([['load', TEMPLATE]]);
    type('stud');
    expect(text('[role="option"]')).toEqual([LUNG.label]);
    type('zzz');
    expect(text('.no-matches')).toEqual(['No matches found.']);
  });

  it('adds with the keyboard and removes with the row button, saying each without editing the document', async () => {
    stored();
    const { source, asked } = host();
    const { fixture, element, text, type, press, search } = await panel(source);
    const before = JSON.stringify(document());
    type('lung');
    press('ArrowDown');
    press('Enter');
    await settle(fixture);
    expect(text('li span')).toEqual([HEART.label, LUNG.label]);
    await vi.waitFor(() => expect(service.announcement()).toBe('Category “Studies / Lung” added.'));
    element.querySelector<HTMLButtonElement>('[aria-label="Remove category Studies / Heart"]')!.click();
    await settle(fixture);
    expect(text('li span')).toEqual([LUNG.label]);
    expect(search().value).toBe('');
    expect(asked.slice(1)).toEqual([
      ['add', TEMPLATE, LUNG.id],
      ['remove', TEMPLATE, HEART.id],
    ]);
    expect(JSON.stringify(document())).toBe(before);
  });

  it('closes the list on Escape and keeps the search text', async () => {
    stored();
    const { type, press, text, search } = await panel(host().source);
    type('lung');
    press('Escape');
    expect(text('[role="option"]')).toEqual([]);
    expect(search().value).toBe('lung');
  });

  it('asks for a save where the host has no stored artifact, and reads once there is one', async () => {
    let saved = false;
    const { source } = host();
    const load = source.load.bind(source);
    source.load = async (id, options) => (saved ? load(id, options) : null);
    stored();
    const { fixture, text, element } = await panel(source);
    expect(text('.note')).toEqual(['Save before adding categories.']);
    expect(element.querySelector('[role="combobox"]')).toBeNull();
    saved = true;
    stored();
    fixture.detectChanges();
    await settle(fixture);
    expect(text('li span')).toEqual([HEART.label]);
  });

  it('shows categories without controls to someone who may not change them', async () => {
    stored();
    const { element, text } = await panel(host({}, false).source);
    expect(text('li span')).toEqual([HEART.label]);
    expect(element.querySelectorAll('button, input')).toHaveLength(0);
  });

  it('says so when the author may add no category', async () => {
    stored();
    const { text } = await panel(host({ load: async () => ({ attached: [], available: [], editable: true }) }).source);
    expect(text('.note')).toEqual(['No categories', 'You do not have access to add any category.']);
  });

  it('keeps the categories a failed change leaves in doubt until Retry reads them again', async () => {
    stored();
    const { source, asked } = host({ add: () => Promise.reject(new Error('Refused by the server')) });
    const { fixture, element, text, type, press } = await panel(source);
    type('lung');
    press('Enter');
    await settle(fixture);
    expect(text('[role="alert"]')).toEqual(['Refused by the server']);
    expect(text('li span')).toEqual([HEART.label]);
    expect([...element.querySelectorAll<HTMLButtonElement>('li button')].every((button) => button.disabled)).toBe(true);
    element.querySelector<HTMLButtonElement>('.retry')!.click();
    await settle(fixture);
    expect(text('[role="alert"]')).toEqual([]);
    expect(asked.map(([what]) => what)).toEqual(['load', 'load']);
  });

  it('ignores a late answer about the document that was open before', async () => {
    stored();
    let answer!: (state: CedCategoryState) => void;
    const source = host({
      load: (id) =>
        id === TEMPLATE
          ? new Promise((resolve) => (answer = resolve))
          : Promise.resolve({ attached: [], available: [LUNG], editable: true }),
    }).source;
    const { fixture, text } = await panel(source);
    stored(OTHER);
    fixture.detectChanges();
    await settle(fixture);
    answer({ attached: [{ ...HEART, removable: true }], available: [], editable: true });
    await settle(fixture);
    expect(text('li span')).toEqual([]);
    expect(text('.note')).toEqual(['No categories', '']);
  });

  it('asks the host nothing until the tab opens', async () => {
    stored();
    const { source, asked } = host();
    const { fixture } = await panel(source, false);
    expect(asked).toEqual([]);
    fixture.componentRef.setInput('active', true);
    fixture.detectChanges();
    await settle(fixture);
    expect(asked).toHaveLength(1);
  });

  it('speaks the designer language', async () => {
    stored();
    TestBed.inject(CedLanguageService).setLanguage('hu');
    const { element } = await panel(host().source);
    expect(element.querySelector('label')?.textContent?.trim()).toBe('Kategória hozzáadása');
  });

  it('belongs to the document, only where the host supplies categories', () => {
    const container = TestBed.createComponent(ContainerSettingsComponent);
    container.componentRef.setInput('container', service.session.document());
    expect(container.componentInstance.tabs()).not.toContain('Categories');
    service.categorySource.set(host().source);
    expect(container.componentInstance.tabs().slice(-2)).toEqual(['Version', 'Categories']);

    const field = TestBed.createComponent(FieldSettingsComponent);
    field.componentRef.setInput('field', service.fields()[0]);
    expect(field.componentInstance.tabs).not.toContain('Categories');

    const node = service.session.document().children.find((child) => child.id === service.addElement());
    const element = TestBed.createComponent(ElementCardComponent);
    element.componentRef.setInput('node', node ?? service.session.document().children.at(-1));
    expect(element.componentInstance.tabs).not.toContain('Categories');
  });
  it('announces when attaching a subcategory replaces an attached ancestor', async () => {
    stored();
    const STUDIES = { id: 'c:studies', label: 'Studies' };
    let current = [{ ...STUDIES, removable: true }];
    const source: CedCategorySource = {
      load: async () => ({ attached: current, available: [HEART], editable: true }),
      add: async () => {
        current = [{ ...HEART, removable: true }];
        return { attached: current, available: [], editable: true };
      },
      remove: async () => ({ attached: [], available: [STUDIES, HEART], editable: true }),
    };
    const { fixture, text, type, press } = await panel(source);
    expect(text('li span')).toEqual(['Studies']);
    type('heart');
    press('ArrowDown');
    press('Enter');
    await settle(fixture);
    expect(text('li span')).toEqual([HEART.label]);
    await vi.waitFor(() => expect(service.announcement()).toBe('Replaced “Studies” with “Studies / Heart”.'));
  });
});
