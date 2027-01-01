import { LOADING, part } from '../kit/part';

export const LazySymphonyScreen = part('Symphony', () => import('./SymphonyScreen').then((m) => m.SymphonyScreen), LOADING);
