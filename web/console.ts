import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { MAX_TYPED, type TerminalMessage } from '../shared/protocol.ts';
import { cleaned, linesOf, onOutput, pasted } from './consoles.ts';
import { pressed } from './shortcuts.ts';

/** The sixteen usual colours of a console, on a dark and on a light ground. */
const DARK: ITheme = {
  black: '#3b4252',
  red: '#ff8f7e',
  green: '#8fd9a0',
  yellow: '#f0cd78',
  blue: '#86b8ff',
  magenta: '#cfa5ff',
  cyan: '#7fd7dd',
  white: '#dfe3ea',
  brightBlack: '#8a92a3',
  brightRed: '#ffb0a3',
  brightGreen: '#b2ecbf',
  brightYellow: '#ffe19c',
  brightBlue: '#afd0ff',
  brightMagenta: '#e2c7ff',
  brightCyan: '#a9ebef',
  brightWhite: '#ffffff',
};
const LIGHT: ITheme = {
  black: '#1f1d18',
  red: '#ae2d16',
  green: '#2b6b33',
  yellow: '#7d5700',
  blue: '#1c5a99',
  magenta: '#6a35b8',
  cyan: '#0f6670',
  white: '#6b675c',
  brightBlack: '#5e5a50',
  brightRed: '#c23a20',
  brightGreen: '#357f3f',
  brightYellow: '#8f6500',
  brightBlue: '#2a6cb0',
  brightMagenta: '#7c46cc',
  brightCyan: '#167884',
  brightWhite: '#3f3c33',
};

/** Follows the theme of the page. */
function themeNow(): ITheme {
  const style = getComputedStyle(document.documentElement);
  const colour = (name: string): string => style.getPropertyValue(name).trim();
  return {
    ...(style.colorScheme === 'light' ? LIGHT : DARK),
    background: colour('--stage'),
    foreground: colour('--ink'),
    cursor: colour('--ink'),
    cursorAccent: colour('--stage'),
    selectionBackground: `${colour('--chosen')}99`,
    selectionInactiveBackground: `${colour('--chosen')}66`,
    scrollbarSliderBackground: `${colour('--edge')}80`,
    scrollbarSliderHoverBackground: colour('--edge'),
    scrollbarSliderActiveBackground: colour('--edge'),
    overviewRulerBorder: '#0000',
  };
}

const sizeNow = (): number =>
  Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.8125);

/**
 * xterm writes its rules in `style` elements, which this page refuses, whoever makes them. The
 * same rules go in sheets made here. Gives back what removes them.
 */
function withSheets(work: () => void): () => void {
  const sheets: CSSStyleSheet[] = [];
  document.createElement = ((name: string, options?: ElementCreationOptions) => {
    const isStyle = name === 'style';
    // Even an empty one is refused, with a word in the console: another holds its place.
    const element = Document.prototype.createElement.call(
      document,
      isStyle ? 'template' : name,
      options,
    );
    if (isStyle) {
      const sheet = new CSSStyleSheet();
      sheets.push(sheet);
      Object.defineProperty(element, 'textContent', {
        set: (rules: string) => sheet.replaceSync(rules),
      });
    }
    return element;
  }) as typeof document.createElement;
  try {
    work();
  } finally {
    // The one of the browser is found again behind it.
    delete (document as { createElement?: unknown }).createElement;
  }
  document.adoptedStyleSheets.push(...sheets);
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (one) => !sheets.includes(one),
    );
  };
}

export interface ConsoleOptions {
  place: HTMLElement;
  terminalId: string;
  label: string;
  isCalm: boolean;
  send: (message: TerminalMessage) => boolean;
  /** Several lines would run at once: the person decides. */
  onLines: (count: number, paste: () => void) => void;
}
export interface Console {
  focus: () => void;
  /** The theme or the size of the words changed. */
  restyle: () => void;
  /** What is selected, or else the last lines. */
  read: () => string;
  dispose: () => void;
}

