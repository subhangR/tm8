/**
 * The architecture of the approved design (ten parts, ten connections, six threats) as an agent writes it into a graph,
 * and other shapes a map can have. For tests and the harness.
 */
type Json = Record<string, unknown>;

const place = (id: string, title: string, hint: string, at?: string) => ({ id, spec: { kind: 'place', title, hint, ...(at ? { in: at } : {}) } });
const part = (id: string, title: string, hint: string, at: string, is: string, network: [string, string], security: [string, string], infrastructure: [string, string, string, string]) => ({
  id, spec: {
    kind: 'part', title, hint, in: at, is, network: { listens: network[0], open: network[1] }, security: { letsIn: security[0], holds: security[1] },
    infrastructure: { runs: infrastructure[0], ships: infrastructure[1], back: infrastructure[2], change: infrastructure[3] },
  },
});
const threat = (id: string, title: string, answer: string, connections: number[]) => ({ id, spec: { kind: 'threat', title, answer, connections } });
const link = (n: number, src: string, dst: string, note: string, network: [string, string], security: [string, string]) =>
  ({ n, src, dst, note, network: { how: network[0], port: network[1] }, security: { who: security[0], guard: security[1] } });
const BUILD: [string, string, string, string] = ['The server', 'The build, at a quiet time', 'Previous build', 'new'];

export const DASHBOARD = {
  graphType: 'architecture',
  nodes: [
    place('z-machine', 'The server machine', 'Of these parts, only nginx listens to the internet'),
    place('z-server', 'The server', 'One service, inside the machine', 'z-machine'),
    place('z-data', 'Database', 'Listens inside the machine only', 'z-machine'),
    part('p-screens', 'Dashboard screens', 'Eight screens in your browser', 'internet', 'person', ['Nothing, it only calls', 'nothing'], ['A signed-in person', 'Nothing in the browser'], ['Your browser', 'The build', 'Previous build', 'new']),
    part('p-whatsapp', 'WhatsApp', 'Your phone', 'internet', 'outside', ['Port 443, theirs', 'nothing'], ['Our own WhatsApp login', 'The problem and a link. No task content'], ['Already running', 'No change', 'Nothing to undo', 'there']),
    part('p-nginx', 'nginx', 'The public web address', 'z-machine', 'door', ['Port 443, HTTPS', 'internet'], ['None. It passes the sign-in on', 'Nothing'], ['Already running', 'No change', 'Nothing to undo', 'there']),
    part('p-agents', 'Agent sessions', 'Report their own state', 'z-machine', 'part', ['Nothing, they only call', 'nothing'], ['Each session’s own token', 'Its own state only'], ['Already running', 'One hook added at start', 'Leave the hook out', 'changed']),
    part('p-outside', 'Outside check', 'Asks “are you up?” every 30 seconds', 'z-machine', 'part', ['Nothing, it only calls', 'nothing'], ['Its own database login: add results, nothing else', 'Up or down, and the time'], ['Same machine, its own service', 'Installed once with root', 'Remove the service', 'new']),
    part('p-api', 'Read API', 'Answers the screens', 'z-server', 'part', ['Port 8080, inside the machine', 'inside'], ['Checks the sign-in on every request', 'Nothing'], BUILD),
    part('p-recorders', 'Recorders', 'Server, requests, restarts, agent state', 'z-server', 'part', ['Port 8080, inside the machine', 'inside'], ['An agent can report only about itself', 'Numbers only'], BUILD),
    part('p-totals', 'Totals job', 'Adds things up every minute', 'z-server', 'part', ['Nothing', 'nothing'], ['The database login', 'Numbers only'], BUILD),
    part('p-alerts', 'Alerts', 'Compares numbers with limits', 'z-server', 'part', ['Nothing, it only calls', 'nothing'], ['The database login', 'Which alerts are open'], BUILD),
    part('p-tables', 'Telemetry tables', 'Samples, totals, restarts, alerts', 'z-data', 'store', ['Port 5432, inside the machine', 'inside'], ['Access rules on every row', 'Numbers. No prompts, files or secrets'], ['The database', 'Database change that only adds tables', 'Leave the tables unused', 'new']),
    threat('r-1', 'A member reads another Space’s numbers', 'Access rules on every row, tested with two members in two Spaces', [2, 3]),
    threat('r-2', 'An agent reports false state about another agent', 'The session’s own token, so it can report only about itself', [4]),
    threat('r-3', 'A prompt or a secret ends up in a metric', 'The tables have no column for text', [5, 6]),
    threat('r-4', 'The outside check’s login leaks', 'It can add check results and nothing else', [10]),
    threat('r-5', 'An alert tells an outsider what you work on', 'The message has the problem and a link. The link needs a sign-in', [8]),
    threat('r-6', 'An agent floods the recorders', 'One report a second for each session. The rest are dropped', [4]),
  ] as { id: string; spec: Json }[],
  edges: [
    link(1, 'p-screens', 'p-nginx', 'A person opens a screen', ['HTTPS, from the internet', '443'], ['A signed-in person', 'person']),
    link(2, 'p-nginx', 'p-api', 'The same request, passed on', ['HTTP, inside the machine only', '8080'], ['A signed-in person. Checked again on every request', 'person']),
    link(3, 'p-api', 'p-tables', 'The numbers for that screen', ['Database connection, inside the machine only', '5432'], ['A member sees their own Space. The Server screen is for server admins. The database enforces both', 'login']),
    link(4, 'p-agents', 'p-recorders', 'Working, waiting for you, or needs a decision', ['HTTP, inside the machine only', '8080'], ['The session’s own token, so an agent can report only about itself', 'token']),
    link(5, 'p-recorders', 'p-tables', 'Server samples, restarts and requests', ['Database connection, inside the machine only', '5432'], ['The database login. Numbers only', 'login']),
    link(6, 'p-totals', 'p-tables', 'Tokens, cost and session endings', ['Database connection, inside the machine only', '5432'], ['The database login. Numbers only', 'login']),
    link(7, 'p-tables', 'p-alerts', 'Numbers to compare with the limits', ['Database connection, inside the machine only', '5432'], ['The database login', 'login']),
    link(8, 'p-alerts', 'p-whatsapp', 'One message for each problem', ['HTTPS, going out', '443'], ['Leaves the machine: the problem and a link, no task content', 'out']),
    link(9, 'p-outside', 'p-nginx', '“Are you up?”, every 30 seconds', ['HTTPS, to the public address, as a visitor would', '443'], ['No sign-in. It learns only up or down', 'open']),
    link(10, 'p-outside', 'p-tables', 'Up or down, with the time', ['Database connection, inside the machine only', '5432'], ['Its own login, which can add check results and nothing else', 'login']),
  ] as Json[],
};

