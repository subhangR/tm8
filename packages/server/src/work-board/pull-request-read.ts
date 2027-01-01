/**
 * What GitHub has of one pull request now (contract/pull-request-read.ts): its edits, and what was said about it.
 *
 * TWO DOORS, ONE BEHIND THE OTHER. The database decides who may read the pull request in tm8 (478), as for its page. Then
 * GitHub decides, by the person's OWN login (`read_account_git_credential` under their claims, as the merge). Anybody in a
 * Space can link any address, so neither the login of the Space nor the one of the server may open what it names: the
 * server's is used only for a repository that is public, where it changes nothing but how often GitHub answers.
 */
import { CollabError, PULL_REQUEST_FILES_MAX, PULL_REQUEST_FILES_PAGE, PullRequestConversationSchema, PullRequestFilesSchema } from '@tm8/contract';

import { DbGitHubCredentialStore } from '../credentials/github-credential-store.js';
import { claimsFor, requireUuidParam } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { HandlerRegistry } from '../facade/registry.js';
import { resolveServerDataDir } from '../http/config.js';
import type { RequestContext } from '../http/types.js';
import { GithubClient, resolveGithubToken } from '../tracking/github.js';
import { isPublic, readConversation, readFiles } from '../tracking/github-pull-request.js';

/** The app gives up on a call after 15 seconds. What has come by then is worth more than nothing. */
const WITHIN_MS = 12_000;
const PAGES = PULL_REQUEST_FILES_MAX / PULL_REQUEST_FILES_PAGE;

export interface PullRequestReadOptions {
  /** Injected in tests; defaults to the stored logins. */
  credentials?: Pick<DbGitHubCredentialStore, 'resolve'>;
  fetchImpl?: typeof fetch;
  /** The login of this server, if an operator set one. */
  serverToken?: () => string | undefined;
}

interface Subject { repo: string; number: number; client: GithubClient; ownLogin: boolean; signal: AbortSignal }

export function registerPullRequestReadHandlers(registry: HandlerRegistry, deps: FacadeDeps, options: PullRequestReadOptions = {}): void {
  const { fetchImpl, serverToken = resolveGithubToken } = options;
  const clientOf = (token?: string) => new GithubClient({ token, ...(fetchImpl ? { fetchImpl } : {}) });
  const credentials = () => options.credentials ?? new DbGitHubCredentialStore({ db: deps.db, dataDir: deps.config.dataDir ?? resolveServerDataDir() });

  const subjectOf = async (ctx: RequestContext): Promise<Subject> => {
    const claims = claimsFor(await deps.owner(), ctx);
    const { pullRequest } = await deps.db.rpc<{ pullRequest: { repository: string; number: number } }>(claims, 'read_pull_request', [requireUuidParam(ctx, 'id')]);
    const subject = { repo: pullRequest.repository, number: pullRequest.number, signal: AbortSignal.timeout(WITHIN_MS) };
    // A stored login that cannot be opened is none, as for the list of repositories.
    const own = await credentials().resolve(claims as never).catch(() => null);
    if (own?.token) return { ...subject, client: clientOf(own.token), ownLogin: true };
    const token = serverToken();
    const server = token ? clientOf(token) : null;
    return { ...subject, client: server && await isPublic(server, subject.repo, subject.signal) ? server : clientOf(), ownLogin: false };
  };

  const FOR_PEOPLE = 'a pull request is read from GitHub with the login of a person, for that person only';
  registry.registerAll({
    'tracking.pr.files': requireHumanSession(async (ctx) => {
      const page = Number(ctx.query.get('page') ?? '1');
      if (!Number.isInteger(page) || page < 1 || page > PAGES) throw new CollabError('invalid_input', `page is a number from 1 to ${String(PAGES)}`);
      const { client, repo, number, ownLogin, signal } = await subjectOf(ctx);
      return PullRequestFilesSchema.parse(await readFiles(client, repo, number, page, ownLogin, signal));
    }, FOR_PEOPLE),
    'tracking.pr.conversation': requireHumanSession(async (ctx) => {
      const { client, repo, number, ownLogin, signal } = await subjectOf(ctx);
      return PullRequestConversationSchema.parse(await readConversation(client, repo, number, ownLogin, signal));
    }, FOR_PEOPLE),
  });
}
