import type { Role } from '../shared/protocol.ts';
import {
  BEARD,
  CHAIR,
  CAT_HAT,
  cuff,
  DESK_GARLAND,
  ELF_LEGS,
  ELF_PROPS,
  elfDress,
  elfEars,
  elfHat,
  elfWall,
  LANTERN,
  SCREEN_SNOW,
  TANGLE,
} from './elves.ts';

/** Who works in the workshop. It only changes the looks, never what a pose means. */
export type Cast = 'office' | 'elves';

/** The pose always tells the real state: at work, asking, paused, idle, asleep or done. */
export type Pose = Role | 'ask' | 'mug' | 'idle' | 'sleep' | 'done';
type Hand = '' | 'open' | 'up';
type Pair = [string, string];

export interface Character {
  /** Picks the face, hair and wall, so that an agent always looks the same. */
  seed: number;
  role: Role;
  pose: Pose;
  tired: boolean;
  /** Shows only the character, for the close-up. */
  crop: boolean;
  cast?: Cast;
}

function pick<T>(list: readonly T[], index: number): T {
  const item = list[index % list.length];
  if (item === undefined) throw new RangeError('Empty list');
  return item;
}

const SKIN: Pair[] = [
    ['#f3c9a5', '#d9a27c'],
    ['#8d5a3b', '#6d4129'],
    ['#e0ac7e', '#bd8559'],
    ['#5f3b28', '#46291b'],
    ['#f7d7bf', '#deae92'],
  ],
  HAIR_COLORS = ['#2a1d18', '#6b3f22', '#c9892f', '#17181d', '#a8412a', '#8b8f98'];
const hand = (k: Hand, x: number, y: number, sk: string, sd: string): string =>
  `<g transform="translate(${x} ${y})" stroke-linecap="round" fill="none">${k === 'open' ? `<path d="M-4-3L-7.500-10M-1.500-5L-3-14.500M1.800-5L2.500-15M4.500-3L7.500-12.500M-5 2L-11-1.500" stroke="${sk}" stroke-width="4.200"/>` : k === 'up' ? `<path d="M-1.500-3V-12.500" stroke="${sk}" stroke-width="5.600"/>` : ''}<ellipse rx="6.800" ry="${k === 'open' ? 7 : 6}" fill="${sk}"/><path d="${k === 'open' ? 'M-4 2.500q4 2.500 7.500-1' : 'M1.500-2.200H5.500M1.500 1H5.800'}" stroke="${sd}" stroke-width="1.500"/></g>`;
const limb = (
  c: string,
  x: number,
  y: number,
  ex: number,
  ey: number,
  hx: number,
  hy: number,
  [sk, sd]: Pair,
  t = '',
  d = '',
  k: Hand = '',
  fur = '',
): string =>
  `<path class="sl ${d}" d="M${x} ${y}L${ex} ${ey}"/><g class="fa ${c}" style="transform-origin:${ex}px ${ey}px"><path class="sl ${d}" d="M${ex} ${ey}L${hx} ${hy}"/>${fur}${t}${hand(k, hx, hy, sk, sd)}</g>`;
const MUG = (x: number, y: number): string =>
    `<path d="M${x} ${y}h13v13a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3z" fill="#f4f1ea"/><path d="M${x + 13} ${y + 3}q6 0 6 5t-6 4" fill="none" stroke="#f4f1ea" stroke-width="2.5"/><path d="M${x} ${y}h4v16h-1a3 3 0 0 1-3-3z" fill="#cfcabf"/>`,
  STEAM = (x: number, y: number): string =>
    `<path class="mv sm" d="M${x} ${y}q-3-4 0-7t0-7" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`;
