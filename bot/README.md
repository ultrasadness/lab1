# The bot

English | [中文](README.zh.md)

The Assistant's one long-running process: TypeScript on Node 24, run as-is through Node's type stripping, with no
npm dependencies of its own. It holds every token, alone writes the live store, and makes every outside call.
The spec is #41. Its first slice (#42) brought up the Miner's path from Product Hunt to the Miner days forum,
#47 adds a Dossier for each Launch at or above the Day's line, #48 lets the person correct a Miner judgment, #49
sorts each Correction into fix only, an Interest scope change or a Rule, and loads each kept Rule into later runs, and
#53 puts a Walkthrough to the person for each open or waitlisted Product, whose Approval starts its Registration.
#99 lets the config switch Walkthroughs off, and #109 turns them on. #100 bounds the tries at a Dossier that
can't be written. #98 gives the live store a schema version, and migrations the bot runs at start. #71 installs it on
the VM as its own user (`ops/README.md`), and #85 gives it its healthchecks.io ping. #54 saves a Registration's password
in the Password vault at its Approval, and refuses any model request, Discord message or commit holding a Secret.
#56 fills an approved Registration's form page by page and presses each button by plain code. #57 reads the Signup
mailbox, recording each mail in the ledger once, #58 verifies a Registration from its verification mail, and #61 sorts
each other matched mail with a mail run, giving each kind its treatment on Discord. #59 gives the person a card for
each wall, *stuck* fill run and failed page check, with its route: a Submit tap, a Handoff, or *abandoned* at once.
#115 puts what a page newly asks for back to the person as an amended Walkthrough, whose Approval has that page filled
again in the same session. #60 lets the person take a Registration's browser over from their phone, to get past a wall
themselves. #66 lets the person correct a Dossier and add an Offer to it, and adds a re-Launch to its Product's
Dossier. #70 keeps it going through outages and dead tokens: it checks its parts and tokens, pauses only what a failed
one is needed for, tells the person, and holds the closes while they can't answer.

| Path | What it is |
|---|---|
| `bot/src/assistant.ts` | Starts every part and the schedule (the 01:00 PT catch-up, its 30-minute retries, the 06:00 PT late check); the background lane, which runs fill runs, then Corrections, then mail runs, then Walkthrough preparation, then the Miner, and the plain-code work that never waits in it, such as a Keep or an Approve; who may tap |
| `bot/src/miner/` | Judging runs, the Day's line, the day post and `days/` file, the 3-date catch-up and Retry, and Corrections of a day's judgments with their sorting runs |
| `bot/src/rules/` | Rules: each run's Rule files, its prompt's Rules section and the Rule budget; a Correction's sorting run; and the cards of proposed Rules and Interest scope changes, with Keep, Edit and Discard |
| `bot/src/dossier/` | Dossiers: the pages each one reads, its run's prompt and record, its card within Discord's 4,000 characters, its Product's post, the Product's folder in the Personal database, and the tries at one that can't be written; a Dossier written again as a new version, after Correct, a re-Launch or a Correction that puts it back, and Add Offer |
| `bot/src/walkthrough/` | Walkthroughs: the read of the signup page, its run's prompt and record, the card in `#needs-you` and its copy in the Product's post, Edit, Correct, Dismiss, the 14-day lapse and Prepare again, the Approval that starts the Registration, where the Product stands, and `registration.md` |
| `bot/src/registration/` | Registrations after Approval: the wait for one of 5 sessions, a fill run per page and the fixed actions it acts through, plain code's page check and press under an *intended* mark, the outcome from "what happens on submit", the verification mail's code or link used by plain code or put to the person, the status message, and Stop, Correct and Start again; the cards in `#needs-you` of what waits on the person, the Submit tap, the amended Walkthrough, the Takeover, the Handoff card, the 24-hour close and the read 10 seconds after a final press |
| `bot/src/browser.ts`, `bot/src/root-domain.ts` | The browser service's `read(url)`, `redirect(url)` and a Registration's session over its Unix socket, and a Product's key: its root domain, or the project on a shared host |
| `bot/src/personal-database.ts` | The Personal database writer: one lock over fast-forward, write, commit and push, and the card when histories diverge (ADR 0012) |
| `bot/src/status.ts` | Silent lines in the `#status` text channel |
| `bot/src/needs-you.ts` | Cards in the `#needs-you` text channel, each mentioning the person |
| `bot/src/health-ping.ts` | The healthchecks.io pings: the bot's, every 5 minutes while it is logged in to Discord and its store takes a write, and the Miner's |
| `bot/src/parts.ts` | The parts the bot depends on, checked every 5 minutes, and the `#status` lines of one down for 10 minutes |
| `bot/src/dead-tokens.ts`, `bot/src/token-report.ts` | Dead tokens: each one's notice in `#needs-you`, its morning reminder, and what goes on once it works; and the report of `ops/token`'s checks |
| `bot/src/discord-returns.ts` | The bot's time on Discord: the closes held while it is off, and the message of each return |
| `bot/src/tailscale.ts` | The card of each Tailscale key that expires within 14 days |
| `bot/src/mail/` | The Signup mailbox: the Gmail API, the reader that records each mail in the ledger once, matching, the cap on bulk mail, the placeholders for Secrets, the cards of security alerts, and the mail runs that sort matched mail, with each kind's message, the queue for Reply drafts, Retry and Corrections of mail |
| `bot/src/password-vault.ts` | The Password vault: `bw` run once per operation, the password the bot makes, the item it goes in, the item that replaces one a form refused, and the read of a password for a fill by reference |
| `bot/src/secret-guard.ts` | The last door: each Secret the bot holds, looked for by its exact value in every model request, Discord message and commit, and the notice to replace it |
| `bot/src/forwarder.ts` | The Pi container's only endpoint: model requests with the role key, each sent to the first of its role's providers that can serve it and priced in notional dollars, run records, and a fill run's fixed actions |
| `bot/src/providers.ts` | Which of a role's providers can serve a request now, why each that can't has dropped out, and the `#status` lines and `#needs-you` card that say so |
| `bot/src/pi-runs.ts` | One `pi --mode rpc` process per run, capped on wall clock, turns and tokens |
| `bot/src/store.ts` | The live store (SQLite), with its schema and migrations |
| `bot/src/product-hunt.ts`, `bot/src/discord/` | Product Hunt API v2 and Discord |
| `pi/extension/` | Our Pi extension: the forwarder as provider, the run's Rules, and each run kind's record tool and prompt, or a fill run's fixed actions. It is copied alone into the Pi container, so it and `bot/src` import nothing from each other |
| `pi/pi-run`, `pi/Dockerfile` | How a run starts, and the Pi container image |
| `config/assistant.json` | Settings, changed only through `ops/upgrade`; until #72 brings it, through a commit and `ops/install --deploy` |
| `ops/`, `compose.yaml` | The VM's install, tokens, nightly backup and browser firewall, the Docker helper, and the compose project of Pi and the browser service (`ops/README.md`) |

Pi's own docs ship in its package, at `node_modules/@earendil-works/pi-coding-agent/docs/` once `npm ci` has run:
`rpc.md` for the RPC mode each run uses, `json.md` for the event stream, `message-types.md` for the messages in it,
and `settings.md` for Pi's `settings.json`, its retry backoff included.

## Test

```sh
npm ci
npm run typecheck
npm run check:docs                     # the doc pairs
npm run check:shell                    # shellcheck over the shell scripts
npm run check:source                   # the tests that read the source as text
npm test                               # every test
TEST_FILES=bot/test/miner-day.test.ts npm test                      # one file
TEST_NAME=Skipped TEST_FILES=bot/test/miner-day.test.ts npm test    # its tests whose names match
```

`npm test` gives each test 60 seconds. A test that runs out fails, and the run still ends even when it leaves a
server or timer open (`--test-force-exit`). With `TEST_FILES` set, such as
`TEST_FILES="bot/test/rules.test.ts scripts/ticket.test.ts"`, it runs only those files, as each CI shard runs the ones
its plan gave it. With `TEST_NAME` set, it runs only the tests whose names match it, as a regular expression
(`--test-name-pattern`), so that a test-first loop runs one test, of about 10 seconds, and not its whole file. A name
that matches no test runs nothing and still passes, the file counting as a test, so read the test's name in the output. With
`TEST_RECORD` set to a file, it runs the files one at a time and writes there how long each
took, the sum of its top-level tests' times, from which CI plans later runs' shards (`docs/hooks-and-ci.md`).
`node scripts/plan-shards.ts` prints the plan, from the records in `test-times/` or, with none, from each file's tests
at 10 seconds each.

The hooks and CI that check each commit and push, and how to turn the hooks on in a fresh clone, are in
`docs/hooks-and-ci.md`. `npm test` also runs the ops scripts' tests, in `ops/test/` (`ops/README.md`).

