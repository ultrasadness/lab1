// Re-Launches (#66, #33, #40 §3): a Launch at or above its day's line whose landing page is on a Product that has a
// Dossier is added to that Dossier, written again from fresh reads as a new version, cited as the new Launch, and its
// post is bumped with a silent line; the post keeps its first tagline as its title. A Product with a Registration gets
// nothing more, and its day's list names the re-Launch only if it brings a new Offer. One whose Walkthrough was
// dismissed, lapsed or withdrawn gets its post reopened and a fresh Walkthrough. Settled on #66: a re-Launch is
// recognised only at or above its day's line, since only those Launches' landing pages are read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MINER_DAYS_FORUM, NEEDS_YOU, PERSON, PRODUCTS_FORUM, type World } from './harness/world.ts';
import { fixtureDay, websiteOf } from './harness/fake-product-hunt.ts';
import { type ScriptedDossier } from './harness/fake-model.ts';
import { CODEMIND } from './harness/dossier-fixtures.ts';
import { popupOf, type InteractionReply, type SeenMessage, type SeenPost } from './harness/fake-discord.ts';
import { correct, rejudges } from './harness/miner-day.ts';
import { walkthroughPut } from './harness/walkthrough-day.ts';

const ph = (slug: string) => `https://www.producthunt.com/posts/${slug}`;

/** Xiryn's Launch of Tue Oct 13, which these tests send to Codemind's site, at fit 8. */
const XIRYN = { postId: '1277481', slug: 'xiryn' };
/** Inferock's Launch of Wed Oct 14, at fit 9 of the day's 48. */
const INFEROCK = { postId: '1265035', slug: 'inferock' };

const productPosts = (world: World): SeenPost[] => world.discord.forumPosts(PRODUCTS_FORUM);
const dossierOf = (world: World): SeenMessage => productPosts(world)[0]!.messages[0]!;
const cards = (world: World) => world.discord.cards(NEEDS_YOU);

function tapCard(world: World, card: SeenMessage, label: string): Promise<InteractionReply> {
  const button = card.buttons.find((b) => b.label === label)!;
  return world.discord.tap({ userId: PERSON, customId: button.customId, channelId: NEEDS_YOU, messageId: card.id });
}

/** Codemind's Dossier, as a run writing it again given its new Launch records it: with the Launch week's Offer. */
const LAUNCH_WEEK: ScriptedDossier['offers'][number] = {
  what: 'Launch week: 200 builds',
  code: 'PHWEEK',
  card: 'not needed',
  deadline: 'until Oct 20',
  cap: null,
  condition: null,
  sources: ['new-launch'],
};
const withLaunchWeek = (run: { prompt: string }): ScriptedDossier =>
  run.prompt.includes('New Launch · source new-launch') ? { ...CODEMIND.dossier, offers: [...CODEMIND.dossier.offers, LAUNCH_WEEK] } : CODEMIND.dossier;

/** Codemind's Dossier and Walkthrough on Oct 12, with the Launches of the next days ready to be sent to its site. */
async function codemindPut(t: { after(fn: () => Promise<void>): void }): Promise<World> {
  const world = await walkthroughPut(t, CODEMIND);
  world.productHunt.addFeatured(fixtureDay('2026-10-13'), '2026-10-13T07:01:00Z');
  world.productHunt.addFeatured(fixtureDay('2026-10-14'), '2026-10-14T07:01:00Z');
  rejudges(world, XIRYN.postId, { fit: 8, notAProduct: false, reason: 'the next Codemind, launched again' });
  return world;
}

/** The day post of a date, by its title's day. */
const dayPostOf = (world: World, day: string): SeenPost => world.discord.forumPosts(MINER_DAYS_FORUM).find((p) => p.title.startsWith(day))!;

