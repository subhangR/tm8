import type { ReactNode } from 'react';
import type { EntityDetail } from '@tm8/contract';
import type { WorkBoardPort } from '../agents-board';
import { getKind } from '../domain';
import type { LoopsClient } from '../loops/api';
import { PhoneFormBody } from '../forms/PhoneFormBody';
import { PullRequestBlock } from '../panels/bodies/GenericBody';
import type { BridgesPort } from './api';
import { LOADING, part } from '../kit/part';

const BridgePageBlock = part('The bridge', () => import('./BridgePage').then((m) => m.BridgePageBlock), LOADING);

/**
 * THE PHONE BODY FOR A KIND WITH A PAGE BLOCK (BRIDGE-ENTITY-DESIGN §4.1
 * Mobile: "the same list, panel and link flow" on the phone).
 *
 * The phone shell draws every kind without its own phone screen through the
 * generic `PhoneEntityPage` (title, text, links, messages). A bridge's text is
 * nothing; its page is the `bridge-page` block, and a pull request's is the
 * `pull-request-page` block. So a row whose panel carries one of them gets it
 * as the phone page's body — read from registry DATA, the same way GenericBody
 * reads it, so no host names a kind. Each block is already single-column where
 * it is narrow (bridge-panel.css, agents-board.css). It gets the same clients
 * GenericBody hands it, so the phone's Loops tab is the live one, not 'not
 * wired on this surface'. A phone has no confirmation to merge with, so a pull
 * request offers none there.
 */
export function phoneBodyFor(
  detail: EntityDetail | null | undefined,
  commands: { bridges?: BridgesPort | null; loops?: LoopsClient | null; workBoard?: WorkBoardPort } | null | undefined,
  onOpenEntity: (id: string) => void,
): ReactNode | undefined {
  if (!detail) return undefined;
  const blocks = getKind(detail.kind).panel.blocks ?? [];
  if (blocks.some((b) => b.block === 'pull-request-page') && commands?.workBoard) {
    return <PullRequestBlock detail={detail} port={commands.workBoard} onOpenEntity={onOpenEntity} titled />;
  }
  /* A form's page is its questions and Submit (PhoneFormBody); its text is only the description. */
  if (blocks.some((b) => b.block === 'questionnaire')) return <PhoneFormBody detail={detail} onOpenEntity={onOpenEntity} />;
  if (!blocks.some((b) => b.block === 'bridge-page')) return undefined;
  return <BridgePageBlock detail={detail} port={commands?.bridges} loops={commands?.loops} onOpenEntity={onOpenEntity} />;
}
