# The session host: a deploy that ends no agent

An agent needs somebody who holds its terminal. Without a session host that is tm8 itself,
so each restart of tm8 ends every agent, and they start again afterwards
([OPERATOR-GUIDE.md](OPERATOR-GUIDE.md) §8). A **session host** is a small service beside
tm8 that does nothing but hold them. Then tm8 can restart, crash or be replaced, and they
go on in the middle of their work.

This is for the tm8.sh servers, like everything in `deploy/utho/`. There it is one setting,
off until somebody switches it on.

## The evening it is switched on

You type everything on your own computer, in an updated checkout of this repository, as with
`deploy.sh`. Do it with `staging` in place of `prod` first.

| | Type | What it does | How you check it |
|---|---|---|---|
| 1 | `git checkout main && git pull` | Your copy of the scripts is the newest | |
| 2 | `./deploy/utho/deploy.sh prod main` | tm8 learns to use a host, and does not use one yet. The agents end and come back, as with every deploy so far | It ends with "prod deployed" |
| 3 | `./deploy/utho/host-setup.sh prod --install` | Puts the host on the server. tm8 does not use it, nobody ends | "host prod-1 is there and answers" |
| 4 | `./deploy/utho/host-setup.sh prod --on` | Says how many agents are at work, and asks for the words `on prod`. Then tm8 restarts and uses the host. **This is the last time that a restart ends them.** They come back, now in the host | "tm8 is up, and its agents live in host prod-1" |
| 5 | `./deploy/utho/host-setup.sh prod --status` | Changes nothing. Type it after five minutes | "prod-1: 7 agents" |
| 6 | the `deploy.sh` line that 4 has printed | The proof: the same version once more, with a restart of tm8 | The plan says "Nobody there ends", and the number at the end is the one of before |

Step 3 can be done days before. If you leave it out, step 4 does it.

**To take it back**, at any point: `./deploy/utho/host-setup.sh prod --undo`. It says who ends
by that and asks for the words `undo prod`. Then tm8 holds its agents itself again, and
nothing of the host is left on the server.

- **Read what steps 2 and 4 say about the agents before you type the word.** They come back by
  themselves only while there is room. If the disk of tm8's data is nearly full, it says that
  they do not, and how much is free. Make room first, then type the same again.
- **Typing one twice does no harm.** What is done already is left alone, and it says so.
  Where it is on already, `--on` restarts tm8 at most and ends nobody in the host.
- **If tm8 does not come up with the host**, step 4 takes it back by itself and says so.
- **If something else goes wrong**, tm8 is started again, whatever it was. The last lines say
  how tm8 is, and the one thing to type.
- **"A deploy is still going on here, or the nightly copy of the database"**: wait some
  minutes and type the same again. Nothing was changed.
- **If the connection breaks**, the server does not need it to finish. `--status` says how
  tm8 is, and what to type if something is wrong.
- **An agent comes back by itself three times within an hour at most.** Steps 2 and 4 and
  `--undo` each end it once. If you go back and forth more often, wait an hour, or resume
  them by hand.

**Never take the host away by hand.** If tm8 starts while agents live in a host that it does
not look into, it takes them for lost and starts each of them a second time. `--undo` and
`deploy.sh` end the host first, look that nothing in it lives any more, and only then start
tm8.

tm8's own service looks too, for whoever starts it without these scripts: by hand, or with an
old copy of `deploy.sh`. If agents live in a host that this tm8 would not look into, it does
not start, and `systemctl status tm8-prod` says the one thing to type. Nothing else holds a
start up: not an empty host, and not one that does not answer.

## What a deploy does

The plan of `deploy.sh` says before anything changes who lives where and who ends. Who lives
where, `deploy.sh prod --status` says at any time.

| The version you deploy | What happens to the agents |
|---|---|
| uses the same host | They go on |
| brings a host with a new number | It starts beside the old one. Those in the old one go on, new ones start in the new one. The first deploy after nothing runs in the old one any more switches it off |
| cannot look into the host, because you go far enough back | They end, with the host, before that version starts. The plan says how many, and whether they come back by themselves. A later version that knows hosts brings its own along |

If something in a host cannot be ended, the older version does not start. The one that ran
before starts again, and the script says so.

`systemctl stop tm8-prod` stops tm8 alone. The agents go on.

This holds for agent sessions, terminals and tool runs. A chat still runs inside tm8: an answer
that is being written there ends when tm8 restarts.

## What is on the server

| | |
|---|---|
| program | `/opt/tm8-host/prod-1`, written by root. The number is the host's own, `protocol` in `packages/host/package.json` |
| service | `tm8-host@prod-1.service`, started by its socket `/run/tm8-host/prod-1.sock`. Each host has a copy of the files in [`deploy/host/`](../../deploy/host/) |
| setting | `TM8_SESSION_HOSTS=/run/tm8-host/prod-*.sock` in `/etc/tm8/prod.env` |
| version | `/etc/tm8/prod.deployed`, written by root: the commit that `deploy.sh` got through with last. That is what tm8 goes back to when something fails, and where a host gets its service files from |
| guard | `/opt/tm8-host/prod-before-tm8`. tm8's service runs it before each start (`/etc/systemd/system/tm8-prod.service.d/session-host.conf`) |
| log | `ssh utho journalctl -u tm8-host@prod-1 -n 50` |
| limits | 20 GB for all agents together. When memory runs out, one of them ends and the others go on, and so does tm8 |

A running host is never changed, and neither are its limits. A fix gets a new number, or it
does not go live. And a host ends only together with its socket. A stop or restart by its own
name is refused, because after a library update Ubuntu restarts by itself whatever does not
refuse.

## When something is wrong

Type `./deploy/utho/host-setup.sh prod --status` first. When something is wrong, its last line
is what to type.

| You read | What it means | What to type |
|---|---|---|
| "tm8 does not answer" | tm8 is down. Agents in a host go on | `--on`: it starts tm8 and ends nobody in the host. Where no host is on, `--undo` starts it |
| "! tm8 has no line to it" | tm8 did not find its host. No agent can start | `--on` too. Only if that does not help: `--undo`, which ends the agents in the host. It says so first |
| "host prod-1: it does not answer" | It hangs, or the server is very busy | The same again after some minutes. If it stays so: `--undo`, and `--on` later |
| "tm8 does not start: 7 agents live in session host prod-1", in `systemctl status tm8-prod` | An older tm8 was started, or one without its setting, and would start each of them a second time | The line that stands under it: it brings back what ran before. If you want the older version, deploy it from an updated checkout. The plan says who ends |
| "cannot be ended" | A program hangs in the kernel | The same again later. If it says this again, the machine needs a restart |
| "the last deploy did not get through" | The files that tm8 starts from are not those that run | The `deploy.sh` line that stands under it, and then the same again |

If the host itself ends, all its agents end with it. It is back within seconds, and tm8 starts
them again, as after a restart. The same happens when the whole machine restarts.
