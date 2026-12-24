# A system user for each customer

A customer's Spaces can run as a system user of their own, in a session host of their own
([SESSION-HOST.md](SESSION-HOST.md)) that systemd runs as that user. tm8 never becomes that
user. It starts programs in that host and opens the customer's files only through it, so the
kernel decides what each side may read. A Space that is not on the list runs as before.

It needs session hosts (`TM8_SESSION_HOSTS`), and it is off until `TM8_TENANT_USERS` names the
list.

## What runs where

| In a customer's Space | |
|---|---|
| Terminals | Run in the customer's host, as its user, in `/data/tm8-tenants/<user>/scratch/<session>`, or in a project folder inside the customer's folder. Their environment is what the host runs with (home, user, shell, path, language), plus the address of tm8 |
| Agents, tool runs, logins, chats, connectors that run as a program | Refused with a sentence (`tenant_not_ready`). They come one by one, as each can run in the host |
| Everything else (tasks, docs, pages, connectors over HTTP) | As in any Space |

## The pieces

| | |
|---|---|
| list | `/etc/tm8/tenants.json`, root's, mode 0640 and group tm8, writable by root only. tm8 does not start when it is wrong |
| users | `tm8-t-<6 hex digits>` (`openssl rand -hex 3`), a code that says nothing of whose it is, uid 41000 to 41999, in no group but their own. Which Spaces a code runs is in the list and in tm8 only |
| folders | `/data/tm8-tenants/<user>`, mode 0700, also the user's home |
| host | `tm8-tenant@<user>.service` and `.socket` ([`deploy/host/`](../../deploy/host/)), socket `/run/tm8-tenant/<user>.sock` (root, group tm8, 0660), program `/opt/tm8-host/tenant-1` |
| limits | 4 GB for each customer, 8 GB for all of them (`tm8tenants.slice`), 3 GB and 1,000 processes for each program |
| files | Its own folder, read and write. Read only: the host program, the shared programs, tm8's code (for the tm8 command) and the system. Everything else in `/data`, `/opt`, `/srv`, `/mnt` and `/media` is not there, nor `/home`; `/tmp` and `/var/tmp` are its own |
| network | `tm8-tenants-firewall.service` loads one table of its own (`inet tm8_tenants`, from `/etc/tm8/tenants-firewall.nft`). For the customers' uids: tm8's port on 127.0.0.1, the name server, and the internet. Nothing else of the machine, and none of its private networks. No customer's host starts without it |
| shared programs | `/opt/tm8-tools/bin`, root's, first on the hosts' `PATH` |

```json
{ "version": 1,
  "tenants": [
    { "user": "tm8-t-3f9a1c", "uid": 41001, "root": "/data/tm8-tenants/tm8-t-3f9a1c", "spaces": ["<space id>"] } ] }
```

## Before tm8 restarts with a changed list

```sh
node /opt/tm8/prod/packages/execution/dist/tenants/check.js /etc/tm8/tenants.json
```

It reads the list as tm8 will, and looks at each user, its folder and its socket. It changes
nothing. Every line must say `ok`; a line that says `BAD` says what to do. Restart tm8 only then.

- The firewall loads its own table only. Do not use `nftables.service` for it: its usual
  configuration empties every table of the machine first.
- A Space is put on the list while none of its sessions runs.
- Taking a customer off the list: stop its socket (`systemctl disable --now tm8-tenant@<user>.socket`),
  which ends its programs, then change the list, check it, and restart tm8.

The proof, under a real systemd with two customers: [`deploy/host/tenants.test.sh`](../../deploy/host/tenants.test.sh).
