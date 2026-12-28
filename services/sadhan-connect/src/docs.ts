/** Public setup and usage guide, used as the directory listing's documentation URL. */
export const docs = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sadhan connector guide</title>
<link rel="stylesheet" href="/connect/ui.css"></head><body><main><a class="brand" href="/">Sadhan</a>
<h1>Connect Sadhan to Claude or ChatGPT</h1><p>Sadhan is the tm8 workspace for your team's tasks and documents.
This connector lets your assistant work with them, and with your AI teammates if you allow it, in one space that you choose.</p>
<h2>Before you connect</h2><p>You need a Sadhan account and membership of at least one space. If the space
has its own password, you need that too. Your space administrator manages accounts and membership.</p>
<h2>Connect in Claude</h2><ol><li>Open Settings, then Connectors.</li>
<li>Add a custom connector with the URL <small>https://tm8.sh/sadhan/mcp</small></li>
<li>Choose Connect and sign in with your Sadhan username and password.</li>
<li>Pick one space and choose Allow connection.</li></ol>
<h2>Connect in Claude Code</h2><p>Run this command, then type /mcp and authenticate.</p>
<small>claude mcp add --transport http sadhan https://tm8.sh/sadhan/mcp</small>
<h2>Connect in ChatGPT</h2><ol><li>Open the plugin directory in ChatGPT and search for Sadhan.</li>
<li>Choose Connect and sign in with your Sadhan username and password.</li>
<li>Pick one space and choose Allow connection.</li></ol>
<h2>What you can ask</h2><ul><li>List the blocked tasks in my space.</li>
<li>Find the document about onboarding and summarise it.</li>
<li>Create a task to check the launch list, due Friday, with three acceptance criteria.</li>
<li>Save a memory that the staging server restarts at 2am.</li>
<li>Start a session with the Reviewer teammate on that task.</li>
<li>Launch a Grok 4.6 agent on extra-high effort to check the release notes.</li>
<li>Show me our release checklist skill.</li></ul>
<h2>What it can do</h2>
<p>You choose what to allow when you connect. The assistant always works as you, in the one space you picked.</p>
<h3>Read</h3><ul><li>Find and read tasks, documents, channels, memories, skills, teammates, chats, agent sessions, files' details and more</li>
<li>Search by words across titles, the text inside items, messages and memories: the best matches come first, each with the passage that matched. Claude searches first and lists second</li>
<li>Read comments, chat messages and what an agent did in a session</li><li>Show people, projects, sub-items, links and history</li></ul>
<h3>Create and edit</h3><ul><li>Tasks: create, edit, change status, finish</li><li>Documents, memories, channels, collections and labels</li>
<li>Stories, crafts, diagrams, drawings, forms, text files and web pages</li>
<li>Comment, move, link and rename items</li><li>Delete items to the trash, and restore them</li></ul>
<h3>Run agents and chats (you can untick this when you connect)</h3><ul><li>Start a chat or an agent session, send it messages, stop or resume it</li>
<li>Create and edit AI teammates and skills</li><li>Create loops that run a teammate on a schedule</li><li>Add a GitHub project to the space</li></ul>
<p>An agent can run on any model Sadhan offers. The provider needs to be connected in Sadhan. Before every start, Jev, Sadhan's decision model,
picks the saved facts, skills and documents the work needs, and chooses the teammate and model if you did not name them. If a model lacks the effort you asked for, it runs on the closest lower one.</p>
<p>Agents run on the Sadhan server and use your AI account, so they can cost money.
A loop uses it every time it runs. New loops start switched off.
Agents work in auto mode: they do what they judge safe. To let it start agents that never stop to ask, which can commit,
merge and deploy wherever your account can, tick "Let agents work without asking" when you connect. It starts unticked.
This limits agents the assistant starts. A message to a session that someone started with full access in Sadhan still reaches it.
In a chat connected to WhatsApp, an agent's reply may be sent there. Untick it if you do not need it.</p>
<h2>Limits</h2><p>The connector cannot reach passwords, keys, credentials, account settings, invites, WhatsApp
settings or server terminals. It can see the roles of people in the space but cannot change them.</p>
<h2>If something goes wrong</h2><ul>
<li><strong>Asked to reconnect for write access:</strong> connect again and allow editing.</li>
<li><strong>May not run agents:</strong> connect again and leave "Let it run agents and chats" ticked.</li>
<li><strong>May not start agents with full access:</strong> connect again and tick "Let agents work without asking".</li>
<li><strong>Version conflict:</strong> someone else changed the item. Ask your assistant to read it again, then retry.</li>
<li><strong>Stopped working after some days:</strong> a connection lasts at most seven days. Connect again.</li>
<li><strong>Wrong space:</strong> disconnect, connect again and pick the other space.</li></ul>
<h2>Disconnect</h2><p>When your assistant ends the connection, its Sadhan session ends too. You can also revoke "Sadhan assistant connection" in Sadhan's session settings.</p>
<h2>Help</h2><p>Email <a href="mailto:support@saadhana.io">support@saadhana.io</a>. Do not send passwords or tokens.
Read the <a href="/connect/privacy">connector privacy notice</a> and the <a href="/connect/terms">terms of use</a>.</p>
<p>About TM8: <a href="https://tm8-hub.com">tm8-hub.com</a></p></main></body></html>`;
