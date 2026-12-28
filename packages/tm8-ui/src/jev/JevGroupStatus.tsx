import type { LaunchSuggestGroup } from '@tm8/contract';

import { WORDS } from '../domain/words';
import { Button } from '../kit';
import { FAILURE_WORDS, SKIP_WORDS } from './format';
import type { JevGroupState } from './useJevSuggestions';

/**
 * A group that has not answered with suggestions: asking, failed (with its own
 * "Try again"), or skipped. One group's trouble is drawn in that group's section and
 * nowhere else — design rule 3, "one group failing never affects another". What a
 * failed question cost stands with the other costs, at the end of the panel.
 */
export function JevGroupStatus({ group, state, onRetry }: {
  group: LaunchSuggestGroup;
  state: JevGroupState<unknown>;
  onRetry(group: LaunchSuggestGroup): void;
}) {
  if (state.status === 'asking') {
    return (
      <p className="jev-status jev-status--asking" role="status" data-testid={`jev-${group}-status`} data-status="asking">
        <span className="jev-spin" aria-hidden="true" />
        Asking Jev
      </p>
    );
  }
  /* No key is a NODE fact, not a group's: the run bar says it once, inline
     (design §3.3, "Nothing else changes"), rather than every section at once. */
  if (state.status === 'failed' && state.reason === 'no_key') return null;
  if (state.status === 'failed') {
    return (
      <p className="jev-status" role="status" data-testid={`jev-${group}-status`} data-status="failed">
        {FAILURE_WORDS[state.reason]}
        <Button look="quiet" data-testid={`jev-${group}-retry`} onClick={() => onRetry(group)}>{WORDS.tryAgain}</Button>
      </p>
    );
  }
  if (state.status === 'skipped') {
    return (
      <p className="jev-status" role="status" data-testid={`jev-${group}-status`} data-status="skipped">
        {SKIP_WORDS[state.reason]}
      </p>
    );
  }
  return null;
}
