import { TestBed } from '@angular/core/testing';
import type { CedConstraintCategory, CedValueConstraintSource } from '../../ced-public-api';
import { ConstraintFilterComponent } from './constraint-filter.component';

describe('Published constraint filters', () => {
  const render = (categoryTree: CedValueConstraintSource['categoryTree']) => {
    const fixture = TestBed.createComponent(ConstraintFilterComponent);
    fixture.componentRef.setInput('kind', 'category');
    fixture.componentRef.setInput('source', { categoryTree });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const panel = element.querySelector('section')!;
    const toggle = (newState: 'open' | 'closed') =>
      panel.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState }));
    return { fixture, component: fixture.componentInstance, toggle };
  };

  it('loads the tree only on opening, forgets aborted replies, and retries failed reads', async () => {
    let first!: AbortSignal;
    let late!: (value: CedConstraintCategory[]) => void;
    const tree = vi
      .fn<NonNullable<CedValueConstraintSource['categoryTree']>>()
      .mockImplementationOnce(({ signal }) => {
        first = signal;
        return new Promise((resolve) => {
          late = resolve;
        });
      })
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue([{ id: 'lab', name: 'Laboratory' }]);
    const { component, toggle } = render(tree);
    expect(tree).not.toHaveBeenCalled();
    toggle('open');
    toggle('closed');
    expect(first.aborted).toBe(true);
    toggle('open');
    await Promise.resolve();
    expect(component.problem()).toBe(true);
    toggle('closed');
    toggle('open');
    await Promise.resolve();
    late([{ id: 'old', name: 'Discarded' }]);
    await Promise.resolve();
    expect(component.problem()).toBe(false);
    expect(component.choices().map((row) => row.id)).toEqual(['lab']);
    toggle('closed');
    toggle('open');
    expect(tree).toHaveBeenCalledTimes(3);
  });

  it('shows ancestors of search results and keeps chosen descendants visible after search', async () => {
    const { component, toggle } = render(async () => [
      { id: 'study', name: 'Study' },
      {
        id: 'lab',
        name: 'Laboratory',
        children: [
          { id: 'sample', name: 'Échantillon' },
          { id: 'tissue', name: 'Tissue' },
        ],
      },
    ]);
    toggle('open');
    await Promise.resolve();
    const shown = () => component.choices().map((row) => row.id);
    expect(shown()).toEqual(['lab', 'study']);
    component.find(' ECHANT ');
    expect(shown()).toEqual(['lab', 'sample']);
    component.expand('lab');
    expect(shown()).toEqual(['lab']);
    component.expand('lab');
    component.choose('sample');
    component.find('');
    expect(shown()).toEqual(['lab', 'sample', 'tissue', 'study']);
  });

  it('uses the shortest distinct ancestor path across the entire tree, including collapsed siblings', async () => {
    const { component, toggle } = render(async () => [
      ...['Research', 'Clinical'].map((name) => ({
        id: name,
        name,
        children: [{ id: name + '-study', name: 'Study', children: [{ id: name + '-events', name: 'Events' }] }],
      })),
      { id: 'other', name: 'Other', children: [{ id: 'other-events', name: 'Events' }] },
    ]);
    toggle('open');
    await Promise.resolve();
    component.applied.set(['Research-events', 'other-events']);
    expect(component.title()).toBe('Category: Events (Research / Study) or Events (Other)');
    component.find('Events');
    expect(component.choices().find((row) => row.id === 'Clinical-events')?.label).toBe('Events (Clinical / Study)');
    expect(component.choices().find((row) => row.id === 'other')?.label).toBe('Other');
  });

  it('cancels a pending tree read when its picker closes', () => {
    let active!: AbortSignal;
    const { fixture, toggle } = render(({ signal }) => {
      active = signal;
      return new Promise(() => {});
    });
    toggle('open');
    fixture.destroy();
    expect(active.aborted).toBe(true);
  });
});
