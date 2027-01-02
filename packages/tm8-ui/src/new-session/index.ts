/**
 * new-session — the create screen that mints a task from a prompt and spawns
 * an agent on it.
 *
 * The stylesheet is imported by the screen itself, not here, following
 * `rich-input`/`files`: mounting the screen from anywhere styles it.
 */
import { LOADING, part } from '../kit/part';

export const NewSessionScreen = part('This page', () => import('./NewSessionScreen').then((m) => m.NewSessionScreen), LOADING);
export type { NewSessionScreenProps, NewSessionPhase } from './NewSessionScreen';
export { NewSessionComposer, type NewSessionComposerProps, type ComposerWorkdir } from './NewSessionComposer';
export const LaunchComposerPopup = part('The launch', () => import('./LaunchComposerPopup').then((m) => m.LaunchComposerPopup));
export type { LaunchComposerPopupProps, PopupTeammate } from './LaunchComposerPopup';
export type { LaunchStarted } from './launch-started';
export { useLaunchComposerState, type LaunchComposerState } from './useLaunchComposerState';
export { TITLE_MAX, canDeriveTitle, deriveTitle, promptBody } from './prompt-title';
export { launchPrompt, type PromptLaunch } from './launch-prompt';
