// The bot's time on Discord, and each return to it (#25, #70): while the bot is off Discord the person can't answer it,
// so a close that ends a wait on them holds, and a login after more than 15 minutes off is a return, whose card says
// what waits on them. A close due while the bot was off, or within 2 hours of the return, waits until those 2 hours end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './harness/miner-day.ts';
import { approve, walkthroughPut, WITH_PASSWORD } from './harness/walkthrough-day.ts';
import { standing } from './harness/registration-views.ts';
import { logins, offDiscord } from './harness/discord-cut.ts';
import { NEEDS_YOU, STATUS, startWorld } from './harness/world.ts';

test('a 24-hour close due while the bot is off Discord waits until 2 hours after its return, whose card lists what waits on the person', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD);
  // Queued for a session from its Approval at 01:00 PDT Oct 12, so it closes at 01:00 PDT Oct 13.
  world.browser.occupy(5);
  await approve(world);
  await world.assistant.whenIdle();
  assert.equal(standing(world), 'queued');

  await world.advanceTo('2026-10-13T05:58:00Z'); // 22:58 PDT
  const back = await offDiscord(world);
  await world.stepThrough('2026-10-13T09:00:00Z', 5); // 02:00 PDT, an hour past the close
  assert.equal(standing(world), 'queued', 'no close while the person can’t answer');

  await back();
  const card = world.discord.cards(NEEDS_YOU).at(-1)!;
  // Off since the last time the bot saw itself on Discord, within the 5 minutes before the cut.
  assert.match(card.headings[0]!, /\*\*Back on Discord after 3 h \d min\*\*$/);
  assert.match(card.text, /^Off Discord from 22:5\d PT Mon Oct 12 to 02:00 PT\. What waits on you:$/m);
  assert.match(card.text, /^- Registration \*\*Codemind\*\* in <#\d+> has nothing final pressed: it closes at 04:00 PT\.$/m);
  assert.match(card.text, /^-# The closes waited while the bot was off Discord, and wait until 04:00 PT\.$/m);

  await world.stepThrough('2026-10-13T10:55:00Z', 5);
  assert.equal(standing(world), 'queued');
  await world.advanceTo('2026-10-13T11:00:00Z'); // 04:00 PDT
  assert.equal(standing(world), '**abandoned** · Closed after 24 hours; nothing was submitted');
});

test('a return with nothing waiting gets one silent #status line, and a drop shorter than 15 minutes is no return', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' }); // 10:00 PDT
  t.after(() => world.stop());
  await until(() => logins(world) > 0);

  const short = await offDiscord(world);
  await world.stepThrough('2026-10-12T17:10:00Z', 5);
  await short();
  assert.equal(world.logs.filter((e) => e.event === 'discord.returned').length, 0);

  await world.advanceTo('2026-10-12T17:20:00Z');
  const long = await offDiscord(world);
  await world.stepThrough('2026-10-12T17:45:00Z', 5);
  await long();
  assert.equal(world.logs.filter((e) => e.event === 'discord.returned').length, 1);
  const line = world.discord.textMessages(STATUS).find((m) => m.content.startsWith('Back on Discord'))!;
  assert.equal(line.content, 'Back on Discord at 10:45 PT, off since 10:20 PT: nothing waited on you');
  assert.ok(line.silent);
  assert.deepEqual(world.discord.cards(NEEDS_YOU), []);
});
