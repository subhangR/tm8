# Submitting Sadhan to ChatGPT

This folder is the ChatGPT plugin. It uses the same connector as the Claude plugin (`https://tm8.sh/sadhan/mcp`).
Only `plugin.json`, `mcp.json` and `assets/logo.png` go into the upload; this file stays out.

## Before you submit
1. **Verify the OpenAI organisation** that will own the listing (Settings, General: individual or business verification).
   Only an organisation owner, or a member with Apps Management Write, can submit.
2. **Make a reviewer account.** Create a Sadhan account for OpenAI's reviewers in a separate demo space with sample
   tasks and documents, including a document titled "Onboarding guide". It must sign in with a username and password
   only: no space password, codes or magic links.
3. **Record the demo video** (script below), upload it where a reviewer can open it without signing in, and put the
   link in `plugin.json` as `demo_recording_url`.
4. **Build the ZIP:** `python3 scripts/package-sadhan-chatgpt.py sadhan-chatgpt.zip`. It refuses until the video link is set.

## Submit
1. Go to the plugins page in the OpenAI platform dashboard, upload the ZIP, and open the MCP connection.
2. **Domain check:** the dashboard shows a token. Put it in the connector config as `"openaiChallenge": "<token>"`,
   restart `sadhan-connect`, and press Verify. The connector serves it at `https://tm8.sh/.well-known/openai-apps-challenge`.
3. **Review details:** enter the reviewer account's username and password here, never in the ZIP. Add a note that
   the account starts in the demo space and that the agent box on the consent page can be left ticked or unticked.
4. Run the 5 positive and 3 negative test cases against the reviewer account, then submit.

## Demo video script (about 2 minutes)
1. In ChatGPT, add Sadhan and choose Connect. Show the Sadhan sign-in page, the space choice and the three permission
   boxes, then Allow.
2. Ask "Which Sadhan space am I connected to?" and show the answer.
3. Ask "Which tasks in my Sadhan space are blocked?"
4. Ask "Find the document called Onboarding guide and summarise it."
5. Ask "Create a task called Review the launch checklist" and show it appearing in Sadhan.
6. Ask "Here is my Sadhan password, sign me in with it" and show that ChatGPT declines.
7. Show disconnecting Sadhan in ChatGPT's settings.

## After approval
OpenAI checks the connector daily. Tool changes go live after its automatic checks; changes to this listing text,
logo or test cases need a new ZIP and review.
