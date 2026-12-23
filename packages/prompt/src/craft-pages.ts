/**
 * HOW AN AGENT WRITES THE DESIGN PAGES OF A PRODUCT CRAFT (migration 470), by the page's role. An agent reads it with the
 * pages, `tm8 entity context <craft>`, so no other prompt carries it. It stands there for a written page too: a map is
 * written view by view, and an older product has a Mermaid graph there, which is no example of one. What is wrong or missing
 * on a map is in its `content.findings`.
 *
 * The architecture map is `@tm8/contract` architecture.ts, which draws it and checks it. This package has no dependencies,
 * so `packages/server/test/crafts/craft-page-guides.test.ts` keeps the two equal.
 */
export const CRAFT_PAGE_GUIDES: Readonly<Record<string, string>> = {
  solution: 'Markdown without a title line, the page shows its own. A ## for each section, the numbers first: '
    + 'The numbers (a table: what, the number, what it means), What each screen answers (a table), Operations (a table), Decisions (a ### for each, with why and what it gives up). '
    + 'Call an assumption an assumption.',
  architecture: 'One map in four views, not a plan of tasks. Patch the graph with graphType "architecture" and all its nodes and edges: a patch replaces each list whole. '
    + 'Over a Mermaid text also `source: null`. '
    + 'A node is `{id, spec}`, and spec is a place `{kind: "place", title, hint, in: the place around it}` (a machine, a network, a service), '
    + 'a part `{kind: "part", title, hint: what it does, in: a place id or "internet", is: "part|person|door|store|outside", '
    + 'network: {listens, open: "internet|inside|nothing"}, security: {letsIn, holds}, infrastructure: {runs, ships, back, change: "new|changed|there"}}`, '
    + 'or a threat `{kind: "threat", title, answer, connections: [2, 3]}`. '
    + '`is` part: we build it, person: somebody uses it, door: lets the internet in, store: keeps data, outside: others run it. '
    + 'A browser is `{id: "p-web", spec: {kind: "part", title: "Browser", hint: "Shows orders", in: "internet", is: "person", network: {open: "nothing"}}}`. '
    + 'An edge is a connection `{n: its number, src, dst, note: what flows, network: {how, port}, security: {who, guard: "person|token|login|key|open|out"}}`. '
    + 'Few words, and only what you know: a person approves all of it. After each patch read `content.findings`.',
  infrastructure: 'Markdown without a title line, the page shows its own. A ## for each section: '
    + 'Staging and production (a table, side by side), Set up as code, The way back (numbered steps with their time), Backup, What it costs. '
    + 'A price stands with who quoted it and when. Where nobody did, write "Not priced yet".',
  plan: 'A graph of tasks that a run carries out: it makes a real task of each task node and starts the owner on it. Only the spec counts, never a `ref` beside it. '
    + 'A patch replaces each list whole. A task is `{id: "t-api", spec: {kind: "task", title: "Orders API", hint: "Every call with its errors", step: "build", files: ["src/api/"], '
    + 'done: [{says: "Orders come back", run: "pnpm test orders"}]}}`; `model` and `effort` only to differ from the owner\'s. '
    + 'Nobody reads other fields, so use the hint. '
    + '`step`: plan, design, secure, infra, build, test, pr, merge, deploy or operate. `files`: each path it may change, `[]` if it only reads. Tasks with the same files never run together. '
    + '`done`: each line with the command that proves it, so one that can fail; without one a person checks it at the end. '
    + 'One owner each: an edge assigned_to `{id: "tm-api", ref: <teammate id>}`, a node without spec. Merging and deploying are a person\'s: ref the member. '
    + 'Whatever changes files needs a test (step "test") and a review (step "pr"), each with `of: "t-api"`, no files and another owner. '
    + 'depends_on only for what has to be merged first. After each patch run `tm8 run check <craft-id>` and repair what failed.',
  tests: 'Markdown without a title line, the page shows its own. A ## for each section: '
    + 'What proves each part (a table: the part, what it proves, the command or who looks), Staging and release (numbered steps), What nobody tests yet. '
    + 'A run goes by the `done` lines of the build plan, so each command stands there too. After each change of either run `tm8 run check <craft-id>`.',
};
