import type { EntityDetail } from '@tm8/contract';
import { FieldsBlock } from '../panels/bodies/GenericBody';

/**
 * THE FIELDS OF A KIND THE SPACE ADDED, on the phone's page: the same rows, in
 * the same order, as on the computer. They are all such an entry says, so a
 * page without them shows its title and nothing else. Only these kinds carry a
 * `fields` record; for every other kind this draws nothing.
 */
export function PhoneFields({ detail }: { detail: EntityDetail }) {
  const fields = (detail.content as { fields?: unknown } | null)?.fields;
  if (typeof fields !== 'object' || fields === null) return null;
  return (
    <section className="pp-fields" aria-label="Fields">
      <FieldsBlock detail={detail} />
    </section>
  );
}