test('a re-Launch of a Product with a Registration joins its Dossier as the new Launch with its Offer, bumps the post silently, keeps its title, and is listed only with a new Offer', async (t) => {
  const world = await codemindPut(t);
  await tapCard(world, cards(world)[0]!, 'Approve');
  await world.assistant.whenIdle();
  const approved = cards(world)[0]!.text;
  const walkthroughRuns = world.model.walkthroughRuns.length;
  world.browser.redirect(websiteOf(XIRYN.postId), 'https://codemindhq.dev/');
  world.model.dossier = withLaunchWeek;
  const reads = world.browser.reads.length;

  await world.advanceTo('2026-10-13T08:00:00Z'); // 01:00 PDT

  const [post, ...more] = productPosts(world);
  assert.deepEqual(more, [], 'one post for the Product');
  assert.equal(post!.title, 'Codemind · Delegate coding. Get back code that works.', 'the first tagline stays the title');
  assert.deepEqual(
    world.browser.reads.slice(reads),
    [websiteOf(XIRYN.postId), 'https://codemindhq.dev/pricing/'],
    'the landing and pricing pages, and not the signup page once there is a Registration',
  );
  const lines = dossierOf(world).text.split('\n');
  assert.equal(lines[1], '**Open** · fit 8 · Tue Oct 13 · 2 Offers', 'the head line takes the new Launch’s day and Fit');
  assert.ok(lines.includes('- Launch week: 200 builds · *code `PHWEEK` · no card · until Oct 20*²'), lines.join('\n'));
  assert.ok(lines.includes(`**Launches:** [Mon Oct 12](${ph('codemind-2')}) · fit 8 · #19 of 19; [Tue Oct 13](${ph(XIRYN.slug)}) · fit 8 · #21 of 29`), lines.join('\n'));
  assert.ok(lines.find((l) => l.startsWith('-# ¹ '))!.startsWith(`-# ¹ [Launch](${ph('codemind-2')}) · ² [new Launch](${ph(XIRYN.slug)}) · `));
  const bump = post!.messages.at(-1)!;
  assert.equal(bump.text, '-# Launched again Tue Oct 13 as “Xiryn” · added to the Dossier above');
  assert.ok(bump.silent && bump.mentionsNobody);
  assert.equal(cards(world)[0]!.text, approved, 'its Registration goes on as it was');
  assert.equal(world.model.walkthroughRuns.length, walkthroughRuns, 'with no new Walkthrough');
  const line = dayPostOf(world, 'Tue Oct 13').messages.flatMap((m) => m.lines).find((l) => l.text.startsWith('**[Xiryn]('))!;
  assert.equal(line.text, `**[Xiryn](${ph(XIRYN.slug)})** · added to its Dossier · fit 8 · the next Codemind, launched again → <#${post!.id}>`);
  assert.ok(world.git.file('products/codemindhq.dev/dossier.md')!.includes('<sub>v2 · its Launch of Tue 2026-10-13 PT added</sub>'));
  assert.ok(world.git.subjects().includes('Dossier v2: Codemind (codemindhq.dev), its Launch of Tue 2026-10-13 PT added'));

  // Inferock's Launch of the next day leads there too, and brings no new Offer: it isn't in that day's list at all.
  rejudges(world, INFEROCK.postId, { fit: 9, notAProduct: false, reason: 'Codemind again' });
  world.browser.redirect(websiteOf(INFEROCK.postId), 'https://codemindhq.dev/');
  world.model.dossier = () => ({ ...CODEMIND.dossier, offers: [...CODEMIND.dossier.offers, LAUNCH_WEEK] });
  await world.advanceTo('2026-10-14T08:00:00Z');
  const later = world.model.dossierRuns.at(-1)!.prompt;
  for (const postId of [XIRYN.postId, INFEROCK.postId]) {
    assert.ok(later.includes(`New Launch · source new-launch · Post id ${postId} · `), `the run is given every Launch after the first, ${postId} among them`);
  }
  const oct14 = dayPostOf(world, 'Wed Oct 14');
  assert.ok(!oct14.messages.some((m) => m.lines.some((l) => l.text.startsWith('**[Inferock]('))), 'no new Offer, no line');
  const [, dossiers, skips] = oct14.messages[0]!.text.match(/\*\*(\d+) Dossiers?\*\* · (\d+) Skips? · 48 Featured Launches/)!;
  assert.equal(Number(dossiers) + Number(skips), 47, 'counted as neither a Dossier nor a Skip');
  assert.equal(post!.messages.length + 1, productPosts(world)[0]!.messages.length, 'one more bump line');
  assert.deepEqual(world.discord.refused, []);
});

