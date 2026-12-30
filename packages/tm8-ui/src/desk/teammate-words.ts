import { LAUNCH_MODEL_CATALOG } from '@tm8/contract';

export { LAUNCH_MODES } from '../domain/launch';
export const launchModelLabel = (model: string): string => LAUNCH_MODEL_CATALOG.find((row) => row.model === model)?.label ?? model;
