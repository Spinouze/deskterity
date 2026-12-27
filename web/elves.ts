import type { Role } from '../shared/protocol.ts';

/** The Christmas team. The tunic keeps the colour of the AI, and each job has its own elf. */

const RED = '#c9322d',
  DEEP = '#8f1f24',
  GREEN = '#2f8f5b',
  PINE = '#1d6241',
  GOLD = '#ffd24a',
  SNOW = '#fbf8f1',
  SHADE = '#d5d3cc';

const BAND = `<path d="M-21-11Q-1-20 20-12" fill="none" stroke="${SHADE}" stroke-width="9.500" stroke-linecap="round"/><path d="M-20-12.500Q-1-21.500 20-13.500" fill="none" stroke="${SNOW}" stroke-width="7.500" stroke-linecap="round"/>`;
const pompom = (x: number, y: number, color = SNOW): string =>
  `<circle cx="${x}" cy="${y}" r="5.500" fill="${color}"/><path d="M${x - 5} ${y + 1.5}a5.500 5.500 0 0 0 7 3.600" stroke="#0002" stroke-width="2" fill="none"/>`;
/** A cone that falls to the back, with its fold in the shade. */
const droopy = (color: string, fold: string): string =>
  `<path d="M-19-13C-17-32-4-42 6-40C17-37 20-25 19-14Z" fill="${color}"/><path d="M6-40C-8-47-25-40-28-24L-22-22C-19-31-12-34-3-31Z" fill="${color}"/><path d="M-19-13C-17-30-8-38 0-39C-8-31-11-22-10-15Z" fill="${fold}"/>`;

const HATS: Record<Role, string> = {
  // The chief: a tall straight hat with a star.
  plan: `<path d="M-19-13C-15-30-6-44 4-54C10-42 17-29 19-14Z" fill="${RED}"/><path d="M-19-13C-15-30-6-44 4-54C-1-40-7-28-9-15Z" fill="${DEEP}"/><path d="M4-61l2.500 5 5.500.8-4 3.900 1 5.500-5-2.600-5 2.600 1-5.500-4-3.900 5.500-.8z" fill="${GOLD}"/><path d="M-12-27Q2-33 15-27" stroke="${GOLD}" stroke-width="2.500" fill="none"/>${BAND}`,
  // The toy maker: a pencil in the band.
  code: `${droopy(GREEN, PINE)}${pompom(-26, -21)}${BAND}<path d="M8-22L21-9" stroke="${GOLD}" stroke-width="3.500" stroke-linecap="round"/><path d="M19.500-10.500l3 3" stroke="#3a2a20" stroke-width="3" stroke-linecap="round"/>`,
  // The painter: stains everywhere.
  design: `${droopy('#7a4fc0', '#573690')}${pompom(-26, -21, '#ef6aa0')}<circle cx="-3" cy="-31" r="3" fill="${GOLD}"/><circle cx="8" cy="-29" r="3.600" fill="#4fc3d9"/><circle cx="13" cy="-21" r="2.200" fill="#ef6a5a"/>${BAND}<circle cx="11" cy="-16" r="2" fill="#4fc3d9"/>`,
  // The scout: a pointed cap with a feather.
  search: `<path d="M-22-10C-16-27-4-35 8-33C15-31 20-22 31-12C12-16-6-16-22-10Z" fill="${PINE}"/><path d="M-22-10C-16-27-4-35 8-33C-4-28-10-21-11-13Z" fill="#134630"/><path d="M-20-11Q2-19 24-13" stroke="${GOLD}" stroke-width="2.500" fill="none"/><path d="M-2-18C-12-26-20-38-19-48C-8-42 0-32 2-19Z" fill="${RED}"/><path d="M0-18C-6-28-12-37-18-46" stroke="${DEEP}" stroke-width="1.500" fill="none"/>`,
  // The tester: goggles on the band.
  test: `${droopy('#2f77b5', '#1f5585')}${pompom(-26, -21)}${BAND}<rect x="-8" y="-23" width="13" height="10" rx="4" fill="#bdf0fa" stroke="#2a2c33" stroke-width="2.500"/><rect x="6" y="-22" width="13" height="10" rx="4" fill="#bdf0fa" stroke="#2a2c33" stroke-width="2.500"/>`,
  // The old one: patches, because this hat has seen many winters.
  review: `${droopy(DEEP, '#651319')}${pompom(-26, -21)}<path d="M4-33l9 2-2 9-9-2z" fill="${GREEN}"/><path d="M3-34l3 2M12-32l-1 3M2-24l3 1" stroke="${SNOW}" stroke-width="1.300"/>${BAND}`,
  // The mechanic: a cog on the side.
  tool: `${droopy(RED, DEEP)}${pompom(-26, -21)}${BAND}<g transform="translate(9 -26)"><circle r="5" fill="none" stroke="${GOLD}" stroke-width="3"/><path d="M0-8v3M0 5v3M-8 0h3M5 0h3M-5.500-5.500l2 2M3.500 3.500l2 2M-5.500 5.500l2-2M3.500-3.500l2-2" stroke="${GOLD}" stroke-width="2.500"/></g>`,
};

