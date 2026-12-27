import 'react';

declare module 'react' {
  interface CSSProperties {
    /** The colour of an AI, used by what is inside. */
    '--c'?: string;
    '--desks'?: number;
    '--columns'?: number;
    '--rows'?: number;
  }
}

declare global {
  /** Written by Vite from package.json. */
  const __VERSION__: string;
}
