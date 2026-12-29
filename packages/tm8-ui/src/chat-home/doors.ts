/** The addresses the chat's answers lead to. */
import type { SpaceId } from '@tm8/contract';
import { build, emptyPanels, normalize } from '../routes';

/** `#/s/{space}/settings/{section}`: the logins of a person, and tm8's list of models with their identifiers. */
export function settingsHash(spaceId: SpaceId | string, section: 'credentials' | 'models'): string {
  return build(normalize({
    spaceId: spaceId as SpaceId,
    target: { view: 'settings', section },
    panels: emptyPanels(),
  })).hash;
}
