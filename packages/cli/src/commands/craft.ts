/**
 * `tm8 craft approve|ask-changes` (crafts.approvals.record, migration 472): a
 * person's answer to one of a product craft's three approvals.
 *
 * AN ANSWER IS ABOUT VERSIONS, so the person names them: `--pages brief@3,
 * prototype@5` is what they looked at. The node refuses a version that is not
 * there any more. Without `--pages` nothing is sent, and the refusal prints the
 * versions as they are now.
 *
 * Only a person answers: the node refuses an agent's session and a tool run,
 * whatever this module sends. Making a product and giving its pages roles is
 * `tm8 entity create craft` and `tm8 collection add --role`.
 */
import { CraftPageRoleSchema, craftApprovals, type CommandResult, type CraftPageVersion, type CraftProductState, type EntityDetail } from '@tm8/contract';

import { observedInvoke, clientFor } from '../discovery/observe.js';
import { CliError, EXIT_OK, EXIT_USAGE, type ExitCode } from '../exit.js';
import { resolveMutationId } from '../mutation.js';
import type { CommandContext, CommandModule } from '../run.js';
import { assertKnownOptions, requireArg } from './entity.js';

const productOf = (entity: { state?: unknown } | undefined): CraftProductState | undefined =>
  (entity?.state as { product?: CraftProductState } | undefined)?.product;

const pagesText = (pages: readonly { role: string; version: number | null }[]): string =>
  pages.map((page) => `${page.role}@${page.version}`).join(',');

function namedPages(raw: string): { role: CraftPageVersion['role']; version: number }[] {
  return raw.split(',').map((part) => {
    const [, name, version] = /^\s*([a-z]+)@(\d+)\s*$/.exec(part) ?? [];
    const role = CraftPageRoleSchema.safeParse(name);
    if (!role.success) {
      throw new CliError(`--pages expects <role>@<version>,... — got ${JSON.stringify(part.trim())}`, EXIT_USAGE, { hint: 'for example --pages brief@3,prototype@5' });
    }
    return { role: role.data, version: Number(version) };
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
      throw new CliError('name the versions you looked at with --pages', EXIT_USAGE, {
        hint: waitsFor ?? `they are now --pages ${pagesText(product.pages.filter((page) => covers.includes(page.role)))}` });
    }
    const pages = seen.map(({ role, version }) => {
      const page = product.pages.find((p) => p.role === role);
      if (!page) throw new CliError(`this craft has no ${role} page`, EXIT_USAGE);
      return { role, entityId: page.entityId, version };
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