const NOTE = '<path d="M7 120h13v5H7z" fill="#ffd24a"/><path d="M7 120h4v5H7z" fill="#d9a92c"/>',
  PROP: Record<Role, string> = {
    tool: '<path d="M9 100h36v25H9z" fill="#3b3e46"/><path d="M9 100h7v25H9z" fill="#2a2c33"/><circle class="mv ey" style="transform-origin:0 0" cx="24" cy="108" r="3" fill="#5fe0a5"/><circle cx="33" cy="108" r="3" fill="#ffd24a"/><path d="M21 117h17" stroke="#8b8f98" stroke-width="3"/><path d="M27 100V88h-6v-8M27 88h7v-8" stroke="var(--c)" stroke-width="3.500" fill="none"/><circle cx="21" cy="79" r="4" fill="var(--c)"/><circle cx="34" cy="79" r="4" fill="var(--c)"/>',
    code: MUG(24, 109) + STEAM(30, 105) + NOTE,
    design:
      '<path d="M12 108h13l-2 17h-9z" fill="#4a8dff"/><path d="M29 106h14l-2 19h-10z" fill="#ef6a5a"/><path d="M16 108L11 88M21 108L24 86M33 106L30 84M39 106L46 86" stroke="#d9b27c" stroke-width="3" stroke-linecap="round"/><path d="M11 88l-1-7M24 86l1-8M30 84l-1-8M46 86l3-7" stroke="#ffd24a" stroke-width="5" stroke-linecap="round"/>',
    search:
      '<path d="M8 117h40v8H8z" fill="#c0503f"/><path d="M12 109h36v8H12z" fill="#e8b64a"/><path d="M9 101h35v8H9z" fill="#3f7d8c"/><path d="M8 117h6v8H8zM12 109h6v8h-6zM9 101h6v8H9z" fill="#0003"/><path d="M44 119h4v4h-4zM44 111h4v4h-4zM40 103h4v4h-4z" fill="#fff"/>',
    test: '<path d="M17 97h12M20 97v10L9 122a2 2 0 0 0 2 3h24a2 2 0 0 0 2-3L26 107V97" fill="#dff3f5" fill-opacity=".45" stroke="#e8f6f7" stroke-width="2.5"/><path d="M15 115h16l5 8H10z" fill="#5fe0a5"/><circle class="mv sm" cx="21" cy="113" r="2.6" fill="#c8ffe4"/><circle class="mv sm" style="animation-delay:-1s" cx="26" cy="110" r="2" fill="#c8ffe4"/>',
    review:
      '<path d="M9 112l36-3 3 15H9z" fill="#d9d5ca"/><path d="M9 108l36-2 2 15-36 2z" fill="#fff"/><path d="M14 112l24-2M15 116l18-1" stroke="#9a9a94" stroke-width="2"/><path d="M36 114l4 4 6-9" stroke="#e0452f" stroke-width="3" fill="none"/>',
    plan: '<path d="M12 96h26v29H12z" fill="#b98551"/><path d="M15 100h20v22H15z" fill="#fff"/><path d="M20 93h10v6H20z" fill="#8b8f98"/><path d="M18 105l2 2 4-4M18 113l2 2 4-4" stroke="#2f9b6c" stroke-width="2" fill="none"/><path d="M27 106h6M27 114h6" stroke="#9a9a94" stroke-width="2"/>',
  };
