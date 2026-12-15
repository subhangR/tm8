import { z } from 'zod';

export const ProviderSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  title: z.string().min(1).max(80),
  summary: z.string().min(1).max(400),
  category: z.enum(['Development', 'Design', 'Communication', 'Productivity', 'Data', 'Research']),
  publisher: z.string().min(1).max(80),
  endpoint: z.string().url(),
  docsUrl: z.string().url(),
  auth: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('dynamic'), issuer: z.string().url().optional() }).strict(),
    z.object({ kind: z.literal('registered'), issuer: z.string().url(), configurationKey: z.string().regex(/^[A-Z][A-Z0-9_]*$/) }).strict(),
    z.object({ kind: z.literal('approved'), issuer: z.string().url().optional(), configurationKey: z.string().regex(/^[A-Z][A-Z0-9_]*$/) }).strict(),
    z.object({ kind: z.literal('none') }).strict(),
  ]),
  requirement: z.string().max(2000).optional(),
}).strict();
export type Provider = z.infer<typeof ProviderSchema>;

/** Provider-owned protocol options, bound to the exact curated resource. Never accepts user-supplied headers. */
export function providerRequestHeaders(catalogId: string | undefined, resource: string | undefined): Record<string, string> {
  return catalogId === 'github' && resource === 'https://api.githubcopilot.com/mcp/'
    ? { 'X-MCP-Toolsets': 'all' } : {};
}

/** GitHub returns comma-delimited scopes; other OAuth servers retain RFC 6749 space semantics. */
export function providerGrantedScopes(resource: string, scope: string): string[] {
  return [...new Set(scope.split(resource === 'https://api.githubcopilot.com/mcp/' ? /[,\s]+/ : /\s+/).filter(Boolean))];
}

