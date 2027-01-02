import { LOADING, part } from '../../kit/part';
export const ArchitectureMap = part('The map', () => import('./ArchitectureMap').then((m) => m.ArchitectureMap), LOADING);
export type { ArchitectureMapProps } from './ArchitectureMap';
