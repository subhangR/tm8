/** What the gate needs of Craft before a craft is opened. Its screens are parts of their own (`views/gate-parts`). */
export type { CraftTarget } from './CraftScreen';
export { craftSourceFromSeam } from './craft-source';
export { craftsSourceFromSeam } from './crafts-source';
export { CraftHeaderSwitcher } from './CraftHeaderSwitcher';
export { craftTabsKey, localOpenCraftsPort, serverOpenCraftsPort } from './craft-open-tabs';
export { lastCraftKey, readLastCraft, writeLastCraft } from './last-craft';
