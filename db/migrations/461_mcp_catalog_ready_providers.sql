-- Connect Apps grows from 10 to 31 entries: 21 provider-hosted MCP servers that
-- register tm8 as a client themselves (or need no account), each checked live
-- against its own OAuth metadata. Keep in step with MCP_CATALOG; the
-- mcp-catalog-parity test compares the two.
create or replace function internal.mcp_catalog(p_catalog_id text)
returns table(catalog_id text, url text, first_party boolean)
language sql immutable set search_path=pg_temp as $$
  select c.catalog_id, c.url, c.first_party
    from (values
      ('google.gmail', 'https://gmail.googleapis.com/gmail/v1', true),
      ('google.calendar', 'https://www.googleapis.com/calendar/v3', true),
      ('google.drive', 'https://www.googleapis.com/drive/v3', true),
      ('figma.api', 'https://api.figma.com/v1', true),
      ('github', 'https://api.githubcopilot.com/mcp/', false),
      ('figma', 'https://mcp.figma.com/mcp', false),
      ('slack', 'https://mcp.slack.com/mcp', false),
      ('notion', 'https://mcp.notion.com/mcp', false),
      ('atlassian', 'https://mcp.atlassian.com/v2/mcp', false),
      ('linear', 'https://mcp.linear.app/mcp', false),
      ('sentry', 'https://mcp.sentry.dev/mcp', false),
      ('vercel', 'https://mcp.vercel.com/', false),
      ('netlify', 'https://netlify-mcp.netlify.app/mcp', false),
      ('cloudflare', 'https://bindings.mcp.cloudflare.com/mcp', false),
      ('grafana', 'https://mcp.grafana.com/mcp', false),
      ('supabase', 'https://mcp.supabase.com/mcp', false),
      ('neon', 'https://mcp.neon.tech/mcp', false),
      ('prisma', 'https://mcp.prisma.io/mcp', false),
      ('canva', 'https://mcp.canva.com/mcp', false),
      ('webflow', 'https://mcp.webflow.com/mcp', false),
      ('wix', 'https://mcp.wix.com/mcp', false),
      ('intercom', 'https://mcp.intercom.com/mcp', false),
      ('fireflies', 'https://api.fireflies.ai/mcp', false),
      ('zapier', 'https://mcp.zapier.com/api/mcp/mcp', false),
      ('monday', 'https://mcp.monday.com/mcp', false),
      ('clickup', 'https://mcp.clickup.com/mcp', false),
      ('close', 'https://mcp.close.com/mcp', false),
      ('tavily', 'https://mcp.tavily.com/mcp', false),
      ('exa', 'https://mcp.exa.ai/mcp', false),
      ('huggingface', 'https://huggingface.co/mcp', false),
      ('deepwiki', 'https://mcp.deepwiki.com/mcp', false)
    ) as c(catalog_id, url, first_party)
   where c.catalog_id = p_catalog_id;
$$;