/** Shows one console of the computer in the page. */
export function showConsole(options: ConsoleOptions): Console {
  const { place, terminalId, label, isCalm, send, onLines } = options;
  const openLink = (_: MouseEvent, address: string): void => {
    if (/^https?:/i.test(address)) window.open(address, '_blank', 'noopener,noreferrer');
  };
  const term = new Terminal({
    fontFamily: "'Cascadia Mono', Consolas, ui-monospace, monospace",
    fontSize: sizeNow(),
    lineHeight: 1.2,
    cursorBlink: !isCalm,
    scrollback: 5000,
    // The bar to scroll is as thin as elsewhere.
    overviewRuler: { width: 9 },
    theme: themeNow(),
    // Whatever a program chooses, it stays easy to read.
    minimumContrastRatio: 4.5,
    linkHandler: {
      activate: openLink,
      // The words of such a link may say something else than its address.
      hover: (_, address) => (place.title = address),
      leave: () => place.removeAttribute('title'),
    },
    ...(navigator.userAgent.includes('Windows')
      ? { windowsPty: { backend: 'conpty', buildNumber: 26_100 }, reflowCursorLine: true }
      : {}),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon(openLink));
  const dropSheets = withSheets(() => term.open(place));
  term.textarea?.setAttribute('aria-label', label);

  /** What was written before is drawn again: the old questions in it must not be answered. */
  let isAgain = true;
  const type = (text: string): void => {
    for (let start = 0; start < text.length; start += MAX_TYPED) {
      send({ type: 'terminal-write', terminalId, text: text.slice(start, start + MAX_TYPED) });
    }
  };
  term.onData((text) => {
    if (!isAgain) type(text);
  });
  term.onBinary(type);

  term.attachCustomKeyEventHandler((event) => {
    // With Ctrl alone, a key belongs to the console: programs use them all.
    if (event.altKey && pressed(event)) return false;
    if (event.type !== 'keydown' || !(event.ctrlKey || event.metaKey) || event.altKey) return true;
    const key = event.key.toLowerCase();
    // The browser pastes, and copies what is selected. Otherwise Ctrl + C stops the program.
    if (key === 'v') return false;
    if (key !== 'c' || !(term.hasSelection() || event.shiftKey)) return true;
    void navigator.clipboard.writeText(term.getSelection());
    term.clearSelection();
    event.preventDefault();
    return false;
  });
  const onPaste = (event: ClipboardEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    const { text, count } = pasted(event.clipboardData?.getData('text/plain') ?? '');
    const paste = (): void => {
      term.paste(text);
      term.focus();
    };
    // Some consoles take a pasted text as a whole, and wait for Enter.
    if (count === 1 || term.modes.bracketedPasteMode) paste();
    else onLines(count, paste);
  };
  place.addEventListener('paste', onPaste, true);

  const measure = (): void => {
    // Hidden, it has no size.
    if (place.clientWidth > 0 && place.clientHeight > 0) fit.fit();
  };
  measure();
  term.onResize(({ cols: columns, rows }) =>
    send({ type: 'terminal-size', terminalId, columns, rows }),
  );
  const watch = new ResizeObserver(measure);
  watch.observe(place);

  const stopReading = onOutput(terminalId, ({ text, isWhole }) => {
    if (isWhole) {
      isAgain = true;
      term.reset();
    }
    term.write(text, () => {
      isAgain = false;
      send({ type: 'terminal-read', terminalId });
    });
  });
  send({ type: 'terminal-size', terminalId, columns: term.cols, rows: term.rows });
  send({ type: 'terminal-see', terminalId });

  return {
    focus: () => term.focus(),
    restyle: () => {
      term.options.theme = themeNow();
      term.options.fontSize = sizeNow();
      measure();
    },
    read: () => cleaned(term.getSelection() || linesOf(term.buffer.active)),
    dispose: () => {
      stopReading();
      watch.disconnect();
      place.removeEventListener('paste', onPaste, true);
      term.dispose();
      dropSheets();
    },
  };
}
