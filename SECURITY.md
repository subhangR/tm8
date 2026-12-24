# Security

## Report a problem

Please report security problems privately. Do not open a public issue or pull request.

Send an email to **support@saadhana.io** with the subject "Security". If the repository's [Security page](https://github.com/subhangR/tm8/security) shows a button **Report a vulnerability**, you can use that instead.

Tell us:

- what someone could do with the problem, and what they need for it
- the steps to see it, on your own installation
- the version, which is the output of `git rev-parse HEAD`

Do not test on tm8.sh or on a server that belongs to someone else. Do not send real passwords, tokens or other people's data.

## Which version gets fixes

Only the current `main`. There are no releases yet.

## What you should know before you run tm8

An AI agent runs commands on your computer. tm8 starts agents, so whoever controls tm8 controls that computer, with the rights of the user that runs it. Please plan for that.

| tm8 protects | How |
|---|---|
| The server from the network | It listens on its own computer only (`127.0.0.1`) and refuses to start on another address. To let others in, you put a proxy with HTTPS in front |
| One space from another, in the database | PostgreSQL checks on each read and change that the caller belongs to the space |
| Things only a person should do | 91 operations refuse an agent's key, such as inviting members and connecting accounts. In the default mode for one person this guards against mistakes only, see below |
| Stored keys | Shared AI accounts, connected apps and saved website logins are encrypted. An agent is not shown a saved password |

| tm8 does not protect | Why it matters |
|---|---|
| Agents from each other, or the server from an agent | All agents run as the user that runs tm8. A git worktree keeps their changes apart, but it is no sandbox. An agent with a terminal can reach whatever that user can reach, stored keys included |
| Your own AI logins on disk | The sign-ins of Claude, Codex and Gemini, and the keys you add for yourself for Grok, Kimi and DeepSeek, are private files. tm8 does not encrypt them |
| Against misleading text | A web page, a document or a message can try to trick an agent. tm8 marks text from outside as untrusted, but no marking stops this for certain |

## Safer settings

- **Use a computer, or at least a user account, that holds nothing else of value.**
- **One person on their own computer:** the default is made for this. Whoever reaches tm8's port on that computer without a key counts as you, the owner. That includes any other program there, and anyone who comes in through an SSH tunnel.
- **More than one person, another computer, or agents you do not trust fully:** set `TM8_NODE_MODE=multi` and follow the [operator guide](docs/ops/OPERATOR-GUIDE.md). Then everybody has to sign in, and a caller without a key gets nothing.
- **People who do not trust each other** need separate servers. Separate spaces on one server are not enough.
- **Choose the access mode for each agent.** Plan only reads. Full access asks nothing.
- **Do not save logins that matter most,** such as your main email or your bank. A signed-in agent can do what the account allows, and it sends ordinary web forms without asking.
- **Give agents a GitHub account or token of their own,** with the smallest rights that work.
- **Connect apps only for the teammates that need them.** There is no read-only switch for a connected app.