test('a re-Launch of a Product whose Walkthrough was dismissed reopens its post with a new version from fresh reads, bumps it, and a fresh Walkthrough follows', async (t) => {
  const world = await codemindPut(t);
  const dismissed = cards(world)[0]!;
  await tapCard(world, dismissed, 'Dismiss');
  await world.assistant.whenIdle();
  const dismissedLine = cards(world)[0]!.text;
  assert.deepEqual(productPosts(world)[0]!.tags, [], 'a dismissed Walkthrough leaves no tag');
  world.browser.redirect(websiteOf(XIRYN.postId), 'https://codemindhq.dev/');
  world.model.dossier = withLaunchWeek;
  const reads = world.browser.reads.length;

  await world.advanceTo('2026-10-13T08:00:00Z'); // 01:00 PDT

  assert.deepEqual(
    world.browser.reads.slice(reads),
    [websiteOf(XIRYN.postId), 'https://codemindhq.dev/pricing/', 'https://app.codemindhq.dev/', 'https://app.codemindhq.dev/'],
    'all three pages, then the signup page for its fresh Walkthrough',
  );
  const [post] = productPosts(world);
  assert.equal(post!.closed, false);
  assert.deepEqual(post!.tags, ['Walkthrough'], 'the tag returns to Walkthrough');
  assert.ok(dossierOf(world).text.includes('- Launch week: 200 builds'));
  assert.equal(post!.messages.find((m) => m.text.startsWith('-# Launched again'))!.text, `-# Launched again Tue Oct 13 · fit 8 · new Dossier above · Walkthrough in <#${NEEDS_YOU}>`);
  const [old, fresh] = cards(world);
  assert.equal(old!.text, dismissedLine, 'the dismissed card stays as it was');
  assert.ok(fresh!.text.startsWith(`<@${PERSON}> **Walkthrough v2 · Codemind**\n`), fresh!.text);
  assert.ok(fresh!.text.endsWith('-# v2: prepared from a fresh read, after its Product launched again.'), fresh!.text);

  // Launched again below the line, the next day: only a Skip line, and the post is left alone.
  world.browser.redirect(websiteOf(INFEROCK.postId), 'https://codemindhq.dev/');
  const messages = productPosts(world)[0]!.messages;
  await world.advanceTo('2026-10-14T08:00:00Z');
  const line = dayPostOf(world, 'Wed Oct 14').messages.flatMap((m) => m.lines).find((l) => l.text.startsWith('**[Inferock]('))!;
  assert.match(line.text, / · Skip · fit 6 · /);
  assert.deepEqual(productPosts(world)[0]!.messages, messages);
  assert.ok(!world.browser.reads.includes(websiteOf(INFEROCK.postId)), 'its landing page isn’t read');
  assert.deepEqual(world.discord.refused, []);
});

test('on the App Store, an app’s id keys its Product, so a Launch of the same app at another address is a re-Launch', async (t) => {
  const world = await codemindPut(t);
  await world.assistant.whenIdle();
  // Settled on #66: the App Store's `id<digits>` names the app, whatever country or name its address carries.
  world.browser.redirect(websiteOf(XIRYN.postId), 'https://apps.apple.com/in/app/codemind-ai/id6821380650');
  world.browser.page({ url: 'https://apps.apple.com/in/app/codemind-ai/id6821380650', title: 'Codemind on the App Store', text: 'Codemind for iPhone.' });
  world.model.dossier = () => ({ ...XIRYN_ON_IPHONE });
  await world.advanceTo('2026-10-13T08:00:00Z');
  const before = productPosts(world).length;
  rejudges(world, INFEROCK.postId, { fit: 9, notAProduct: false, reason: 'the same app' });
  world.browser.redirect(websiteOf(INFEROCK.postId), 'https://apps.apple.com/app/id6821380650');
  world.browser.page({ url: 'https://apps.apple.com/app/id6821380650', title: 'Codemind on the App Store', text: 'Codemind for iPhone.' });

  await world.advanceTo('2026-10-14T08:00:00Z');

  assert.equal(productPosts(world).length, before, 'no new post for the same app');
  assert.ok(world.git.file('products/apps.apple.com/id6821380650/dossier.md')!.includes('<sub>v2 · its Launch of Wed 2026-10-14 PT added</sub>'));
  assert.deepEqual(world.discord.refused, []);
});

/** An app's Dossier, from its App Store page alone. */
const XIRYN_ON_IPHONE: ScriptedDossier = {
  state: 'no-account',
  register: { text: 'Nothing to register: install it from the App Store.', sources: ['landing-page'] },
  whatItIs: { text: 'Codemind on iPhone.', sources: ['launch', 'landing-page'] },
  forYou: { text: 'Fits iPhone apps for getting things done.', sources: ['interest-scope'] },
  offers: [],
  note: null,
  rulesApplied: [],
};