const SHAPES: Record<Role, string> = {
  plan: '<path d="M-3-4h7v9h-7z" fill="#fff"/><path d="M-1-1h3M-1 2h3" stroke="#8b8f98" stroke-width="1.200"/>',
  code: '<rect x="-3.500" y="-3.500" width="7" height="7" rx="1.800" fill="#fff"/><path d="M-1.500 1.500h3" stroke="#8b8f98" stroke-width="1.300"/>',
  design:
    '<circle r="3.400" fill="var(--c)"/><circle r="3.400" fill="none" stroke="#fff" stroke-width="1.200"/>',
  search:
    '<circle r="3" fill="none" stroke="#ffd24a" stroke-width="1.800"/><path d="M2.200 2.200l3 3" stroke="#ffd24a" stroke-width="2"/>',
  test: '<path d="M0-5l1.400 3.600L5 0 1.400 1.400 0 5-1.400 1.400-5 0-1.400-1.400z" fill="#5fe0a5"/>',
  review: '<path d="M-4 0l3 3.500 5-7" fill="none" stroke="#5fe0a5" stroke-width="2.600"/>',
  tool: '<circle r="3" fill="none" stroke="#ffd24a" stroke-width="2.200"/><path d="M0-5.500v2M0 3.500v2M-5.500 0h2M3.500 0h2" stroke="#ffd24a" stroke-width="2"/>',
};
/** Small things that fly from the hands: only real work makes some. */
const bits = (role: Role): string =>
  [
    [108, 104, 0],
    [119, 112, 0.6],
    [114, 96, 1.2],
  ]
    .map(
      ([x, y, delay]) =>
        `<g transform="translate(${x} ${y})"><g class="mv pop" style="animation-delay:-${delay}s">${SHAPES[role]}</g></g>`,
    )
    .join('');
const DEC = [
  '<path d="M8 10h50v52H8z" fill="#f2ede1"/><path d="M12 14h42v44H12z" fill="var(--sky)"/><circle cx="42" cy="26" r="7" fill="var(--sun)"/><path d="M12 58V46l10-9 9 8 10-12 13 14v11z" fill="#10182f55"/><path d="M31 14h4v44h-4zM12 34h42v3H12z" fill="#f2ede1"/>',
  '<path d="M6 44h56v5H6z" fill="var(--wood2)"/><path d="M10 22h7v22h-7z" fill="#c0503f"/><path d="M18 26h6v18h-6z" fill="#e8b64a"/><path d="M25 20h7v24h-7z" fill="#3f7d8c"/><path d="M43 33h13l-2 11h-9z" fill="#e9e2d2"/><path d="M49 33C38 31 38 19 42 16C46 20 48 24 49 33C50 22 55 17 60 17C60 27 57 31 49 33z" fill="#4f9d5d"/>',
  '<path d="M12 8h42v54H12z" fill="#1b1c20"/><path d="M15 11h36v48H15z" fill="#f0d9b0"/><circle cx="33" cy="30" r="12" fill="#e5583f"/><path d="M19 32q14-6 28 0v5H19zM23 37h4v20h-4zM39 37h4v20h-4zM22 43h22v3H22z" fill="#2a2023"/>',
  '<circle cx="33" cy="34" r="20" fill="#1b1c20"/><circle cx="33" cy="34" r="16.500" fill="#f5f1e6"/><path d="M33 34V23M33 34l8 5" stroke="#1b1c20" stroke-width="3" stroke-linecap="round"/><path d="M33 19v3M33 46v3M18 34h3M45 34h3" stroke="#8b8f98" stroke-width="2"/>',
];
const wall = (i: number): string =>
  `<g transform="translate(1 1) scale(.86)">${pick(DEC, i)}</g>${LAMP}`;
