/** Factual connector notice. Publisher review is required before directory submission. */
export const privacy = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sadhan connector privacy</title>
<link rel="stylesheet" href="/connect/ui.css"></head><body><main><a class="brand" href="/">Sadhan</a>
<h1>Connector privacy notice</h1><p>This notice describes the Sadhan assistant connector, version 1.0.0,
published by Saadhana.</p>
<h2>What the connection uses</h2><p>When you sign in, your credentials are verified by Sadhan.
The connector does not store your password or give it to the assistant. It stores encrypted authorization
records and a Sadhan session restricted to the space you selected.</p>
<p>Authorization records include the client registration, requested scopes, chosen space and your Sadhan
identity identifier. The assistant receives a separate OAuth credential and the content
you ask its tools to read, which can include tasks, documents, comments, chats, memories, answers to forms, agent transcripts, and the names, roles and join dates of people in the space. Requested edits are saved in Sadhan under your existing permissions. If you allow it to run agents, messages
you send through the assistant are passed to AI teammates, which run on the Sadhan server with the AI provider account chosen there. When you start an agent, the task's title and text
are also sent to Jev, the decision model Sadhan uses, run by TypeSafe. Jev uses them to pick the saved facts, skills and documents the agent gets,
and the teammate and model if you did not name them.</p>
<h2>Storage and retention</h2><p>The connector does not save copies of returned workspace documents or use
them for advertising. Pending sign-in records expire after ten minutes. Connector grants and their
encrypted space sessions expire within seven days, access tokens within fifteen minutes, and dynamic
client registrations within thirty days. ChatGPT registers once for all its users, so that one registration is kept; it holds no personal data. Expired records are removed by the service's cleanup process.</p>
<p>When your assistant revokes the connection, or it expires, the connector also ends the Sadhan session behind it,
and the sign-in made on the connect page. If Sadhan cannot be reached then, that session ends at its own expiry. The service
keeps a short log of connections approved and ended and of agent tools used. The log holds no names, titles or messages. Sadhan's normal workspace records and audit history, and your assistant provider's conversation
storage, have their own retention rules. Operator backups may also retain encrypted records.</p>
<h2>Your controls</h2><p>Review the client callback and requested permissions before approving. You can
cancel, choose a different space by reconnecting, disconnect in your assistant, or revoke the
Sadhan assistant connection in Sadhan's session settings. The connector rechecks access on subsequent calls.</p>
<h2>Questions</h2><p>For privacy questions, or access and deletion requests, contact Saadhana at
<a href="mailto:support@saadhana.io">support@saadhana.io</a>. Your Sadhan workspace administrator manages accounts and workspace access.
Report software defects through <a href="https://github.com/subhangR/tm8/issues">tm8 issues</a>.
Do not include passwords, tokens or private workspace content in a public issue.</p></main></body></html>`;
