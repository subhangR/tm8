/** HOW EACH TASK WAS LOOKED AT LAST: its timeline, its session, or its details. A step to another one and back finds it as it was. */
import { createStore } from 'zustand/vanilla';

export type Look = 'timeline' | 'session' | 'details';
export const looks = createStore<Readonly<Record<string, Look>>>(() => ({}));
export const lookAt = (taskId: string, look: Look): void => looks.setState({ [taskId]: look });
