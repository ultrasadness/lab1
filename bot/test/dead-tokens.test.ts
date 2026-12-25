// Dead tokens (#25, #70): a token a service refuses gets one notice in #needs-you, naming it, what waits on it and the
// `ops/token` command, edited in place with a reply each morning that mentions the person. Only what needs the token
// waits, and it goes on once the token works again, as after `ops/token` replaced it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './harness/miner-day.ts';
import { approve, walkthroughPut, WITH_PASSWORD } from './harness/walkthrough-day.ts';
import { standing, statusOf } from './harness/registration-views.ts';
import { fixtureDay } from './harness/fake-product-hunt.ts';
import { GMAIL_POLL_SECONDS, MINER_DAYS_FORUM, NEEDS_YOU, PERSON, STATUS, startWorld, TOKENS, type World } from './harness/world.ts';

/** The notice of a dead token in #needs-you, by its heading. */
const notice = (world: World, heading: string) => world.discord.cards(NEEDS_YOU).find((c) => c.headings[0]?.includes(heading));

/** Waits until the bot has logged in to Discord's gateway more than `since` times, as pings wait for. */
const loggedIn = (world: World, since = 0) =>
  until(() => world.logs.filter((e) => e.event === 'discord.connected' || e.event === 'discord.resumed').length > since);

/** The replies under a card in #needs-you. */
const repliesTo = (world: World, cardId: string) => world.discord.cards(NEEDS_YOU).filter((c) => c.replyTo === cardId);

test('a Gmail refresh token Google refuses gets one notice naming it, what waits and its ops/token command, and no form is submitted until ops/token replaces it', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD);
  // The person removed the app's access from the Signup mailbox's Google account.
  world.gmail.revokeRefreshToken();
  await world.stepThrough('2026-10-12T08:05:00Z', 1);

  const card = notice(world, '`gmail-refresh-token` is dead')!;
  assert.ok(card, 'the notice is in #needs-you');
  assert.deepEqual(card.mentions, [PERSON]);
  assert.match(card.text, /^Google refused it \(invalid_grant\), at 01:0\d PT\.$/m);
  assert.match(card.text, /^Paused: reading the Signup mailbox, every Registration's submit, and its 24-hour close or hand-off\.$/m);
  assert.match(card.text, /^Replace it on the VM: `sudo ops\/token gmail-refresh-token`\.$/m);
  assert.equal(world.logs.filter((e) => e.event === 'token.dead').length, 1, 'once, however many reads it fails');

  // An Approval meanwhile fills nothing and presses nothing.
  await approve(world);
  await world.stepThrough('2026-10-12T08:20:00Z', 5);
  assert.equal(world.browser.presses.length, 0);
  assert.match(statusOf(world).text, /Waiting: the Gmail token is dead, so no form is submitted until it works/);

  // The person replaces it from the iPhone: ops/token checks it, writes it and restarts the bot.
  await world.replaceToken('gmail-refresh-token', world.gmail.consent());
  await until(() => world.browser.presses.length === 1);
  await world.assistant.whenIdle();
  const shrunk = world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!;
  assert.match(shrunk.text, /^`gmail-refresh-token` works again, at 01:20 PT: what it paused goes on\.$/);
  assert.equal(world.browser.presses[0]!.button, 'Create account');
});

test('a 24-hour close due while the Gmail token is dead waits until 2 hours after ops/token replaces it (settled on #70)', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD);
  // Every session is taken, so the Registration stays queued whatever the token does.
  world.browser.occupy(5);
  world.gmail.revokeRefreshToken();
  await world.stepThrough('2026-10-12T08:05:00Z', 1);
  await approve(world); // 01:05 PDT, so it closes at 01:05 PDT Oct 13
  await world.assistant.whenIdle();

  await world.advanceTo('2026-10-13T08:30:00Z');
  await world.advanceTo('2026-10-13T09:00:00Z');
  assert.doesNotMatch(standing(world), /abandoned/, 'no close while the token is dead');

  await world.replaceToken('gmail-refresh-token', world.gmail.consent()); // works again at 02:00 PDT
  await world.advanceTo('2026-10-13T10:55:00Z');
  assert.doesNotMatch(standing(world), /abandoned/, 'nor in the 2 hours after it works');
  await world.advanceTo('2026-10-13T11:00:00Z');
  await world.assistant.whenIdle();
  assert.equal(standing(world), '**abandoned** · Closed after 24 hours; nothing was submitted');
});