test('a re-Launch of a Product whose Dossier was withdrawn reopens its closed post, and a Correction of one Launch below the line leaves a Dossier another Launch keeps', async (t) => {
  const world = await codemindPut(t);
  rejudges(world, CODEMIND.postId, { fit: 5, notAProduct: false, reason: 'a build service for teams' });
  await correct(world, 'Codemind', 'Not how I code.');
  await world.assistant.whenIdle();
  assert.equal(productPosts(world)[0]!.closed, true);
  world.browser.redirect(websiteOf(XIRYN.postId), 'https://codemindhq.dev/');
  world.model.dossier = withLaunchWeek;

  await world.advanceTo('2026-10-13T08:00:00Z'); // 01:00 PDT

  const [post, ...more] = productPosts(world);
  assert.deepEqual(more, []);
  assert.equal(post!.closed, false, 'the withdrawn post reopens');
  assert.deepEqual(post!.tags, ['Walkthrough']);
  assert.match(dossierOf(world).text.split('\n')[1]!, /^\*\*Open\*\* · fit 8 · Tue Oct 13 · /);
  assert.equal(cards(world).length, 2, 'a fresh Walkthrough beside the withdrawn one');
  assert.ok(cards(world)[1]!.text.startsWith(`<@${PERSON}> **Walkthrough v2 · Codemind**\n`));

  // Corrected below its own line, Oct 13's re-Launch doesn't withdraw the Dossier while Oct 12's Launch is above
  // Oct 12's line again.
  rejudges(world, CODEMIND.postId, { fit: 8, notAProduct: false, reason: 'your coding agent hands off tasks over MCP' });
  await correct(world, 'Codemind', 'Worth it after all.');
  await world.assistant.whenIdle();
  rejudges(world, XIRYN.postId, { fit: 4, notAProduct: false, reason: 'not this one' });
  const oct13 = dayPostOf(world, 'Tue Oct 13');
  const line = oct13.messages.flatMap((m) => m.lines).find((l) => l.text.startsWith('**[Xiryn]('))!;
  const message = oct13.messages.find((m) => m.lines.includes(line))!;
  const popup = popupOf(await world.discord.tap({ userId: PERSON, customId: line.button!.customId, channelId: oct13.id, messageId: message.id }))!;
  await world.discord.submitPopup({ userId: PERSON, customId: popup.customId, channelId: oct13.id, messageId: message.id, fields: { [popup.fields[0]!.customId]: 'Not this one.' } });
  await world.assistant.whenIdle();
  assert.equal(productPosts(world)[0]!.closed, false, 'Oct 12’s Launch keeps the post open');
  assert.ok(world.logs.some((l) => l.event === 'dossier.kept' && l.postId === XIRYN.postId), 'kept by its other Launch');
  assert.deepEqual(world.discord.refused, []);
});

/** A sentence of about `length` characters, as long as a part of a Dossier may be. */
const sentence = (start: string, length: number) => {
  let text = start;
  for (let i = 0; text.length < length; i++) text += ` word${i}`;
  return `${text.slice(0, length - 1).trimEnd()}.`;
};

test('a Dossier of several Launches too long for Discord collapses its oldest Launches, keeping the latest, and git keeps them all', async (t) => {
  // Left by #47: `dossierCard` collapses the oldest Launches before it cuts anything else.
  const world = await codemindPut(t);
  world.browser.redirect(websiteOf(XIRYN.postId), 'https://codemindhq.dev/');
  world.browser.redirect(websiteOf(INFEROCK.postId), 'https://codemindhq.dev/');
  rejudges(world, INFEROCK.postId, { fit: 9, notAProduct: false, reason: 'Codemind again' });
  await world.advanceTo('2026-10-13T08:00:00Z');
  const d = CODEMIND.dossier;
  const long: ScriptedDossier = {
    ...d,
    whatItIs: { ...d.whatItIs, text: sentence('What it is', 600) },
    forYou: { ...d.forYou, text: sentence('For you', 400) },
    note: { ...d.note!, text: sentence('A note', 400) },
    offers: [1, 2, 3, 4, 5].map((n) => ({
      what: sentence(`Offer ${n}`, 120),
      code: 'PRODUCTHUNT-LAUNCH-WEEK-2026AB',
      card: 'not needed',
      deadline: sentence('until the end of', 30),
      cap: sentence('for the first signups', 40),
      condition: sentence('a public post about it', 80),
      sources: ['pricing-page'],
    })),
  };
  world.model.dossier = () => long;
  world.model.rewrite = (_run, _over, first) => first; // no shorter

  await world.advanceTo('2026-10-14T08:00:00Z');

  const card = dossierOf(world);
  assert.ok(card.textLength <= 4000 && card.textLength > 3900, `${card.textLength} characters`);
  const lines = card.text.split('\n');
  const launches = lines.find((l) => l.startsWith('**Launches:** '))!;
  assert.match(launches, new RegExp(`^\\*\\*Launches:\\*\\* \\+ 2 earlier Launches; \\[Wed Oct 14\\]\\(${ph(INFEROCK.slug).replace(/[./]/g, '\\$&')}\\) · fit 9 · `), launches);
  assert.ok(lines.find((l) => l.startsWith('**What it is:** '))!.includes('…'), 'and, with every earlier Launch collapsed, What it is is cut');
  assert.ok(lines.at(-1)!.startsWith('-# Shortened to fit Discord · [full Dossier in git ↗]('), lines.at(-1));
  const file = world.git.file('products/codemindhq.dev/dossier.md')!;
  for (const day of ['Mon 2026-10-12 PT', 'Tue 2026-10-13 PT', 'Wed 2026-10-14 PT']) assert.ok(file.includes(`[${day}](`), `${day} is in git`);
  assert.deepEqual(world.discord.refused, []);
});

