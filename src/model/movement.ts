export type Turn = 'left' | 'through' | 'right' | 'uturn';

/**
 * One movement, from one leg of an intersection to another.
 * Its Synchro name (such as NBL) belongs to a network, not to the movement.
 */
export interface Movement {
  id: string;
  from: string;
  to: string;
  turn: Turn;
}
