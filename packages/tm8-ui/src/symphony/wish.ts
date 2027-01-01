/** WHAT THE PLUS ASKED OF A PAGE. The page may belong to another Space and not be there yet, so the wish waits for it. */
import { createStore } from 'zustand/vanilla';
import type { SpaceId } from '@tm8/contract';

export interface Wish { spaceId: SpaceId; what: 'session' | 'chat' | 'artifact' | 'teammate' }
export const wish = createStore<{ now: Wish | null }>(() => ({ now: null }));
/** Once it is seen to, it is gone: a second visit to the page is a plain one. */
export const granted = (): void => wish.setState({ now: null });
