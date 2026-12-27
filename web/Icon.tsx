/** Drawn with the same line, so that a glance is enough. The words stay beside them. */
const SHAPES = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 13l4 4L19 7',
  cross: 'M6 6l12 12M18 6L6 18',
  send: 'M12 19V5M6 11l6-6 6 6',
  stop: 'M7 7h10v10H7z',
  tools: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  usage: 'M4 18a8.500 8.500 0 1 1 16 0M12 15l4-5',
  arrange: 'M4 5h16v14H4zM10 5v14M10 12h10',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5',
  team: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7M3 20c0-4 2.500-6 6-6s6 2 6 6M16 4.500a3.500 3.500 0 0 1 0 6M18 14.500c2 .8 3 2.600 3 5.500',
  attach:
    'M20 11l-8.500 8.500a5 5 0 0 1-7-7L13 4a3.500 3.500 0 0 1 5 5l-8.500 8.500a2 2 0 0 1-3-3L14 7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  terminal: 'M3 5h18v14H3zM7 9.500l3 2.500-3 2.500M12.500 15H17',
  branch:
    'M7 9.500v5M7 4.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5M7 14.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5M17 4.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5M17 9.500c0 4-4 3.500-8 6',
  receive: 'M12 5v14M6 13l6 6 6-6',
  again: 'M20 11a8 8 0 1 0-2.500 6.500M20 5v6h-6',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  bin: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 8v4.500l3 2',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4.500 4.500',
  back: 'M9 6L4 11l5 5M4 11h10a5 5 0 0 1 0 10h-3',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4',
  manage: 'M4 20l1-4L16 5l3 3L8 19zM13.500 7.500l3 3',
  folder: 'M3 6h6l2 2.500h10V19H3z',
  think:
    'M12 5a3.500 3.500 0 0 0-6.500 1.500A3.500 3.500 0 0 0 4 12.500 3.500 3.500 0 0 0 6.500 18 3 3 0 0 0 12 18.500zM12 5a3.500 3.500 0 0 1 6.500 1.500A3.500 3.500 0 0 1 20 12.500 3.500 3.500 0 0 1 17.500 18 3 3 0 0 1 12 18.500M8 10.500c1.500 0 2.500 1 2.500 2.500M16 10.500c-1.500 0-2.500 1-2.500 2.500',
  bubble: 'M4 5h16v11h-9l-4.500 4v-4H4z',
} as const;
export type IconName = keyof typeof SHAPES;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="sign" viewBox="0 0 24 24" aria-hidden="true">
      <path d={SHAPES[name]} />
    </svg>
  );
}