/** Curated official endpoints. Registration policy is distinct from account consent. */
export const PROVIDERS: readonly Provider[] = [
  { id: 'github', title: 'GitHub', publisher: 'GitHub', category: 'Development',
    summary: 'Explore repositories, review pull requests, and work with issues and code.',
    endpoint: 'https://api.githubcopilot.com/mcp/', docsUrl: 'https://github.com/github/github-mcp-server/blob/main/docs/host-integration.md',
    auth: { kind: 'registered', issuer: 'https://github.com/login/oauth', configurationKey: 'GITHUB' },
    requirement: 'The server operator must register a tm8 OAuth app with GitHub and configure its client ID and secret before accounts can connect.' },
  { id: 'figma', title: 'Figma', publisher: 'Figma', category: 'Design',
    summary: 'Bring design context, variables, and screenshots into your work.',
    endpoint: 'https://mcp.figma.com/mcp', docsUrl: 'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/',
    auth: { kind: 'approved', configurationKey: 'FIGMA' },
    requirement: 'Figma requires approval of new MCP clients. The server operator must obtain approval for this deployment.' },
  { id: 'slack', title: 'Slack', publisher: 'Slack', category: 'Communication',
    summary: 'Find conversations, read threads, and work with your team’s channels.',
    endpoint: 'https://mcp.slack.com/mcp', docsUrl: 'https://docs.slack.dev/ai/mcp-server/',
    auth: { kind: 'registered', issuer: 'https://mcp.slack.com', configurationKey: 'SLACK' },
    requirement: 'Slack requires a registered internal or Marketplace app with MCP enabled. The server operator configures the client ID and secret.' },
  { id: 'notion', title: 'Notion', publisher: 'Notion', category: 'Productivity',
    summary: 'Search your workspace and work with pages, databases, and project knowledge.',
    endpoint: 'https://mcp.notion.com/mcp', docsUrl: 'https://developers.notion.com/guides/mcp/get-started-with-mcp',
    auth: { kind: 'dynamic' } },
  { id: 'atlassian', title: 'Atlassian', publisher: 'Atlassian', category: 'Productivity',
    summary: 'Connect Jira and Confluence to explore work items, projects, and team knowledge.',
    endpoint: 'https://mcp.atlassian.com/v2/mcp', docsUrl: 'https://developer.atlassian.com/cloud/rovo-mcp/guides/configuring-oauth-2-1/',
    auth: { kind: 'dynamic' }, requirement: 'Your Atlassian administrator may need to allow this client’s redirect domain.' },
  { id: 'linear', title: 'Linear', publisher: 'Linear', category: 'Development',
    summary: 'Find issues, plan projects, and keep track of your team’s work.',
    endpoint: 'https://mcp.linear.app/mcp', docsUrl: 'https://linear.app/docs/mcp', auth: { kind: 'dynamic' } },
  { id: 'sentry', title: 'Sentry', publisher: 'Sentry', category: 'Development',
    summary: 'Investigate issues, events and releases, and run root-cause analysis on errors.',
    endpoint: 'https://mcp.sentry.dev/mcp', docsUrl: 'https://mcp.sentry.dev/',
    auth: { kind: 'dynamic' } },
  { id: 'vercel', title: 'Vercel', publisher: 'Vercel', category: 'Development',
    summary: 'Work with projects, deployments and their logs.',
    endpoint: 'https://mcp.vercel.com/', docsUrl: 'https://vercel.com/docs/agent-resources/vercel-mcp',
    auth: { kind: 'dynamic' },
    requirement: 'Its tools can change live systems (projects and deployments). Approve it only for the teammates and chats that should have that power.' },
  { id: 'netlify', title: 'Netlify', publisher: 'Netlify', category: 'Development',
    summary: 'Create, deploy and manage sites.',
    endpoint: 'https://netlify-mcp.netlify.app/mcp', docsUrl: 'https://docs.netlify.com/build/build-with-ai/agent-setup-guides/agent-setup-overview/',
    auth: { kind: 'dynamic' },
    requirement: 'Its tools can change live systems (sites and deploys). Approve it only for the teammates and chats that should have that power.' },
  { id: 'cloudflare', title: 'Cloudflare Workers', publisher: 'Cloudflare', category: 'Development',
    summary: 'Build on Workers with KV, R2, D1 and the other bindings.',
    endpoint: 'https://bindings.mcp.cloudflare.com/mcp', docsUrl: 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/',
    auth: { kind: 'dynamic' },
    requirement: 'Its tools can change live systems (Workers storage and databases). Approve it only for the teammates and chats that should have that power.' },
  { id: 'grafana', title: 'Grafana', publisher: 'Grafana Labs', category: 'Development',
    summary: 'Query dashboards, data sources and alerts.',
    endpoint: 'https://mcp.grafana.com/mcp', docsUrl: 'https://grafana.com/docs/grafana-cloud/platform/grafana-assistant/configure/mcp-servers/',
    auth: { kind: 'dynamic' } },
  { id: 'supabase', title: 'Supabase', publisher: 'Supabase', category: 'Data',
    summary: 'Manage projects, inspect schemas and run SQL.',
    endpoint: 'https://mcp.supabase.com/mcp', docsUrl: 'https://supabase.com/docs/guides/ai-tools/mcp',
    auth: { kind: 'dynamic' },
    requirement: 'Its tools can change live systems (it runs SQL on your projects). Approve it only for the teammates and chats that should have that power.' },
  { id: 'neon', title: 'Neon', publisher: 'Neon', category: 'Data',
    summary: 'Create and query Postgres projects and branches.',
    endpoint: 'https://mcp.neon.tech/mcp', docsUrl: 'https://neon.com/docs/ai/neon-mcp-server',
    auth: { kind: 'dynamic' },
    requirement: 'Its tools can change live systems (it runs SQL and manages branches). Approve it only for the teammates and chats that should have that power.' },
  { id: 'prisma', title: 'Prisma Postgres', publisher: 'Prisma', category: 'Data',
    summary: 'Manage Prisma Postgres databases and run migrations.',
    endpoint: 'https://mcp.prisma.io/mcp', docsUrl: 'https://www.prisma.io/docs/ai/tools/mcp-server',
    auth: { kind: 'dynamic' },
    requirement: 'Its tools can change live systems (databases and migrations). Approve it only for the teammates and chats that should have that power.' },
  { id: 'canva', title: 'Canva', publisher: 'Canva', category: 'Design',
    summary: 'Create, edit and export designs.',
    endpoint: 'https://mcp.canva.com/mcp', docsUrl: 'https://www.canva.com/help/mcp-agent-setup/',
    auth: { kind: 'dynamic' } },
  { id: 'webflow', title: 'Webflow', publisher: 'Webflow', category: 'Design',
    summary: 'Manage sites, collections and CMS items.',
    endpoint: 'https://mcp.webflow.com/mcp', docsUrl: 'https://developers.webflow.com/mcp/reference/overview',
    auth: { kind: 'dynamic' } },
  { id: 'wix', title: 'Wix', publisher: 'Wix', category: 'Design',
    summary: 'Manage sites, business data and bookings.',
    endpoint: 'https://mcp.wix.com/mcp', docsUrl: 'https://dev.wix.com/docs/sdk/articles/use-the-wix-mcp/about-the-wix-mcp',
    auth: { kind: 'dynamic' } },
  { id: 'intercom', title: 'Intercom', publisher: 'Intercom', category: 'Communication',
    summary: 'Search conversations, contacts and help-center articles.',
    endpoint: 'https://mcp.intercom.com/mcp', docsUrl: 'https://developers.intercom.com/docs/guides/mcp',
    auth: { kind: 'dynamic' } },
  { id: 'fireflies', title: 'Fireflies', publisher: 'Fireflies.ai', category: 'Communication',
    summary: 'Search meeting transcripts, summaries and action items.',
    endpoint: 'https://api.fireflies.ai/mcp', docsUrl: 'https://docs.fireflies.ai/getting-started/mcp-configuration',
    auth: { kind: 'dynamic' } },
  { id: 'zapier', title: 'Zapier', publisher: 'Zapier', category: 'Productivity',
    summary: 'Run the Zapier actions you enable, across thousands of connected apps.',
    endpoint: 'https://mcp.zapier.com/api/mcp/mcp', docsUrl: 'https://docs.zapier.com/mcp/home',
    auth: { kind: 'dynamic' },
    requirement: 'The tools are the actions you enable in your Zapier MCP settings; each one acts in the app it connects to.' },
  { id: 'monday', title: 'monday.com', publisher: 'monday.com', category: 'Productivity',
    summary: 'Work with boards, items and updates.',
    endpoint: 'https://mcp.monday.com/mcp', docsUrl: 'https://developer.monday.com/apps/docs/mondaycom-mcp-integration',
    auth: { kind: 'dynamic' } },
  { id: 'clickup', title: 'ClickUp', publisher: 'ClickUp', category: 'Productivity',
    summary: 'Work with tasks, docs and spaces.',
    endpoint: 'https://mcp.clickup.com/mcp', docsUrl: 'https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server',
    auth: { kind: 'dynamic' } },
  { id: 'close', title: 'Close', publisher: 'Close', category: 'Productivity',
    summary: 'Read and update leads, contacts and opportunities.',
    endpoint: 'https://mcp.close.com/mcp', docsUrl: 'https://close.com',
    auth: { kind: 'dynamic' } },
  { id: 'tavily', title: 'Tavily', publisher: 'Tavily', category: 'Research',
    summary: 'Search the web and extract page content.',
    endpoint: 'https://mcp.tavily.com/mcp', docsUrl: 'https://docs.tavily.com/documentation/mcp',
    auth: { kind: 'dynamic' } },
  { id: 'exa', title: 'Exa', publisher: 'Exa', category: 'Research',
    summary: 'Search the web and read full page contents.',
    endpoint: 'https://mcp.exa.ai/mcp', docsUrl: 'https://exa.ai/docs/get-started/exa-mcp',
    auth: { kind: 'none' },
    requirement: 'Needs no account. Anonymous use is rate-limited by Exa.' },
  { id: 'huggingface', title: 'Hugging Face', publisher: 'Hugging Face', category: 'Research',
    summary: 'Look up models, datasets, Spaces and papers on the Hub and read their files.',
    endpoint: 'https://huggingface.co/mcp', docsUrl: 'https://huggingface.co/docs/hub/agents-mcp',
    auth: { kind: 'none' },
    requirement: 'Needs no account; this connects anonymously, with the public tools only.' },
  { id: 'deepwiki', title: 'DeepWiki', publisher: 'Cognition', category: 'Research',
    summary: 'Ask questions about any public GitHub repository and read its generated docs.',
    endpoint: 'https://mcp.deepwiki.com/mcp', docsUrl: 'https://docs.devin.ai/work-with-devin/deepwiki-mcp',
    auth: { kind: 'none' },
    requirement: 'Needs no account. Public repositories only.' },
];

/** Hosts can add reviewed adapters without changing a provider enum or the UI. */
export class ProviderCatalog {
  private readonly providers = new Map<string, Provider>();
  constructor(providers: readonly Provider[] = PROVIDERS) {
    for (const value of providers) {
      const provider = ProviderSchema.parse(value);
      const endpoint = new URL(provider.endpoint);
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) throw new Error('Provider endpoint must be HTTPS without credentials or fragments');
      if (this.providers.has(provider.id)) throw new Error(`Duplicate provider: ${provider.id}`);
      this.providers.set(provider.id, provider);
    }
  }
  get(id: string): Provider | undefined { return this.providers.get(id); }
  list(): Provider[] { return [...this.providers.values()]; }
}

/** Native API identity for hosts that cannot enter Figma's remote MCP catalog. */
export const FIGMA_NATIVE = {
  catalogId: 'figma.api', resource: 'https://api.figma.com/v1',
  scopes: ['current_user:read', 'file_content:read', 'file_metadata:read', 'file_comments:read', 'file_comments:write', 'file_versions:read', 'library_assets:read', 'library_content:read', 'team_library_content:read', 'file_dev_resources:read', 'file_dev_resources:write', 'folder_metadata:read', 'folders:read'],
} as const;
