# Operations on the VM

English | [中文](README.zh.md)

The scripts that run the Assistant on the Oracle VM, as ADR 0008 and ADR 0009 decide: the bot as its own `assistant`
user, every token in a root-owned file outside the containers, and the running Assistant in a checkout of its own.
#71 brings up the install, the tokens, the nightly backup, the browser's firewall and the Docker helper. Agents write
and test them, and run their dry runs; the person runs whatever touches a real token. The acceptance checklist the
person runs on the VM is in #85 and #73.

| Path | What it is |
|---|---|
| `ops/install` | The one install: safe to run again, and a second run changes nothing |
| `ops/token`, `ops/token.ts` | The only way a token is obtained, replaced or checked |
| `ops/backup` | The nightly backup of the live store and new-api |
| `ops/firewall` | The browser container's host firewall: public internet only; and Pi's way to the forwarder |
| `ops/docker-helper.ts`, `ops/run-pi.ts` | The root-owned Docker helper, and the bot's side of it |
| `ops/alert.ts` | The alert when the bot or the backup gives up, and the backup's ping when it ends well |
| `ops/systemd/` | The units `ops/install` puts in `/etc/systemd/system` |
| `ops/coding-sessions/` | Claude Code's and Codex's settings that keep coding sessions out of the credentials |
| `ops/github-known-hosts` | GitHub's published ssh host keys, for the bot's ssh |
| `ops/bitwarden/` | The pin of `bw`, the Bitwarden CLI the bot runs: its exact version, and every package it pulls in by hash; and `trial`, which runs the bot's `bw` commands on the real account |
| `compose.yaml` | The compose project of Pi and the browser service |

## Installing

Run everything from the main checkout of lab1, on `main`:

1. Publish new-api on loopback, where `gateway.baseUrl` in `config/assistant.json` reaches it: in new-api's compose
   project, give the `new-api` service `ports: ["127.0.0.1:3000:3000"]`. The bot reaches new-api there and never
   through Caddy.
2. `sudo ops/install --personal-database git@github.com:<owner>/<repo>.git`. It ends by listing what the bot and its
   alerts wait on.
3. `sudo ops/token <name>` for each token it lists (below).
4. `sudo ops/install` again. With the deploy key in place, it checks out the Personal database's `main`, and once the
   config and every token are in place it starts the bot.
5. The config's values marked `set at go-live` change like any code: a commit that lands on `main`, then
   `sudo ops/install --deploy`.

`ops/install` puts in place, checking each before it changes it:

- Node 24.22.2 for the bot and the ops scripts, checked against nodejs.org's SHA-256, in `/opt/assistant/node`, with
  a running bot restarted onto it when that link moves;
- `sqlite3`, for the backup;
- `bw`, as `ops/bitwarden/` pins it, in `/opt/assistant/bw`, where `bitwarden.command` in `config/assistant.json` runs it
  from, with none of its packages' install scripts run;
- the `assistant` system user, in no group but its own: no `sudo`, no `docker`, and `/home/ubuntu` closed to it;
- `/etc/assistant/credentials` and `/var/backups/assistant`, root's alone (mode 700);
- the bot's checkout of lab1 at `/opt/assistant/lab1`, root's and only readable to the bot, apart from where coding
  sessions work;
- GitHub's host keys in the `assistant` user's `known_hosts`;
- the bot's checkout of the Personal database at `personalDatabase.dir`, with `origin` at the repo's ssh URL, and
  `main` checked out once the deploy key works;
