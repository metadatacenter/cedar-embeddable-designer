import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ElementNode } from '../../core/model/container-draft';
import { TemplateService } from '../../core/services/template.service';
import { ElementCardComponent } from './element-card.component';

describe("an element's Key box", () => {
  let service: TemplateService;
  let fixture: ComponentFixture<ElementCardComponent>;
  let elementId: number;

  const node = (): ElementNode => {
    const child = service.session.document().children.find((candidate) => candidate.id === elementId);
    if (child?.kind !== 'element') throw new Error('The element is missing.');
    return child;
  };
  // The parent hands the card the node the document holds after each edit.
  const refresh = async (): Promise<void> => {
    fixture.componentRef.setInput('node', node());
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    localStorage.clear();
    service = TestBed.inject(TemplateService);
    service.templateName.set('Study');
    elementId = service.addElement();
    service.updateElementPlacement(elementId, { deploymentName: 'title' }, 'key', 'Configuration');
    fixture = TestBed.createComponent(ElementCardComponent);
    fixture.componentRef.setInput('node', node());
    fixture.detectChanges();
    fixture.componentInstance.toggleExpanded();
    await refresh();
  });

  it('shows the stored key once the author leaves a key typed with padding the key does not keep', async () => {
    const key = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[name="deploymentName"]')!;
    const type = async (value: string) => {
      key.value = value;
      key.dispatchEvent(new Event('input'));
      await refresh();
    };

    // A space typed inside a key is not removed while the author is still typing it.
    await type('ti');
    await type('ti ');
    expect(key.value).toBe('ti ');
    await type('ti tle');
    expect(key.value).toBe('ti tle');
    expect(node().placement.deploymentName).toBe('ti tle');

    await type('title');
    await type('title ');
    expect(node().placement.deploymentName).toBe('title');
    key.dispatchEvent(new Event('blur'));
    await refresh();
    expect(key.value).toBe('title');
  });

  it('marks placement and identifier settings and shows inline alerts in Element metadata', async () => {
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-setting="placement"]')).not.toBeNull();
    expect(root.querySelector('input[data-setting="identifier"]')).not.toBeNull();
    fixture.componentInstance.activeTab = 'Element metadata';
    service.setSettingsError(elementId, 'identifier', 'Invalid identifier', 'Element metadata');
    await refresh();
    expect(root.querySelector('[role="alert"]')?.textContent?.trim()).toBe('Invalid identifier');
  });
});
