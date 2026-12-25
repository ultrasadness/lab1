// The parts the bot depends on (#26, #70): a part still down 10 minutes after its first failed check gets one silent
// #status line naming what waits, and one when it is back. A shorter outage says nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STATUS, startWorld, type World } from './harness/world.ts';

/** The parts' lines in #status: the Miner's late line, which a start after 06:00 PT gets, is left out. */
const partLines = (world: World) => world.discord.textMessages(STATUS).filter((m) => !m.content.startsWith('Miner:'));
const statusLines = (world: World) => partLines(world).map((m) => m.content);

test('the browser service down for 10 minutes gets one silent #status line saying what it paused, and one once it answers again', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' }); // 10:00 PDT
  t.after(() => world.stop());
  // After the check at start, which finds it up.
  await world.assistant.whenIdle();
  world.browser.down = true;

  await world.stepThrough('2026-10-12T17:10:00Z', 5);
  assert.deepEqual(statusLines(world), [], 'first failed at 10:05, so not yet 10 minutes');
  await world.stepThrough('2026-10-12T17:30:00Z', 5);
  const lines = partLines(world);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!.content, /^Dossiers, Walkthroughs and Registrations paused: browser service down since 10:05 PT \(.+\)$/);
  assert.ok(lines[0]!.silent);

  world.browser.down = false;
  await world.stepThrough('2026-10-12T17:40:00Z', 5);
  assert.deepEqual(statusLines(world).slice(1), ['Dossiers, Walkthroughs and Registrations going on: browser service back at 10:35 PT']);
});

test('a part down for less than 10 minutes says nothing, then or when it is back', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' });
  t.after(() => world.stop());
  // After the check at start, which finds it up.
  await world.assistant.whenIdle();
  world.browser.down = true;
  await world.stepThrough('2026-10-12T17:10:00Z', 5);
  world.browser.down = false;
  await world.stepThrough('2026-10-12T17:30:00Z', 5);
  assert.deepEqual(statusLines(world), []);
  assert.deepEqual(world.logs.filter((e) => e.event === 'part.down' || e.event === 'part.back').map((e) => e.event), ['part.down', 'part.back']);
});

test('healthchecks.io out of reach for 10 minutes gets its line, and a restart meanwhile, which forgets how pings went, says nothing until a ping does', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' }); // 10:00 PDT
  t.after(() => world.stop());
  // The pings from 10:05 on are answered 503, five before the restart and two after it.
  world.healthchecks.failNext(...Array<'refuse'>(7).fill('refuse'));
  await world.stepThrough('2026-10-12T17:26:00Z', 5);
  const [down] = statusLines(world);
  assert.match(down ?? '', /^The bot's pings paused: healthchecks\.io down since 10:[01][05] PT \(it answered 503\)$/);

  await world.restart();
  await world.stepThrough('2026-10-12T17:55:00Z', 5);
  const lines = statusLines(world);
  assert.equal(lines.length, 2, 'no back line at the restart, and no second down line');
  assert.match(lines[1]!, /^The bot's pings going on: healthchecks\.io back at 10:[3-5]\d PT$/);
});
