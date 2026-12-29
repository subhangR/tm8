/**
 * WHERE THE CHAT WORKS, on the box itself.
 *
 * The project used to be reachable only inside the settings, so a new chat looked
 * as if it had none and nobody found the choice (Bhargav, 19 Oct: "projects don't
 * have a working folder"; Subhang, 20 Oct: "chat already should have the project
 * switcher in the composer in the start state"). Before the first message it is a
 * choice; from then on it is a fact, and a press says so.
 */
import { VectorIcon } from '../../kit';
import { WORDS } from '../../domain/words';
import type { ChatProjectOption } from '../types';
import { CHAT_WORDS } from '../words';
import { ComposerIcon } from './ComposerIcons';
import { ComposerPopover } from './ComposerPopover';
import { ChoiceList, type MenuChoice } from './MenuRows';
import { SCRATCH_PROJECT_ID } from './composer-model';

/** A folder, on the composer icons' 16×16 grid. */
const FOLDER_ART = ['M2 4.25h4l1.5 1.5H14v7H2z'];

export function projectChoices(projects: readonly ChatProjectOption[]): MenuChoice[] {
  return [
    { id: SCRATCH_PROJECT_ID, label: WORDS.noProject, hint: CHAT_WORDS.noProjectMeans },
    ...projects.map((project) => ({ id: project.id as string, label: project.name })),
  ];
}

/** The project by name: the one a started chat has, or the one a new chat would start in. */
export function projectName(
  projects: readonly ChatProjectOption[] | null | undefined, choice: string, locked: boolean, lockedLabel?: string | null,
): string {
  return (locked ? lockedLabel : projects?.find((project) => project.id === choice)?.name) ?? WORDS.noProject;
}

export interface ProjectChipProps {
  /** `null` ⇒ they could not be read, and the chat works in a folder of its own; `undefined` ⇒ not read yet. */
  projects: readonly ChatProjectOption[] | null | undefined;
  /** `''` or `SCRATCH_PROJECT_ID` ⇒ no project. */
  projectChoice: string;
  onProjectChange: (choice: string) => void;
  /** A started chat: the project is a fact now. */
  locked: boolean;
  lockedProjectLabel?: string | null;
  testId?: string;
}

export function ProjectChip({
  projects, projectChoice, onProjectChange, locked, lockedProjectLabel, testId = 'tch-project',
}: ProjectChipProps) {
  const name = projectName(projects, projectChoice, locked, lockedProjectLabel);
  const why = locked ? CHAT_WORDS.projectFixed : projects === null ? CHAT_WORDS.projectsUnread : undefined;
  return (
    <ComposerPopover
      label={CHAT_WORDS.project}
      value={name}
      testId={testId}
      className="tch-project"
      disabled={why !== undefined}
      disabledReason={why}
      menuHeight={360}
      menuWidth={300}
      fitViewport
      trigger={<>
        <VectorIcon paths={FOLDER_ART} size={16} strokeWidth={1.5} className="tch-icon" />
        <span className="tch-pop__value" data-testid={`${testId}-value`}>{name}</span>
        {why ? null : <ComposerIcon name="chevronDown" size={14} className="tch-pick__caret" />}
      </>}
    >
      {(close) => (
        <ChoiceList
          label={CHAT_WORDS.project}
          choices={projectChoices(projects ?? [])}
          value={projectChoice || SCRATCH_PROJECT_ID}
          testId={testId}
          onPick={(id) => { onProjectChange(id); close(); }}
        />
      )}
    </ComposerPopover>
  );
}
