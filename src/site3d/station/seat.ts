/** Whether the player is at the computer or on their feet, and the short ways between the two */
export type Seat = 'seated' | 'opening' | 'standing' | 'sitting';
export type SeatEvent = 'stand-up' | 'ready' | 'failed' | 'sit-down' | 'at-computer' | 'lost';

const MOVES: Record<Seat, Partial<Record<SeatEvent, Seat>>> = {
  seated: { 'stand-up': 'opening' },
  opening: { ready: 'standing', failed: 'seated', 'sit-down': 'seated', lost: 'seated' },
  standing: { 'sit-down': 'sitting', lost: 'seated' },
  sitting: { 'at-computer': 'seated', lost: 'seated' },
};

/** Events that make no sense where the player is change nothing: a second click, a load that finished too late */
export const nextSeat = (seat: Seat, event: SeatEvent): Seat => MOVES[seat][event] ?? seat;
