/**
 * One worked example for each command whose catalog row carries none.
 *
 * `tm8 help <command>` printed a syntax line and no example for 269 of the commands. The syntax
 * line lists every option a command takes; it does not say which ones a caller actually passes, and
 * an agent reading `[--a <x>] [--b <y>] … (17 of them)` had to guess the common call. These are that
 * call, one per command (two where the command has two shapes).
 *
 * WHY A SEPARATE TABLE, and not `examples:` on each row of `operations.ts`: that file is edited by
 * most open pull requests, and some 250 one-line additions spread through it would conflict with each of
 * them. A row's own `examples` always wins: `commandFrom` reads this table only for a command whose
 * row and alias carry none, so an example added to a row later simply replaces the one here.
 *
 * THE RULES, pinned by `test/help-examples.test.ts` and `test/help.test.ts`:
 *   - the key is a registered command path, and the example starts with `tm8 <that path>`;
 *   - every `--option` in it is in that command's own syntax, or is a global option;
 *   - it carries a `<placeholder>` and nothing that looks like real workspace data;
 *   - at most two per command.
 *
 * NOT HERE, on purpose:
 *   - the commands that take no argument at all (`tm8 whoami`, `tm8 link list`, …): their example
 *     would be the syntax line again, and the help test requires a placeholder in every example;
 *   - `search query`, which the catalog reserves and no node serves;
 *   - `container cp`, which this CLI refuses in both directions (it has no tar transport yet);
 *   - `project list`, whose only options (`--limit`, `--cursor`) the CLI refuses as unbound.
 * An example for any of those three would be a line that cannot work.
 *
 * A body read from a file is written `@<file>`, as the catalog's own examples write it; `-` reads
 * standard input instead.
 */
