# Contributing to tm8

Thank you for helping. Bug reports, ideas, corrections to the documents and code are all welcome.

## Report a bug or suggest something

[Open an issue](https://github.com/subhangR/tm8/issues/new/choose) and choose a form. For a bug, the most useful things are the exact steps, what you expected, what happened, and the output of `tm8 doctor`.

Remove passwords, tokens, phone numbers and private content before you paste a log.

Found a security problem? Do not open an issue. [SECURITY.md](SECURITY.md) says where to send it.

## Before you write code

**For anything larger than a small fix, open an issue first.** tm8 changes every day, and the part you want to change may already be on its way out.

**We need your written consent before we can merge your code.** tm8 is available under the AGPL-3.0 and, for companies that need other terms, under a commercial license. So the copyright holders must be allowed to license your contribution both ways, as [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md) explains. We ask you for this on your first pull request.

## Make a change

1. Set tm8 up as [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) describes. Read the [hard rules](docs/DEVELOPMENT.md#hard-rules) there, because CI does not catch all of them.
2. Make a branch. Keep one purpose in one pull request.
3. Add a test that fails without your change.
4. Run the checks for what you touched, for example:

   ```bash
   bash tools/ci/check.sh --only typecheck:packages/cli,test:packages/cli
   ```

5. Open the pull request against `main`. Say what you changed, why, and how you checked it. For a change in the app, add a screenshot.

A maintainer decides and merges. The check `ci-ok` should be green.

## Change a document

- Write for someone who does not know tm8. Use short sentences and explain a word when you first use it.
- Try every command before you write it down.
- Use made-up data in examples and pictures. No real names, addresses, phone numbers or tokens.
- Link to files, not to folders. Search engines do not follow GitHub's folder pages.
- New pages belong in the [index](docs/README.md).

## Work written by AI agents

Much of tm8 is written with agents, and pull requests made with an agent are fine. You are responsible for what is in them: read the change, test it, and answer questions about it yourself.
