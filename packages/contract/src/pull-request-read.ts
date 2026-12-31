/**
 * A PULL REQUEST AS IT STANDS ON GITHUB, read when a person opens it: its edits, its review comments, its conversation and
 * its checks. The pages of `work-board.ts` show what tm8 stored; none of this is stored.
 *
 *   tracking.pr.files          GET /v2/tracking/pr/:id/files?page=1     its changed files with their edits, a page at a time
 *   tracking.pr.conversation   GET /v2/tracking/pr/:id/conversation     everything else, in one answer
 *
 * WHOSE EYES. For a person only, and with THEIR OWN GitHub login, as the merge. Somebody without one sees what everybody on
 * the internet sees: a private repository is never read with the login of somebody else.
 *
 * GitHub that gives nothing is an answer and no error, so the page can say why. An error is left to mean that tm8 failed, or
 * that this server is older than the read.
 */
import { z } from 'zod';

import { IsoTimestamp } from './schemas.js';
import { PullRequestCheckSchema } from './work-board.js';

const Count = z.number().int().nonnegative();

export const PULL_REQUEST_FILES_PAGE = 100;
/** GitHub lists no more files of a pull request than this, whoever asks. */
export const PULL_REQUEST_FILES_MAX = 3000;
/** The edits of one file that are longer than this stay on GitHub. */
export const PULL_REQUEST_PATCH_MAX = 300_000;
/** The most comments, reviews and review comments that come, of each. */
export const PULL_REQUEST_TALK_MAX = 300;

/**
 * `hidden`: GitHub shows no such pull request with this login. `refused`: it does not take the login. `limit`: it was asked
 * too often. `silent`: it gave no answer.
 */
export const PullRequestNotReadSchema = z.object({
  read: z.literal(false),
  why: z.enum(['hidden', 'refused', 'limit', 'silent']),
  /** It was read with the person's own login. */
  ownLogin: z.boolean(),
  /** When GitHub said to come back. */
  again: IsoTimestamp.nullable(),
}).strict();
export type PullRequestNotRead = z.infer<typeof PullRequestNotReadSchema>;

export const PullRequestFileSchema = z.object({
  path: z.string(),
  /** Its name before, when it got another one. */
  oldPath: z.string().nullable(),
  status: z.enum(['added', 'deleted', 'renamed', 'modified']),
  additions: Count, deletions: Count,
  /** Its hunks as `git diff` writes them, without the lines above the first. Null: `noEdits` says why. */
  patch: z.string().nullable(),
  /** `none`: only its name or its mode changed. `binary`: it is no text. `long`: too long for GitHub or for tm8. */
  noEdits: z.enum(['none', 'binary', 'long']).nullable(),
}).strict();
export type PullRequestFile = z.infer<typeof PullRequestFileSchema>;

export const PullRequestFilesSchema = z.discriminatedUnion('read', [
  z.object({ read: z.literal(true), page: z.number().int().positive(), files: z.array(PullRequestFileSchema), /** There is another page. */ more: z.boolean() }).strict(),
  PullRequestNotReadSchema,
]);
export type PullRequestFiles = z.infer<typeof PullRequestFilesSchema>;

export const PullRequestRemarkSchema = z.object({
  author: z.string().nullable(), text: z.string(), at: IsoTimestamp.nullable(), url: z.string().nullable(),
}).strict();
export type PullRequestRemark = z.infer<typeof PullRequestRemarkSchema>;

export const PullRequestReviewSchema = PullRequestRemarkSchema.extend({
  verdict: z.enum(['approved', 'changes', 'comment', 'dismissed']),
}).strict();
export type PullRequestReview = z.infer<typeof PullRequestReviewSchema>;

export const PullRequestLineThreadSchema = z.object({
  path: z.string(),
  /** Which side of the edits `line` counts on: a removed line has a number only on the old one. */
  side: z.enum(['old', 'new']),
  /** Null: the comment is about the whole file, or its line is gone. */
  line: z.number().int().positive().nullable(),
  /** The line it was written at, whatever became of it. */
  firstLine: z.number().int().positive().nullable(),
  /** Null: GitHub tells that only to somebody with a login. */
  resolved: z.boolean().nullable(),
  outdated: z.boolean(),
  /** The last lines of the edits it was written under. */
  under: z.string().nullable(),
  /** Oldest first. */
  comments: z.array(PullRequestRemarkSchema).min(1),
}).strict();
export type PullRequestLineThread = z.infer<typeof PullRequestLineThreadSchema>;

/** One of the lists. `more`: there are more than `PULL_REQUEST_TALK_MAX`. The whole is null when GitHub did not give it. */
const some = <T extends z.ZodTypeAny>(item: T) => z.object({ items: z.array(item), more: z.boolean() }).strict().nullable();

export const PullRequestConversationSchema = z.discriminatedUnion('read', [
  z.object({
    read: z.literal(true),
    readAt: IsoTimestamp,
    title: z.string(), url: z.string(), author: z.string().nullable(), createdAt: IsoTimestamp.nullable(),
    state: z.enum(['open', 'draft', 'merged', 'closed']),
    /** Its description. */
    text: z.string(),
    headRef: z.string().nullable(), baseRef: z.string().nullable(), headSha: z.string().nullable(),
    files: Count, additions: Count, deletions: Count,
    /** Oldest first. */
    comments: some(PullRequestRemarkSchema),
    /** Oldest first. One that says nothing beside its comments in the files is not among them. */
    reviews: some(PullRequestReviewSchema),
    threads: some(PullRequestLineThreadSchema),
    /** Of `headSha`: failed, running, passed, and by name. */
    checks: some(PullRequestCheckSchema),
  }).strict(),
  PullRequestNotReadSchema,
]);
export type PullRequestConversation = z.infer<typeof PullRequestConversationSchema>;