const GLASSES =
  '<g fill="#fff3" stroke="#17181d" stroke-width="2"><circle cx="0" cy="-1" r="5.800"/><circle cx="12" cy="-1" r="5.800"/><path d="M-6-1h-8" fill="none"/></g>';

export const elfHat = (role: Role): string => (role === 'review' ? GLASSES : '') + HATS[role];

export const elfEars = (skin: string, shade: string): string =>
  `<path d="M12-6L31-15Q28 0 14 6Z" fill="${shade}"/><path d="M-11-7L-34-16Q-30 3-12 7Z" fill="${skin}"/><path d="M-15-3L-28-11Q-25-1-15 3Z" fill="${shade}"/>`;

/** Only the old elf has one. It leaves the mouth free. */
export const BEARD = `<path d="M-17-2C-19 17-11 34 4 38C16 31 21 14 18-1C15 7 11 7 6 6C-2 5-9 9-13 1Z" fill="${SNOW}"/><path d="M-17-2C-19 17-11 34 4 38C-6 29-12 17-13 1Z" fill="${SHADE}"/><path d="M-1 22q4 5 3 10M9 21q1 5-2 9" stroke="${SHADE}" stroke-width="1.800" fill="none" stroke-linecap="round"/>`;

/** A collar with points and bells, over a tunic of the colour of the AI. */
export const elfDress = (role: Role): string => {
  const color = role === 'plan' || role === 'review' || role === 'tool' ? RED : GREEN;
  const points = [
    [56, 101],
    [67, 108],
    [79, 111],
    [91, 108],
    [101, 101],
  ];
  return `<path d="M78 106v24" stroke="#0003" stroke-width="2"/><path d="M62 90L56 101L64 99L67 108L74 101L79 111L84 101L91 108L93 99L101 101L95 90L87 86H70Z" fill="${color}"/><path d="M62 90L56 101L64 99L67 108L72 102L70 86Z" fill="#0003"/>${points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.600" fill="${GOLD}"/>`).join('')}<path d="M69 88Q79 94 89 88" stroke="${SNOW}" stroke-width="5" fill="none" stroke-linecap="round"/>`;
};

/** White fur between the sleeve and the hand. */
export const cuff = (ex: number, ey: number, hx: number, hy: number): string => {
  const far = Math.hypot(ex - hx, ey - hy) || 1;
  const at = (hand: number, elbow: number): string =>
    (hand + ((elbow - hand) * 8) / far).toFixed(1);
  return `<circle cx="${at(hx, ex)}" cy="${at(hy, ey)}" r="7.200" fill="${SNOW}"/>`;
};

export const CHAIR =
  '<path d="M78 144v26M58 177L78 169L98 177" stroke="#1b1c20" stroke-width="5" fill="none" stroke-linecap="round"/>';

/** Striped tights and shoes that curl up, with a bell. */
export const ELF_LEGS = `${CHAIR}<path d="M52 134h54l-2 13q-26 6-50 0z" fill="color-mix(in srgb,var(--c) 74%,#10121c)"/><path d="M63 143L58 156L57 169M95 143L100 156L101 169" fill="none" stroke="${SNOW}" stroke-width="16" stroke-linejoin="round"/><path d="M63 143L58 156L57 169M95 143L100 156L101 169" fill="none" stroke="${RED}" stroke-width="16" stroke-linejoin="round" stroke-dasharray="5 5"/><path d="M49 167h18v10H46C34 177 31 166 38 159C39 165 43 168 49 167ZM91 167h18C115 168 119 165 120 159C127 166 124 177 112 177H91Z" fill="${GREEN}"/><path d="M47 163h21v6H47zM90 163h21v6H90z" fill="${SNOW}"/><circle cx="38" cy="158" r="3.200" fill="${GOLD}"/><circle cx="120" cy="158" r="3.200" fill="${GOLD}"/>`;

const gift = (x: number, y: number, w: number, h: number, paper: string, ribbon: string): string =>
  `<path d="M${x} ${y}h${w}v${h}h-${w}z" fill="${paper}"/><path d="M${x} ${y}h${w / 4}v${h}h-${w / 4}z" fill="#0002"/><path d="M${x + w / 2 - 2} ${y}h4v${h}h-4z" fill="${ribbon}"/><path d="M${x + w / 2} ${y}q-9-9-9-2t9 2q9-9 9-2t-9 2z" fill="none" stroke="${ribbon}" stroke-width="2.500"/>`;

export const ELF_PROPS: Record<Role, string> = {
  // The long list.
  plan: `<path d="M13 90h28v35H13z" fill="#f6ead0"/><path d="M13 90h6v35h-6z" fill="#d9c79f"/><path d="M10 86h34v6H10z" fill="#c9a86a"/><path d="M22 99l2 2 4-4M22 108l2 2 4-4M22 117l2 2 4-4" stroke="${GREEN}" stroke-width="2.200" fill="none"/><path d="M31 100h7M31 109h7M31 118h7" stroke="#8a7a58" stroke-width="2"/>`,
  // A wooden train, just finished.
  code: `<path d="M8 108h20v12H8z" fill="${RED}"/><path d="M28 101h15v19H28z" fill="${GREEN}"/><path d="M31 105h8v7h-8z" fill="#bfe9f5"/><path d="M12 99h6v9h-6z" fill="${GOLD}"/><path d="M26 98h19v4H26z" fill="${PINE}"/><circle class="mv sm" cx="15" cy="95" r="3" fill="#fff"/><circle cx="14" cy="120" r="5" fill="#7a4b2a"/><circle cx="25" cy="121" r="4" fill="#7a4b2a"/><circle cx="37" cy="120" r="5" fill="#7a4b2a"/><path d="M14 120h23" stroke="${GOLD}" stroke-width="2"/>`,
  design: `<path d="M12 108h13l-2 17h-9z" fill="${GREEN}"/><path d="M29 106h14l-2 19h-10z" fill="${RED}"/><path d="M16 108L11 88M33 106L30 84" stroke="#d9b27c" stroke-width="3" stroke-linecap="round"/><path d="M11 88l-1-7M30 84l-1-8" stroke="${GOLD}" stroke-width="5" stroke-linecap="round"/><path d="M22 108V90q0-6 5-6t5 5M39 106V92q0-6 5-6t4 5" stroke="${SNOW}" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M22 108V90q0-6 5-6t5 5M39 106V92q0-6 5-6t4 5" stroke="${RED}" stroke-width="4" fill="none" stroke-dasharray="3 4"/>`,
  // The map of the houses.
  search: `<path d="M8 112l13-4 13 4 13-4v14l-13 4-13-4-13 4z" fill="#f0dfb6"/><path d="M21 108l13 4v14l-13-4z" fill="#d6c08d"/><path d="M12 119q6-6 12-2t14-3" stroke="${RED}" stroke-width="2" stroke-dasharray="3 2" fill="none"/><path d="M38 109l5 5M43 109l-5 5" stroke="${RED}" stroke-width="2.200"/>`,
  // A snow globe under test.
  test: `<circle cx="27" cy="103" r="17" fill="#cfeef6" fill-opacity=".5" stroke="#e8f6f7" stroke-width="2.500"/><path d="M27 88l8 12h-4l6 9H17l6-9h-4z" fill="${GREEN}"/><path d="M12 111q15-7 30 0q-5 8-15 9-10-1-15-9z" fill="${SNOW}"/><circle class="mv sm" cx="18" cy="106" r="1.600" fill="#fff"/><circle class="mv sm" style="animation-delay:-1s" cx="36" cy="104" r="1.600" fill="#fff"/><path d="M15 117h24l4 8H11z" fill="${DEEP}"/>`,
  // Parcels checked one by one.
  review: `${gift(9, 106, 36, 19, RED, GOLD)}${gift(15, 91, 22, 14, GREEN, SNOW)}<path d="M38 108l4 4 6-10" stroke="${SNOW}" stroke-width="3" fill="none"/>`,
  tool: `${gift(9, 103, 34, 22, GREEN, GOLD)}<path d="M36 101l6-15" stroke="#b9bcc4" stroke-width="4.500" stroke-linecap="round"/><path d="M38 80l2 5 6 1 3-4" stroke="#b9bcc4" stroke-width="3.500" fill="none"/>`,
};