const LAMP = `<path d="M228 0v13" stroke="#1b1c20" stroke-width="2.500"/><path d="M214 26q2-14 14-14t14 14z" fill="#e8b64a"/><path d="M214 26q2-14 14-14q-7 5-7 14z" fill="#b98528"/><path class="lum" d="M221 26h14q-1 5-7 5t-7-5z" fill="#fff3c4"/>`;
const HAIR: ((h: string) => Pair)[] = [
  (h) => [
    '',
    `<path d="M-19 1C-24-20-9-31 4-29C19-28 22-15 18-5C15-12 9-15 3-14C-4-11-9-11-11-3L-13 3Z" fill="${h}"/><path d="M-6-24C3-28 13-24 15-16C8-21 2-22-6-24Z" fill="#fff2"/>`,
  ],
  (h) => [
    `<circle cx="-9" cy="-30" r="9.500" fill="${h}"/>`,
    `<path d="M-19 2C-23-19-9-29 3-28C17-27 21-15 18-4C11-8 6-13 2-18C-3-10-9-7-13 3Z" fill="${h}"/><path d="M-15-33a8 8 0 0 1 9-3" stroke="#fff3" stroke-width="2.500" fill="none"/>`,
  ],
  (h) => [
    `<path d="M-20-6C-22-32 21-32 20-6C23 8 22 18 18 25L-16 27C-26 17-20 5-20-6Z" fill="${h}"/>`,
    `<path d="M-19 4C-21-22-7-29 4-28C18-27 21-14 18-3C11-9 5-10-2-12C-9-10-12-4-14 6Z" fill="${h}"/>`,
  ],
  (h) => [
    [
      [-17, -10],
      [-13, -22],
      [-1, -28],
      [11, -24],
      [18, -13],
      [-19, 2],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="10" fill="${h}"/>`)
      .join(''),
    [
      [-10, -17],
      [1, -20],
      [11, -16],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7.500" fill="${h}"/>`)
      .join(''),
  ],
  (h) => [
    `<path d="M-19-6C-22 8-18 12-14 13L-6-8Z" fill="${h}"/>`,
    `<path d="M-19-6C-20-28 17-31 18-9Z" fill="var(--c)"/><path d="M-19-6C-19-20-10-26-3-27C-10-20-11-13-10-7Z" fill="#0003"/><path d="M12-10C23-13 31-9 32-5L13-6Z" fill="color-mix(in srgb,var(--c) 70%,#10121c)"/>`,
  ],
  (h) => [
    '',
    `<path d="M-18 0C-21-17-10-26 2-26C15-26 19-16 17-7C10-15-4-17-11-9L-14 3Z" fill="${h}"/><path d="M-16 2C-14 15-8 23 3 23C12 22 16 13 17 4C15 9 13 9 6 8C-1 9-10 13-16 2Z" fill="${h}"/>`,
  ],
];
export const drawCharacter = ({
  seed: h,
  role: r,
  pose: p,
  tired: isTired,
  crop,
  cast = 'office',
}: Character): string => {
  const elf = cast === 'elves';
  const [sk, sd] = pick(SKIN, h * 2 + (h >> 2)),
    // An old elf, and hair that leaves room for a hat.
    hc = elf && r === 'review' ? '#f4f1ea' : pick(HAIR_COLORS, h * 5 + 1),
    hi = elf ? pick([0, 2, 3, 5], h) : (h * 5 + 2) % HAIR.length,
    [hb, hf] = pick(HAIR, hi)(hc),
    tired = isTired && p !== 'sleep',
    lab = !elf && r === 'test',
    slp = p === 'sleep',
    idle = p === 'idle',
    calm = p === 'mug',
    shut = slp || calm || p === 'done',
    work = !shut && !idle && p !== 'ask';
  const eyes = idle
    ? '<g fill="#fff" stroke="#241815" stroke-width="1.200"><circle cx="-.5" cy="-1" r="4.400"/><circle cx="11.500" cy="-1" r="4.400"/></g><g class="ey" style="transform-origin:5px -1px" fill="#241815"><circle cx="1.700" cy="1" r="2"/><circle cx="9.300" cy="1" r="2"/></g>'
    : shut
      ? `<path d="${p === 'done' || calm ? 'M-3 1q3-5 6 0M8 1q3-5 6 0' : 'M-3-1q3 4 6 0M8-1q3 4 6 0'}" fill="none" stroke="#241815" stroke-width="2.200" stroke-linecap="round"/>`
      : `<g class="ey" style="transform-origin:5px -1px"><g transform="translate(${work ? '1.300 .4' : '0 0'})"><ellipse cx="0" cy="-1" rx="2.300" ry="${work ? 2.7 : 3.2}" fill="#241815"/><ellipse cx="11" cy="-1" rx="2.300" ry="${work ? 2.7 : 3.2}" fill="#241815"/><circle cx=".9" cy="-2" r=".9" fill="#fff"/><circle cx="11.900" cy="-2" r=".9" fill="#fff"/></g></g>${tired ? `<path d="M-4-5h8v4h-8zM7-5h8v4H7z" fill="${sd}"/><path d="M-3 4q3 2 6 0M8 4q3 2 6 0" stroke="${sd}" stroke-width="1.600" fill="none"/>` : ''}`;
  const mouth =
    p === 'ask'
      ? '<ellipse cx="6" cy="12" rx="2.600" ry="3.200" fill="#5a2320"/>'
      : p === 'done'
        ? '<path d="M0 9h12q-1 7-6 7t-6-7z" fill="#5a2320"/><path d="M1 9h10v2H1z" fill="#fff"/>'
        : slp
          ? '<ellipse cx="6" cy="12" rx="3" ry="2.400" fill="#5a2320"/><path d="M8 13q3 1 2.500 5.500a1.700 1.700 0 0 1-3.400 0Z" fill="#a9dcf5"/><circle class="mv snr" cx="11" cy="6" r="5" fill="#bfe6f7" fill-opacity=".75" stroke="#fff" stroke-width="1"/>'
          : calm
            ? '<path d="M0 9h12q-1 6.500-6 6.500T0 9z" fill="#5a2320"/><path d="M3.500 12h5.500v5q-2.700 3-5.500 0z" fill="#f08a8a"/>'
            : idle
              ? '<path d="M3 12.500q3-3 6 0" fill="none" stroke="#5a2320" stroke-width="2.400" stroke-linecap="round"/><g class="mv bal"><path d="M-9 9.500L17 7.500" stroke="#ffd24a" stroke-width="3.600"/><path d="M17 7.500l5-.4" stroke="#f3d9b0" stroke-width="3"/><path d="M-9 9.500l-3 .2" stroke="#f08a8a" stroke-width="3.600"/></g>'
              : `<path d="${tired ? 'M2 12q4-2 8 0' : 'M2.500 11.500q3.500 1.200 7 0'}" fill="none" stroke="#5a2320" stroke-width="2" stroke-linecap="round"/>`;
  const gear = elf
    ? elfHat(r)
    : r === 'code'
      ? '<path d="M-17-2C-20-34 20-34 18-4" fill="none" stroke="#17181d" stroke-width="4.500"/><rect x="-21" y="-7" width="9" height="16" rx="4" fill="var(--c)"/><rect x="-21" y="-7" width="4" height="16" rx="2" fill="#0004"/><rect x="15.500" y="-6" width="5" height="12" rx="2.500" fill="#17181d"/>'
      : r === 'test'
        ? '<path d="M-18-12L18-15v6L-18-5z" fill="#2a2c33"/><rect x="-5" y="-19" width="12" height="10" rx="4" fill="#8fe3f2" stroke="#2a2c33" stroke-width="2.500"/><rect x="8" y="-20" width="12" height="10" rx="4" fill="#8fe3f2" stroke="#2a2c33" stroke-width="2.500"/>'
        : r === 'search' || r === 'review'
          ? '<g fill="#fff3" stroke="#17181d" stroke-width="2"><circle cx="0" cy="-1" r="5.800"/><circle cx="12" cy="-1" r="5.800"/><path d="M-6-1h-8" fill="none"/></g>'
          : r === 'design' && hi !== 4
            ? '<path d="M-21-15C-27-32 6-41 17-24C20-19 14-15 4-17C-6-19-13-16-21-15Z" fill="#b5382e"/><path d="M-21-15C-26-28-8-36 0-34C-10-29-14-22-12-17Z" fill="#8a2620"/><path d="M-3-34l2-6" stroke="#8a2620" stroke-width="3"/>'
            : r === 'plan'
              ? '<path d="M-17-1C-20-32 20-32 18-5" fill="none" stroke="#17181d" stroke-width="3"/><rect x="-20" y="-6" width="8" height="13" rx="4" fill="#17181d"/><rect x="15.500" y="-6" width="4.500" height="10" rx="2.200" fill="#17181d"/><path d="M-15 6Q-9 17 3 16" fill="none" stroke="#17181d" stroke-width="2.200"/><circle cx="3" cy="16" r="2.600" fill="#17181d"/>'
              : '';
  const head = `<g class="hd ${slp ? '' : work ? 'hm wk' : idle ? 'hm id' : 'hm'}"><g transform="${slp ? 'translate(80 104) rotate(16)' : `translate(78 62) rotate(${tired ? 9 : p === 'ask' ? -5 : 0})`}">${hb}${elf ? elfEars(sk, sd) : ''}<path d="M-6.500 10h13v13q0 5.500-6.500 5.500t-6.500-5.500z" fill="${sd}"/><path d="M-17-6C-17-23 17-23 18-6C18 8 11 19 2 19C-9 19-17 8-17-6Z" fill="${sk}"/><path d="M-17-6C-17 8-9 19 2 19C-6 14-12 5-12-10Z" fill="${sd}"/>${elf ? '' : `<ellipse cx="-15" cy="1" rx="4" ry="5" fill="${sk}"/>`}<path d="${work ? 'M-4.500-7l7.500.3M9-6.700l6.500-.3' : idle ? 'M-6-9l7-2M8-12l7 3' : `M-5-8l7-${p === 'ask' ? 3 : 1}M9-${p === 'ask' ? 11 : 9}l6 1`}" stroke="${hc}" stroke-width="2.400" stroke-linecap="round"/><path d="M7 2q3 3 0 5" stroke="${sd}" stroke-width="2" fill="none" stroke-linecap="round"/>${hf}${elf && r === 'review' ? BEARD : ''}${eyes}${mouth}${gear}</g></g>`;
  const cl = lab ? '#eef2f3' : 'var(--c)',
    cd = lab ? '#c3ced2' : 'color-mix(in srgb,var(--c) 74%,#10121c)';
  const dress = elf
    ? elfDress(r)
    : lab
      ? '<path d="M70 88h17l-4 46h-8z" fill="var(--c)"/><path d="M70 88l-6 10 9 14zM87 88l7 10-9 14z" fill="#fff"/>'
      : r === 'plan'
        ? '<path d="M69 87h19l-7 36h-4z" fill="#f7f5ef"/><path d="M76 91h6l1 5-1 24-3 5-3-5-1-24z" fill="#23262f"/><path d="M69 87l-8 9 15 28zM88 87l8 9-15 28z" fill="color-mix(in srgb,var(--c) 86%,#fff)"/>'
        : r === 'review'
          ? '<path d="M70 88l8 13 9-13" fill="none" stroke="#fff" stroke-width="5"/><path d="M78 104v26" stroke="#0004" stroke-width="2"/>'
          : `<path d="M63 91C66 104 91 104 94 91L87 85H70Z" fill="${cd}"/><path d="M72 99v11M85 99v9" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`;
  const body = `<g class="bd"><path d="M49 140C47 108 55 92 71 88H87C103 92 109 108 107 140Z" fill="${cl}"/><path d="M49 140C47 108 55 92 71 88C61 103 62 122 65 140Z" fill="${cd}"/>${dress}</g>`;
  const L = (c: string, hx: number, hy: number, t?: string): string =>
      limb(c, 58, 105, 49, 123, hx, hy, [sk, sd], t, 'dk', '', elf ? cuff(49, 123, hx, hy) : ''),
    R = (c: string, ex: number, ey: number, hx: number, hy: number, t?: string, k?: Hand): string =>
      limb(c, 99, 104, ex, ey, hx, hy, [sk, sd], t, '', k, elf ? cuff(ex, ey, hx, hy) : ''),
    KB =
      '<path d="M60 127h54l4 6H56z" fill="#d7d9dd"/><path d="M62 128.500h50M60 131h54" stroke="#8b8f98" stroke-width="1.500" stroke-dasharray="3 1.500"/>',
    TAB =
      '<path d="M66 125h54l5 8H62z" fill="#23262f"/><path d="M71 126.500h45l3 5H68z" fill="#5b6cff"/>',
    PAP =
      '<path d="M70 125h42l5 8H66z" fill="#fff"/><path d="M76 128h30" stroke="#b9b9b4" stroke-width="1.500"/>';
  const pen = (x: number, y: number, c: string): string =>
    `<path d="M${x - 3} ${y + 4}L${x + 9} ${y - 17}" stroke="${c}" stroke-width="3.500" stroke-linecap="round"/>`;
  const ARMS: Record<Pose, () => string> = {
    tool: () => KB + L('ta', 76, 128) + R('pt', 114, 106, 122, 90),
    code: () => KB + L('ta', 76, 128) + R('tb', 109, 122, 97, 128),
    design: () => TAB + L('', 72, 129) + R('dr', 111, 119, 103, 125, pen(103, 125, '#f4f1ea')),
    search: () =>
      KB +
      L(
        'lk',
        50,
        92,
        elf
          ? LANTERN
          : '<path d="M50 92l4-12" stroke="#7a4b2a" stroke-width="4"/><circle cx="57" cy="70" r="10" fill="#bfe9f5" fill-opacity=".55" stroke="#e8b64a" stroke-width="3.500"/>',
      ) +
      R('tb', 109, 122, 97, 128),
    test: () =>
      '<path d="M94 128h26l3 6H91z" fill="#2a2c33"/><ellipse cx="107" cy="127" rx="9" ry="4" fill="#e0452f"/>' +
      L('', 72, 129) +
      R('pu', 114, 111, 109, 122),
    review: () => PAP + L('', 72, 129) + R('dr', 111, 119, 101, 125, pen(101, 125, '#e0452f')),
    plan: () =>
      L('', 72, 129) +
      R(
        'pt',
        114,
        106,
        124,
        88,
        '<path d="M124 88L152 64" stroke="#f2e2bd" stroke-width="3.500" stroke-linecap="round"/><circle cx="152" cy="64" r="3" fill="#e0452f"/>',
      ),
    ask: () => L('', 72, 129) + R('wv', 114, 106, 119, 78, '', 'open'),
    done: () => L('', 72, 129) + R('', 114, 107, 117, 83, '', 'up'),
    idle: () => L('', 70, 129) + R('tb', 109, 122, 95, 128),
    mug: () => L('', 72, 129) + R('sp', 112, 117, 100, 80, MUG(86, 67)),
    sleep: () =>
      `<path class="sl" d="M100 113L112 125L70 129"/>${hand('', 63, 129, sk, sd)}<path class="sl dk" d="M57 113L47 125L86 131"/>${hand('', 93, 131, sk, sd)}`,
  };
  const arms = ARMS[p]();
  const legs = elf
    ? ELF_LEGS
    : `${CHAIR}<path d="M52 134h54l-2 13q-26 6-50 0z" fill="#2c3550"/><path d="M63 140L58 156L57 169M95 140L100 156L101 169" fill="none" stroke="#2c3550" stroke-width="16" stroke-linejoin="round"/><path d="M49 167h17v10H43q0-9 6-10zM92 167h17q6 1 6 10H92z" fill="#f4f1ea"/><path d="M43 175h23v2.500H43zM92 175h23v2.500H92z" fill="#b9b5aa"/>`;
  return `<svg viewBox="${crop ? '0 14 130 172' : '0 0 260 190'}" preserveAspectRatio="${crop ? 'xMidYMax' : 'none'}" aria-hidden="true" class="${work ? 'busy' : 'calm'}" style="--k:${tired ? '1.8' : '1.2'};${lab ? '--sv:#eef2f3' : ''}">${crop ? '' : (elf ? elfWall(h) : '') + (elf ? LAMP : wall(h))}<ellipse cx="130" cy="177" rx="120" ry="6" fill="#0004"/><path d="M54 92q0-10 10-10h28q10 0 10 10v44H54z" fill="#23262f"/>${legs}<g class="man">${slp ? `<g transform="matrix(1 0 0 .77 0 32.200)">${body}</g>` : body}${slp ? '' : head}</g>${crop ? '' : '<path d="M184 120h16v9h-16z" fill="#1b1c20"/><rect x="129.500" y="39" width="123" height="80" rx="5" fill="#17181a" stroke="#1b1c20" stroke-width="5"/>' + (elf ? SCREEN_SNOW : '')}<path d="M12 124H248L257 134H3Z" fill="#e2b27d"/><path d="M12 124H248L250 126H10Z" fill="#f4cf9f"/><path d="M3 134H257V141H3Z" fill="#a8713f"/><path d="M14 141h8v36h-8zM238 141h8v36h-8z" fill="#7d5230"/><path d="M186 141h46v31h-46z" fill="color-mix(in srgb,var(--c) 74%,#10121c)"/><path d="M190 145h38v10h-38zM190 159h38v10h-38z" fill="var(--c)"/><path d="M204 150h10M204 164h10" stroke="#0006" stroke-width="2.500" stroke-linecap="round"/>${elf ? DESK_GARLAND : ''}<ellipse cx="192" cy="129" rx="17" ry="2.600" fill="#1b1c20"/>${elf ? ELF_PROPS[r] : p === 'mug' && r === 'code' ? NOTE : PROP[r]}${slp ? head : ''}${work ? bits(r) : ''}<g class="man">${elf && idle ? TANGLE : ''}${arms}</g>${slp ? '<g fill="#fff" font-family="inherit" font-weight="700"><text class="mv zl" x="104" y="84" font-size="19">z</text><text class="mv zl" style="animation-delay:-1.500s" x="110" y="76" font-size="25">Z</text></g>' : ''}</svg>`;
};

