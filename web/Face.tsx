import type { Pose } from './character.ts';
import { Drawing } from './Drawing.tsx';
import type { ProviderId } from '../shared/protocol.ts';
import { roleOfSeat, seedOfSeat, type Seat } from './team.ts';

interface Props {
  brand: ProviderId;
  seat: Seat;
  pose: Pose;
  /** Its clothes, as at the desk. */
  color: string;
}

/** The head of the character that sits at a desk: the same one, wherever it speaks. */
export const Face = ({ brand, seat, pose, color }: Props) => (
  <span className="face" aria-hidden="true" style={{ '--c': color }}>
    <Drawing seed={seedOfSeat(brand, seat)} role={roleOfSeat(seat)} pose={pose} crop />
  </span>
);