test('a re-Launch whose rewrite fails is named in its day’s list as not written, counts a try, and is added at the Miner’s next start', async (t) => {
  const world = await codemindPut(t);
  world.browser.redirect(websiteOf(XIRYN.postId), 'https://codemindhq.dev/');
  world.model.dossier = (run) => (run.prompt.includes('New Launch · source new-launch') ? 'none' : CODEMIND.dossier);
  const messages = productPosts(world)[0]!.messages.length;

  await world.advanceTo('2026-10-13T08:00:00Z'); // 01:00 PDT

  assert.ok(dayPostOf(world, 'Tue Oct 13').messages[0]!.text.includes('**Not written:** Xiryn, because its Dossier run recorded no Dossier'));
  assert.equal(productPosts(world)[0]!.messages.length, messages, 'no bump yet');
  assert.ok(world.logs.some((l) => l.event === 'dossier.unwritten' && l.postId === XIRYN.postId && l.tries === 1));

  world.model.dossier = withLaunchWeek;
  await world.advanceTo('2026-10-14T08:00:00Z'); // the next start's pass

  assert.ok(dossierOf(world).text.includes(`[Tue Oct 13](${ph(XIRYN.slug)}) · fit 8`), 'added at the next start');
  assert.equal(productPosts(world)[0]!.messages.at(-1)!.text, '-# Launched again Tue Oct 13 · fit 8 · new Dossier above');
  assert.ok(!dayPostOf(world, 'Tue Oct 13').messages[0]!.text.includes('**Not written:**'), 'and its list no longer names it');
  assert.deepEqual(world.discord.refused, []);
});

test('a re-Launch of a Product whose Walkthrough lapsed gets a fresh Walkthrough beside the lapsed card', async (t) => {
  const world = await walkthroughPut(t, CODEMIND);
  // Oct 13's Featured Launches, featured again on Oct 27, after Codemind's Walkthrough lapsed on Oct 26.
  world.productHunt.addFeatured(fixtureDay('2026-10-13'), '2026-10-27T07:01:00Z');
  rejudges(world, XIRYN.postId, { fit: 8, notAProduct: false, reason: 'the next Codemind, launched again' });
  world.browser.redirect(websiteOf(XIRYN.postId), 'https://codemindhq.dev/');
  world.model.dossier = withLaunchWeek;
  await world.advanceTo('2026-10-26T09:00:00Z');
  const lapsed = cards(world)[0]!;
  assert.ok(lapsed.buttons.some((b) => b.label === 'Prepare again'), 'it lapsed');

  await world.advanceTo('2026-10-27T08:00:00Z'); // 01:00 PDT

  const [post] = productPosts(world);
  assert.deepEqual(post!.tags, ['Walkthrough']);
  assert.equal(post!.messages.find((m) => m.text.startsWith('-# Launched again'))!.text, `-# Launched again Tue Oct 27 · fit 8 · new Dossier above · Walkthrough in <#${NEEDS_YOU}>`);
  const [old, fresh] = cards(world);
  assert.equal(old!.text, lapsed.text, 'the lapsed card stays as it was');
  assert.ok(fresh!.text.endsWith('-# v2: prepared from a fresh read, after its Product launched again.'), fresh!.text);
  assert.deepEqual(world.discord.refused, []);
});