export const COMMAND_EXAMPLES: Readonly<Record<string, readonly string[]>> = {
  // ── tools ────────────────────────────────────────────────────────────────
  'tool create': [
    'tm8 tool create <name> --runtime bash --source @<file> --description "<text>"',
    'tm8 tool create <name> --from-starter <starter>',
  ],
  'tool edit': ['tm8 tool edit <tool-name> --source @<file> --expect-version <n>'],
  'tool show': ['tm8 tool show <tool-name> --source'],
  'tool list': ['tm8 tool list --words <text>'],
  'tool help': ['tm8 tool help <tool-name>'],
  'tool config set': ['tm8 tool config set <tool-name> <input> <value>'],
  'tool config unset': ['tm8 tool config unset <tool-name> <input>'],
  'tool secret set': ['tm8 tool secret set <tool-name> <input> --credential-id <id>'],
  'tool secret unset': ['tm8 tool secret unset <tool-name> <input>'],
  'tool run': ['tm8 tool run <tool-name> <argument>', 'tm8 tool run --detach <tool-name>'],
  'tool runs': ['tm8 tool runs <tool-name> --limit <count>'],
  'tool run-show': ['tm8 tool run-show <session-id> --output'],

  // ── loops ────────────────────────────────────────────────────────────────
  'loop enable': ['tm8 loop enable <loop-id> --expect-version <n>'],
  'loop disable': ['tm8 loop disable <loop-id> --expect-version <n>'],
  'loop resume': ['tm8 loop resume <loop-id> --expect-version <n>'],
  'loop run-now': ['tm8 loop run-now <loop-id>'],
  'loop runs': ['tm8 loop runs <loop-id> --status failed'],
  'loop run-show': ['tm8 loop run-show <run-id>'],
  'loop stop': ['tm8 loop stop <run-id>'],

  // ── bridges and labels ───────────────────────────────────────────────────
  'bridge update': ['tm8 bridge update <bridge-id> --expect-version <n> --trigger mention --teammate <id>'],
  'bridge retarget': ['tm8 bridge retarget <bridge-id> --to <entity-id> --expect-version <n>'],
  'bridge pause': ['tm8 bridge pause <bridge-id> --expect-version <n>'],
  'bridge resume': ['tm8 bridge resume <bridge-id> --expect-version <n>'],
  'bridge remove': ['tm8 bridge remove <bridge-id> --expect-version <n>'],
  'bridge people': ['tm8 bridge people <bridge-id> --linked'],
  'bridge participant': [
    'tm8 bridge participant <bridge-id> <external-id> --member <member-id>',
    'tm8 bridge participant <bridge-id> <external-id> --mute on',
  ],
  'bridge handles': ['tm8 bridge handles <bridge-id>'],
  'bridge handle claim': ['tm8 bridge handle claim <bridge-id> --title "<title>"'],
  'bridge listen': ['tm8 bridge listen <bridge-id> directed'],
  'bridge connection withdraw': ['tm8 bridge connection withdraw <connection-id>'],
  'bridge connection remove': ['tm8 bridge connection remove <connection-id>'],
  'bridge handover accept': ['tm8 bridge handover accept <handover-id>'],
  'bridge handover decline': ['tm8 bridge handover decline <handover-id>'],
  'bridge handover withdraw': ['tm8 bridge handover withdraw <handover-id>'],
  'bridge work': ['tm8 bridge work <bridge-id> --item "<one-line>" --item "<one-line>" --teammate <name>'],
  'bridge ask open': ['tm8 bridge ask open <bridge-id> --input @<file>'],
  'bridge ask get': ['tm8 bridge ask get <ask-id>'],
  'bridge ask consume': ['tm8 bridge ask consume --token @<file> --task <task-id> --digest <digest>'],
  'bridge link revoke': ['tm8 bridge link revoke <link-id>'],
  'bridge post-approval open': ['tm8 bridge post-approval open <bridge-id> --input @<file>'],
  'bridge post-approval get': ['tm8 bridge post-approval get <approval-id>'],
  'bridge post-approval consume': ['tm8 bridge post-approval consume <approval-id> --input @<file>'],
  'bridge post-approval policy': ['tm8 bridge post-approval policy <tool-id>'],
  'bridge post-approval policy-set': ['tm8 bridge post-approval policy-set <tool-id> --policy owner_only --bridge <bridge-id>'],
  'label update': ['tm8 label update <label-name> --expect-version <n> --name <name>'],
  'label archive': ['tm8 label archive <label-name> --expect-version <n>'],

  // ── MCP connectors ───────────────────────────────────────────────────────
  'mcp server list': ['tm8 mcp server list --limit <count>'],
  'mcp server get': ['tm8 mcp server get <server-id>'],
  'mcp server create': ['tm8 mcp server create --input @<file>'],
  'mcp server update': ['tm8 mcp server update <server-id> --expected-version <version> --input @<file>'],
  'mcp server delete': ['tm8 mcp server delete <server-id> --expected-version <version>'],
  'mcp server import': ['tm8 mcp server import --input @<file>'],
  'mcp server test': ['tm8 mcp server test <server-id> --input @<file>'],
  'mcp server request': ['tm8 mcp server request --input \'{"catalogId":"<id>"}\''],
  'mcp resolve': ['tm8 mcp resolve --input @<file>'],
  'mcp credential create': ['tm8 mcp credential create <server-id> --input @<file>'],
  'mcp credential list': ['tm8 mcp credential list <server-id>'],
  'mcp credential readiness': ['tm8 mcp credential readiness <credential-id>'],
  'mcp credential rotate': ['tm8 mcp credential rotate <credential-id> --input @<file>'],
  'mcp credential revoke': ['tm8 mcp credential revoke <credential-id> --input @<file>'],
  'mcp credential share': ['tm8 mcp credential share <credential-id> --input @<file>'],
  'mcp credential unshare': ['tm8 mcp credential unshare <credential-id> --input @<file>'],
  'mcp credential revoke-all': ['tm8 mcp credential revoke-all --input @<file>'],
  'mcp oauth begin': ['tm8 mcp oauth begin <server-id> --input @<file>'],
  'mcp oauth callback': ['tm8 mcp oauth callback --input @<file>'],
  'mcp audit': ['tm8 mcp audit --session <id> --outcome failed'],
  'mcp tokens create': ['tm8 mcp tokens create --label <name> --all-spaces --expires-in-days <n>'],
  'mcp tokens revoke': ['tm8 mcp tokens revoke <token-id>'],
  'mcp session provenance': ['tm8 mcp session provenance <session-id>'],

  // ── skills ───────────────────────────────────────────────────────────────
  'skill create': ['tm8 skill create --root <project-id> --name <name> --description "<text>" --body @<file>'],
  'skill edit': ['tm8 skill edit <skill-id> --expected-version <version> --body @<file>'],
  'skill equip': ['tm8 skill equip <skill-id> --teammate <teammate-id>'],
  'skill unequip': ['tm8 skill unequip <skill-id> --teammate <teammate-id>'],
  'skill scan': ['tm8 skill scan --root <project-id>'],
  'skill list': ['tm8 skill list --limit <count>'],
  'skill show': ['tm8 skill show <skill-id>'],

  // ── spaces, members, invites, servers and links ──────────────────────────
  'space list': ['tm8 space list --limit <count>'],
  'space create': ['tm8 space create <name> --visibility private'],
  'space get': ['tm8 space get <space-id>'],
  'space update': ['tm8 space update <space-id> --name <name>'],
  'space leave': ['tm8 space leave --space <space-id> --yes'],
  'space navigation get': ['tm8 space navigation get <space-id>'],
  'space home get': ['tm8 space home get <space-id>'],
  'space counts get': ['tm8 space counts get <space-id>'],
  'space settings get': ['tm8 space settings get <space-id>'],
  'space configs get': ['tm8 space configs get <space-id>'],
  'space menu get': ['tm8 space menu get <space-id>'],
  'space menu update': ['tm8 space menu update <space-id> --expect-revision <n> --data @<file>'],
  'space default-channel set': ['tm8 space default-channel set <channel-id> --expect-revision <n>'],
  'space chat-defaults get': ['tm8 space chat-defaults get <space-id>'],
  'space chat-defaults set': [
    'tm8 space chat-defaults set <kind> --teammate <team-member-id> --model <model-id>',
    'tm8 space chat-defaults set <kind> --clear',
  ],
  'space credential-readiness get': ['tm8 space credential-readiness get <space-id>'],
  'space member list': ['tm8 space member list <space-id>'],
  'space member role': ['tm8 space member role <member-id> --role admin --yes'],
  'space member remove': ['tm8 space member remove <member-id> --yes'],
  'space invite list': ['tm8 space invite list <space-id>'],
  'space invite create': ['tm8 space invite create <space-id> --role member --max-uses <count>'],
  'space invite revoke': ['tm8 space invite revoke <invite-id> --yes'],
  'space invite redeem': ['tm8 space invite redeem <code>'],
  'space invite resolve': ['tm8 space invite resolve <code>'],
  'space task-axis list': ['tm8 space task-axis list <space-id>'],
  'space task-axis create': ['tm8 space task-axis create <name> --value <value> --value <value> --kind manual --position <n>'],
  'space task-axis update': ['tm8 space task-axis update <axis-id> --name <name> --value <value> --kind manual --position <n>'],
  'space task-axis delete': ['tm8 space task-axis delete <axis-id> --yes'],
  'space task-workflow list': ['tm8 space task-workflow list <space-id>'],
  'space task-workflow delete': ['tm8 space task-workflow delete <workflow-id> --yes'],
  'space workflow list': ['tm8 space workflow list <space-id>'],
  'space workflow delete': ['tm8 space workflow delete <workflow-id> --yes'],
  'space leaderboard get': ['tm8 space leaderboard get <space-id> --limit <count>'],
  'space award list': ['tm8 space award list <space-id> --limit <count>'],
  'space interaction-profile set-default': [
    'tm8 space interaction-profile set-default <interaction-profile-id> --expect-settings-revision <n> --yes',
  ],
  'server get': ['tm8 server get <name>'],
  'server add': ['tm8 server add <name> --url <base-url>'],
  'server remove': ['tm8 server remove <name> --yes'],
  'link add': ['tm8 link add <target-space-id> --alias <alias>'],
  'link login': ['tm8 link login <alias>'],
  'link audit': ['tm8 link audit <alias> --limit <count>'],
  'link inbound-audit': ['tm8 link inbound-audit <link-id> --limit <count>'],
  'link revoke': ['tm8 link revoke <link-id>'],
  'link restore': ['tm8 link restore <link-id>'],
  'link grant': ['tm8 link grant <home-space-id> --label <name>'],

  // ── attention ────────────────────────────────────────────────────────────
  'attention list': ['tm8 attention list --entity <entity-id> --limit <count>'],
  'attention update': ['tm8 attention update <request-id> --expect-version <n> --status <status> --note "<text>"'],
  'attention resolve-entity': ['tm8 attention resolve-entity <entity-id> --note "<text>"'],
  'attention seen': ['tm8 attention seen <entity-id>'],
  'attention unresolve': ['tm8 attention unresolve <batch-id>'],
  'attention withdraw': ['tm8 attention withdraw <request-id>'],

  // ── entities, tasks, edges and the graph ─────────────────────────────────
  'entity move': ['tm8 entity move <entity-id> --parent <parent-entity-id> --position <n> --expect-version <n>'],
  'entity delete': ['tm8 entity delete <entity-id> --yes'],
  'entity restore': ['tm8 entity restore <entity-id>'],
  'entity children': ['tm8 entity children <entity-id> --limit <count>'],
  'entity hierarchy': ['tm8 entity hierarchy <entity-id>'],
  'entity connections': ['tm8 entity connections <entity-id> --type <edge-type> --direction outgoing'],
  'entity versions': ['tm8 entity versions <entity-id> --limit <count>'],
  'entity activity': ['tm8 entity activity <entity-id> --limit <count>'],
  'entity feed': ['tm8 entity feed <entity-id> --order newest --limit <count>'],
  'entity react': ['tm8 entity react <entity-id> star', 'tm8 entity react <entity-id> star --off'],
  'entity point grant': ['tm8 entity point grant <entity-id> <amount> --reason award'],
  'entity pull': ['tm8 entity pull <entity-id> --pinned-version <n>'],
  'entity ref list': ['tm8 entity ref list <entity-id>'],
  'entity ref remove': ['tm8 entity ref remove <entity-id> <ref-id>'],
  'task transition': ['tm8 task transition <task-id> working --claim', 'tm8 task transition <task-id> in_review'],
  'task release': ['tm8 task release <task-id> --note "<hand-off>"'],
  'task link-pr': ['tm8 task link-pr <task-id> <url>'],
  'task link-commit': ['tm8 task link-commit <task-id> <url>'],
  'task gate': ['tm8 task gate <task-id> pr_merged --expect-version <n>'],
  'tracking refresh': ['tm8 tracking refresh <pull-request-entity-id>'],
  'pr merge': ['tm8 pr merge <pull-request-entity-id> --head <sha>'],
  'edge list': ['tm8 edge list --source <entity-id> --type <edge-type>'],
  'edge create': ['tm8 edge create <source-entity-id> <edge-type> <target-entity-id>'],
  'edge update': ['tm8 edge update <edge-id> --props \'{"<key>":"<value>"}\''],
  'edge delete': ['tm8 edge delete <edge-id> --yes'],
  'collection remove': ['tm8 collection remove <collection-id> <entity-id> --yes'],
  'graph query': ['tm8 graph query --focus <entity-id> --hops <n> --mode dependency'],
  'placement apply': ['tm8 placement apply <source-entity-id> subtask <target-entity-id>'],
  'undo apply': ['tm8 undo apply <undo-token>'],
  'action list': ['tm8 action list --for <entity-id>'],
  'presence get': ['tm8 presence get <entity-id>'],
  'kind list': ['tm8 kind list --space <space-id>'],
  'kind create': ['tm8 kind create c:<name> --schema @<file>'],
  'kind update': ['tm8 kind update c:<name> --schema @<file>'],
  'saved-view list': ['tm8 saved-view list --space <space-id>'],
  'saved-view create': ['tm8 saved-view create <name> --share private --query @<file>'],
  'saved-view update': ['tm8 saved-view update <saved-view-id> --name <name> --share space --query @<file>'],
  'saved-view delete': ['tm8 saved-view delete <saved-view-id> --yes'],

  // ── messages, chats, the inbox and events ────────────────────────────────
  'message list': ['tm8 message list <anchor-entity-id> --order newest --limit <count>'],
  'message update': ['tm8 message update <message-id> "<body>" --expect-version <n>'],
  'message delete': ['tm8 message delete <message-id> --expect-version <n> --yes'],
  'message mark-read': ['tm8 message mark-read <anchor-entity-id>'],
  'message delivery': ['tm8 message delivery <message-id>'],
  'message attachment add': ['tm8 message attachment add <message-id> <file-entity-id> --expect-version <n>'],
  'message attachment remove': ['tm8 message attachment remove <message-id> <file-entity-id> --expect-version <n>'],
  'chat credentials': [
    'tm8 chat credentials <chat-id> auto',
    'tm8 chat credentials <chat-id> space --credential <space-credential-id>',
  ],
  'chat connectors show': ['tm8 chat connectors show <chat-id>'],
  'inbox list': ['tm8 inbox list --unread --limit <count>'],
  'inbox mark-read': ['tm8 inbox mark-read <notification-id>'],
  'event watch': [
    'tm8 event watch --type <event-type>',
    'tm8 event watch --entity <entity-id> --until-match --timeout <seconds>',
  ],
  'event list': ['tm8 event list --after <space-seq> --limit <count>'],
  'workspace list': ['tm8 workspace list --space <space-id>'],
  'voice token': ['tm8 voice token <voice-channel-id>'],

  // ── projects and files ───────────────────────────────────────────────────
  'project create': ['tm8 project create <name> --working-dir <absolute-path> --trust trusted'],
  'project get': ['tm8 project get <project-resource-id>'],
  'project update': ['tm8 project update <project-resource-id> --name <name>'],
  'project link': ['tm8 project link <project-resource-id> --space <space-id>'],
  'project unlink': ['tm8 project unlink <project-resource-id> --yes'],
  'project contention': ['tm8 project contention <project-resource-id>'],
  'project branches': ['tm8 project branches <project-resource-id> --stale-after-days <days>'],
  'project file-history': ['tm8 project file-history <project-resource-id> <path>'],
  'project blame': ['tm8 project blame <project-resource-id> <path> --max-lines <count>'],
  'project space-list': ['tm8 project space-list --space <space-id>'],
  'project add': [
    'tm8 project add <folder-id> --name <name>',
    'tm8 project add --working-dir <absolute-path> --name <name> --ensure-working-dir',
  ],
  'project clone': ['tm8 project clone <github-repo> --dest <absolute-parent> --branch <branch>'],
  'project clone-status': ['tm8 project clone-status <job-id>'],
  'project folder-add': ['tm8 project folder-add <name> --working-dir <absolute-path> --grant-space <space-id>'],
  'project association correct': [
    'tm8 project association correct <artifact-entity-id> --project <project-resource-id> --expect-version <n>',
  ],
  'file upload': ['tm8 file upload <path> --attach-to <entity-id>'],
  'file upload abort': ['tm8 file upload abort <upload-id> --yes'],
  'file download': ['tm8 file download <file-entity-id> --output <path>'],
  'artifact revisions': ['tm8 artifact revisions <artifact-id>'],
  'artifact preview': ['tm8 artifact preview <artifact-id> --revision <n>'],
  'artifact export': ['tm8 artifact export <artifact-id> --revision <n> --out <path>'],
  'artifact restore': ['tm8 artifact restore <artifact-id> --revision <n> --expect-version <n>'],

  // ── sessions and handoffs ────────────────────────────────────────────────
  'session terminate': [
    'tm8 session terminate <work-session-id> --stop --note "<why>" --yes',
    'tm8 session terminate <work-session-id> --complete --receipt <message-id> --yes',
  ],
  'session attach': ['tm8 session attach <work-session-id> --mode view'],
  'session resume': ['tm8 session resume <work-session-id>'],
  'session share': ['tm8 session share <work-session-id> --share space --drive owner'],
  'session journal': ['tm8 session journal <work-session-id> --limit <count>'],
  'session launch': ['tm8 session launch <work-session-id>'],
  'session transcript': ['tm8 session transcript <work-session-id> --last <count>'],
  'session liveness': ['tm8 session liveness --space <space-id>'],
  'session dispatch': ['tm8 session dispatch <subject-entity-id> --note "<text>"'],
  'handoff send': ['tm8 handoff send <work-session-id> --entity <source-entity-id>'],
  'handoff list': ['tm8 handoff list <work-session-id>'],
  'handoff withdraw': ['tm8 handoff withdraw <handoff-id> --expect-record-version <n> --yes'],

  // ── interaction profiles ─────────────────────────────────────────────────
  'interaction-profile propose': ['tm8 interaction-profile propose --data @<file>'],
  'interaction-profile update': ['tm8 interaction-profile update <interaction-profile-id> --expect-version <n> --data @<file>'],
  'interaction-profile validate': ['tm8 interaction-profile validate <interaction-profile-id> --expect-version <n>'],
  'interaction-profile preview': ['tm8 interaction-profile preview <interaction-profile-id> --version <n>'],
  'interaction-profile activate': [
    'tm8 interaction-profile activate <interaction-profile-id> --validated-version <n> --validation-hash <hash> --yes',
  ],
  'interaction-profile retire': ['tm8 interaction-profile retire <interaction-profile-id> --expect-version <n> --yes'],
  'teammate interaction-profile set-default': [
    'tm8 teammate interaction-profile set-default <team-member-id> <interaction-profile-id> --expect-version <n> --yes',
  ],

  // ── identity, accounts and credentials ───────────────────────────────────
  'identity profile set': ['tm8 identity profile set --display-name <name>'],
  'auth signup': ['tm8 auth signup <username> --password <password> --display-name <name>'],
  'auth login': ['tm8 auth login <username> --password <password>'],
  'auth logout': ['tm8 auth logout --session-id <id>'],
  'auth password': ['tm8 auth password --current <current-password> --new <new-password>'],
  'auth space enter': ['tm8 auth space enter <space-id> --label <label>'],
  'auth sessions': ['tm8 auth sessions --pinned-to <space-id>'],
  'auth sessions revoke': ['tm8 auth sessions revoke <session-id>'],
  'auth invite signup': ['tm8 auth invite signup --code <code> --username <username> --password <password>'],
  'auth claim': ['tm8 auth claim --username <username> --password <password>'],
  'credential share': ['tm8 credential share <space-credential-id> --member <member-id>'],
  'credential unshare': ['tm8 credential unshare <space-credential-id> --member <member-id> --yes'],
  'credential shares': ['tm8 credential shares <space-credential-id>'],
  'node account disable': ['tm8 node account disable <account-id> --yes'],
  'node path-grant add': ['tm8 node path-grant add <username> <path> --note "<text>"'],
  'node path-grant revoke': ['tm8 node path-grant revoke <grant-id>'],

  // ── machines ─────────────────────────────────────────────────────────────
  'container pause': ['tm8 container pause <container-id> --expect-version <n>'],
  'container resume': ['tm8 container resume <container-id> --expect-version <n>'],
  'container update': ['tm8 container update <container-id> --expect-version <n> --title <title> --share space'],
  'container policy': ['tm8 container policy <container-id> --expect-version <n> --network locked --allow <host>'],
  'container terminal': ['tm8 container terminal <container-id> --cwd <path>'],
  'container attach': ['tm8 container attach <container-id> --surface screen --mode view'],
  'container browser': ['tm8 container browser <container-id> endpoint', 'tm8 container browser <container-id> goto <url>'],
  'container logs': ['tm8 container logs <container-id> --tail <n>'],
  'container expose': ['tm8 container expose <container-id> <port> --expect-version <n> --share space'],
  'container unexpose': ['tm8 container unexpose <container-id> <port> --expect-version <n>'],
  'container snapshot': ['tm8 container snapshot <container-id> --expect-version <n> --name <name>'],
  'container fork': ['tm8 container fork <container-id> --title <title>'],
  'container pool': ['tm8 container pool <template-id> --expect-version <n> --warm <n>'],
};