export const LANTERN = `<path d="M50 92V80" stroke="#7a4b2a" stroke-width="3"/><circle class="lum" cx="50" cy="65" r="19" fill="#ffe39a" fill-opacity=".28"/><path d="M43 57q7-10 14 0" stroke="#3a2a20" stroke-width="2.500" fill="none"/><path d="M42 57h16l2 20H40z" fill="#ffedb3"/><path d="M50 73q-6-5 0-13q6 8 0 13z" fill="#ff9d3c"/><path d="M40 55h20v4H40zM38 76h24v4H38z" fill="#3a2a20"/><path d="M42 58l-2 19M58 58l2 19" stroke="#3a2a20" stroke-width="2"/>`;

const BULBS = [RED, GOLD, '#4fc3d9', GREEN, '#ef6aa0'];
const bulbs = (points: [number, number][]): string =>
  points
    .map(
      ([x, y], index) =>
        `<ellipse class="mv twk" style="animation-delay:-${(index * 0.7).toFixed(1)}s" cx="${x}" cy="${y}" rx="2.400" ry="3.200" fill="${BULBS[index % BULBS.length]}"/>`,
    )
    .join('');

/** Nothing to do: the elf got caught in the lights of the tree. */
export const TANGLE = `<path d="M50 118Q80 96 107 114M52 105Q78 124 106 100M60 92Q92 104 104 122" stroke="${PINE}" stroke-width="2" fill="none"/>${bulbs(
  [
    [58, 114],
    [70, 107],
    [84, 105],
    [98, 109],
    [62, 111],
    [78, 114],
    [92, 111],
    [70, 96],
    [86, 102],
    [97, 113],
  ],
)}`;