test('a Registration under way when the Gmail token dies stops before its final press, and presses once ops/token replaces the token', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD);
  // The page is filled, and plain code waits on its check, the step before the final press.
  const release = world.browser.pause('/plain-code/fingerprint');
  await approve(world);
  await until(() => world.browser.requestsTo('/plain-code/fingerprint') === 1);
  world.gmail.revokeRefreshToken();
  // The lane waits on the check, so the clock moves without waiting for the bot to be idle: the next read gets a 401,
  // and the refresh a second later Google's invalid_grant.
  const later = (seconds: number) => world.clock.advanceTo(new Date(world.clock.now().getTime() + seconds * 1000).toISOString());
  later(GMAIL_POLL_SECONDS);
  await until(() => world.logs.some((e) => e.event === 'gmail.read-failed'));
  later(1);
  await until(() => world.logs.some((e) => e.event === 'token.dead'));

  release();
  await world.stepThrough('2026-10-12T08:20:00Z', 5);
  assert.equal(world.browser.presses.length, 0, 'the final press waits');
  assert.match(statusOf(world).text, /Waiting: the Gmail token is dead, so no form is submitted until it works/);

  await world.replaceToken('gmail-refresh-token', world.gmail.consent());
  await until(() => world.browser.presses.length === 1);
  assert.equal(world.browser.presses[0]!.button, 'Create account');
});

test('a Gmail client Google refuses gets its notice, and the Signup mailbox is read again once ops/token replaces it', async (t) => {
  const good = JSON.stringify({ client_id: TOKENS.gmailClientId, client_secret: TOKENS.gmailClientSecret });
  // The person reset the client's secret in Google Cloud and hasn't placed the new one yet.
  const world = await startWorld({ now: '2026-10-12T17:00:00Z', gmail: { clientFile: JSON.stringify({ client_id: TOKENS.gmailClientId, client_secret: 'GOCSPX-reset' }) } });
  t.after(() => world.stop());
  await world.stepThrough('2026-10-12T17:05:00Z', 1);
  const card = notice(world, '`gmail-client-secret` is dead')!;
  assert.match(card.text, /^Google refused it \(invalid_client\), at 10:0\d PT\.$/m);
  assert.match(card.text, /^Replace it on the VM: `sudo ops\/token gmail-client-secret`\.$/m);

  await world.replaceToken('gmail-client-secret', good);
  await world.stepThrough('2026-10-12T17:15:00Z', 1);
  assert.match(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /^`gmail-client-secret` works again/);
});

test('a Gmail token the daily check finds dead stays dead through reads on an access token Google gave before', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' }); // 10:00 PDT
  t.after(() => world.stop());
  await world.stepThrough('2026-10-12T17:05:00Z', 1);
  // The person reset the client's secret in Google Cloud; the bot's access token still has most of its hour.
  world.checkTokens([{ name: 'gmail-client-secret', state: 'dead', why: 'Google refused it (invalid_client)' }]);
  await world.stepThrough('2026-10-12T17:30:00Z', 5);

  const card = notice(world, '`gmail-client-secret` is dead')!;
  assert.ok(card, 'the notice is in #needs-you');
  const reads = world.gmail.requests.length;
  await world.stepThrough('2026-10-12T17:35:00Z', 5);
  assert.ok(world.gmail.requests.length > reads, 'reads go on meanwhile');
  assert.equal(world.gmail.refreshes.length, 1, 'on the access token from 10:00');
  assert.doesNotMatch(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /works again/);
});

test('a dead token’s notice gets a reply each morning that mentions the person, the day before’s deleted, and shrinks to one line once it works again', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' }); // 10:00 PDT
  t.after(() => world.stop());
  await world.discord.connected();
  world.gmail.revokeRefreshToken();
  await world.stepThrough('2026-10-12T17:05:00Z', 1);
  const card = notice(world, '`gmail-refresh-token` is dead')!;

  // No reminder the same morning it died, as its notice has just gone out.
  await world.advanceTo('2026-10-13T15:00:00Z'); // 08:00 PDT Oct 13
  const [first] = repliesTo(world, card.id);
  assert.ok(first, 'a reply goes under the notice the next morning');
  assert.deepEqual(first.mentions, [PERSON]);
  assert.equal(first.text, `<@${PERSON}> Still dead: \`gmail-refresh-token\`. Paused: reading the Signup mailbox, every Registration's submit, and its 24-hour close or hand-off.`);
  const edited = world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!;
  assert.match(edited.text, /^-# Dead since 10:0\d PT Mon Oct 12 · reminded 2026-10-13$/m);

  await world.advanceTo('2026-10-14T15:00:00Z'); // 08:00 PDT Oct 14
  const replies = repliesTo(world, card.id);
  assert.equal(replies.length, 1, 'one reminder at a time');
  assert.notEqual(replies[0]!.id, first.id);
  assert.ok(world.discord.deleted.includes(first.id), 'the day before’s reply is deleted');

  await world.replaceToken('gmail-refresh-token', world.gmail.consent());
  assert.deepEqual(repliesTo(world, card.id), [], 'the reminder goes with it');
  assert.match(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /^`gmail-refresh-token` works again, at 08:00 PT: what it paused goes on\.$/);
});

