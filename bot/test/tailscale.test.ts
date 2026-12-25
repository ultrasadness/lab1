// The tailnet's key expiries (#26, #70): at start and each morning, each machine whose key expires within 14 days gets
// one card in #needs-you, once for that expiry, saying what it cuts off and how to keep it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEEDS_YOU, startWorld } from './harness/world.ts';

test('a key that expires within 14 days gets one card, at start or the morning it comes within them, and a new expiry gets its own', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' }); // Mon Oct 12, 10:00 PDT
  t.after(() => world.stop());
  world.tailscale.machines(
    { hostName: 'vm', os: 'linux', keyExpiry: '2026-10-20T16:00:00Z' },
    // An iPhone's host name is `localhost`; the admin console names it by its MagicDNS name.
    { hostName: 'localhost', name: 'iphone', os: 'iOS', keyExpiry: '2026-10-29T16:00:00Z' },
    { hostName: 'macbook', os: 'macOS', keyExpiry: null },
  );
  await world.restart();
  await world.assistant.whenIdle();
  const cards = world.discord.cards(NEEDS_YOU);
  assert.equal(cards.length, 1);
  assert.equal(
    cards[0]!.text,
    [
      `<@${cards[0]!.mentions[0]}> **Tailscale key of vm expires 09:00 PT Tue Oct 20**`,
      'Once it does, the VM leaves the tailnet: no SSH to it from the iPhone, and no Takeover view, until it logs in again.',
      'Turn off its key expiry in the Tailscale admin console (Machines › vm › Disable key expiry), or log it in to Tailscale again.',
    ].join('\n'),
  );

  // A restart warns of it no more. The iPhone's comes within 14 days at 09:00 PDT on Oct 15, after that morning's check
  // at 08:00, so the next morning's warns of it.
  await world.restart();
  await world.advanceTo('2026-10-15T15:00:00Z');
  await world.assistant.whenIdle();
  assert.equal(world.discord.cards(NEEDS_YOU).length, 1);
  await world.advanceTo('2026-10-16T15:00:00Z');
  await world.assistant.whenIdle();
  assert.deepEqual(world.discord.cards(NEEDS_YOU).map((c) => c.headings[0]!.replace(/^<@\d+> \*\*(.*)\*\*$/, '$1')), ['Tailscale key of vm expires 09:00 PT Tue Oct 20', 'Tailscale key of iphone expires 09:00 PT Thu Oct 29']);

  // The person logs the VM in again before it expires: its new expiry is a new card only once it comes within 14 days.
  world.tailscale.machines({ hostName: 'vm', os: 'linux', keyExpiry: '2027-04-18T16:00:00Z' }, { hostName: 'iphone', os: 'iOS', keyExpiry: '2026-10-29T16:00:00Z' });
  await world.advanceTo('2026-10-17T15:00:00Z');
  await world.assistant.whenIdle();
  assert.equal(world.discord.cards(NEEDS_YOU).length, 2);
  // It comes within 14 days at 09:00 PDT on Apr 4, so the morning of Apr 5 warns of it.
  await world.advanceTo('2027-04-05T15:00:00Z');
  await world.assistant.whenIdle();
  const later = world.discord.cards(NEEDS_YOU);
  assert.equal(later.length, 3);
  assert.match(later[2]!.headings[0]!, /\*\*Tailscale key of vm expires 09:00 PT \w{3} Apr 18\*\*$/);
});

test('a tailscale that can’t be read changes nothing, and says why in the log', async (t) => {
  const world = await startWorld({ now: '2026-10-12T17:00:00Z' });
  t.after(() => world.stop());
  world.tailscale.down();
  await world.restart();
  await world.assistant.whenIdle();
  assert.deepEqual(world.discord.cards(NEEDS_YOU), []);
  assert.match(String(world.logs.find((e) => e.event === 'tailscale.unread')?.error), /failed to connect to local tailscaled/);
});
