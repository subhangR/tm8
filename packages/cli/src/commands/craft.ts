/**
 * `tm8 craft approve|ask-changes` (crafts.approvals.record, migration 472): a
 * person's answer to one of a product craft's three approvals.
 *
 * AN ANSWER IS ABOUT PAGES AT A VERSION, so the person names both: `--pages
 * <page-id>@3,<page-id>@5` is what they looked at. A role would not do: another
 * page may have taken it since, at the same version. The node refuses a page or
 * a version that is not there any more. Without `--pages` nothing is sent, and
 * the refusal prints them as they are now.
 *
 * Only a person answers: the node refuses an agent's session and a tool run,
 * whatever this module sends. Making a product and giving its pages roles is
 * `tm8 entity create craft` and `tm8 collection add --role`.
 */
import { craftApprovals, craftPageRoleName, type CommandResult, type CraftProductState, type EntityDetail } from '@tm8/contract';

import { observedInvoke, clientFor } from '../discovery/observe.js';
import { CliError, EXIT_OK, EXIT_USAGE, type ExitCode } from '../exit.js';
import { resolveMutationId } from '../mutation.js';
import type { CommandContext, CommandModule } from '../run.js';
import { assertKnownOptions, requireArg } from './entity.js';

const productOf = (entity: { state?: unknown } | undefined): CraftProductState | undefined =>
  (entity?.state as { product?: CraftProductState } | undefined)?.product;

/** `--pages <page-id>@<version>,...`: what a person read. */
export function namedPages(raw: string): { entityId: string; version: number }[] {
  return raw.split(',').map((part) => {
    const [, entityId, version] = /^\s*([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})@(\d+)\s*$/i.exec(part) ?? [];
    if (!entityId) {
      throw new CliError(`--pages expects <page-id>@<version>,... — got ${JSON.stringify(part.trim())}`, EXIT_USAGE, {
        hint: '`tm8 entity context <craft-id>` lists the pages with their ids and versions' });
    }
    return { entityId: entityId.toLowerCase(), version: Number(version) };
  });
}

function answer(decision: 'approved' | 'changes_asked') {
  return async (cmd: CommandContext): Promise<ExitCode> => {
    assertKnownOptions(cmd, ['pages', 'note', 'mutation-id']);
    const craftId = requireArg(cmd, 0, '<craft-id>');
    const which = requireArg(cmd, 1, '<1|2|3>');
    if (!/^[123]$/.test(which)) throw new CliError('an approval is 1 (the prototype), 2 (the full design) or 3 (the start of the build)', EXIT_USAGE);
    const note = cmd.options.value('note');
    if (decision === 'changes_asked' && !note?.trim()) throw new CliError('say what should change: --note <text>', EXIT_USAGE);
    const named = cmd.options.value('pages');
    const seen = named === undefined ? null : namedPages(named);

    const client = clientFor(cmd.ctx);
    const product = productOf(await observedInvoke<EntityDetail>(client, 'entities.get', { params: { id: craftId } }));
    if (!product) throw new CliError(`${craftId} is not a product craft, so it has no approvals`, EXIT_USAGE);
    if (!seen) {
      const { covers, waitsFor } = craftApprovals(product)[Number(which) - 1]!;
      const now = product.pages.filter((page) => covers.includes(page.role));
      throw new CliError('name the pages and versions you looked at with --pages', EXIT_USAGE, {
        hint: waitsFor ?? `they are now --pages ${now.map((page) => `${page.entityId}@${page.version}`).join(',')} (${now.map((page) => craftPageRoleName(page.role)).join(', ')})` });
    }
    const pages = seen.map(({ entityId, version }) => {
      const page = product.pages.find((p) => p.entityId === entityId);
      if (!page) throw new CliError(`${entityId} has no role in this craft`, EXIT_USAGE);
      return { role: page.role, entityId, version };
    });
    const result = await observedInvoke<CommandResult>(client, 'crafts.approvals.record', {
      params: { craftId },
      body: { clientMutationId: resolveMutationId(cmd.options.value('mutation-id')), approval: Number(which), decision, pages, ...(note?.trim() ? { note } : {}) },
    });
    cmd.out.data(result, () => craftApprovals(productOf(result.entity)!)
      .map((a) => `${a.n} ${a.title}: ${a.state.word.toLowerCase()}. ${a.state.why}`).join('\n'));
    return EXIT_OK;
  };
}

export const CRAFT_COMMANDS: CommandModule[] = [
  { path: ['craft', 'approve'], run: answer('approved') },
  { path: ['craft', 'ask-changes'], run: answer('changes_asked') },
];