const DECOR = [
  // A tree with its star.
  `<path d="M29 55h8v8h-8z" fill="#7a4b2a"/><path d="M33 11L46 28H40L52 43H45L57 57H9L21 43H14L26 28H20Z" fill="${GREEN}"/><path d="M33 11L20 28H26L14 43H21L9 57H28Z" fill="${PINE}"/><path d="M22 36q11 6 23-3M17 51q16 6 33-4" stroke="${GOLD}" stroke-width="2" fill="none"/><path d="M33 4l2 4.500 5 .5-3.700 3.300 1.100 4.900L33 14.600l-4.400 2.600 1.100-4.900L26 9l5-.5z" fill="${GOLD}"/>${bulbs(
    [
      [30, 28],
      [39, 34],
      [25, 43],
      [44, 47],
      [33, 52],
    ],
  )}`,
  // Snow behind the window.
  `<path d="M8 10h50v52H8z" fill="#f2ede1"/><path d="M12 14h42v44H12z" fill="#16264f"/><circle cx="43" cy="24" r="6" fill="#fff6d6"/><path d="M12 58V49q10-8 21-3t21-1v13z" fill="#dfe8f5"/>${[17, 24, 30, 38, 45, 50].map((x, index) => `<circle class="mv flk" style="animation-delay:-${(index * 1.3) % 4}s" cx="${x}" cy="17" r="1.500" fill="#fff"/>`).join('')}<path d="M31 14h4v44h-4zM12 34h42v3H12z" fill="#f2ede1"/><path d="M6 60q8-5 15-1t14-1 12 1 13 1v4H6z" fill="${SNOW}"/>`,
  // A wreath.
  `<circle cx="33" cy="34" r="17" fill="none" stroke="${PINE}" stroke-width="12"/><circle cx="33" cy="34" r="17" fill="none" stroke="${GREEN}" stroke-width="9" stroke-dasharray="7 4"/>${bulbs(
    [
      [19, 26],
      [46, 25],
      [50, 38],
      [17, 40],
      [33, 17],
    ],
  )}<path d="M33 50L20 45V57ZM33 50L46 45V57Z" fill="${RED}"/><path d="M31 51l-5 12M35 51l5 12" stroke="${RED}" stroke-width="4"/><circle cx="33" cy="51" r="4" fill="${DEEP}"/>`,
  // Socks on the shelf.
  `<path d="M4 17h60v5H4z" fill="var(--wood2)"/><path d="M12 24h13v19q0 4 6 5 6 1 5 6-1 4-7 4-17 0-17-13z" fill="${RED}"/><path d="M10 21h17v8H10z" fill="${SNOW}"/><path d="M40 24h13v19q0 4 6 5 6 1 5 6-1 4-7 4-17 0-17-13z" fill="${GREEN}"/><path d="M38 21h17v8H38z" fill="${SNOW}"/>`,
];