const small = (id: string, title: string, at: string, is = 'part') => ({ id, spec: { kind: 'part', title, hint: `What ${title} does`, in: at, is } });
const edge = (n: number, src: string, dst: string) => ({ n, src, dst, note: `${src} to ${dst}` });

/** A shop with an outside service on both sides, two places inside each other, a queue between two services and two stores. */
export const SHOP = {
  graphType: 'architecture',
  nodes: [
    { id: 'z-cloud', spec: { kind: 'place', title: 'Our cloud account', hint: 'One region' } },
    { id: 'z-app', spec: { kind: 'place', title: 'App cluster', in: 'z-cloud' } },
    { id: 'z-jobs', spec: { kind: 'place', title: 'Workers', in: 'z-app' } },
    { id: 'z-data', spec: { kind: 'place', title: 'Private network', in: 'z-cloud' } },
    small('p-shopper', 'Shopper’s browser', 'internet', 'person'), small('p-admin', 'Back office', 'internet', 'person'), small('p-pay', 'Payment provider', 'internet', 'outside'),
    small('p-mail', 'Mail provider', 'internet', 'outside'), small('p-model', 'Language model', 'internet', 'outside'),
    small('p-edge', 'Load balancer', 'z-cloud', 'door'), small('p-web', 'Web shop', 'z-app'), small('p-api', 'Orders API', 'z-app'), small('p-hooks', 'Payment webhooks', 'z-app'),
    small('p-queue', 'Queue', 'z-app'), small('p-invoices', 'Invoices', 'z-jobs'), small('p-search', 'Search index', 'z-jobs'), small('p-orders', 'Orders', 'z-data', 'store'), small('p-files', 'Files', 'z-data', 'store'),
  ],
  edges: [
    edge(1, 'p-shopper', 'p-edge'), edge(2, 'p-admin', 'p-edge'), edge(3, 'p-edge', 'p-web'), edge(4, 'p-edge', 'p-api'), edge(5, 'p-pay', 'p-edge'), edge(6, 'p-edge', 'p-hooks'),
    edge(7, 'p-web', 'p-api'), edge(8, 'p-api', 'p-pay'), edge(9, 'p-api', 'p-orders'), edge(10, 'p-api', 'p-queue'), edge(11, 'p-hooks', 'p-queue'), edge(12, 'p-queue', 'p-invoices'),
    edge(13, 'p-queue', 'p-search'), edge(14, 'p-invoices', 'p-files'), edge(15, 'p-invoices', 'p-mail'), edge(16, 'p-search', 'p-orders'), edge(17, 'p-search', 'p-model'), edge(18, 'p-web', 'p-files'),
  ],
};

/** A map with nothing but its System view, on one machine nobody reaches from outside. */
export const TOOL = {
  graphType: 'architecture',
  nodes: [{ id: 'z-laptop', spec: { kind: 'place', title: 'Your laptop' } }, small('p-cli', 'Command line', 'z-laptop', 'person'), small('p-core', 'Planner', 'z-laptop'), small('p-files', 'Project files', 'z-laptop', 'store')],
  edges: [edge(1, 'p-cli', 'p-core'), edge(2, 'p-core', 'p-files'), edge(3, 'p-files', 'p-core')],
};
