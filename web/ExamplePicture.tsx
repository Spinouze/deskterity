import type { ReactNode } from 'react';
import type { Example } from './i18n.ts';

const PAPER = '#fbf6ea';
const INK = '#2b2d3a';
const CRUST = '#d99a4e';
const CRUMB = '#f3cf92';

/** A round loaf, with its cuts. */
const Loaf = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <path d="M0 14C0 4 10 0 20 0s20 4 20 14c0 4-4 5-20 5S0 18 0 14z" fill={CRUST} />
    <path d="M11 5l4 7M19 4l4 8M27 5l4 7" stroke={CRUMB} strokeWidth="3" strokeLinecap="round" />
  </g>
);

const Lines = ({ x, y, widths }: { x: number; y: number; widths: number[] }) => (
  <g fill="#b9b2a3">
    {widths.map((width, index) => (
      <rect key={index} x={x} y={y + index * 8} width={width} height="3.5" rx="1.7" />
    ))}
  </g>
);

/** What comes out of each usual work, drawn like the rest of the workshop. */
const PICTURE: Record<Example, ReactNode> = {
  site: (
    <>
      <rect x="32" y="12" width="96" height="66" rx="5" fill={PAPER} />
      <path d="M32 17a5 5 0 0 1 5-5h86a5 5 0 0 1 5 5v5H32z" fill={INK} />
      <g fill={PAPER}>
        <circle cx="39" cy="17" r="1.8" />
        <circle cx="45" cy="17" r="1.8" />
        <circle cx="51" cy="17" r="1.8" />
      </g>
      <rect x="76" y="28" width="46" height="34" rx="3" fill="#9cc7c4" />
      <Loaf x={79} y={38} />
      <rect x="39" y="30" width="30" height="6" rx="2" fill={INK} />
      <Lines x={39} y={41} widths={[30, 24]} />
      <rect x="39" y="58" width="22" height="9" rx="3" fill="#e0604c" />
    </>
  ),
  image: (
    <>
      <rect x="51" y="6" width="58" height="74" rx="2" fill={INK} />
      <rect x="55" y="10" width="50" height="66" fill="#28365f" />
      <circle cx="91" cy="25" r="8" fill="#f6d774" />
      <path d="M55 60c12-9 22-9 32-3s13 4 18 1v18H55z" fill="#1a2443" />
      <path
        d="M66 47h20l11-8v20l-11-7H66zM72 47v12a4 4 0 0 0 4 4h5a4 4 0 0 0 4-4v-7"
        fill="none"
        stroke="#e9b44c"
        strokeWidth="3.4"
        strokeLinejoin="round"
      />
      <path d="M61 19h16M61 25h10" stroke={PAPER} strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  video: (
    <>
      <rect x="30" y="14" width="100" height="62" rx="5" fill={INK} />
      <rect x="42" y="14" width="76" height="62" fill="#7a2f24" />
      <path d="M42 60h76v16H42z" fill="#531d17" />
      <path
        d="M50 18c-4 5 4 7 0 12M110 18c-4 5 4 7 0 12"
        stroke="#f0a24a"
        strokeWidth="3"
        fill="none"
      />
      <Loaf x={60} y={45} />
      <g fill={PAPER}>
        {[20, 32, 44, 56, 68].map((y) => (
          <g key={y}>
            <rect x="33" y={y - 2} width="6" height="5" rx="1" />
            <rect x="121" y={y - 2} width="6" height="5" rx="1" />
          </g>
        ))}
      </g>
      <circle cx="80" cy="42" r="14" fill={PAPER} />
      <path d="M75.5 34.5v15l12-7.5z" fill={INK} />
    </>
  ),
  text: (
    <>
      <path d="M52 8h44l14 14v56H52z" fill={PAPER} />
      <path d="M96 8v14h14z" fill="#d8cfba" />
      <rect x="60" y="18" width="28" height="6" rx="2" fill={INK} />
      <Lines x={60} y={32} widths={[42, 38, 42, 30, 42, 18]} />
      <path d="M118 34l7 4-18 32-8 5 1-9z" fill="#e0604c" />
      <path d="M100 66l7 4-8 5z" fill={CRUMB} />
    </>
  ),
  object: (
    <>
      <path d="M48 70l32-9 32 9-32 9z" fill="#3b4152" />
      <path
        d="M71 14h18l-3 11c12 6 16 14 14 24-2 9-8 16-12 21H72c-4-5-10-12-12-21-2-10 2-18 14-24z"
        fill="#5fae9f"
      />
      <path d="M86 25c12 6 16 14 14 24-2 9-8 16-12 21h-6c8-12 10-30 0-45z" fill="#3f8a7d" />
      <ellipse cx="80" cy="14" rx="9" ry="2.6" fill="#2c645b" />
      <path
        d="M61 44c12 5 26 5 38 0M65 57c10 4 20 4 30 0"
        stroke={CRUMB}
        strokeWidth="3"
        fill="none"
      />
    </>
  ),
  folder: (
    <>
      <path
        d="M36 20a4 4 0 0 1 4-4h22l7 8h47a4 4 0 0 1 4 4v44a4 4 0 0 1-4 4H40a4 4 0 0 1-4-4z"
        fill="#c98a2e"
      />
      <path d="M46 22h50v30H46z" fill={PAPER} />
      <Lines x={52} y={27} widths={[36, 28]} />
      <path d="M36 40h84v32a4 4 0 0 1-4 4H40a4 4 0 0 1-4-4z" fill="#ecb254" />
      <circle cx="104" cy="48" r="13" fill="#cfe8f0" stroke={INK} strokeWidth="4.5" />
      <path d="M113.5 58l11 12" stroke={INK} strokeWidth="6.5" strokeLinecap="round" />
    </>
  ),
};

export const ExamplePicture = ({ kind }: { kind: Example }) => (
  <svg viewBox="0 0 160 88" aria-hidden="true">
    {PICTURE[kind]}
  </svg>
);