test('a notice Discord refuses goes again at the next 5 minutes, once', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' }); // 10:00 PDT
  t.after(() => world.stop());
  await world.discord.connected();
  world.discord.refuseNextMessage(NEEDS_YOU);
  world.gmail.revokeRefreshToken();
  await world.stepThrough('2026-10-12T17:02:00Z', 1);
  assert.equal(notice(world, '`gmail-refresh-token` is dead'), undefined, 'Discord refused it');

  await world.stepThrough('2026-10-12T17:15:00Z', 5);
  assert.equal(world.discord.cards(NEEDS_YOU).filter((c) => c.headings[0]?.includes('`gmail-refresh-token` is dead')).length, 1);
});

test('a notice the person deleted still gets its morning reminder, one at a time', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' }); // 10:00 PDT
  t.after(() => world.stop());
  await world.discord.connected();
  world.gmail.revokeRefreshToken();
  await world.stepThrough('2026-10-12T17:05:00Z', 1);
  world.discord.personDeletes(NEEDS_YOU, notice(world, '`gmail-refresh-token` is dead')!.id);

  for (const morning of ['2026-10-13T15:00:00Z', '2026-10-14T15:00:00Z', '2026-10-15T15:00:00Z']) await world.advanceTo(morning);
  const reminders = world.discord.cards(NEEDS_YOU).filter((c) => c.text.includes('Still dead: `gmail-refresh-token`'));
  assert.equal(reminders.length, 1, 'the day before’s goes as the next is sent');
  assert.deepEqual(reminders[0]!.mentions, [PERSON]);
});

test('while Product Hunt refuses its token the Miner skips each day, asking nothing more, and the catch-up judges those days once ops/token replaces it', async (t) => {
  const world = await startWorld({ now: '2026-10-12T07:30:00Z' }); // 00:30 PDT
  t.after(() => world.stop());
  for (const date of ['2026-10-12', '2026-10-13']) world.productHunt.addFeatured(fixtureDay(date), `${date}T07:01:00Z`);
  world.model.onlyDossiers(['1277000', '1278232']);
  // The person regenerated the token on Product Hunt's API dashboard and hasn't placed the new one yet.
  const replacement = world.productHunt.newToken();

  await world.advanceTo('2026-10-12T08:00:00Z'); // 01:00 PDT
  const card = notice(world, '`producthunt-token` is dead')!;
  assert.match(card.text, /^Product Hunt refused it \(401\), at 01:00 PT\.$/m);
  assert.match(card.text, /^Paused: the Miner, which skips each day until it works; the catch-up then judges the dates still in its window\.$/m);
  assert.match(card.text, /^Replace it on the VM: `sudo ops\/token producthunt-token`\.$/m);

  // Nothing asks it again every 30 minutes, and 06:00 PT says the list is late and why.
  await world.stepThrough('2026-10-12T13:00:00Z', 30); // 06:00 PDT
  assert.equal(world.productHunt.refusals, 1);
  const late = world.discord.textMessages(STATUS).filter((m) => m.content.startsWith('Miner: Mon Oct 12'));
  assert.deepEqual(late.map((m) => m.content), [
    "Miner: Mon Oct 12's list is late: Product Hunt's token is dead, so the Miner skips it until `sudo ops/token producthunt-token` replaces it, and the catch-up then judges it. The date leaves the 3-day catch-up at 01:00 PT Thu Oct 15.",
  ]);

  // The next day's start skips its date too.
  await world.advanceTo('2026-10-13T08:00:00Z');
  assert.equal(world.productHunt.refusals, 1);
  assert.deepEqual(world.discord.forumPosts(MINER_DAYS_FORUM), []);

  await world.replaceToken('producthunt-token', replacement);
  assert.deepEqual(
    world.discord.forumPosts(MINER_DAYS_FORUM).map((p) => p.title),
    ['Mon Oct 12 · 1 Dossier · line 7', 'Tue Oct 13 · 1 Dossier · line 7'],
  );
  assert.match(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /^`producthunt-token` works again/);
});