The bot's tests go through seam 1 only (`bot/test/harness/`): the real bot in a worker thread of its own, with real Pi
and our extension as local processes, against fake Discord, Product Hunt, browser service, model provider,
healthchecks.io and Gmail servers, a fake `bw`, a fake GitHub holding the Personal database, and a clock the test moves. The fake GitHub is a local bare repo that git reaches through
`bot/test/harness/fake-ssh.ts` in place of ssh. It lets in only the deploy key, can refuse or hold pushes, and takes the
person's own commits, merges and tags. Only the harness imports from `bot/src`: `npm test` fails any other file under
`bot/test/` whose import names a file there (`scripts/bot-test-imports.test.ts`). `bot/test/store-schema.test.ts` also reads the
live store's file with `node:sqlite`, as #98 asks of it, and `bot/test/health-ping.test.ts` holds the store's write
lock through it, to show a store that can't take a write. `npm test` fails any other file under `bot/test/` that names
`node:sqlite` (`scripts/bot-test-store.test.ts`). What else a test may assert on is **What a test asserts on** in
`CODING_STANDARDS.md`. No test may see two presses for one *intended* mark (#56): `world.stop()` fails a test whose
pages received more presses than the bot's `registration.press-intended` lines, less its `registration.press-refused`
ones, since a refused press reached no page. A press of a verification code counts the same way, by its
`registration.verify-intended` and `registration.verify-refused` lines (#58). The fake browser service keeps each
verification link a session opened in `linksOpened`, as what the Product received.

A jump of the clock (`advanceTo`) fires an overdue timer only once, at the new time, as a real clock does. To test
a repeating timer, step through each firing with `stepThrough`. A timer armed for a time already reached fires at once,
inside `at`, before `at` hands back what cancels it, as `systemClock`'s does: until #59, the fake clock waited for the
next jump, which hid a 24-hour close that re-armed itself for ever on a press under way, and a callback that used the
cancel `at` hadn't handed back yet.

`world.restart()` and `world.outage()` go through the bot's own stop, which waits for every job and piece of
plain-code work to finish, so no test can stop the bot between two steps of one piece of work with them. `world.kill()`
can. It terminates the bot's thread and kills each run, git command and `bw` command the bot started, and the bot's stop never runs.
The old bot never acts again, whatever a fake answers
or the clock does, and `restart` or `outage` then starts a fresh one on the same live store, data dir and Personal
database checkout. A test chooses the point through the outside world, never by reaching into `bot/src`: it has a fake
take a request and never answer, with `world.model.hold`, `world.model.holdFills`, `world.git.holdPushes`, `world.bitwarden.holdCreate`, `world.browser.holdPresses` or `world.gmail.holdMessage`,
waits until the fake has it, and kills the bot. A request held stays held once the hold is off, so the fresh bot's requests get answered. A point with
no outside call beside it can't be reached this way. A kill differs from a crash on the VM in two ways. The store's
handle closes cleanly, so no test exercises SQLite's recovery of its write-ahead log, and the next bot reads the same
commits either way. And what the bot started ends at once, where on the VM a git command gets SIGTERM first, from
systemd, and Pi, in its container, is told to end through its stdin and can no longer reach a model
(`ops/README.md`). #96 says why the bot runs in a thread. That thread makes two in the test's process that run Wasm,
which can crash Node 24's V8 (#105), so `bot/test/harness/bot-thread.ts` turns off V8's Wasm code GC there, until a
Node 24 release holds the fix (nodejs/node#66376). The bot on the VM has one such thread: `npm test` fails a `node:worker_threads` import under `bot/src`
(`scripts/bot-imports.test.ts`).

The fake browser service answers `read(url)`, `redirect(url)` and a Registration's session on a Unix socket. Each
Launch's website redirect leads to a plain site of its own on `.example`, with a pricing page and a signup page, unless a
test serves a real Product's pages from `bot/test/harness/dossier-fixtures.ts`. A HEAD answers 403 unless a test sets its
answer. A session answers as `browser/src/sessions.ts` does, its comment saying what it leaves out, on pages a test sets:
where each press leads, and what the page says of the values it holds. `world.browser.presses` is what the pages
received, `takeovers` each token minted for a Takeover's view and when it was revoked, and `personSubmitted` each form
the person submitted in one; `personFills` and `personSubmits` act as the person in the view. `pause(path)`,
`failCloses`, `holdPresses`, `uncertainPress` and `loseSessions()` choose how the service
answers.

The fake `bw` (`bot/test/harness/fake-bw.ts`) is one process per command, as the real one is, and `world.bitwarden` reads
what it keeps: the Password vault's items, each command's arguments and which `BW_` variables it was given, and each
session key `bw login` and `bw unlock` printed. Its comment says what of the real CLI it was anchored to, and what no
real account has tried yet.

Each Pi run takes about half a second of CPU, and a Miner day makes one for each of its Dossiers beside its judging
runs, and, as the harness starts the bot with Walkthroughs on, one more for each open or waitlisted Product's
Walkthrough, so the fixture days' Dossiers cost every test that posts a day. A test that isn't about Dossiers keeps
its day to the few it needs with `world.model.onlyDossiers(postIds)`, which judges every other Launch below the Day's
line.

The fake Gmail (`bot/test/harness/fake-gmail.ts`) serves Google's token endpoint and the Gmail API of the Signup
mailbox. Its comment says what the trial on the real mailbox (#17) saw, and what comes from Google's documentation
alone. `world.gmail.deliver` delivers a mail as Gmail receives it, with its own `Authentication-Results`, labels and
history record. `forgetHistory`, `limitNext`, `limitTokenRefresh`, `revokeAccessTokens`, `remove`, `corrupt`,
`holdMessage`, and for a read after the bot's first of a message, `removeAfterReads` and `limitAfterReads` (#58), choose
how it answers, and `changes` holds any request that would change the mailbox. Mail Gmail received before the bot's
first read counts as seen, as after a lost store, so a test delivers it with `delivered` from
`bot/test/harness/signup-mail.ts`, which waits for that read, and `registered` there brings Codemind's Registration to
the point where its mail arrives. `bot/test/verification.test.ts` delivers once the first read is done too, at each
mail's own receive time after the final press, and moves the clock 5 s past it.

The fake Product Hunt answers only a query that the real API's live schema accepts, with variables that fit it, and
refuses any other with GraphQL errors and no data, so a wrong field, argument or enum value fails a test instead of
the bot's read at go-live. `npm run capture:producthunt-schema` captures that schema by introspection and writes it as
SDL to `bot/test/fixtures/producthunt/schema.graphql`, where the fake reads it. On an HTTP error, GraphQL errors or a
reply that doesn't build a schema, the script writes nothing and says why. The person runs it, since agents never read
the token: it reads `producthunt-token` in `$CREDENTIALS_DIRECTORY` itself, as the bot does, and asks the API the
bot's config names. In a Claude Code session, typing `!` before the command keeps the token out of the agent's
context. Run it again, and commit what it writes, whenever a query in `bot/src/product-hunt.ts` changes or the live
API might have.

```sh
CREDENTIALS_DIRECTORY=/path/to/credentials npm run capture:producthunt-schema
```

The fake model provider hands the forwarder new-api's failures as a client of new-api received them.
`npm run capture:new-api` runs a throwaway new-api in front of a stub upstream, asks it for each kind of failure, and
writes each answer, with the image's version and digest and the date, to `bot/test/fixtures/new-api/answers.json`, where
the fake reads it. The image is the one the running `new-api` container uses, or the one `--image` names by digest. The
throwaway sits on a private Docker network, is published only on `127.0.0.1` and keeps its data in a tmpfs, and the
script removes the containers and the network when it ends, on a failure too. The stub answers as
`research/model-limits` records CPA, OpenRouter and DeepSeek answering, so the fixture shows what new-api does to those
bodies, not what those providers really send. When a setup step fails or a case gets no answer, the script stops with
`CAPTURE FAILED`, names the step and leaves the fixture as it was. CI reads only the fixture, and needs no image of
new-api. Run the script on the VM, where Docker holds the running container, whenever new-api's image changes, as a pull
can until #72 pins it, and then read the fixture's diff:

- **Empty, or only the version, digest and date differ:** nothing to do but commit it.
- **A body changes and `bot/test/provider-failover.test.ts` still passes:** the forwarder doesn't rely on what changed.
  Commit it.
- **A body changes and that test fails:** the forwarder relies on what changed. The capture has done its job, and the
  fix goes in the forwarder with the fixture, in a ticket of its own if it won't fit in the work at hand.
- **A setup step fails:** new-api's admin API changed. Fix the script, since the running bot isn't affected by it.

```sh
npm run capture:new-api
npm run capture:new-api -- --image calciumion/new-api@sha256:<digest>
```

## Change the live store's schema

The live store, `assistant.sqlite` in `dataDir`, records its schema version in `PRAGMA user_version`. Version 1 is
the schema from before #98. When the bot starts, before anything reads or writes the store, it gives a new store
`SCHEMA` from `bot/src/store.ts` whole, at the latest version. On an older store it runs each migration after the
store's version, in order, each in one transaction with its version. A store with tables but no version recorded is
at version 1. A migration that fails, or that leaves a key pointing at no row, is undone: the store keeps its version,
and the bot doesn't start, saying which migration failed. A store newer than the code is refused untouched, and the
bot doesn't start either (settled by the person on #98). The error names both versions and the two ways out: upgrade
to code that knows the store's version again, or restore the store from a nightly backup, losing the live state
since. So rolling the bot back past a migration leaves it stopped.

To change the schema, in one commit:

1. Change `SCHEMA` to the new schema.
2. Add a migration at the end of `MIGRATIONS`, beside it, that changes a store at the previous version to match:
   `name` says what it changes, `sql` how. It runs inside its own transaction, so it opens none itself, and with
   foreign keys off, so it can rebuild a table that keys point at, as in SQLite's
   [steps for other changes](https://www.sqlite.org/lang_altertable.html#otheralter).
3. Add the new version's fixture, `bot/test/fixtures/store-schemas/<version>.sql`, holding the new `SCHEMA`.

`bot/test/store-schema.test.ts` builds a store from each fixture, starts the bot on it, and compares the store's
tables, columns, indexes and keys with a new store's. So `npm test` fails on a `SCHEMA` change with no migration, a
migration that misses part of one, or a version with no fixture. Once a migration or a fixture reaches `main`, it
never changes, since a store may already be at its version, and `.githooks/pre-commit` refuses a commit that changes,
deletes or renames a fixture `main` holds (settled by the person on #98). The test sees what SQLite's pragmas report,
which leaves out `CHECK` constraints, a column's collation, a partial index's condition, a trigger's body, and rows:
a migration that moves rows, as #53's new key for `sorts` would have on a live store, gets a test of its own that the
rows arrive.

## Run

The bot reads `config/assistant.json` (or `$ASSISTANT_CONFIG`), and its tokens from `$CREDENTIALS_DIRECTORY`, as
systemd's `LoadCredential=` hands them over: `discord-bot-token`, `producthunt-token`, one `newapi-key-<role>` per
role, `personal-database-deploy-key`, the Personal database repo's deploy key, `healthchecks-ping-bot` and
`healthchecks-ping-miner`, the ping URLs of the bot's and the Miner's checks on healthchecks.io, `bitwarden-api-key` and `bitwarden-master-password`, its Bitwarden
account's, and `gmail-client-secret` and `gmail-refresh-token`, the Gmail OAuth client and the Signup mailbox's refresh
token.

The bot's checkout of the Personal database sits at `personalDatabase.dir`: a clone of the person's repo with `main`
checked out and its `origin` at the repo's ssh URL. The bot runs git in it with no git config but the checkout's own,
and reaches GitHub through `personalDatabase.ssh` with the deploy key, so GitHub's host key must be in the bot user's
`known_hosts`. Before each run it fast-forwards the checkout, and runs read the Interest scope from
`profile/interest-scope.md` there. Each file the bot writes, such as `days/<YYYY-MM-DD>.md`, is queued in the live
store and committed on its own, and every commit is pushed. A push GitHub refuses, or a history that has diverged, is
tried again every `personalDatabase.retryMinutes`. The fast-forward, the commits and the push run together as one sync,
under one lock. A git command that dies can leave its lock file in the checkout, which can stop later syncs:
`.git/index.lock`, `.git/HEAD.lock`, `.git/ORIG_HEAD.lock`, `.git/refs/heads/main.lock` or
`.git/refs/remotes/origin/main.lock`. Each sync starts by removing any of these it finds. No git command can still hold
one by then: syncs run one at a time, and the part of git's auto gc that outlives its command takes none of them, as
#103 traced on git 2.34.1. The fetch takes only `main` and no tags, so a tag's lock file can't stop a sync.

The person's Profile is `profile/profile.md` there, in whatever Markdown they write. A Walkthrough's run reads the
names it fills from it, and while there is no such file, a Walkthrough leaves the names empty and says where to add
them. Each Product's Signup identity is a plus-address of `signupMailbox`, the Signup mailbox's own address, with that
address as the fallback for a form that refuses `+` (ADR 0003). The bot always needs it, since the Gmail token must read
that mailbox (#57).

Each run loads its Rules from the checkout's last commit (ADR 0002): every file in `rules/all/`, and every one in its
own scope's folder, `miner`, `dossier`, `registration` or `mail`, as `rules/<scope>/<slug>.md`. Our extension asks the
forwarder for them before the run starts and puts each one whole into the run's system prompt, so a run whose Rules
don't arrive doesn't start. A record names the Rules it applied, and the bot turns back one naming a Rule its run didn't
load. Once a Correction's Launch is re-judged, a Miner-role run sorts the Correction. The day's file says what came of
it, and a Correction declined for a Hard limit says so on its Launch's line in the day post too. A Walkthrough's
Correction, and the person's Edit of a value an amended Walkthrough proposed, which is a Correction too, are sorted the
same way, by a registration-role run that loads the Walkthrough/Registration Rules, and their Product's
`registration.md` says what came of each. A Dossier's Correction is sorted by a registration-role run that loads the
Dossier Rules, and its Product's `dossier.md` says what came of it. A Correction of mail is sorted by a mail-role run that loads the mail
Rules, and nothing of it goes to the Personal database. A proposed Rule, an amendment of a kept
one or an Interest scope change goes to `#needs-you` as a purple card. Keep commits the Rule file or
`profile/interest-scope.md` under the write lock, unless git changed what it replaces since the proposal, or a Rule
would take its runs' Rules past the Rule budget, `rules.budgetTokens` (about 4,000 tokens, counted at four characters a
token). The card then says why and stays open.

Dossiers go to the Products forum, `discord.productsForumId`, whose tags the person makes: *Walkthrough*,
*Registering*, *Needs you*, *registered*, *waitlisted*, *handed off*, *abandoned*, *no account* and *Skipped*. The bot
finds a tag by its name, so only the names matter, and applies *no account*; *Walkthrough* while a
Walkthrough waits on the person; *Registering* once one is approved, until its outcome; *Needs you* while its
Registration waits at a wall or a failed page check; *registered*, *waitlisted*, *handed off* or *abandoned* at its
outcome; and *Skipped* to the post of a Dossier a Correction withdraws. A Dossier reads its Product's pages through the browser service's socket at
`browser.socketPath` (`browser/README.md`), and each read is kept for 90 days under `pages/`, beside the other raw
inputs. When a read of its Launch's website redirect stops at a bot check on Product Hunt, a HEAD of that redirect may
give the landing page's address, which logs `dossier.redirect-head`. One that doesn't logs `dossier.redirect-unread` with
what it answered, and the try ends naming the bot check: lines of it on every Launch mean Product Hunt has closed this
route, which #102 waits on. Both lines name the redirect the HEAD asked about, as `website`, so the link can be tried
again from the log line alone.

A Dossier that can't be written doesn't hold its day's list (settled by the person on #100). The list goes out once each
of its Dossiers is posted or has failed in that pass, and its summary names each one not written, with why. A try fails
when the Product's landing page won't load, or its Dossier run fails, hits its cap or records no Dossier. Each Dossier
not written is tried again once a day, at the Miner's 01:00 PT start or the bot's first start after it, highest Fit
first, then the oldest Launch. A Dossier a Correction asks for joins them when its try fails, and the Correction is done
without it. A Launch gets at most `dossiers.tries` tries that end without a Dossier, 3 to start, counted in the live
store across passes, restarts and both paths. A run the Assistant stops itself, as at shutdown, or one a crash cuts
short doesn't count, and neither does an error of its own before the run starts, such as a browser service it can't
reach: that still holds the list, and the Miner tries again every 30 minutes. A run that fails because the Pi container
is down counts like any other. A role with no provider left is different (settled by the person on #46, changing #100):
no run starts for it and no try counts, and neither does a run no provider served. The list still goes out, naming the
Dossier and why, and each 30-minute pass tries again until the role has a provider. A run a provider served before its
role ran out counts, since it spent. At the limit no more tries start, and one silent line in `#status`
names the Dossier and why its last try failed. A Dossier written on a later try is posted as any other, and its date's
list then links it. Raising `dossiers.tries` through `ops/upgrade` lets the bot try such a Dossier again, however old,
as after an outage that stopped Dossiers.

A Product is keyed by the root domain its landing page is on, except on a host `dossiers.sharedHosts` lists, where one
site holds many Products: github.com, apps.apple.com and play.google.com to start. There the pattern beside the host,
tried on the address's path and query, names the project, as `github.com/<owner>/<repo>`, `apps.apple.com/id<digits>`
or `play.google.com/<package>`, and a page on that host for another project, such as GitHub's own pricing page, is
never read as the Product's (settled by the person on #66). A host that turns up holding many Products is added there.
Products keyed by root domain before #66 keep their key, so the github.com Product filed in #85 stays as it is.

A Launch at or above its day's line whose key already has a Dossier is a re-Launch, added to that Dossier (#33, #40).
Its Product is known only once its landing page is read, and only those Launches' pages are read, so a re-Launch below
the line stays an ordinary Skip, the Day's line counts a re-Launch of a Product with a Registration, and a new post
lists no earlier Skipped Launch (settled by the person on #66; #118 takes these up once such a re-Launch is missed). The Dossier is written again as a new version from
fresh reads of the landing and pricing pages, and of the signup page while the Product has no Registration or is
waitlisted, given every Launch after the first and citing them as the new Launch. The card is replaced in place, a silent line in the
post moves it to the top of the forum, and the post keeps its first tagline as its title. A re-Launch of a Product
with a Registration gets nothing more, and its day's list names it, reading "added to its Dossier", only if it brought
a new Offer: one with a code no earlier version had, or one with no code that gives what none did. One added only after
its list went out keeps the line the list was posted with, so the list's messages keep their lines. One whose Walkthrough was dismissed, lapsed or withdrawn reopens a closed post, and a fresh Walkthrough
goes to `#needs-you`, the old card left as it was. A rewrite that fails counts as a try at the re-Launch's Dossier, as
above.

**Correct** on a Dossier opens "What did it get wrong?", with its version, Offer count and Fit above the field. Its card
then reads "re-checking after your Correction…" with both buttons off, and a Walkthrough still waiting has Approve off
too. In the Corrections' turn of the background lane, a registration-role run writes the Dossier again from fresh reads,
as above, with the Dossier as the person saw it and what they wrote, and the new version replaces the card with a line
quoting them. The Fit stays the Miner's: only a Correction of the Launch's line changes it (settled by the person on
#66). A run then prepares a Walkthrough that waited again, from a fresh read of its signup page and the new Dossier:
a value the person set with Edit stays, and it comes back unchanged if what it carries is the same, and otherwise a new
version replaces its card in place. A Correct pop-up sent once a newer version has come is refused. A
signup page that won't load, or a run that records nothing, leaves it as it was, its card saying why. One approved is
left as it is. A page that won't load is given as its earlier read, kept under
`pages/`, and the foot names it, as `pricing page as read Oct 16`. **Add Offer** takes what an Offer gives, its code
and its deadline or cap, and the Offer joins the list as **From you:** in every later version: at most 5, and only
while the card still fits Discord with it. It is no Correction.
A Correction of a Launch's line that withdraws its Dossier also ends a Walkthrough still waiting, whose card shrinks to
say so, and `dossier.md` says what withdrew it, unless another Launch of the Product is at or above its own day's line.
One that puts it back has it written again from fresh reads of all three pages, with a fresh Walkthrough.

Walkthroughs come only while `walkthroughs.on` is `true`, changed like any setting through `ops/upgrade`. The go-live
(#85) left them off until #56 let an Approval fill the form, and #109 turns them on, with `signupMailbox` set, for the
first real Registration. While they are off, the bot prepares no new Walkthrough: no signup page is read for one and no run prepares
one, so no card goes to `#needs-you`, no post is tagged *Walkthrough*, and a Dossier's Register line says nothing of
one. The start that turns them on prepares a Walkthrough for each open
or waitlisted Product whose Dossier was posted while they were off, however old it is, oldest first, in the
background lane. Turning them off again only stops that preparation, Prepare again's included, and holds back a
version whose card didn't go out (settled by the person on #99): one already in `#needs-you` can still be approved,
edited, corrected or dismissed.

While they are on, once an open or waitlisted Product's post is up, the bot reads its signup page again, live: the
one its landing page links to, or the landing page itself when it links to none. A registration-role run prepares the
Walkthrough from that read, the Dossier and the Profile. Its card goes to `#needs-you`, a copy of each version goes
to the Product's post, and the Dossier's Register line says where the Walkthrough stands. Card fields on the signup
page, or a wall the run names that nothing can get past, mean no Walkthrough, and Register says why. Edit makes a new
version of the same card, Correct a new card from another run, and Dismiss ends it. One left unanswered lapses after
14 days, with **Prepare again**. Approve records the Approval and starts the Registration as *queued*, or as *handed
off* when the Product's terms ban accounts made by a bot, with a silent status message in the post and a line in
`registration.md`.

A *queued* Registration then waits for one of the browser service's 5 sessions, which opens at the signup URL
(ADR 0006). Each page gets a fill run: a Pi run with no built-in tool, MCP server or session, whose only tools are the
fixed actions `snapshot`, `fill`, `fill_secret`, `choose`, `open` and `finish`, each run on its own even when the model
calls several in one turn. It is given the approved Walkthrough as keys, each with its approved value, the
Walkthrough/Registration and all-scope Rules, and each snapshot. The bot carries each action out on the session,
supplying the approved value a key names and the password by reference, so the model types nothing of its own and never
sees the password, and a snapshot shows what filled a field, never its value. The run ends with `finish`, naming the
Rules it applied: a button, a wall from #10's list, or *stuck* with one of `password-refused`, `plus-refused`,
`no-button`, `page-error` or `other`. A required field the Walkthrough gives no value is left empty and the button named,
so that the page check puts it to the person (#115). A run that names `oauth-only` names each sign-in the page offers,
in words and never as a link, or its finish is turned back.

Plain code then runs the page check on the named button (ADR 0005). On a pass it writes an *intended* mark, with the
page's fingerprint, presses, and writes *done* (ADR 0007). A button whose label starts with Continue or Next leads to
the next page's fill run, unless plain code's own read of the page it led to shows no form with a visible field: that
press was the final one. A page plain code can't read, such as one on a host off the Walkthrough's domains, leaves the
press uncertain. Any other label is final (settled by the person on #56). After the final press no model reads
the Registration's pages. The Walkthrough's "what happens on submit" decides what follows: a verification email leaves
it *awaiting verification* with its session open, a waitlist ends it *waitlisted*, and logging straight in ends it
*registered*, each of the last two closing the session. A wall, a *stuck* fill run, a failed check or a sixth page
(`too-many-pages`) leaves the Registration waiting on the person, its session open.

What waits on the person gets a card in `#needs-you` (#59, #10, #12), and the store records each wall met beside the
walls the read of its signup page predicted. Each card offers its route beside **Stop**, as #10 orders it (#60). A bot
check, a sixth page, a *stuck* fill run, and a page check that failed on a value in a field filled by reference, which a
screenshot masks, or on a validity flag other than a required field left empty, get **Take over**, then **Hand off**,
and so does a press the browser service refused itself, such as on a disabled button, on a *stuck* card. A phone check
gets Hand off first, then Take over, since the number and the code are on the person's phone. A site that refuses the
VM and a sign-in only through other accounts with Google among them get Hand off alone, and so does a session lost
after a press, which has no session to take over. Card fields, a form that refuses gmail.com, an
invite code nobody has, and a sign-in only through other providers end the Registration *abandoned* at once, saying why
on its status message, with no card. A page that failed the check only on values the person can see, a value or a box
the page set itself, gets a **Submit tap**: a screenshot of the page as it stands, with the named button outlined, each
such field marked and each field holding a Secret masked, uploaded with the card, and **Submit**, which carries the
page's fingerprint, beside Hand off and Stop. Submit has plain code press that button on that page alone: the browser
service lets through the values the person saw only while the page has that fingerprint, so a page that changed since
is checked again and never pressed, and goes to the person on a new Submit tap, even when it now passes. The screenshot
and its Submit are of the page the check failed: a page that changed before them is checked again first, at most twice
before it gets Hand off and Stop alone, as does a screenshot that can't be taken or is too large to post. Each Submit
is kept as an Approval of its page, by its fingerprint (ADR 0007), and `registration.md` gets a line for it.

A page that newly asks for something gets an **amended Walkthrough** instead (#115, #10, #12): a page check that failed
on a required field with no approved value, on terms other than the approved ones or a new box asking for agreement,
or on another host, beside any value the person can see, since the press can't pass while a required field is empty
(settled by the person on #59); and a page a fill run finds off the session's domains, such as a signup page that now
sends its visitors to an auth vendor's. A page on a sign-in provider's host plain code knows, Google's, GitHub's,
Apple's or Microsoft's, meets the `oauth-only` wall instead, with Hand off for Google and *abandoned* at once for the
rest, so that no provider's session enters the Registration browser (settled by the person on #115). A Continue or Next that leads off the session's domains still leaves its press
uncertain, as above, since plain code can't read whether that page holds a form (settled by the person on #115). Plain
code reads the page's fields again, takes its host and the links of each box it asks to tick, and proposes the Signup
identity, the password and ticking a box itself; only a box's links are documents to accept, and a box the person edits
to "left unticked" accepts none of them (settled by the person on #115). A field the Walkthrough
gives a value it takes already, which the fill run left empty, is no new ask, where a box takes only "ticked" and a
list only an option it offers: a page that fails on nothing else is filled again,
within its 3 fill runs. A registration-role run proposes a value for each other field from the Profile, the Dossier and
the approved Walkthrough. The card shows only what the page asks for,
`+ Company · Personal (required on page 2)`, with what the versions approved so far approved below it, and **Approve**,
an **Edit** beside each value, and **Stop**; a copy of each version goes to the Product's post, and its number counts
with the Walkthrough's versions. Approve has filling resume on that page in the same session, its 3 fill runs counted
afresh: the amended Walkthrough's fields join the Walkthrough's keys and its terms the approved terms, and the page
check of that page and of those after it takes the host it names, which is added to the session's domains when it is
off them. The 24-hour close keeps counting from the Approval that started the Registration, and `registration.md` gets
a line for each one approved. The person's Edit of a value makes a new version on the same card, and is a Correction,
sorted as any other. An amended Walkthrough whose run records no values, or whose page asks for a password where the
Walkthrough has none, for more fields than a card holds, or to tick a box whose links can't be shown whole, waits at
Take over, Hand off and Stop instead, saying why. While no provider can serve its run, it is tried again every 5 minutes.

**Take over** opens the Registration's browser on the person's phone (#60, ADR 0006). Its tap waits up to 2 s for the
browser service to mint the token of the session's view, and only then keeps the Takeover and turns the card in place
into the Takeover's: **Open the view**, a link to noVNC on the tailnet (`browser.takeoverUrl` in the config), then
**Continue · no account made** and **I submitted**. While the person drives, the status message carries neither Stop
nor Correct, and a tap on an earlier one is refused, as is Hand off: the Takeover ends only by Continue, I submitted or
its 24-hour close (settled by the person on #60). Each end is kept before the tap is answered, and carried out once
the browser service has revoked the token, which a later pass asks it again for if it can't be reached. **Continue**
means no account was made, even after a final press: the page goes back to a fill run, told to fill the password again
by reference, since the page may have cleared it, and to leave each field the person filled, which its snapshot shows
as `[person]`; plain code checks the page and presses under a new *intended* mark. **I submitted** moves the
Registration on as the Walkthrough's "what happens on submit" says, as a final press does (settled by the person on
#60): *waitlisted* or *registered*, or *awaiting verification*, where the search for its mail starts at the first form
the person submitted in the view, as the browser service saw it, or at the final press before a Takeover from the
notice below, and each mail's 1-minute window is measured from the latest of those before Gmail received it. With none
of them, its verification mail goes to the person, and the search starts at the Takeover. Mail that comes during a
Takeover waits for its end, even one plain code was reading as the person took over, and no mail run reads it until
Continue lets it go; nor does a Takeover begin once a verification mail is taken. A Takeover with neither by its 24-hour
close, 24 hours after the Approval, or after the final press when it was taken over from the notice below, and held
while the bot is off Discord (under Run), counts as submitted: the Registration is *handed off*, its session closed with its token, and its Handoff card says so. A
verification mail that comes later moves it on as one handed off for want of a mail does (settled by the person on
#60). A Take over that crosses another, or a Hand off, or that the browser service answers too late, gives back any
token no card shows.

Hand off makes the Registration *handed
off* and closes its session, and a **Handoff** card gives the person numbered steps, the values they approved to copy,
and the password through AutoFill, naming its vault item, with **Done**, which makes it *registered*. A Registration
that started *handed off* for a terms ban, or was handed off for want of a verification mail, gets the same card (the
latter settled by the person on #59). A card shrinks to one line once it is handled, or the Registration moves on.

A Registration with nothing final pressed 24 hours after the Approval that started it, a close held while the bot is
off Discord (under Run), closes as a Stop does, *abandoned*
("Closed after 24 hours; nothing was submitted") with **Start again**, in any state before the final press, *queued*
and held on Bitwarden included (settled by the person on #59). If the same form is still showing on the same URL 10
seconds after a final press that left the Registration *awaiting verification*, plain code posts a notice that it may
have been rejected, with **Take over** and **Hand off**: its URL, its forms' fields by type and name and their buttons by label read the
same as when it was pressed, whatever the fields hold, the buttons' state or the labels say. Nothing changes state on its own. A waitlist or a log-in outcome closes its session at the press, so no page is
read after it (settled by the person on #59).

The status message is edited in place, silently, through *queued*, *filling page n*, *checking page n*, *pressing
<button>*, *submitted* and *verified* to the outcome, and `registration.md` gets the submitted line, how the
verification mail was used, and the outcome, in bold.
**Stop** is on it until the final press, but for while a Takeover goes on. It writes a mark that the store write marking a press *intended* checks, ends
the fill run, closes the session and leaves the Registration *abandoned* ("stopped by you; nothing submitted") with
**Start again**. Start again prepares a fresh Walkthrough from a new read, and its Approval starts the same Registration
again in a new session, with the vault item it had, once any session the earlier Approval left open is closed;
`registration.md` keeps how the earlier Approval ended. **Correct**
on the status message, or on the card of an Approval held on Bitwarden, before the final press is Stop plus a new
version from the Correction's run, which needs its own Approval. After the final press it fixes only the record: no run
prepares anything, `registration.md` keeps what the person wrote, and the Correction is sorted as any other. A Stop or
a Correction that meets a press which turns out to be the final one comes too late, and the status message says so. A
Stop, Correct or Start again shown for an earlier Approval, such as a pop-up left open across Start again, is refused
(settled by the person on #56).

After a restart, a fill run that died is run again on the same page under the same Approval. A press left *intended*
and not *done* counts as pressed: it is never pressed again, the Registration waits for verification, and a
`#needs-you` notice says what was uncertain. So does a press the browser service answers as uncertain, or doesn't
answer. A session lost before the final press, as when the browser service restarts or ends an action at its 60-second limit,
opens again at page 1 while nothing
of this Approval has been pressed. After a press it leaves the Registration waiting on the person, stuck as
`session-lost`, since a new session would press that button again (settled by the person on #56). Each page gets at
most 3 fill runs, and each Approval at most 3 sessions, counted in the store. A run no provider served, and one the
Assistant stopped as it shut down or a crash cut off, doesn't count, as a Dossier's doesn't (#100). A Registration that
can't go on for now, such as while all 5 sessions are taken, its signup page won't open, no provider is left or
Bitwarden is unavailable, says so on its status message and is tried again every 5 minutes, with no run started (settled
by the person on #56), until its 24-hour close. A session an outcome left open, and a status message, tags, file or notice that
Discord or GitHub didn't take, are tried again 5 minutes on, and at the next start.

A Registration *awaiting verification* takes as its verification mail the first mail matched to its Product, received
from its final press's *intended* mark on, in which plain code finds a code or a link; a mail with neither, such as a
welcome, stays ordinary mail (#58). After each read of the Signup mailbox, outside the lane and one piece of work at a
time for each Registration, plain code reads that mail again from Gmail, with its codes and links held in memory alone,
and uses it only when all of these hold (ADR 0005):
Gmail's own DMARC check, in the topmost `Authentication-Results` that `mx.google.com` added, passed for the Product's
root domain or one of its subdomains; Gmail received it within 1 minute of that mark; plain code finds exactly one
code or link in it; and plain code acts within 2 minutes of Gmail receiving it. Spam doesn't matter (both settled by
the person on #58). A code goes into the page its session shows, read once it has held still: into the only form
whose only field is named for a code, by `autocomplete="one-time-code"` or its label or name, by reference, and that
form's one button is pressed under the page check. A page that still asks for the code once it holds still again
refused it, and the mail goes to the person; one plain code can't read leaves it unknown whether the Product took the
code, as a page a press led to does (#56). A link is opened by reference, and the browser service closes the session
after it. Each step is
under an *intended* mark, written right before it and taken back only on a refusal that comes before it begins, so a
step the bot stopped during, or whose answer never came, counts as done, and a `#needs-you` notice says what was
uncertain (ADR 0007). The Registration is then *registered*, its session closed, and the status message shows
*verified*. Any other mail, and a step the browser service refused before it began, such as a page that splits the
code across one box a digit, is put to the person: a card in `#needs-you` names the Product, when the mail came,
whether it is in Spam and why plain code didn't use it, and asks them to tap it in Gmail, or, if it has expired, to log
in to the Product with the password AutoFill gives them and have it send a new one. **Done** shrinks it to one line,
and the mail's arrival makes the Registration *registered* all the same. A Registration with no mail 24 hours after its
final press, judged only once a read of the mailbox shows none came, and held while the bot is off Discord (under Run),
is *handed off* ("submitted; no verification mail
yet"), its session closed, and never *abandoned*, since the account may exist. Its Handoff card says the form was
submitted and asks the person to log in with the password AutoFill gives them, and have the Product send its
verification mail again. A mail matched to it later moves it on
to *registered* the same way, and `registration.md` keeps the hand-off (settled by the person on #58).

Approve on a Walkthrough with a password field first saves a new password in the Password vault, the *Registrations*
collection of the person's Bitwarden organization (ADR 0004), with one item per Registration. The bot makes the
password, 24 characters with every character class, and no model ever makes or sees it. The item is named after the
Product, its website is the Product's root domain, or for a project on a shared host its address (#66), and its username is the Signup identity's plus-address. The password
reaches only `bw`, on its stdin, and the live store, `registration.md` and the log hold only the item's id. The bot runs
`bitwarden.command` once per operation, with `bw`'s data folder at `bitwarden/` in `dataDir` and the session key in
memory only, so nothing listens, and it has no way to change or delete an item.

While Bitwarden is unavailable, the Approval is held: it is kept, but the Registration doesn't start. That means `bw`
fails, takes longer than `bitwarden.timeoutSeconds` (60 to start) or isn't there, or the bot's account sees anything but
the *Registrations* collection. The card says it waits, and the bot tries again every 5 minutes and at each start. A create that may have
reached the Password vault, because the bot died during one or its answer never came, is read back before another is made, so a
Registration has one item. The card of a held Approval has **Stop**, which abandons the Registration before it starts
(settled by the person on #56).

A fill reads the password back with `bw list items`, holds it at the last door from that moment, and hands it only to
the browser service. While Bitwarden is unavailable, or answers the password as null, as it does to an account that
may not see passwords, the fill is held and no fill run starts. A form whose page says it refuses the password gets a
narrower one: letters and digits alone, 24 of them, then 16. One that refuses `+` gets the plain address, with the
password the page holds already. Each is a new vault item whose notes name the item it replaces, since the bot only
creates items, and the first item stays for the person to delete (ADR 0014). The page is then filled again under the
same Approval, and its next fill run names no button until it has filled that field again.

The bot refuses any model request, at the forwarder, any Discord message and any commit to the Personal database
holding the exact value of a Secret it holds: each token it reads, its Bitwarden session key, each Gmail access token,
and each password it has made since it started (ADR 0009). It
looks for the value as it stands, inside a JSON string, and as a URL carries it. A refused model request fails its run,
with a 403 Pi doesn't retry, and a refused Discord message counts as one Discord refused, so the work it belonged to
goes on as after any refusal. A refused file isn't committed, and the Personal database keeps that file as it was until
the next write of it holds no such value (settled by the person on #54). The first refusal of each Secret since the bot started posts one `#needs-you` notice,
naming it and how to replace it. The verification codes and links in mail don't join them (settled by the person on
#57): each is short-lived, and placeholders keep it from a model and from Discord.

The bot reads the Signup mailbox through the Gmail API (#57), as plain code outside the background lane. Before its first
read, it checks that the token holds exactly `gmail.readonly` and `gmail.compose` and reads `signupMailbox`. A token
that doesn't gets a `#needs-you` card saying which token to replace, and no mail is read until the bot starts with
another. The bot then reads the mailbox's history every `gmail.pollSeconds`, 5 to start, from the history id the live
store holds, and records each mail added in the ledger by its Gmail message id: Spam is read like the Inbox, and the
Trash, drafts and sent mail are left out. The history id advances only once the whole batch is in the ledger, so a
restart in the middle of one reads it again and skips what the ledger holds. When Gmail no longer serves the history
since that id, a 404, the bot searches for the mail Gmail received since an hour before its last read, Spam and Trash
searched too, and records it the same way. A store with no history id, new or lost, starts from the mailbox's history
id now, and older mail counts as seen (ADR 0007). A read then searches the same way for the mail since the earliest
final press of a Registration awaiting verification that has taken no mail, when that press came before the bot run's
first read: once, and again for one whose press is earlier still. So a mail which came before the bot could read the
mailbox is in the ledger too, without moving the history id (#58). A read Gmail refuses for its rate, or one that fails, is tried again
after 1 second, then twice as long each time up to 15 minutes, or as long as a `Retry-After` asks. A rate-limit reply to
plain code's read of a verification mail holds the reads the same way, and while Gmail asks the bot to wait, nothing
asks it anything (#58).

Each mail is matched to a Registration by the tag of the plus-address it went to, in `Delivered-To`, `To` or `Cc`, and
then by its sender's root domain, the Product's key. Sender addresses the person matched come with #64. Mail that
matches none is recorded as *unmatched*, and nothing more is done with it: no model, Discord message or file holds its
text. Mail whose DMARC passes, by the topmost `Authentication-Results` that `mx.google.com` added, for a domain in
`gmail.alertDomains` or one of its subdomains, is put to the person. That list holds Google alone (settled by the person
on #57). A card in `#needs-you` names only the sender and whether the mail is in Spam, with **Done**, and lapses to one
line after 14 days, an edit Discord doesn't take being tried again 5 minutes on. It goes out beside the read, so a
Discord that never answers can't stop the mailbox being read. Mail
from such a domain without that pass may be spoofed, and is *unmatched* whatever address it went to. Matched bulk mail,
with a `List-Unsubscribe` header, is capped at 3 a Product in any 7 days, counted by Gmail's receive time across Inbox
and Spam, and the 4th is recorded as *held · over the cap*, though history gives it after a later one. Mail to a
Registration awaiting verification is never capped or counted, and mail in a thread with a Reply draft joins it with
#62. Matched mail within the cap waits for the mail run that sorts it. Its text waits for that run under
`raw/gmail/` in `dataDir`, for 90 days like every raw input, with each verification code and each link that carries a
token replaced by a placeholder such as `[code 1]` or `[link 1]`, so no copy of a Secret is kept. A raw input the live
store doesn't index, as after the store was lost, goes by the time its file's name holds. The ledger holds no
mail text: the ids, Gmail's receive time, whether the mail is in Spam or bulk, its match and disposition, and the sender
of an alert.

Each such mail goes to a mail run (#61), one at a time in the background lane after Corrections: a run of the mail role,
whose model requests go only to the mail role's `mail@<provider>` names (ADR 0010). It sees the mail's sender,
`Reply-To`, subject and text with its Secrets as placeholders, from the copy under `raw/gmail/`, beside the Product and
where its Registration stands, and loads the mail and all-scope Rules. A copy kept before #61, with no `Reply-To`, or
one that expired, is read from Gmail again. The run records the mail's kind, *asks for a reply*, *needs the person* or
*for the record* (#32), a gist of a few words, what a mail that needs the person wants done, and for a waitlisted
Product whether the mail is an invite, which #65 acts on. Plain code then works out the reply address, `Reply-To` or
else `From`, and one whose local part, less a `+` tag, is `noreply`, `no-reply`, `no_reply`, `donotreply` or
`do-not-reply` gets no Reply draft and no **Draft reply**, whatever the model concluded:

- **Asks for a reply**, not bulk: queued for a Reply draft, which #62's run writes, with no message of its own.
- **Asks for a reply**, bulk, or from a no-reply address: a silent message in the Product post with the sender, the
  subject and the mail's own text, its quoted history stripped by plain code and cut to fit, with **Draft reply**,
  unless its reply address is a no-reply one, and **Correct**, pinging no one (the no-reply case settled by the person
  on #61).
- **Needs the person:** a card in `#needs-you` that mentions them and says what the mail wants done, with **Done**,
  **Correct** and **Draft reply**. Done shrinks it to a line, and it lapses after 14 days.
- **For the record:** no message of its own, for #64's digest.

**Draft reply** queues the mail for its Reply draft, in the same queue, which #62 drains and gives its pop-up (settled
by the person on #61). **Correct** on a mail's message runs the mail run again with what the person wrote. Found to
ask for a reply after all, the mail is queued for a draft. Sorted any other way, its card or message closes, and a
Reply draft still queued for it is withdrawn, since the person's latest word stands. A mail-role run then sorts the
Correction, and a Rule or an Interest scope change it proposes is refused while it names an email address, the
sender's domain or name, or shares a run of five words with the mail, so that it quotes no mail text (ADR 0010).

A mail its Registration may still take as its verification mail, received from the final press on while the
Registration waits for one, waits for plain code when it holds a code or a link, and once taken reaches no mail run
(#58). With no mail route left, no run starts: the mail is *not handled · waiting* and tried again every 30 minutes,
never on another role's route. A run that stops at its cap, or fails otherwise, leaves the mail *not handled ·
stopped*, with a notice in the Product post naming its sender and subject, carrying the only **Retry**, which runs it
again under the same limits.
Nothing tries it again by itself (#26; a run that fails otherwise settled by the person on #61). Each message is marked
before it is sent and tried again 5 minutes on when Discord doesn't take it; the live store keeps each mail's states,
dates and message ids, and the Personal database nothing of it. A sort's gist and what a mail wants done are mail text,
and are forgotten after 90 days with the raw inputs.

```sh
sudo ops/install   # on the VM, from the main checkout: ops/README.md
```

On the VM, `ops/install` runs the bot as `assistant.service`: as the `assistant` user, from its own checkout of lab1
at `/opt/assistant/lab1`, with its tokens from `/etc/assistant/credentials`. `config/assistant.json` is set for it
there. Its `pi.command` is `ops/run-pi.ts`, the bot's side of the Docker helper, since the `assistant` user has no
`docker` group (ADR 0009). The only value a run passes into the container is the run's own token, which lets Pi reach
the forwarder for that run alone and is never a key. `browser.socketPath` is the socket the compose project's browser
service shares, and `gateway.baseUrl` reaches new-api on loopback, where new-api's compose project publishes it. The
Discord ids and the providers' models were set at go-live (#85); a change to them reaches the VM as a commit, then
`ops/install --deploy`. Elsewhere, `$ASSISTANT_CONFIG` names a config whose `pi.command` starts Pi
another way, such as `docker exec -i` into the `assistant-pi` container with the four `ASSISTANT_` variables.

The run caps in `config/assistant.json` are starting values. The wall clocks were decided in #26, except those of the
Dossier run and a Correction's sorting run; they and the turn and token caps are first guesses, to tune from the
`run.finished` lines.

Each provider in `roles` names the model its `role@provider` channel on new-api serves, and `prices` holds each such
model's list price in dollars per 1M uncached input, cached input and output tokens. The bot won't start while a
provider's model has no price. ADR 0011 puts the prices in `ops/pins`; until it exists, they live here. Every model
request is counted at its provider's price, in notional dollars. `budgets.miner` is what a Miner date's runs may
spend, Retries included, starting at $6. A run starts only while its date's spend is under the Miner budget, and
finishes even when it goes over. Once the Miner budget is spent, the date's remaining runs wait and its 06:00 PT late
line names the Miner budget; raising `budgets.miner` and restarting the bot lets them go on. At go-live (#85) each
role's provider serves OpenRouter's free `nvidia/nemotron-3-ultra-550b-a55b:free`, priced at $0, so no budget holds a
run, and what limits a runaway is OpenRouter's daily cap on free requests (settled by the person on #85). `prices`
also keeps GPT-6.1 Sol's, the price the budgets were sized at (#39). `budgets.registration`, $20 to start, is what the registration role's runs may spend in a Pacific day,
Dossier and Walkthrough runs among them, and `budgets.mail`, $5 to start, what the mail role's runs may; their spend is
counted, but nothing holds a run to either until #69.

`roles` lists each role's providers in priority order, which #72 moves to `ops/pins`. `providers` gives each one its
`label` on Discord and says whether its route is in new-api's `mail` group. The bot won't start while a role lists a
provider with no label, or while a mail-cleared role, the mail role, lists one outside that group (ADR 0010). At go-live
(#85) each role has one provider, so until a second is set up, losing it is an outage.

The forwarder sends each model request to the first of the role's providers that can serve it, and moves the request
on from one that can't, so the run never hears of it (#46, ADR 0011, ADR 0013). A provider that dropped out and is due to be tried
again goes first, ahead of the order, or one further down would never hear again once one above it serves (settled by
the person on #46). What new-api answers decides what follows:

| new-api's answer | What the forwarder does |
|---|---|
| 429 | The provider is at its limit, for every role that lists it, until the reset time the error gives, or otherwise for `gateway.retryMinutes` |
| 402 | The provider is out of balance, for every role that lists it, for `gateway.retryMinutes` |
| 401 | It reads `GET /api/usage/token/` with that key. No quota left is *gateway quota spent*, for that role. Quota left means the provider refused its own key, so that `role@provider` name is failing. A key new-api refuses there too is dead: all of that role's providers are out, the `#status` line names `ops/token` (settled by the person on #46), and the key gets a dead token's notice, below. So does a provider's own key. An answer it can't read goes back to the run |
| 403 `pre_consume_token_quota_failed` | *Gateway quota spent*, for that role: all its providers share its key (settled by the person on #46) |
| 403 `insufficient_user_quota` | *Gateway quota spent*, for every role, since one new-api user holds every key (settled by the person on #46) |
| 400, 404, 413 or 422 | The request's own fault: it goes back to the run, and no provider drops out |
| Anything else, or no answer | That `role@provider` name is failing for `gateway.retryMinutes`, and the role's other names and other roles carry on: on 2026-11-06 one name had no channel while the one beside it worked (settled by the person on #46) |

A reply that fails part way, with an error in its stream or no `finish_reason` at its end, counts the same. The
forwarder reads the rest of it for up to 5 seconds, for the usage that says what it spent, then cuts it off, and Pi's
retry of that goes to the next provider. One 5xx is enough to drop out, with the fallback of three in a row if a one-off
5xx ever costs a run. Only OpenRouter's reset time reaches the bot: new-api keeps a 429's `error.metadata`, and drops
CPA's `Retry-After` and `reset_seconds` (the trial on #46), so ChatGPT Plus is tried again every 30 minutes. Once its
time is up, a provider is tried again by the next request. If it serves, it's back; if not, it stays out a while longer,
with a new line only if why it is out has changed. Drop-outs live in the live store, so a restart keeps skipping a
provider.

A provider dropping out gets one silent line in `#status`, naming it, why, until when and which provider took over, and
another when it's back. A role with no provider left is an outage. Its runs don't start: the Miner tries again every 30
minutes and its 06:00 PT late line names why, a Correction or a Walkthrough preparation waits for the next 30-minute
try, and a Dossier waits as above. A card goes to `#needs-you` only when an empty balance or a spent gateway quota leaves
a role with no provider, and it shrinks to a line once that is back. A day's summary names its providers, with how many
Launches each judged, when more than one judged it.

The bot logs one JSON line per event to stdout. A `run.finished` line carries the run's role, the providers and models
that served it, exact tokens and notional dollars, and for a capped run the cap it hit. A `miner.run-held` line names a run that waits on
the Miner budget, with the date's spend, and a `miner.posted` line carries what the date spent in all. A
`miner.judged` line names the model request whose reply held the judgment, with that request's exact tokens; one reply
usually judges every Launch in its run. A `dossier.written` line names a Dossier's Product by its key, as `rootDomain`, with
the run, provider and model that wrote it. A `dossier.unwritten` line names a Launch whose try wrote no Dossier, with
why and how many of its tries count, a `dossier.stopped` line one that reached the limit, and a `dossier.waiting` line
one that waits for a provider, with why. A `dossier.re-launch` line names a Launch filed as a re-Launch of a Product,
a `dossier.rewritten` line the new version a re-Launch or a put-back wrote, with the run, and a `dossier.corrected` line
what a Dossier's Correction made. A `dossier.page-as-read` line names a page given as its earlier read, a
`dossier.kept` line a Dossier another Launch kept from withdrawal, and a `walkthrough.rechecked` line whether a
Walkthrough that waited on a Dossier's Correction changed. A `provider.dropped-out` line names what dropped out, why and until when, and a
`provider.back` line what came back. A `forwarder.no-provider` line names a request no provider was left to serve, and a
`forwarder.key-unread` line a 401 whose `GET /api/usage/token/` said nothing it could read. A `run.rules-loaded`
line names the commit a run's Rules were read at, the Rules by name, and about how many tokens they take. A
`walkthrough.prepared` line names a Walkthrough's version and the run that prepared it, a `walkthrough.none` line why
a Product gets none, and a `walkthrough.approved` line the Discord interaction an Approval came in. A `mail.sorted`
line names a mail a mail run sorted, with its kind, whether it is an invite, whether its reply address is a no-reply
one, the Rules applied and the run, a `mail.reply-draft-queued` line one queued for a Reply draft, with why, and a
`mail.reply-draft-withdrawn` line one a Correction withdrew from that queue. A
`mail.waiting` line names a mail waiting for a mail route, and a `mail.stopped` line one whose run stopped, with why.
`mail.message-sent`, `mail.card-done`, `mail.card-lapsed`, `mail.retry` and `mail.correction-submitted` lines follow a
mail's messages and taps, and `mail.correction-unapplied` and `mail.correction-sorted` lines its Corrections. A
`mail.show-failed` line names a mail whose message Discord didn't take, and a `mail.text-unread` line one whose text
couldn't be read again from Gmail. A `mail.text-forgotten` line counts the sorts whose mail text the daily expiry
forgot. A
`vault-item.created` line names a Registration's vault item by its id, a `vault-item.found` line one read back after a
create whose answer never came, a `vault-item.replaced` line the item that replaces one a form refused, and a
`password-vault.unavailable` line why an Approval or a fill is held. A `registration.session-opened` line names a
Registration's session, `registration.session-lost` and `registration.session-unclosed` lines one gone or not closed, a
`registration.fill-run` line each fill run with its page, how it finished and the Rules it applied, a
`registration.next-page` line whether the page a Continue or Next led to showed a form, none, or nothing plain code
could read, a
`registration.action` line each fixed action by name, never a value, a `registration.checked` line the page check's
result, and `registration.press-intended`, `registration.pressed` and `registration.press-refused` lines each press. A
`registration.submitted` line names the final press and the state it led to, a `registration.uncertain-press` line a
press that counts as pressed without being known, a `registration.waiting` line what a Registration waits on, and
`registration.stopped` and `registration.abandoned` lines a Stop and its end. A `secret.refused` line names the
door a Secret was stopped at, and the Secret by its name. A `personal-database.lock-removed` line names a git lock
file a sync found left in the checkout and removed. A `mail.history-started` line names the history id a store with none
starts from, and a `mail.recorded` line each mail the ledger records, with its match, its disposition and whether it is
bulk or in Spam. A `mail.history-expired` line names the search a 404 started, with how many mails it found, and
`mail.gone` and `mail.unreadable` lines a mail deleted before it was read and one Gmail sent malformed, which is left out
while the rest of its batch is read. A `gmail.read-failed` line says why a read failed and when the next comes, and a `gmail.token-refused` line why
the token was refused. `mail.alert-done` and `mail.alert-lapsed` lines name an alert's card that Done or its lapse
ended. A `mail.looked-back` line names the search a bot run's first read made for the mail of Registrations waiting for
it, with how many mails it found. A `registration.verification-mail` line names the mail a Registration took as its
verification mail, with its delay from the final press to Gmail's receipt in `delaySeconds`, whether it is in Spam, how
plain code uses it and, for one put to the person, why, and a `registration.mail-not-verification` line a mail it
passed over, deleted, malformed or holding no code or link. `registration.verify-intended`, `registration.verify-done`
and `registration.verify-refused` lines each step of plain code's, a `registration.verification-put-to-person` line a
mail plain code meant to use and put to the person after all, with why, a `registration.verified` line the
Registration it made *registered*, a `registration.handed-off` line one with no mail 24 hours after its final press,
and a `registration.verification-card-done` line a card that Done ended. A `registration.wall-met` line names each wall
a Registration met, with its page and the walls the read predicted. `registration.card-posted`,
`registration.card-unposted` and `registration.card-unshrunk` lines follow its cards in `#needs-you`, and a
`registration.submit-tap-unshown` line names a Submit tap that got Hand off and Stop alone, with why. A
`registration.submit-tapped` line names a Submit, a `registration.page-changed` line a page that changed since its
screenshot, a `registration.handed-off` line also a Hand off by the person, with what from, and a
`registration.hand-off-done` line a Done. A `registration.amended` line names an amended Walkthrough prepared, with
its page, version and run, a `registration.amended-unprepared` line one that couldn't be, with why, a
`registration.amended-approved` line its Approval, a `registration.amended-edited` line the person's Edit, and a
`registration.amended-copy-unposted` line a copy Discord didn't take, and a `registration.filled-again` line a page filled
again because the fill run left empty only what the Walkthrough approves. A `registration.stopped` line with `by` `closed` names a 24-hour close. A
`registration.still-showing` line says whether the form still showed 10 seconds after a final press, and a
`registration.still-unread` line why that page couldn't be read. A `registration.taken-over` line names a Takeover
begun, with the state it was taken over from, a `registration.takeover-unminted` line a Take over the browser service
didn't answer, a `registration.takeover-ending` line the end the person tapped, a `registration.takeover-unended` line
an end the browser service didn't take yet, and a `registration.takeover-ended` line an end carried out, with the
submit the service saw. A `registration.verification-mail-left` line names a verification mail plain code read while
the person took the session over, which waits for the Takeover's end. No line holds a Takeover's token.

Every 5 minutes the bot pings its check on healthchecks.io, at the URL in `healthchecks-ping-bot`, but only while it
is logged in to Discord and its store takes a write: it writes the time to the store first. A ping withheld gets a
`health.ping-withheld` line saying why, and one healthchecks.io doesn't take a `health.ping-failed` line; neither is
tried again before the next 5 minutes. The check has a 5-minute period and 10 minutes' grace, so 15 minutes without a
ping sends the person an email that says only that the Assistant can't reach them on Discord (#26). Once a catch-up
leaves the latest date's list out and no date in its window waiting, the bot pings the Miner's check too, at the URL in
`healthchecks-ping-miner` (#70). The nightly backup pings its own check (`ops/README.md`), and the weekly check's ping
comes with #52. Each check's period and grace are set on healthchecks.io: a day and 6 hours for the Miner's and the
backup's. A ping URL healthchecks.io answers 404 is a dead token, below.

The bot checks its parts at start and every 5 minutes (#26, #70): the browser service, by its health check; new-api,
by any answer to `GET /models`; GitHub, by whether the Personal database's latest sync reached it; Gmail, by whether
the Signup mailbox's latest read went through; and healthchecks.io, by whether the latest ping did. A part still down
10 minutes after its first failed check gets one silent `#status` line saying what it paused, such as
`Dossiers, Walkthroughs and Registrations paused: browser service down since 10:05 PT (socket hang up)`, and one when
it is back; a shorter outage gets neither. GitHub, Gmail and healthchecks.io report how their own latest try went, so after a
restart each keeps its record until its first try. `part.down` and `part.back` lines log each, and a `part.unsaved` line
one the store couldn't take, for the next check to record.

A token a service refuses is dead (#25, #70). The bot finds it at its first failed use: Product Hunt's 401;
Google's `invalid_grant` for the refresh token, or `invalid_client` for the client; Bitwarden refusing the API key or
the master password, but not Bitwarden out of reach; new-api refusing a role's key; a provider refusing its own key, a
401 while the role's key has quota left; GitHub's `Permission denied (publickey)` for the deploy key; and healthchecks.io's
404 for a ping URL. It also reads the report of `ops/token`'s checks, at `health.tokenReport`, at start and every 5
minutes: a token a check found dead after the bot last saw it work is dead, one a later check found working works, and
one the check couldn't ask changes nothing (`ops/README.md`). Each dead token gets one card in `#needs-you`, naming it,
what it paused and the `ops/token` command that replaces it, or for a provider's own key the new-api channel to change;
one Discord refuses goes again at the next 5 minutes. Each morning at `health.morningAt`, or at a start after it, a card
dead since an earlier day gets a one-line reply mentioning the person, the day before's deleted, and its footer says
since when (settled by the person on #70). Once the token works again, at
its next good use or at a check after `ops/token` placed it, the card shrinks to one line, its reply is deleted, and
what it paused goes on. A Signup mailbox read is a good use of the Gmail tokens only on an access token Google gave
after they were found dead, since an earlier one outlasts them by up to an hour. A dead Discord token never gets here: the bot can't post, and its ping stops, so it reaches the
person as the healthchecks.io email.

Only what needs the token pauses (#25):

| Dead token | What pauses |
|---|---|
| `gmail-refresh-token` or `gmail-client-secret` | Every Registration's submit: one queued takes no session, and one under way stops before its final press, its status `Waiting: the Gmail token is dead, so no form is submitted until it works`; a press under way is still settled. The Signup mailbox's reads fail until it works. A 24-hour close or a hand-off due meanwhile, or within 2 hours after, waits until those 2 hours end |
| `bitwarden-api-key` or `bitwarden-master-password` | Approvals of Walkthroughs with a password field, and fills by reference: the bot offers Bitwarden no token it refused, so a wrong master password isn't tried again until `ops/token` replaces it |
| `producthunt-token` | The Miner skips each date, asking Product Hunt nothing, and the 06:00 PT late line names the token; once it works, a catch-up judges the dates still in the window |
| `newapi-key-<role>` | That role's runs, as its drop-out above already has them wait |
| A provider's own key | Nothing: each role on it fails over to its next provider, if it has one |
| `personal-database-deploy-key` | Nothing: commits stay in the checkout, and go to GitHub once it works |
| A `healthchecks-ping-…` URL | Nothing, but its check can't tell the person when what it watches stops |

`token.dead`, `token.works` and `token.reminded` lines log each, and a `token.report-unread` line a report the bot
couldn't read.

At start and each morning, the bot reads `tailscale status --json` (`health.tailscale`), and each machine on the
tailnet whose key expires within 14 days gets one card in `#needs-you`, naming it as the admin console does, by its
MagicDNS name, once for that expiry, saying what it cuts off
and how to keep it (#26). A `tailscale.warned` line logs each card, and a `tailscale.unread` line a status it couldn't
read.

While the bot is off Discord the person can't answer it, so the closes that end a wait on them hold: a Registration's
24-hour close, a Takeover's close, and a verification's hand-off (#25, #70). The bot keeps when it was last on
Discord, every 5 minutes and at a stop, and a login after more than 15 minutes off is a return (settled by the person
on #70), after an outage of Discord's gateway or a bot that was down alike. A close due while the bot was off, or within 2 hours of
the return, waits until those 2 hours end. The return gets one card in `#needs-you` listing what waits on the person,
soonest first, with when each lapses, closes or is handed off, as many as Discord's 4,000 characters take and a line
counting the rest; or one silent `#status` line when nothing does. Either goes again at the next 5 minutes if Discord
refuses it. A `discord.returned`
line logs each return, and a `discord.on-unsaved` line a time on Discord the store couldn't take. A dead Gmail token
holds a Registration's 24-hour close and a verification's hand-off the same way, until 2 hours after it works again, since
the Registration couldn't be submitted, nor its mail read, meanwhile; the Takeover's close waits only on Discord (settled
by the person on #70).
