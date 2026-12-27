import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALONE_MS, findWindowBrowser, quitWhenAlone, START_MS } from '../server/window.ts';

describe('The browser of the window', () => {
  const env = { 'ProgramFiles(x86)': 'C:\\x86', ProgramFiles: 'C:\\pf' };
  const edge = 'C:\\x86\\Microsoft\\Edge\\Application\\msedge.exe';
  const chrome = 'C:\\pf\\Google\\Chrome\\Application\\chrome.exe';

  it('is Edge, or else Chrome, or nothing', () => {
    expect(findWindowBrowser('win32', env, () => true)).toBe(edge);
    expect(findWindowBrowser('win32', env, (file) => file === chrome)).toBe(chrome);
    expect(findWindowBrowser('win32', env, () => false)).toBeNull();
    expect(
      findWindowBrowser('linux', { PATH: '/bin:/usr/bin' }, (f) => f.endsWith('chromium')),
    ).toBe('/bin/chromium');
  });
});

describe('Closing the window', () => {
  let pages: number;
  let isBusy: boolean;
  const quit = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    quit.mockClear();
    [pages, isBusy] = [1, false];
    quitWhenAlone({ hasPages: () => pages > 0, isBusy: () => isBusy }, quit);
    vi.advanceTimersByTime(5000);
  });
  afterEach(() => vi.useRealTimers());

  it('stops everything, once', () => {
    pages = 0;
    vi.advanceTimersByTime(ALONE_MS * 5);
    expect(quit).toHaveBeenCalledOnce();
  });

  it('changes nothing when the page is only reloaded', () => {
    for (let count = 0; count < 5; count += 1) {
      pages = 0;
      vi.advanceTimersByTime(ALONE_MS - 2000);
      pages = 1;
      vi.advanceTimersByTime(2000);
    }
    expect(quit).not.toHaveBeenCalled();
  });

  it('lets the agents finish first', () => {
    [pages, isBusy] = [0, true];
    vi.advanceTimersByTime(3_600_000);
    expect(quit).not.toHaveBeenCalled();
    isBusy = false;
    vi.advanceTimersByTime(ALONE_MS);
    expect(quit).toHaveBeenCalledOnce();
  });
});

it('The first window has time to open, but the program never stays for nothing', () => {
  vi.useFakeTimers();
  const quit = vi.fn();
  quitWhenAlone({ hasPages: () => false, isBusy: () => false }, quit);
  vi.advanceTimersByTime(START_MS - 2000);
  expect(quit).not.toHaveBeenCalled();
  vi.advanceTimersByTime(5000);
  expect(quit).toHaveBeenCalledOnce();
  vi.useRealTimers();
});