test('Bitwarden refusing the master password holds an Approval with a password field, with one notice, until ops/token replaces it; Bitwarden out of reach is no dead token', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD);
  // Out of reach first: the Approval waits, and no token is called dead.
  world.bitwarden.down = true;
  await approve(world);
  await world.stepThrough('2026-10-12T08:10:00Z', 5);
  assert.match(world.discord.cards(NEEDS_YOU)[0]!.text, /Waiting for Bitwarden/);
  assert.equal(world.logs.filter((e) => e.event === 'token.dead').length, 0);

  // The person changed the bot's account's master password on bitwarden.com.
  world.bitwarden.masterPassword = 'a new master password';
  world.bitwarden.down = false;
  await world.stepThrough('2026-10-12T08:30:00Z', 5);
  const card = notice(world, '`bitwarden-master-password` is dead')!;
  assert.match(card.text, /^Bitwarden refused it \(Invalid master password\), at 01:1\d PT\.$/m);
  assert.match(card.text, /^Paused: Approvals of Walkthroughs with a password field, and fills by reference\.$/m);
  assert.equal(world.bitwarden.items.length, 0);
  const unlocks = world.bitwarden.calls.filter((c) => c.args[0] === 'unlock').length;
  await world.stepThrough('2026-10-12T08:50:00Z', 5);
  assert.equal(world.bitwarden.calls.filter((c) => c.args[0] === 'unlock').length, unlocks, 'the bot asks Bitwarden nothing with it while it is dead');

  await world.replaceToken('bitwarden-master-password', 'a new master password');
  await until(() => world.browser.presses.length === 1);
  assert.equal(world.bitwarden.items.length, 1);
  assert.match(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /^`bitwarden-master-password` works again/);
});

test('a deploy key GitHub refuses gets one notice, the day still posts and its commit waits in the checkout, and it reaches GitHub once ops/token replaces the key', async (t) => {
  const world = await startWorld({ now: '2026-10-12T07:30:00Z' });
  t.after(() => world.stop());
  world.productHunt.addFeatured(fixtureDay('2026-10-12'), '2026-10-12T07:01:00Z');
  // The person replaced the deploy key on GitHub, and not yet on the VM.
  const key = world.git.newDeployKey();

  await world.advanceTo('2026-10-12T08:00:00Z');
  assert.equal(world.discord.forumPosts(MINER_DAYS_FORUM)[0]?.title, 'Mon Oct 12 · 4 Dossiers · line 7');
  assert.equal(world.git.file('days/2026-10-12.md'), undefined);
  const card = notice(world, '`personal-database-deploy-key` is dead')!;
  assert.match(card.text, /^GitHub refused it \(Permission denied \(publickey\)\), at 01:0\d PT\.$/m);
  assert.match(card.text, /^Paused: nothing: commits stay in the checkout, and go to GitHub once it works\.$/m);
  assert.equal(world.logs.filter((e) => e.event === 'token.dead').length, 1, 'the push and the fetch after it make one notice');

  await world.replaceToken('personal-database-deploy-key', key);
  await until(() => world.git.file('days/2026-10-12.md') !== undefined);
  assert.match(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /^`personal-database-deploy-key` works again/);
});

test('a Bitwarden API key Bitwarden refuses holds the Approval with a password field, which goes on once ops/token replaces it', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD, { start: { bitwardenApiKey: JSON.stringify({ client_id: 'user.revoked', client_secret: 'revoked' }) } });
  await approve(world);
  await world.assistant.whenIdle();
  const card = notice(world, '`bitwarden-api-key` is dead')!;
  assert.ok(card, 'the notice is in #needs-you');
  assert.match(card.text, /^Paused: Approvals of Walkthroughs with a password field, and fills by reference\.$/m);
  assert.deepEqual(world.bitwarden.items, []);

  // The person makes a new key on bitwarden.com a minute on, and places it.
  await world.advanceTo('2026-10-12T08:01:00Z');
  await world.replaceToken('bitwarden-api-key', JSON.stringify({ client_id: TOKENS.bitwardenClientId, client_secret: TOKENS.bitwardenClientSecret }));
  await until(() => world.bitwarden.items.length === 1);
  await world.assistant.whenIdle();
  assert.match(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /^`bitwarden-api-key` works again/);
});

