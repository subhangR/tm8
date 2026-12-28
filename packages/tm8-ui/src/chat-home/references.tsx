/**
 * WHAT GOES WITH A MESSAGE BY NAME: a skill, or an entry of the space.
 *
 * The body of a message is the one channel that reaches the agent word for word, so
 * a reference is written into it when it is sent, and stands above the field as a
 * chip until then: nobody reads an identifier in what they type.
 */
import type { EntityId } from '@tm8/contract';
import { KindIcon } from '../domain';
import { skillReference } from '../rich-input';
import { ComposerIcon } from './composer/ComposerIcons';
import { CHAT_WORDS } from './words';

export interface MessageReference {
  id: EntityId;
  kind: string;
  title: string;
}

const isSkill = (reference: MessageReference): boolean => reference.kind === 'skill';

/**
 * The message with its references. A skill is the same `/` reference the field
 * itself writes; an entry is its title with its id beside it as code, which the
 * conversation draws as the entry's own chip.
 */
export function withReferences(body: string, references: readonly MessageReference[]): string {
  const skills = references.filter(isSkill).map(({ title, id }) => skillReference(title, id).trim());
  const context = references.filter((reference) => !isSkill(reference)).map(({ title, id }) => `${title.replace(/`/g, "'")} \`${id}\``);
  return [
    body,
    ...(skills.length > 0 ? [`Skills: ${skills.join(' ')}`] : []),
    ...(context.length > 0 ? [`Context: ${context.join(' · ')}`] : []),
  ].join('\n\n');
}

/** The references of the message being written, each with its way out. */
export function References({ items, onRemove }: { items: readonly MessageReference[]; onRemove: (id: EntityId) => void }) {
  if (items.length === 0) return null;
  return (
    <ul className="tch-refs" data-testid="tch-refs" aria-label={CHAT_WORDS.goesWithIt}>
      {items.map((item) => (
        <li key={item.id} className="tch-ref" data-testid={`tch-ref-${item.id}`}>
          <KindIcon kind={item.kind} size={14} />
          <span className="tch-ref__name">{item.title}</span>
          <button type="button" className="tch-iconbtn" data-testid={`tch-ref-remove-${item.id}`} aria-label={CHAT_WORDS.removeNamed(item.title)} onClick={() => onRemove(item.id)}>
            <ComposerIcon name="close" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
