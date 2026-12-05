# Headroom x tm8 - scoped integration brief (revised 2026-11-28; nothing installed, nothing merged)

## What Headroom is (verified 2026-11-28)

headroom-ai 0.45.0 (PyPI/npm, Apache-2.0, github.com/headroomlabs-ai/headroom,
docs.headroomlabs.ai). Compresses tool outputs, logs and history before LLM calls.
Per upstream documentation, compression runs locally (local model, kompress-v2-base).
That privacy claim is upstream's documentation, not something verified here: what
leaves the machine depends on the deployed configuration, and the agent's LLM calls
still go to whatever provider the agent is configured for. Compression savings
figures (upstream cites 21-57%) are upstream's own benchmarks on their workloads,
unverified on tm8 traffic.

Upstream interfaces (from repo README): Python/TS libraries; transparent proxy
(`headroom proxy --port 8787`); one-time agent config wrap
(`headroom wrap claude|codex|...`, undo with `headroom unwrap <tool>`);
MCP server. `headroom doctor` health-checks the routing after setup.

## Integration routes

### Route A (host-only, no tm8 code change) - preferred, still a hypothesis until validated on this host

`headroom wrap claude` is a ONE-TIME configuration action on the host's Claude Code
setup, not a launcher you insert between tm8 and claude. After it, plain `claude`
invocations route through Headroom. tm8 spawns the normal `claude` binary with its
usual flags, so tm8 needs no change and probably no restart.

Open questions that make this a hypothesis, not a recommendation:
- How wrap hooks claude (settings file? env? config shim?) and whether tm8's
  per-launch `--settings`/flag layering overrides or conflicts with it - unverified.
- Scope: host-level, so it affects every claude invocation on the host (all tm8
  lanes plus any manual use). Codex is unaffected unless separately wrapped
  (`headroom wrap codex` exists).
- Rollback is `headroom unwrap claude`; validate that restores prior behavior.

HARD ISOLATION GATE: wrapping the production host's claude config is NOT isolation.
A shared-host wrap takes effect immediately for every claude invocation on that
host - every tm8 lane, every teammate session, anyone else's concurrent work. One
"quick test task" on the wrapped production host is already a production change.
Validation must happen OFF the shared host first, one of:
  a) a separate test node/VM with its own tm8 server (or no tm8 - a direct claude
     run against a wrapped config already exercises the compression path), or
  b) an independently scoped setup on a separate account/HOME (own claude config
     home, own headroom proxy port) that the production tm8 server never touches.
Only after that validation passes, schedule an approved rollout window for the
shared host: `headroom wrap claude`, spot-check one non-critical session,
`headroom doctor` / dashboard to confirm routing, and `headroom unwrap claude`
ready as the documented rollback. Validate the unwrap actually restores prior
behavior during the isolated test, before it is needed in production. This is
host shell work for the user/Subhang, not something Instinct can run.

### Route B (TM8_AGENT_CMD wrapper) - verified poor fit, test-node only

Checked against tm8 source (packages/execution/src/spawn/manifest.ts,
buildAgentCommand): TM8_AGENT_CMD "is an OPERATOR OVERRIDE and wins over everything -
it forces one binary for the whole node, whatever any session's resolved agentTool
says", and an override that is not literally `claude`/`codex`/`echo-agent` is used
VERBATIM. Verified consequences:
- Global: intercepts every lane and every vendor, including codex sessions.
- tm8's claude flag layering is skipped for a verbatim override: no --model,
  --permission-mode, --session-id pre-seed, or --settings (which carries tm8's
  plugin/skill layering).
- Session resume is refused under an operator wrapper (SpawnService: "resume is not
  supported under a TM8_AGENT_CMD operator wrapper").
- How a verbatim wrapper receives the launch prompt is tm8's internal envelope
  mechanism (echo-agent precedent) and was not fully traced - treat as unknown.
Net: a wrapper would silently degrade tm8's launch features. Only plausible on an
isolated test node where those losses are acceptable. Not recommended for this host.

### Route C (optional PR, per-model control) - proposal only, no code merged

packages/execution/src/credentials/api-key-credentials.ts holds per-vendor routing
entries (Kimi, Groq) that set ANTHROPIC_BASE_URL/OPENAI_BASE_URL, and its own comment
says a new vendor is "an added entry rather than a restructure". A `headroom` entry
would point ANTHROPIC_BASE_URL at a local `headroom proxy --port 8787`, letting
specific catalog models route through compression while others go direct, with tm8's
command building untouched. Scope: one routing entry + catalog provider + tests
mirroring the Kimi entry's tests. Explicitly excluded: merge, deploy, ruleset changes
(subhangR owns main), and the host-side proxy setup.

## Host state today (carefully scoped)

Via tm8's project-directories API on 2026-11-28, no headroom installation directories
were found under the paths checked (/home/tm8/.local/share/uv/tools, ~/.local/bin,
~/.config). Running processes and other install locations were NOT checked (no shell
access), so "Headroom is not installed" is not established - only that those
directories are absent.

## Cost note

Headroom itself is free/open-source; the local compression model runs on host CPU/GPU.
Any validation session still spends the user's normal model tokens; see the separate
minimal-test-scope proposal before running anything.
