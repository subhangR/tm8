/** WHAT THE TWO VIEWS OF THE TOWN HAVE IN COMMON: the camera, and what the page asks of a view. */
import type { Isle } from './sea';
import type { TownPlace } from './model';
import type { Paint } from './paint';

/** `zoom`: how many pixels a unit of the land takes. */
export interface Camera { x: number; z: number; zoom: number; turn: number; tilt: number }
export const STRAIGHT = { turn: 0, tilt: .86 } as const;
/** What the person points at and what they picked, by id, and the place under the pointer. */
export interface Marks { over: string | null; picked: string | null; place: TownPlace | null; /** The island of that place. */ isle: string | null }

export interface TownView {
  flat: boolean;
  resize(width: number, height: number): void;
  paint(paint: Paint): void;
  render(seconds: number, marks: Marks): void;
  /** Where a point over the sea is on the screen. */
  project(x: number, height: number, z: number): readonly [x: number, y: number];
  /** The point of the land under the pointer. */
  ground(px: number, py: number): readonly [x: number, z: number];
  drag(dx: number, dy: number): void;
  turn?(dx: number, dy: number): void;
  dispose(): void;
}
export type OpenView = (host: HTMLElement, isles: readonly Isle[], camera: Camera, paint: Paint) => TownView;

/** How many piles of books stand at the library, and how high each is. */
export const pilesOf = (made: number): { angle: number; books: number }[] =>
  Array.from({ length: Math.min(16, Math.ceil(made / 4)) }, (_, i) => ({ angle: Math.PI + (i % 2 ? 1 : -1) * ((i + 1) >> 1) * .3, books: 1 + ((i * 3 + 3) % 5) }));

/** Helpers inside a session stand round it, smaller, and no more than six are drawn. */
export const HELPERS: readonly (readonly [number, number])[] = [[-1.45, .1], [1.45, .1], [-1.05, -1], [1.05, -1], [0, -1.45], [-1.9, -.9]];