export const elfWall = (index: number): string =>
  `<g transform="translate(1 7) scale(.86)">${DECOR[index % DECOR.length]}</g><path d="M0 2Q30 13 60 3Q95 13 130 3Q165 13 200 3Q230 12 260 2" stroke="${PINE}" stroke-width="2.500" fill="none"/>${bulbs(
    [
      [14, 9],
      [30, 11],
      [46, 9],
      [78, 9],
      [96, 11],
      [114, 9],
      [148, 9],
      [166, 11],
      [184, 9],
      [214, 9],
      [246, 9],
    ],
  )}`;

/** Snow on the screen and a garland on the front of the desk. */
export const SCREEN_SNOW = `<path d="M127 40Q128 32 138 34Q146 29 156 34Q170 30 180 35Q196 30 208 34Q222 29 234 34Q250 30 255 40Z" fill="${SNOW}"/>`;
export const DESK_GARLAND = `<path d="M10 135Q32 147 54 135Q76 147 98 135Q120 147 142 135Q164 147 184 135" stroke="${PINE}" stroke-width="4" fill="none" stroke-linecap="round"/>${bulbs(
  [
    [32, 142],
    [76, 142],
    [120, 142],
    [163, 142],
  ],
)}`;

export const CAT_HAT = `<path d="M44 8C45-3 55-6 60-3C64-1 67 3 71 8L66 9C64 7 63 6 63 9Z" fill="${RED}"/><path d="M44 9Q54 5 64 9" stroke="${SNOW}" stroke-width="4" stroke-linecap="round" fill="none"/><circle cx="69" cy="9" r="3" fill="${SNOW}"/>`;
