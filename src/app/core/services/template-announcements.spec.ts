import { TestBed } from '@angular/core/testing';
import type { CedHostFinding } from '../../ced-public-api';
import { TemplateService } from './template.service';

describe('validation announcement ownership', () => {
  afterEach(() => vi.useRealTimers());
  for (const pending of [true, false]) {
    it(`updates and clears only its count with a ${pending ? 'queued' : 'displayed'} action`, () => {
      vi.useFakeTimers();
      const service = TestBed.inject(TemplateService);
      service.announce('Default set.');
      service.announceAfter('Validation issues (2)');
      if (!pending) vi.advanceTimersByTime(100);
      service.updateAnnouncementAfter('Validation issues (1)');
      vi.advanceTimersByTime(100);
      expect(service.announcement()).toBe('Default set. Validation issues (1)');
      service.updateAnnouncementAfter(null);
      vi.advanceTimersByTime(100);
      expect(service.announcement()).toBe('Default set.');
    });
    it(`does not erase a newer ${pending ? 'queued' : 'displayed'} action`, () => {
      vi.useFakeTimers();
      const service = TestBed.inject(TemplateService);
      service.announceAfter('Validation issues (1)');
      vi.advanceTimersByTime(100);
      service.announce('Field moved.');
      if (!pending) vi.advanceTimersByTime(100);
      service.updateAnnouncementAfter(null);
      vi.advanceTimersByTime(100);
      expect(service.announcement()).toBe('Field moved.');
    });
    it(`clears a standalone ${pending ? 'queued' : 'displayed'} validation count`, () => {
      vi.useFakeTimers();
      const service = TestBed.inject(TemplateService);
      service.announceAfter('Validation issues (1)');
      if (!pending) vi.advanceTimersByTime(100);
      service.updateAnnouncementAfter(null);
      vi.advanceTimersByTime(100);
      expect(service.announcement()).toBe('');
    });
  }
});

describe('what the live region says', () => {
  let service: TemplateService;
  beforeEach(() => {
    vi.useFakeTimers();
    service = TestBed.inject(TemplateService);
  });
  afterEach(() => vi.useRealTimers());

  it('starts silent, and empties itself before a message so that a repeated one is read again', () => {
    expect(service.announcement()).toBe('');
    service.announce('Field moved.');
    vi.advanceTimersByTime(100);
    expect(service.announcement()).toBe('Field moved.');
    service.announce('Field moved.');
    expect(service.announcement()).toBe('');
    vi.advanceTimersByTime(100);
    expect(service.announcement()).toBe('Field moved.');
  });

  it('says only the latest of two messages that arrive close together', () => {
    service.announce('Field added.');
    vi.advanceTimersByTime(50);
    service.announce('Field moved.');
    vi.advanceTimersByTime(50);
    expect(service.announcement()).toBe('');
    vi.advanceTimersByTime(50);
    expect(service.announcement()).toBe('Field moved.');
  });

  it('says a supplemental message on its own, or after the message still queued', () => {
    service.announceAfter('Validation issues (1)');
    vi.advanceTimersByTime(100);
    expect(service.announcement()).toBe('Validation issues (1)');
    service.announce('Default set.');
    service.announceAfter('Validation issues (2)');
    vi.advanceTimersByTime(100);
    expect(service.announcement()).toBe('Default set. Validation issues (2)');
  });

  it('changes a displayed count at once, and leaves a queued message alone when the count is the same', () => {
    service.announce('Default set.');
    service.announceAfter('Validation issues (2)');
    vi.advanceTimersByTime(60);
    service.updateAnnouncementAfter('Validation issues (2)');
    vi.advanceTimersByTime(40);
    expect(service.announcement()).toBe('Default set. Validation issues (2)');
    service.updateAnnouncementAfter('Validation issues (1)');
    expect(service.announcement()).toBe('Default set. Validation issues (1)');
  });

  it('owns no supplemental message once it has cleared it', () => {
    service.announce('Default set.');
    service.announceAfter('Validation issues (2)');
    vi.advanceTimersByTime(100);
    service.updateAnnouncementAfter(null);
    expect(service.announcement()).toBe('Default set.');
    service.updateAnnouncementAfter('Validation issues (1)');
    vi.advanceTimersByTime(100);
    expect(service.announcement()).toBe('Default set.');
  });

  it('says nothing after the designer is destroyed', () => {
    service.announce('Field moved.');
    TestBed.resetTestingModule();
    vi.advanceTimersByTime(100);
    expect(service.announcement()).toBe('');
  });

  describe('host findings', () => {
    const error = { location: '/properties/Title', message: 'Refused.', severity: 'error' } as const;
    const warning = { location: '/properties/Title', message: 'Doubtful.', severity: 'warning' } as const;
    const said = (findings: CedHostFinding[]) => {
      service.setHostFindings(findings);
      vi.advanceTimersByTime(100);
      return service.announcement();
    };

    it.each<[CedHostFinding[], string]>([
      [[error, error, warning], 'The host reported 2 errors and 1 warning.'],
      [[error, warning, warning], 'The host reported 1 error and 2 warnings.'],
      [[error], 'The host reported 1 error.'],
      [[warning, warning], 'The host reported 2 warnings.'],
    ])('counts the errors and warnings it reports', (findings, text) => {
      expect(said(findings)).toBe(text);
      expect(said([])).toBe("The host's reported issues are cleared.");
    });

    it('says nothing new for a set it already reported, or for none at all', () => {
      expect(said([])).toBe('');
      expect(said([warning])).toBe('The host reported 1 warning.');
      service.setHostFindings([warning]);
      expect(service.announcement()).toBe('The host reported 1 warning.');
    });

    it.each<[string, unknown]>([
      ['a list', error],
      ['an entry', [null]],
      ['a location', [{ message: 'Refused.', severity: 'error' }]],
      ['a message', [{ location: '/properties/Title', severity: 'error' }]],
      ['an error or warning severity', [{ ...error, severity: 'info' }]],
    ])('refuses findings without %s', (_missing, findings) => {
      expect(() => service.setHostFindings(findings as CedHostFinding[])).toThrow(
        new TypeError('Validation findings require a location, message and error/warning severity'),
      );
    });
  });
});