- the units in `ops/systemd/`, and the browser service's socket folder, `/run/lab1-browser`, made again at each boot;
- the coding sessions' settings;
- the firewall, then the compose project;
- the Takeover view on the tailnet (#60): `tailscale serve` on the HTTPS port `browser.takeoverUrl` names, passed to
  the view's socket beside the browser service's, `/run/lab1-browser/takeover.sock`, which tailscaled keeps across
  reboots;
- then the bot.

Without `--dry-run`, `ops/install` runs only what `main` holds, since coding sessions work in the checkout it runs
from: while `ops/` there differs from `main`, it refuses and names what differs (settled on #71).
`sudo ops/install --dry-run` says what would change and changes nothing, and it runs changes not yet committed; it
needs no root. Given a Personal database
whose checkout has nothing checked out yet, it also asks GitHub, through the deploy key, what it would fetch. Without
root it can't see into the credentials folder, so it lists every token as missing.

Until #72 brings `ops/upgrade`, `--deploy` is how a commit reaches the running Assistant, a stopgap the person chose
on #71. It moves the bot's checkout to the main checkout's `main`, only while that is `origin/main`: the pre-push hook
lets onto `main` only a commit whose CI passed. It then installs again, builds the compose project and restarts the
bot. It refuses a `main` that hasn't been pushed, or one that doesn't descend from the running commit. A change in
the bot's checkout that git didn't make is a problem `ops/install` names, and it fails until the change is gone.

## Tokens

`sudo ops/token <name>` reads the value without echo, checks it with a harmless call, and only once that passes writes
`/etc/assistant/credentials/<name>` (root, mode 600) and restarts the service that reads it. A value that fails its
check changes nothing. The bot restarts only once every token it reads is in place and the Personal database is
checked out; until then `ops/token` says what it waits on. Meanwhile a running bot keeps the code it started with, and
if it stops, or the VM reboots, it can't start again, since its unit needs what is missing, as `ops/install` says too.
`ops/token --list` names every token,
`ops/token --check [<name>…]` checks those in place, and `ops/token --dry-run <name>` reads and checks a value
without writing it.

A check finds a token works, finds it DEAD, as when the service refused it with a 401, a 403, `invalid_grant` or
`invalid_client`, or says COULDN'T CHECK, as when the service answered a 5xx or nothing, or `bw` isn't installed: that
says nothing of the token (#70). `ops/token --check` exits 1 when one is dead, 3 when none is but one couldn't be
checked, and 0 otherwise. Each check goes in the report the bot reads, `/var/lib/assistant-checks/tokens.json`
(`health.tokenReport` in `config/assistant.json`), with no value of a token: the bot gives a token a check found dead
its notice. `ops/token <name>` writes a placed token's passed check to the report before it restarts the bot, so the
bot's notice of that token shrinks once it is back (`bot/README.md`).
`assistant-token-check.service` runs `ops/token --check --daily` as root each morning at 07:30 Pacific and at every
start of the bot: every token in place but `bitwarden-api-key` and `bitwarden-master-password`, since each check logs
`bw` in from a new data folder, which Bitwarden counts as a new device and emails the account about. Their first failed
use finds them dead instead.

| Token | How it is obtained | Its check |
|---|---|---|
| `discord-bot-token` | the Developer Portal's Bot page | Discord's `/users/@me` |
| `producthunt-token` | Product Hunt API v2's developer token | a query for one Launch |
| `newapi-key-<role>`, for `miner`, `registration`, `mail`, `question` and `checks` | a key new-api makes for the role (below) | new-api's `/models`, which must list each `<role>@<provider>` the role asks for |
| `newapi-key-probe` | a key new-api makes for the daily probe | new-api's `/models` |
| `gmail-client-secret` | the JSON Google Cloud's Credentials page downloads for the Desktop app client | Google takes the client, refusing only a made-up code |
| `gmail-refresh-token` | a consent in Safari: open the link `ops/token` shows, signed in to the Signup mailbox's account, then paste the address Safari can't load | a refresh, exactly `gmail.readonly` and `gmail.compose`, and that it reads the Signup mailbox, `signupMailbox` |
| `bitwarden-api-key` | the bot's Bitwarden account's personal API key: its `client_id`, then its `client_secret` | in a throwaway data folder, `bw` logs in with it |
| `bitwarden-master-password` | the bot's Bitwarden account | in a throwaway data folder, `bw` logs in, unlocks with it and syncs, and the account must see only the *Registrations* collection |
| `healthchecks-ping-bot`, `-miner`, `-backup`, `-weekly` | each check's ping URL on healthchecks.io; the bot's check has a 5-minute period and 10 minutes' grace, and the Miner's and the backup's a day and 6 hours | a log event on the check, which changes nothing else |
| `personal-database-deploy-key` | made on the VM: `ops/token` shows the public key to add to the repo's Deploy keys, with "Allow write access", then waits for Enter | `git ls-remote origin main` from the bot's checkout, through the key, and a push of nothing, which GitHub refuses a key added without write access |

The deploy key's private half never leaves the VM (settled on #71): while GitHub is asked, it waits in a folder inside
the credentials folder, removed even when the SSH session drops. A key GitHub still refuses after five tries
changes nothing: remove it from the repo and run `ops/token` again. CPA's ChatGPT login, pasted as the failed
`localhost:1455` address, comes with CPA itself in #72.

The Gmail OAuth client is the Desktop app client of the Google Cloud project `barium-nation-511668-t0`, which the
Signup mailbox owns: #17 made it, and #31 published it. The VM keeps its id and secret as `CLIENT_ID` and
`CLIENT_SECRET` in `~/lab1-gmail-spike/.env`, so this places `gmail-client-secret` from there, with nothing pasted or
shown:

```sh
node -e 'const t=require("fs").readFileSync(process.env.HOME+"/lab1-gmail-spike/.env","utf8");const e=Object.fromEntries(t.split("\n").filter(l=>l.includes("=")).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1)]));process.stdout.write(JSON.stringify({installed:{client_id:e.CLIENT_ID,client_secret:e.CLIENT_SECRET}})+"\n")' | sudo ops/token gmail-client-secret
```

`ops/token gmail-refresh-token` then asks for the address Safari can't load, so it runs in a terminal of the person's
own, such as an SSH session from the iPhone: a command an agent runs, or `!` in Claude Code, has no keyboard to paste
into.

Before `ops/token bitwarden-api-key`, the person sets up the Password vault once (ADR 0004): their own Bitwarden account
owns a free organization with a *Registrations* collection, and the bot's own account, with nothing else in its personal
vault, is its second member, with *Can edit* on that collection and nothing else. Both are on bitwarden.com, the server
`bw` uses unless told otherwise. An invited member sees nothing until it accepts the mailed link and the owner confirms
it. `ops/token bitwarden-master-password`'s check fails an account that sees any other collection, since the bot would
hold every Approval on it.

`bw list collections` doesn't say what the account may do with the collection, so that check can't tell two wrong grants:

- on a view-only grant, the first Approval would be held, its log line saying why;
- on *Can edit, except passwords*, a create works and `bw` answers each password as null, so a fill by reference (#56)
  has nothing to fill, and is held. The trial on #54 met this on 2026-11-08.

`sudo ops/bitwarden/trial` runs the bot's `bw` commands on the real account: it creates an item and reads it back, says
TRIAL FAILED at the first answer the bot couldn't use, and prints no value. Each run that gets as far as creating leaves
one item, named `lab1 bw trial`, for the person to delete.

The bot's unit hands over only the tokens the bot reads today: `discord-bot-token`, `producthunt-token`,
`newapi-key-miner`, `newapi-key-registration`, `newapi-key-mail`, `personal-database-deploy-key`, `healthchecks-ping-bot`,
`healthchecks-ping-miner`, `bitwarden-api-key`, `bitwarden-master-password`, `gmail-client-secret` and `gmail-refresh-token`. A later
ticket that reads another adds its `LoadCredential=` line to `ops/systemd/assistant.service`: `ops/test/token.test.ts`
fails while the unit and the names the bot reads differ.

### new-api's channels and role keys

The forwarder asks new-api for a role's model by the name `<role>@<provider>`, such as `miner@openrouter`, never by
the model's own name (ADR 0011). Until #72's `ops/upgrade role` makes them, the person sets each one up in new-api's
admin page:

- a channel of the provider's type whose models are that one name, with a model redirect from it to the model the
  provider serves, such as `{"miner@openrouter": "nvidia/nemotron-3-ultra-550b-a55b:free"}`: the model that
  `roles.<role>.providers` names in `config/assistant.json`, with its price in `prices` and its `label` in `providers`;
- a price for the name in new-api's ratio settings, which a new-api in self-use mode doesn't ask for: the price
  `prices` gives the model, so $0 for a free model's input and output;
- a token for the role alone, whose model limit names each of the role's `<role>@<provider>` names, with 4 weeks of
  the role's budget as its quota (ADR 0011); a mail role's token goes in the `mail` group (ADR 0010), and `mailGroup` in
  `providers` marks each route that group holds. The role's name must be available to the group its token uses, or
  new-api answers 503 with `model_not_found`;
- for a route in the `mail` group on OpenRouter, the channel's parameter override `{"provider": {"data_collection":
  "deny"}}`, so that no request of the mail role goes to an endpoint that may train on it (ADR 0010). A model with no
  such endpoint answers 404, and the mail role's runs then stop on it: try the name in the Playground first.

A role's second provider is one more of each, and the forwarder fails over between them in the order `roles` lists
them (`bot/README.md`).

The new-api user holding the tokens needs quota of its own as well. new-api reserves each request's cost against it
and refuses with a 403 once it falls short, such as `insufficient_user_quota`.

new-api's Playground, sent "hi" on each name, shows that the channel, the redirect and the price work. Then
`ops/token newapi-key-<role>` refuses a key that new-api's `/models` doesn't let reach each of its role's names. At
go-live (#85) both tokens were limited to the upstream model's name, and the registration role's slot held the miner
key: the check then only counted models, so both passed, and every run failed on new-api's 403. Neither step compares
new-api's price with `prices`. On 2026-11-05 (#85) new-api was charging for the free model while the bot counted it at
$0, so the user's quota ran out with `"spent":0` in the journal, and from 09:26 UTC the Dossier runs failed on that 403.
On 2026-11-06 and 2026-11-07 (#85) `registration@openrouter` wasn't available to the `vip` group, so every Dossier run
failed on that 503.

## The bot's user and the Docker helper

The `assistant` user has no `docker` group, so the bot reaches Docker only through the helper (ADR 0009).
`assistant-docker.socket` listens on `/run/assistant-docker.sock`, which only the `assistant` group may open, and
starts `ops/docker-helper.ts` as root for each connection. The connection's first line asks for one of exactly two
commands: start one `pi --mode rpc` process for a role in the `assistant-pi` container, or report each running
container's image and digests. Anything else is refused, and no Docker command runs. The run's token reaches the
container through the environment, never a command line.

`ops/run-pi.ts` is the bot's `pi.command`: it asks the helper for the run, relays stdin and stdout, and exits with
Pi's exit code, writing the end of Pi's stderr to its own. Once the bot's side closes, the helper ends Pi's stdin,
which ends Pi; one still running 10 seconds later has its `docker exec` killed. Killing `docker exec` doesn't stop a
process inside the container, but such a Pi can't reach a model: the forwarder forgets the run's token once the bot's
run ends.

The bot's unit gives it no view of `/home` and nothing to write but `/var/lib/assistant`. While it runs, the bot pings
its healthchecks.io check every 5 minutes (`bot/README.md`), so once it stops, the email goes out within 15 minutes.
It restarts 120 seconds after it stops, so even a crash loop stays at 720 Discord logins a day, and after 10 failed
starts in an hour it stops and `assistant-alert@bot.service` signals the bot's check as failed, so the email goes out
at once.

| Unit | What it does |
|---|---|
| `assistant.service` | The bot |
| `assistant-docker.socket`, `assistant-docker@.service` | The Docker helper, one service per connection |
| `assistant-firewall.service` | `ops/firewall apply`, before Docker starts |
| `assistant-backup.timer`, `assistant-backup.service` | The backup, at 00:30 Pacific, or at boot when a night was missed |
| `assistant-alert@.service` | The alert, for `bot` or `backup` |
| `assistant-ping@.service` | The ping of a run that ended well, for `backup`, started by `assistant-backup.service` once the backup is done; one that fails starts `assistant-token-check.service`, so a ping URL healthchecks.io answers 404 gets its notice within minutes |
| `assistant-token-check.timer`, `assistant-token-check.service` | `ops/token --check --daily`, at 07:30 Pacific and at every start of the bot, whose unit wants it |

The Miner has no timer: the bot schedules it at 01:00 Pacific, and every start of the bot catches up a date missed
while the VM was off (settled on #71). The bot pings the Miner's healthchecks.io check itself, once a catch-up leaves
every date posted (#70). The backup's ping is a unit of its own, so a ping URL not yet in place, or a healthchecks.io
out of reach, never fails the backup. The weekly check's timer and ping come with #52.

## The backup

`assistant-backup.timer` runs `ops/backup` each night: a `sqlite3 .backup` of the live store and a `pg_dump` of
new-api's database, into `/var/backups/assistant/<Pacific date>/`, keeping the 7 latest nights. The dump holds the
plans' provider keys, so the folder is root's alone. Tokens are never backed up: if the VM is lost, each is obtained
again with `ops/token`. `ops/backup --dry-run` says what it would back up, and whether each part is there.

To restore a night:

```sh
sudo systemctl stop assistant.service
# A crash leaves the old store's write-ahead log behind, which SQLite would replay onto the restored store.
sudo rm -f /var/lib/assistant/assistant.sqlite-wal /var/lib/assistant/assistant.sqlite-shm
sudo install -o assistant -g assistant -m 600 /var/backups/assistant/<night>/assistant.sqlite /var/lib/assistant/assistant.sqlite
sudo systemctl start assistant.service
sudo docker stop new-api
# Only root can read the backups, so root's shell opens the dump.
sudo sh -c 'docker exec -i postgres pg_restore --username root --dbname new-api --clean --if-exists < /var/backups/assistant/<night>/new-api.dump'
sudo docker start new-api
```

## The browser's firewall

`ops/firewall apply` drops each packet the browser container sends to anything but the public internet: the private
ranges, Tailscale's range, link-local addresses with Oracle's instance metadata among them, the host's own addresses
and IPv6's local ranges. It works in the raw table, ahead of the chains Docker and Tailscale add. The container's DNS
still works: Docker's resolver forwards its queries from the host, not from the browser's bridge.

`ops/firewall check`, which needs Docker but not root, tries each kind of blocked address and two public ones from a
throwaway container on the browser's network, and fails on any that comes out wrong. In #71 it was tried on a
throwaway network: without the firewall, such a container reached the instance metadata, sshd, new-api's network and
Tailscale's resolver; with it, only the public internet. `ops/firewall --dry-run` prints the rules.

It also lets Pi's container reach the bot's forwarder. Pi runs on Docker's default bridge, `docker0`, and reaches the
forwarder on that bridge's gateway, but Oracle's Ubuntu image ends the filter table's `INPUT` with a `REJECT` of all
but ssh, http and https, which refused every Miner run at go-live (#85). So `apply` puts an `ACCEPT` for the
forwarder's port, from `docker0` alone, at the top of `INPUT`, and `check` also tries the forwarder from a throwaway
container on that bridge, which must reach it. There, as for every target, a refused connection counts as reached,
since it got to the host. The forwarder's address in `ops/firewall` is the one in `config/assistant.json`:
`ops/test/firewall.test.ts` fails while the two differ.

## Coding sessions

Coding sessions run as `ubuntu`, which keeps sudo. `ops/install` writes
`/etc/claude-code/managed-settings.d/assistant.json` and `/etc/codex/requirements.toml`, which deny every Claude Code
and Codex session the credentials folder, the credentials systemd hands its services in `/run/credentials`, and the
backups. A `requirements.toml` that `ops/install` didn't write is left as it is, and named, for the person to merge by
hand. Claude Code's Bash rules refuse any command that names those folders, a `grep` for them in the code included
(settled on #71). Once that gets in the way of an ops session, they narrow to commands that name `sudo` with those
folders.

## Test

`npm test` runs `ops/test/` with the rest. The tests put the VM in a throwaway folder (`OPS_ROOT`), with fakes of the
system's commands and of every outside service, and dummy tokens only:

- `install.test.ts` installs twice, and checks the second run changes nothing; it also covers the dry run, the
  Personal database through a fake GitHub that lets in only the deploy keys added, `--deploy`, the Takeover view's
  `tailscale serve`, through a fake `tailscale` that keeps a Unix socket's target as v1.104.5 does, the unit files as
  `systemd-analyze verify` reads them, and that `ops/install` makes no change where bash ignores `set -e`;
- `token.test.ts` types each kind of token, including one under a terminal that would echo it, and checks what is
  written and restarted;
- `bitwarden-trial.test.ts` runs `ops/bitwarden/trial` against the fake `bw` the bot's tests use, and checks when it
  fails, that it prints no value, and that it prints each of `bw`'s answers in the shape the real account gave on
  2026-11-14 (#109);
- `docker-helper.test.ts` runs the helper behind `systemd-socket-activate`, as systemd does, with a fake `docker`;
- `alert.test.ts` runs the alert against a fake healthchecks.io that fails as often as the test says;
- `backup.test.ts` and `firewall.test.ts`, the latter in a network namespace of the test's own.

On the VM, agents run the dry runs: `ops/install --dry-run`, `ops/token --dry-run <name>` with a dummy value,
`ops/backup --dry-run`, `ops/firewall --dry-run`, and `ops/firewall check` once the firewall is in.