/** Walks around the workshop when everybody has finished. */
export const drawCat = (cast: Cast): string =>
  '<svg class="cat" viewBox="0 0 70 46" aria-hidden="true"><path d="M12 24C2 22 2 10 8 5" fill="none" stroke="#e08a3c" stroke-width="5" stroke-linecap="round"/><g stroke="#c4702a" stroke-width="5" stroke-linecap="round"><path class="lg" style="transform-origin:18px 30px" d="M18 30v12"/><path class="lg l2" style="transform-origin:44px 30px" d="M44 30v12"/></g><path d="M10 24C10 16 22 16 32 17C42 17 50 18 50 26C50 34 42 34 30 34C18 34 10 34 10 24Z" fill="#ec9a4a"/><path d="M20 17l2 7M27 17l1 7M34 17v7" stroke="#c4702a" stroke-width="3" stroke-linecap="round"/><g stroke="#ec9a4a" stroke-width="5" stroke-linecap="round"><path class="lg l2" style="transform-origin:23px 31px" d="M23 31v11"/><path class="lg" style="transform-origin:39px 31px" d="M39 31v11"/></g><path d="M44 15L45 3L52 8H58L64 3L65 16C65 25 59 27 54 27C48 27 44 23 44 15Z" fill="#ec9a4a"/><circle cx="53" cy="16" r="1.800" fill="#241815"/><circle cx="61" cy="16" r="1.800" fill="#241815"/><path d="M56 20h3l-1.500 2z" fill="#a83f3a"/>' +
  (cast === 'elves' ? CAT_HAT : '') +
  '</svg>';
