import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Key } from './i18n.ts';
import { Icon, type IconName } from './Icon.tsx';
import {
  EDGES,
  OPPOSITE,
  USUAL_PLACES,
  usePreferences,
  type Edge,
  type Places,
} from './preferences.tsx';
import { Window } from './Window.tsx';

type Block = 'side' | 'chat' | 'agents';
const BLOCKS: Record<Block, { name: Key; icon: IconName }> = {
  side: { name: 'projects', icon: 'folder' },
  chat: { name: 'chatZone', icon: 'bubble' },
  agents: { name: 'agentsZone', icon: 'team' },
};
const EDGE: Record<Edge, Key> = {
  left: 'toLeft',
  top: 'toTop',
  bottom: 'toBottom',
  right: 'toRight',
};

const ARROWS: Record<string, Edge> = {
  ArrowLeft: 'left',
  ArrowUp: 'top',
  ArrowDown: 'bottom',
  ArrowRight: 'right',
};

/** The most useful ones, to choose at a glance. The others are made by dragging. */
const READY: { name: Key; places: Places }[] = [
  { name: 'usualPlaces', places: USUAL_PLACES },
  { name: 'chatOnRight', places: { side: 'left', chat: 'right' } },
  { name: 'chatInMiddle', places: { side: 'left', chat: 'left' } },
  { name: 'chatOnTop', places: { side: 'left', chat: 'top' } },
  { name: 'projectsOnRight', places: { side: 'right', chat: 'bottom' } },
  { name: 'chatOnLeft', places: { side: 'right', chat: 'left' } },
];

/** The agents take the room that the chat leaves, so they are always across from it. */
const edgeOf = (block: Block, places: Places): Edge =>
  block === 'agents' ? OPPOSITE[places.chat] : places[block];

const moved = (block: Block, edge: Edge): Partial<Places> =>
  block === 'agents' ? { chat: OPPOSITE[edge] } : { [block]: edge };

/** The side of a box that is the closest to a point. */
function nearestEdge(box: DOMRect, x: number, y: number): Edge {
  const across = (x - box.left) / box.width;
  const down = (y - box.top) / box.height;
  const far: Record<Edge, number> = {
    left: across,
    right: 1 - across,
    top: down,
    bottom: 1 - down,
  };
  return EDGES.toSorted((a, b) => far[a] - far[b])[0] ?? 'left';
}

/** What a layout looks like, without a word. */
function Drawing({ places: { side, chat } }: { places: Places }) {
  const zone = (block: Block) => (
    <span data-block={block}>
      <Icon name={BLOCKS[block].icon} />
    </span>
  );
  return (
    <span className="plan small" data-side={side} data-chat={chat} aria-hidden>
      {zone('side')}
      <span className="inside">
        {zone('agents')}
        {zone('chat')}
      </span>
    </span>
  );
}

/** A small plan of the window: each zone is dragged where the person wants it. */
export function Arrange({ onClose }: { onClose: () => void }) {
  const { places, arrange, t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const plan = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<Block | null>(null);

  const zone = (block: Block) => {
    const { name, icon } = BLOCKS[block];
    return (
      <button
        type="button"
        data-block={block}
        aria-label={`${t(name)}, ${t(EDGE[edgeOf(block, places)])}`}
        {...handles(block)}
      >
        <Icon name={icon} />
        {t(name)}
      </button>
    );
  };

  const handles = (block: Block) => ({
    className: dragged === block ? 'dragged' : undefined,
    onKeyDown: (event: KeyboardEvent): void => {
      const edge = ARROWS[event.key];
      if (!edge) return;
      event.preventDefault();
      arrange(moved(block, edge));
    },
    onPointerDown: (event: PointerEvent<HTMLElement>): void => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragged(block);
    },
    onPointerMove: ({ clientX, clientY }: PointerEvent<HTMLElement>): void => {
      const around = block === 'side' ? plan.current : inside.current;
      if (dragged !== block || !around) return;
      const edge = nearestEdge(around.getBoundingClientRect(), clientX, clientY);
      if (edge !== edgeOf(block, places)) arrange(moved(block, edge));
    },
    onLostPointerCapture: (): void => setDragged(null),
  });

  return (
    <Window ref={dialog} title={t('arrange')} onClose={onClose} className="arrange">
      <p className="hint">{t('arrangeHelp')}</p>
      <div className="plan" ref={plan} data-side={places.side} data-chat={places.chat}>
        {zone('side')}
        <div className="inside" ref={inside}>
          {zone('agents')}
          {zone('chat')}
        </div>
      </div>
      <ul className="layouts">
        {READY.map((ready) => (
          <li key={ready.name}>
            <button
              type="button"
              aria-pressed={ready.places.side === places.side && ready.places.chat === places.chat}
              onClick={() => arrange(ready.places)}
            >
              <Drawing places={ready.places} />
              {t(ready.name)}
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">{t('arrangeSizes')}</p>
    </Window>
  );
}
