import { agentCredentialProviderFor, type AgentCredentialHome, type AgentCredentialHomePort } from './agent-credentials.js';
import { API_KEY_PROVIDER_DISPLAY_NAME, apiKeyBackendForModel, isApiKeyCredentialProvider } from '../credentials/api-key-credentials.js';
import { SpawnError, type CredentialSource, type GraphAuth } from './types.js';

/** Member lookup and fail-closed backend validation shared by sessions and chat. */
export async function resolveMemberCredentialHome(
  port: AgentCredentialHomePort | undefined,
  auth: GraphAuth,
  agentTool: string,
  model: string | null,
  source: CredentialSource | null = null,
): Promise<AgentCredentialHome | null> {
  const backend = apiKeyBackendForModel(agentTool, model);
  if (backend) {
    const home = port
      ? await port.resolve(auth, { agentTool, model })
      : null;
    const name = API_KEY_PROVIDER_DISPLAY_NAME[backend];
    if (!home || home.provider !== backend) {
      throw new SpawnError(
        `${model} runs only on your own ${name} key, and no ${name} key is connected ` +
          'for your account — connect it under Settings → Agent logins, or pick a model ' +
          `that ${agentTool} runs natively`,
        'conflict',
        { agentTool, model, provider: backend },
      );
    }
    if (!home.apiKey?.trim()) {
      throw new SpawnError(
        `${model} runs only on your own ${name} key, and your connected ${name} key ` +
          'could not be read — reconnect it under Settings → Agent logins',
        'conflict',
        { agentTool, model, provider: backend },
      );
    }
    return home;
  }

  if (source === 'node') return null;
  const home = port
    ? await port.resolve(auth, { agentTool, model })
    : null;
  const provider = agentCredentialProviderFor(agentTool);
  if (provider === 'antigravity' && home?.provider !== provider) {
    throw new SpawnError('Connect your Google Antigravity login in Settings → Agent logins.', 'conflict');
  }
  if (home && provider && home.provider !== provider) {
    throw new SpawnError(`The connected credential does not match the ${provider} provider for ${agentTool}`,
      'conflict', { agentTool, provider });
  }
  if (source === 'member' && !home && provider) {
    throw new SpawnError(
      `credentialSources.${provider} 'member' was requested but no active ${provider} ` +
        'credential is connected for your account — connect it under Settings → Agent logins, ' +
        "or launch with the node credential ('node')",
      'conflict',
      { agentTool, provider },
    );
  }
  if (source === 'member' && home && isApiKeyCredentialProvider(home.provider)
    && home.apiKey === undefined) {
    throw new SpawnError(
      `credentialSources.${home.provider} 'member' was requested and a ${home.provider} ` +
        'credential is connected, but its stored key could not be read — reconnect it ' +
        "under Settings → Agent logins, or launch with the node credential ('node')",
      'conflict',
      // The ACTUAL provider, not the tool's native one, so the member is
      // pointed at the credential that is the problem.
      { agentTool, provider: home.provider },
    );
  }
  return home;
}
