/**
 * WHAT ONLY THE LAUNCH DIALOG ASKS THE NODE, for every place that opens it.
 *
 * Run on a task, the lists, a retry and Symphony each mount the dialog with
 * the props they know. These few reads are the same for all of them, so they
 * come from the shell (`GateApp`) through a context, and a new host gets them
 * without a line of its own. Without the context (a test, a gallery) the
 * dialog says what it cannot show.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { ClaudeConnectorsView, CredentialsSpaceListView, CredentialsSpacePolicyView, SpaceId } from '@tm8/contract';

import type { LaunchProfile } from '../domain/launch';
import type { Seam } from '../data/seam';
import { sharedRead } from '../data/shared-read';
import { readLastProject } from './launch-projects';

export type ClaudeConnectorsAsk = { model?: string | null; source?: 'member' | 'space' | 'node' | null; again?: boolean };

export interface LaunchOptionsPort {
  claudeConnectors?(ask: ClaudeConnectorsAsk): Promise<ClaudeConnectorsView>;
  spaceLogins?(): Promise<CredentialsSpaceListView>;
  loginPolicy?(): Promise<CredentialsSpacePolicyView>;
  /** Undefined: not known here. */
  profiles?: readonly LaunchProfile[];
  /** The project of the newest session in this Space, asked once. */
  lastProject?(): Promise<string | null>;
}

const NOTHING: LaunchOptionsPort = {};
const Context = createContext<LaunchOptionsPort>(NOTHING);
export const useLaunchOptions = (): LaunchOptionsPort => useContext(Context);

export function LaunchOptionsProvider({ port, children }: { port: LaunchOptionsPort; children: ReactNode }) {
  return <Context.Provider value={port}>{children}</Context.Provider>;
}

const FRESH_MS = 30_000;

/** The port over a seam. One read is shared by the opens that come close together. */
export function useLaunchOptionsPort(seam: Seam, spaceId: string, profiles: readonly LaunchProfile[]): LaunchOptionsPort {
  const reads = useMemo<LaunchOptionsPort>(() => {
    if (!spaceId) return NOTHING;
    const space = spaceId as SpaceId;
    const { claudeConnectors, workBoard } = seam.commands ?? {};
    const logins = seam.credentials?.space;
    const once = <T,>(read: () => Promise<T>) => {
      const shared = sharedRead(async (_: null) => read(), () => 'one', { freshForMs: FRESH_MS });
      return () => shared(null);
    };
    return {
      ...(claudeConnectors ? { claudeConnectors: (ask: ClaudeConnectorsAsk) => claudeConnectors(space, ask) } : {}),
      ...(logins?.list ? { spaceLogins: once(() => logins.list(space)) } : {}),
      ...(logins?.policy ? { loginPolicy: once(() => logins.policy(space)) } : {}),
      ...(workBoard ? {
        lastProject: once(async () => {
          const { sessions } = await workBoard.board(spaceId);
          const started = sessions.filter((s) => s.project).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
          return started[0]?.project?.id ?? null;
        }),
      } : {}),
    };
  }, [seam, spaceId]);
  return useMemo(() => ({ ...reads, profiles }), [reads, profiles]);
}

export { readLastProject };