test('the Miner’s ping URL healthchecks.io answers 404 gets its notice, until ops/token places the new check’s URL', async (t) => {
  const world = await startWorld({ now: '2026-10-12T07:30:00Z' }); // 00:30 PDT
  t.after(() => world.stop());
  for (const date of ['2026-10-12', '2026-10-13']) world.productHunt.addFeatured(fixtureDay(date), `${date}T07:01:00Z`);
  world.model.onlyDossiers(['1277000', '1278232']);
  world.healthchecks.deleteCheck('miner');

  await world.advanceTo('2026-10-12T08:00:00Z'); // 01:00 PDT
  await world.assistant.whenIdle();
  const card = notice(world, '`healthchecks-ping-miner` is dead')!;
  assert.match(card.text, /^Paused: nothing, but no email would reach you if the Miner stopped finishing\.$/m);

  await world.replaceToken('healthchecks-ping-miner', world.healthchecks.newCheck('miner'));
  await world.advanceTo('2026-10-13T08:00:00Z');
  await world.assistant.whenIdle();
  assert.ok(world.healthchecks.pingsOf('miner').length > 0);
  assert.match(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /^`healthchecks-ping-miner` works again/);
});

test('a ping URL healthchecks.io answers 404 gets one notice, saying what it no longer watches, until ops/token places the new check’s URL', async (t) => {
  const world = await startWorld({ now: '2026-10-12T07:30:00Z' });
  t.after(() => world.stop());
  await loggedIn(world);
  world.healthchecks.deleteCheck('bot');

  await world.stepThrough('2026-10-12T07:50:00Z', 5);
  const card = notice(world, '`healthchecks-ping-bot` is dead')!;
  assert.match(card.text, /^Healthchecks\.io knows no check by it \(404\), at 00:35 PT\.$/m);
  assert.match(card.text, /^Paused: nothing, but no email would reach you if the bot stopped\.$/m);
  assert.equal(world.logs.filter((e) => e.event === 'token.dead').length, 1);

  await world.replaceToken('healthchecks-ping-bot', world.healthchecks.newCheck('bot'));
  await loggedIn(world, 1);
  await world.stepThrough('2026-10-12T08:00:00Z', 5);
  assert.ok(world.healthchecks.pingsOf('bot').length > 0);
  assert.match(world.discord.cards(NEEDS_YOU).find((c) => c.id === card.id)!.text, /^`healthchecks-ping-bot` works again/);
});

test('the daily check’s report finds a token dead within 5 minutes, one it couldn’t check changes nothing, and a later check that it works shrinks the notice', async (t) => {
  const world = await startWorld({ now: '2026-10-12T14:30:00Z' }); // 07:30 PDT
  t.after(() => world.stop());
  world.checkTokens([
    { name: 'healthchecks-ping-miner', state: 'dead', why: 'healthchecks.io answered with 404' },
    { name: 'newapi-key-mail', state: 'unknown', why: 'new-api answered with 502' },
    { name: 'discord-bot-token', state: 'dead', why: 'Discord refused it with 401' },
  ]);

  await world.stepThrough('2026-10-12T14:35:00Z', 5);
  const cards = world.discord.cards(NEEDS_YOU);
  assert.deepEqual(cards.map((c) => c.headings[0]!.replace(/^<@\d+> \*\*(.*)\*\*$/, '$1')), ['`healthchecks-ping-miner` is dead'], 'not the one it couldn’t check, nor Discord’s, which posts nothing when dead');
  assert.match(cards[0]!.text, /^Healthchecks\.io answered with 404 \(ops\/token --check\), at 07:3\d PT\.$/m);
  assert.match(cards[0]!.text, /^Paused: nothing, but no email would reach you if the Miner stopped finishing\.$/m);

  // The same report read again changes nothing; a later check that it works shrinks the notice.
  await world.stepThrough('2026-10-12T14:45:00Z', 5);
  assert.equal(world.logs.filter((e) => e.event === 'token.dead').length, 1);
  world.checkTokens([{ name: 'healthchecks-ping-miner', state: 'works', why: 'healthchecks.io took a log event on it' }]);
  await world.stepThrough('2026-10-12T14:50:00Z', 5);
  assert.match(world.discord.cards(NEEDS_YOU)[0]!.text, /^`healthchecks-ping-miner` works again, at 07:50 PT: what it paused goes on\.$/);
});
