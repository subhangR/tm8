# Sadhan (tm8)

Sadhan, also called tm8, is a team workspace from Saadhana. This plugin lets
your assistant work in one Sadhan space that you choose.

## What the plugin contains

The plugin has two skills and a connection to one remote server run by
Saadhana. One skill helps you connect. The other guides the assistant while it
works in your space. Nothing runs on your computer. The plugin files contain no
passwords, keys or tracking code.

## What you need

You need a Sadhan account and membership of a space. Accounts are by
invitation. Adding the plugin does not create an account.

## How to connect

Add the plugin, then connect Sadhan from the list of connectors in your
assistant. A Sadhan page opens in your browser. Sign in there, pick one space,
check the permissions and allow the connection. To use another space, connect
again and pick it. A connection lasts up to seven days. After that you connect
again.

Then ask in plain words. You can ask for the blocked tasks in your space, or
for a new task with a due date.

## What it can do

The assistant acts as you. It has your own permissions and stays inside the
space you picked.

It can read tasks, documents, channels, memories, skills, AI teammates, chats
and agent sessions. It can also read comments, links, history, projects, form
answers and text files. It can list the people in the space with their roles.

It can create and edit tasks and their status, documents, memories, channels,
collections, stories, crafts, diagrams, drawings, forms and web pages. It can
create labels and text files. It can comment on items, link them, move them and
rename them. It can delete most of these. Deleted items go to the trash and can
be restored.

Every skill saved in your space is listed in your assistant, ready to use. A
skill is a set of written instructions for one kind of work. Pick one from the
list of prompts, or ask for it by name, and the assistant follows it. Skills are
read from your space each time, so a new or changed skill shows up without
updating the plugin.

It can run AI teammates. This is a separate permission. The sign-in page shows
it as a ticked box, and you can untick it. With it, the assistant can start,
message, stop and resume chats and agent sessions.

An AI agent can work on any model that Sadhan offers, such as Claude, OpenAI,
Grok, Kimi, Gemini or DeepSeek. Name the model you want, or leave it out. Jev,
the decision model inside Sadhan, then chooses the teammate and model for the
work. Before every start, Jev also picks the saved facts, skills and documents
from your space that the work needs. If a model does not offer the effort you
asked for, the agent runs on the nearest lower one. The assistant tells you
whether the agent really started and, if it did not, why.

The assistant can also create, edit and delete AI teammates, their skills and loops. A loop runs a teammate on a
schedule. The assistant can switch a loop on or off and run it once. It can
also copy a GitHub repository onto the Sadhan server as a project, and see the
server folders where a project may go.

AI teammates run on the Sadhan server and use your AI account, so they can
cost money. A loop uses your AI account every time it runs. A new loop is
switched off unless you ask for it to be on. A teammate works with the access
your account has. When you ask for it, a teammate can commit code, open and
merge pull requests, and deploy, wherever your account has access. In a chat
that is connected to WhatsApp, a reply from a teammate may be sent to WhatsApp.

## What it cannot reach

The tools in this plugin cannot read or change credentials such as passwords
and keys, account settings, invites or WhatsApp settings. They cannot change
member roles. They cannot open server terminals. An AI teammate that you run
still works on the Sadhan server, as described above.

## Your data

When an agent is started, the title and text of its task are also sent to Jev,
run by TypeSafe for Sadhan. Jev uses them to choose the context, and the
teammate and model when you did not name them.

The assistant receives what you ask it to read. That can include tasks,
documents, comments, chats, memories and records of what agents did. It becomes
part of your conversation with the assistant. What you ask it to write is sent
to the Sadhan server and saved under your account. Messages for AI teammates
are passed to them on that server.

The connection service keeps an encrypted record of your connection. It makes
no extra copies of the content it returns. Your work stays stored in Sadhan as
before. The [privacy policy](https://tm8.sh/connect/privacy) says what is
stored and for how long.

To stop, disconnect Sadhan in your assistant. You can also end the session
called Sadhan assistant connection in your Sadhan session settings.

## Help

For access or help, ask the person who manages your Sadhan space, or contact
Saadhana support. Leave passwords and private content out of any report.

## Licence

GNU Affero General Public License, version 3 only. The full licence text is in
the tm8 source repository.
