/**
 * WHO ANSWERS, AND IN WHICH PROJECT: two rows of the "This chat" menu.
 *
 * Both are written once on the server, so a started chat shows them as facts, with
 * one line that says so. The project is on the box's own row too (`ProjectChip`);
 * both read one value.
 */
import { WORDS } from '../../domain/words';
import { Avatar } from '../../kit';
import type { ChatProjectOption } from '../types';
import { CHAT_WORDS } from '../words';
import { PickRow, StaticRow } from './MenuRows';
import { projectChoices, projectName } from './ProjectChip';
import { SCRATCH_PROJECT_ID } from './composer-model';

interface Mate { id: string; label: string; avatar?: string | null }

/** The face it has in the conversation. The name stands beside it, so nobody hears it twice. */
const faceOf = (mate: Mate) => (
  <span className="tch-menu__face" aria-hidden="true"><Avatar actorId={mate.id} provenance="agent" label={mate.label} size={20} src={mate.avatar ?? null} /></span>
);

export interface ThreadSettingsFieldsProps {
  teammates: readonly Mate[];
  teammateId: string;
  onTeammateChange: (id: string) => void;
  /** Why the list of teammates is what it is, when that needs saying. */
  teammatesNote?: string | null;
  /** `null` ⇒ they could not be read, and the chat works in a folder of its own; `undefined` ⇒ not read yet. */
  projects: readonly ChatProjectOption[] | null | undefined;
  projectChoice: string;
  onProjectChange: (choice: string) => void;
  /** A started chat: both are facts now. */
  locked: boolean;
  lockedProjectLabel?: string | null;
}

export function ThreadSettingsFields({
  teammates, teammateId, onTeammateChange, teammatesNote = null, projects, projectChoice, onProjectChange, locked, lockedProjectLabel,
}: ThreadSettingsFieldsProps) {
  const who = teammates.find((entry) => entry.id === teammateId);
  return (
    <>
      {locked ? (
        <StaticRow
          label={WORDS.whoAnswers}
          value={who?.label ?? '—'}
          leading={who ? faceOf(who) : null}
          testId="tch-settings-teammate"
        />
      ) : (
        <PickRow
          label={WORDS.whoAnswers}
          choices={teammates.map((entry) => ({ id: entry.id, label: entry.label, leading: faceOf(entry) }))}
          value={teammateId}
          onPick={onTeammateChange}
          testId="tch-settings-teammate"
        />
      )}
      {!locked && teammatesNote ? <p className="tch-menu__note">{teammatesNote}</p> : null}
      {locked || projects === null ? (
        <StaticRow
          label={CHAT_WORDS.project}
          value={projectName(projects, projectChoice, locked, lockedProjectLabel)}
          testId="tch-settings-project-locked"
        />
      ) : (
        <PickRow
          label={CHAT_WORDS.project}
          choices={projectChoices(projects ?? [])}
          value={projectChoice || SCRATCH_PROJECT_ID}
          onPick={onProjectChange}
          testId="tch-settings-project"
        />
      )}
      {locked ? <p className="tch-menu__note">{CHAT_WORDS.setAtStart}</p> : null}
    </>
  );
}
