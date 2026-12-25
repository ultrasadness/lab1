// Corrections of Dossiers (#66): Correct on a Dossier re-reads the Product's pages, rewrites the whole Dossier as a
// new version in place with a line quoting the person, and sorts the Correction under the Dossier Rules. While it
// re-checks, both buttons are off, and so is Approve on a Walkthrough still waiting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEEDS_YOU, PERSON, PRODUCTS_FORUM, type World } from './harness/world.ts';
import { websiteOf } from './harness/fake-product-hunt.ts';
import { opensRun, plainWalkthrough, said, sorted, type ScriptedDossier } from './harness/fake-model.ts';
import { CODEMIND } from './harness/dossier-fixtures.ts';
import { ephemeralOf, popupOf, updateOf, type InteractionReply, type SeenMessage, type SeenPopup, type SeenPost } from './harness/fake-discord.ts';
import { correct, dayPosted, rejudges, until } from './harness/miner-day.ts';
import { walkthroughPut } from './harness/walkthrough-day.ts';

const ph = (slug: string) => `https://www.producthunt.com/posts/${slug}`;

const productPost = (world: World): SeenPost => world.discord.forumPosts(PRODUCTS_FORUM)[0]!;

/** The person taps a button on the Product's Dossier. */
function tapDossier(world: World, label: 'Correct' | 'Add Offer'): Promise<InteractionReply> {
  const post = productPost(world);
  const dossier = post.messages[0]!;
  const button = dossier.buttons.find((b) => b.label === label)!;
  return world.discord.tap({ userId: PERSON, customId: button.customId, channelId: post.id, messageId: dossier.id });
}

/** The person taps Correct on the Dossier and sends what it got wrong. */
async function correctDossier(world: World, what: string): Promise<{ popup: SeenPopup; sent: InteractionReply }> {
  const popup = popupOf(await tapDossier(world, 'Correct'))!;
  const post = productPost(world);
  const sent = await world.discord.submitPopup({
    userId: PERSON,
    customId: popup.customId,
    channelId: post.id,
    messageId: post.messages[0]!.id,
    fields: { [popup.fields[0]!.customId]: what },
  });
  return { popup, sent };
}

const PHBUILD: ScriptedDossier['offers'][number] = {
  what: '50 more builds',
  code: 'PHBUILD',
  card: 'not needed',
  deadline: null,
  cap: null,
  condition: null,
  sources: ['pricing-page'],
};

test('Correct on a Dossier re-reads its three pages and rewrites it whole as v2 in place, quoting the Correction, sorted under the Dossier Rules', async (t) => {
  const world = await dayPosted(t, [CODEMIND], (config) => {
    config.walkthroughs.on = false;
  });
  world.git.commitAsPerson('rules/dossier/codes.md', '# Codes\n\nList every Offer code the pricing page shows.\n', 'Add a Rule');
  world.git.commitAsPerson('rules/miner/waitlists.md', '# Waitlists\n\nJudge a waitlist two Fit lower.\n', 'Add a Rule');
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  const v1 = productPost(world).messages[0]!;
  const subjectsBefore = world.git.subjects().length;
  // The pricing page now shows a code, which a read made at 01:00 didn't.
  world.browser.page({ ...CODEMIND.pricing!, text: `${CODEMIND.pricing!.text} Code PHBUILD gives 50 more builds.` });
  const readsBefore = world.browser.reads.length;
  world.model.dossier = (run) =>
    run.prompt.includes('The person corrected Dossier v1') ? { ...CODEMIND.dossier, offers: [...CODEMIND.dossier.offers, PHBUILD] } : CODEMIND.dossier;
  world.model.sort = () => sorted('fix-only');

  const { popup, sent } = await correctDossier(world, 'It missed the PHBUILD code on the pricing page.');

  assert.equal(popup.title, 'Correct · Codemind');
  assert.deepEqual(popup.texts, ['Dossier v1 · 1 Offer · fit 8', '-# The Fit is the Miner’s: to change it, Correct the Launch’s line in the day’s list.']);
  assert.deepEqual(
    popup.fields.map((f) => f.label),
    ['What did it get wrong?'],
  );
  const checking = updateOf(sent)!;
  assert.deepEqual(
    checking.buttons.map((b) => [b.label, b.disabled]),
    [
      ['Add Offer', true],
      ['Correct', true],
    ],
    'both buttons are off while it re-checks',
  );
  assert.ok(checking.text.endsWith('-# re-checking after your Correction…'), checking.text);
  await world.assistant.whenIdle();

  assert.deepEqual(
    world.browser.reads.slice(readsBefore),
    [websiteOf(CODEMIND.postId), 'https://codemindhq.dev/pricing/', 'https://app.codemindhq.dev/'],
    'the landing page through the website redirect, then the pricing and signup pages, read again',
  );
  const post = productPost(world);
  assert.equal(post.messages.length, 1, 'no new message: the Dossier is replaced in place');
  const v2 = post.messages[0]!;
  assert.equal(v2.id, v1.id);
  const lines = v2.text.split('\n');
  assert.equal(lines[1], '**Open** · fit 8 · Mon Oct 12 · 2 Offers');
  assert.ok(lines.includes('- 50 more builds · *code `PHBUILD` · no card*⁴'), v2.text);
  assert.deepEqual(lines.slice(-2), [
    `-# Rules applied: none · read 09:30 PT Mon Oct 12 · Data sourced from [Product Hunt](${ph('codemind-2')})`,
    '-# v2 · after your Correction 09:30 PT Mon Oct 12: “It missed the PHBUILD code on the pricing page.”',
  ]);
  assert.deepEqual(
    v2.buttons.map((b) => [b.label, b.disabled]),
    [
      ['Add Offer', false],
      ['Correct', false],
    ],
  );

  // The rewrite is a registration-role Dossier run given v1 as the person saw it and what they wrote.
  const rewrite = world.model.requests.filter((r) => opensRun(r) && r.tools.includes('record_dossier')).at(-1)!;
  assert.equal(rewrite.model, 'registration@openrouter');
  const prompt = said(rewrite, 'user');
  assert.ok(prompt.includes(`The person corrected Dossier v1, as it was put to them:\n<<<\n${v1.text}\n>>>`), prompt);
  assert.ok(prompt.includes('<<<\nIt missed the PHBUILD code on the pricing page.\n>>>'));
  assert.ok(prompt.includes('Code PHBUILD gives 50 more builds.'), 'from the fresh read of the pricing page');

  // Sorted as #49 sorts a Miner Correction, by a registration-role run loading the Dossier Rules.
  const sorting = world.model.requests.find((r) => opensRun(r) && r.tools.includes('record_sort'))!;
  assert.equal(sorting.model, 'registration@openrouter');
  const system = said(sorting, 'system');
  assert.ok(system.includes('List every Offer code the pricing page shows.'), 'the run loads the Dossier Rules');
  assert.ok(!system.includes('Judge a waitlist two Fit lower.'), 'and not the Miner’s');
  assert.ok(said(sorting, 'user').includes("The Correction's scope is dossier, Dossier"));

  // In git, only dossier.md is written again, and it keeps what came of the Correction.
  const file = world.git.file('products/codemindhq.dev/dossier.md')!;
  assert.ok(file.includes('- 50 more builds · *code `PHBUILD` · no card*'), file);
  assert.ok(file.includes('<sub>v2 · after your Correction 2026-10-12 09:30 PT: “It missed the PHBUILD code on the pricing page.” · fix only</sub>'), file);
  assert.deepEqual(world.git.subjects().slice(subjectsBefore), [
    'Dossier v2: Codemind (codemindhq.dev), after your Correction',
    'Dossier v2: Codemind (codemindhq.dev), your Correction of Dossier v1 is fix only',
  ]);
  assert.deepEqual(world.discord.refused, []);
});

const cardIn = (world: World) => world.discord.cards(NEEDS_YOU)[0]!;

/** The person taps a button on a card in #needs-you. */
function tapCard(world: World, card: SeenMessage, label: string): Promise<InteractionReply> {
  const button = card.buttons.find((b) => b.label === label)!;
  return world.discord.tap({ userId: PERSON, customId: button.customId, channelId: NEEDS_YOU, messageId: card.id });
}

/** The Dossier as a Correction's run writes it again: its Note says top-ups are open. */
const TOPUPS_OPEN = (run: { prompt: string }): ScriptedDossier =>
  run.prompt.includes('The person corrected Dossier v1')
    ? { ...CODEMIND.dossier, note: { text: 'Paid top-ups are open now, at $0.10 a verified build.', sources: ['pricing-page'] } }
    : CODEMIND.dossier;

test('a Dossier Correction turns Approve off on a waiting Walkthrough until the re-check ends, and with nothing it carries changed, the card comes back unchanged', async (t) => {
  const world = await walkthroughPut(t, CODEMIND);
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  const v1 = cardIn(world);
  assert.deepEqual(v1.buttons.map((b) => [b.label, b.disabled]), [['Approve', false], ['Correct', false], ['Dismiss', false]]);
  world.model.dossier = TOPUPS_OPEN;
  // The rewrite's reads wait, so the re-check is under way while the person taps.
  const release = world.browser.pause('/read');

  await correctDossier(world, 'Top-ups are open now.');
  const refused = await tapCard(world, v1, 'Approve');
  assert.equal(refused.data?.content, 'Its Dossier is being re-checked after your Correction; the card comes back once that ends.');
  await until(() => cardIn(world).buttons[0]!.disabled);
  const off = cardIn(world);
  assert.deepEqual(off.buttons.map((b) => b.disabled), [true, true, true], 'Approve is off, and so is the rest');
  assert.ok(off.text.endsWith('-# Re-checking its Dossier after your Correction; Approve is off until that ends…'), off.text);
  release();
  await world.assistant.whenIdle();

  const back = cardIn(world);
  assert.equal(back.id, v1.id, 'the same card');
  assert.ok(back.text.startsWith(`<@${PERSON}> **Walkthrough v1 · Codemind**\n`), back.text);
  assert.ok(back.text.endsWith('-# Dossier corrected · Walkthrough unchanged'), back.text);
  assert.deepEqual(back.buttons.map((b) => b.disabled), [false, false, false]);
  assert.equal(world.model.walkthroughRuns.length, 2, 'a run prepared it again from the new Dossier, and it carries the same');
  assert.ok(productPost(world).messages[0]!.text.includes('Paid top-ups are open now'), 'the Dossier is v2');

  // Approve is on again, for the same version.
  const approved = updateOf(await tapCard(world, back, 'Approve'))!;
  assert.ok(approved.text.endsWith('-# Approving…'), approved.text);
  assert.deepEqual(world.discord.refused, []);
});

test('a Dossier Correction that changes what a waiting Walkthrough carries replaces its card in place with a new version, and taps on the old one are refused', async (t) => {
  const world = await walkthroughPut(t, CODEMIND);
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  const v1 = cardIn(world);
  const [post] = world.discord.forumPosts(PRODUCTS_FORUM);
  const copies = post!.messages.length;
  world.model.dossier = TOPUPS_OPEN;
  // The signup page now asks for a company name too.
  world.browser.page({
    ...CODEMIND.signup!,
    forms: [
      {
        ...CODEMIND.signup!.forms![0]!,
        fields: [...CODEMIND.signup!.forms![0]!.fields, { type: 'text', name: 'company', label: 'Company', required: true, autocomplete: null, links: [] }],
      },
    ],
  });
  // The run fills the new field.
  world.model.walkthrough = (run) => {
    const plain = plainWalkthrough(run.prompt);
    return { ...plain, fields: plain.fields.map((f) => (f.fill === 'empty' ? { ...f, fill: 'value', value: 'Independent' } : f)) };
  };

  await correctDossier(world, 'Top-ups are open now.');
  await world.assistant.whenIdle();

  assert.equal(world.model.walkthroughRuns.length, 2, 'the form changed, so a run prepares it again');
  const v2 = cardIn(world);
  assert.equal(world.discord.cards(NEEDS_YOU).length, 1, 'no new card');
  assert.equal(v2.id, v1.id, 'the new version replaces the card in place');
  assert.ok(v2.text.startsWith(`<@${PERSON}> **Walkthrough v2 · Codemind**\n`), v2.text);
  assert.ok(v2.text.split('\n').includes('**Company** · Independent'), v2.text);
  assert.ok(v2.text.includes('-# v2: prepared again from a fresh read, after your Correction of its Dossier changed what it carries.'), v2.text);
  assert.deepEqual(v2.buttons.slice(0, 3).map((b) => b.disabled), [false, false, false]);
  assert.equal(productPost(world).messages.length, copies + 1, 'its copy goes to the Product post');
  assert.match(productPost(world).messages.at(-1)!.text, /^\*\*Walkthrough v2\*\* · /);

  const stale = await tapCard(world, v1, 'Approve');
  assert.ok(ephemeralOf(stale)!.text.startsWith('Nothing was done: v1 is out of date. This is v2, the current version.'));
  assert.deepEqual(world.discord.refused, []);
});

/** The person sends the Add Offer pop-up with these values. */
async function addOffer(world: World, values: { what: string; code?: string; limit?: string }): Promise<{ popup: SeenPopup; sent: InteractionReply }> {
  const popup = popupOf(await tapDossier(world, 'Add Offer'))!;
  const post = productPost(world);
  const [what, code, limit] = popup.fields.map((f) => f.customId);
  const sent = await world.discord.submitPopup({
    userId: PERSON,
    customId: popup.customId,
    channelId: post.id,
    messageId: post.messages[0]!.id,
    fields: { [what!]: values.what, [code!]: values.code ?? '', [limit!]: values.limit ?? '' },
  });
  return { popup, sent };
}

test('Add Offer adds the person’s Offer as From you, with no Correction; once a Walkthrough is approved, the pop-up says using it needs a new Approval, and a Dossier Correction changes only the Dossier', async (t) => {
  const world = await walkthroughPut(t, CODEMIND);
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  const v1 = cardIn(world);
  const subjects = world.git.subjects().length;

  const before = await addOffer(world, { what: '3 months of Pro free', code: 'PH3', limit: 'until Oct 31' });
  assert.equal(before.popup.title, 'Add Offer · Codemind');
  assert.deepEqual(before.popup.texts, ['-# For an Offer you saw that the Assistant couldn’t, such as on the Launch page. It is cited as from you, and is no Correction.']);
  assert.deepEqual(
    before.popup.fields.map((f) => [f.label, f.required]),
    [
      ['What it gives', true],
      ['Code', false],
      ['Deadline or cap', false],
    ],
  );
  const shown = updateOf(before.sent)!;
  const lines = shown.text.split('\n');
  assert.equal(lines[1], '**Open** · fit 8 · Mon Oct 12 · 2 Offers');
  assert.ok(lines.includes('- **From you:** 3 months of Pro free · *code `PH3` · until Oct 31*'), shown.text);
  await world.assistant.whenIdle();
  assert.equal(world.model.sortingRuns.length, 0, 'no Correction, so nothing is sorted');
  assert.equal(world.model.dossierRuns.length, 1, 'and nothing written again');
  assert.equal(cardIn(world).text, v1.text, 'the waiting Walkthrough is left as it is');
  assert.ok(world.git.file('products/codemindhq.dev/dossier.md')!.includes('- **From you:** 3 months of Pro free · *code `PH3` · until Oct 31*'));
  assert.deepEqual(world.git.subjects().slice(subjects), ['Dossier v1: Codemind (codemindhq.dev), an Offer from you added']);

  await tapCard(world, v1, 'Approve');
  await world.assistant.whenIdle();
  const approved = cardIn(world).text;
  const after = await addOffer(world, { what: '50 more builds' });
  assert.deepEqual(after.popup.texts.slice(1), ['-# Walkthrough v1 is approved already, so using this Offer would need a new Approval.']);
  assert.ok(updateOf(after.sent)!.text.split('\n').includes('- **From you:** 50 more builds · *no code*'));
  await world.assistant.whenIdle();

  // Once approved, a Dossier Correction changes only the Dossier, which keeps the person's Offers in its new version.
  world.model.dossier = TOPUPS_OPEN;
  const walkthroughRuns = world.model.walkthroughRuns.length;
  const reads = world.browser.reads.length;
  await correctDossier(world, 'Top-ups are open now.');
  await world.assistant.whenIdle();
  assert.deepEqual(
    world.browser.reads.slice(reads),
    [websiteOf(CODEMIND.postId), 'https://codemindhq.dev/pricing/'],
    'with a Registration, the signup page isn’t read again',
  );
  const v2 = productPost(world).messages[0]!;
  assert.ok(v2.text.includes('Paid top-ups are open now'), v2.text);
  assert.ok(v2.text.includes('- **From you:** 3 months of Pro free · *code `PH3` · until Oct 31*\n- **From you:** 50 more builds · *no code*'), v2.text);
  assert.match(v2.text, /\n-# Rules applied: none · read 09:30 PT Mon Oct 12 · signup page as read Oct 12 · Data sourced from /);
  assert.equal(cardIn(world).text, approved, 'the approved card stays as it was');
  assert.equal(world.model.walkthroughRuns.length, walkthroughRuns, 'and nothing prepares the Walkthrough again');
  assert.deepEqual(world.discord.refused, []);
});

test('a page that won’t load when a Correction reads it again is given as its earlier read, and the foot names it with its day', async (t) => {
  const world = await dayPosted(t, [CODEMIND], (config) => {
    config.walkthroughs.on = false;
  });
  await world.advanceTo('2026-10-13T16:30:00Z'); // 09:30 PDT the next day
  world.browser.fail('https://codemindhq.dev/pricing/', { kind: 'timeout', message: 'Navigation timeout of 30000 ms exceeded' });
  world.browser.fail(websiteOf(CODEMIND.postId), { kind: 'load-failed', message: 'net::ERR_CONNECTION_RESET' });
  world.model.dossier = TOPUPS_OPEN;

  await correctDossier(world, 'Top-ups are open now.');
  await world.assistant.whenIdle();

  const v2 = productPost(world).messages[0]!;
  assert.ok(v2.text.includes('Paid top-ups are open now'), 'the Correction was applied all the same');
  assert.match(
    v2.text,
    /\n-# Rules applied: none · read 09:30 PT Tue Oct 13 · landing page as read Oct 12 · pricing page as read Oct 12 · Data sourced from /,
    'the foot names each page given as its earlier read',
  );
  const prompt = world.model.dossierRuns.at(-1)!.prompt;
  assert.ok(prompt.includes("Pricing page · source pricing-page · read 2026-10-12 01:00 PT, an earlier read: it won't load now (timeout: Navigation timeout of 30000 ms exceeded)"), prompt);
  assert.ok(prompt.includes("Landing page · source landing-page · read 2026-10-12 01:00 PT, an earlier read: it couldn't be read again, as its landing page won't load"), prompt);
  assert.ok(prompt.includes('Signup page · source signup-page · read 2026-10-13 09:30 PT\n'), 'the signup page loaded, so it is today’s read');
  assert.ok(world.git.file('products/codemindhq.dev/dossier.md')!.includes(' · landing page as read 2026-10-12 01:00 PT · pricing page as read 2026-10-12 01:00 PT · '));
  assert.deepEqual(world.discord.refused, []);
});

test('a Dossier Correction cut short by a stop is taken up at the next start, its card re-checking until it is done', async (t) => {
  const world = await dayPosted(t, [CODEMIND], (config) => {
    config.walkthroughs.on = false;
  });
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  world.model.dossier = TOPUPS_OPEN;
  world.model.hold = true;

  await correctDossier(world, 'Top-ups are open now.');
  await until(() => world.model.dossierRuns.length === 2);
  world.model.hold = false;
  await world.restart();

  const v2 = productPost(world).messages[0]!;
  assert.equal(world.model.dossierRuns.length, 3, 'its run starts again');
  assert.ok(v2.text.includes('Paid top-ups are open now'), v2.text);
  assert.ok(v2.text.endsWith('-# v2 · after your Correction 09:30 PT Mon Oct 12: “Top-ups are open now.”'), v2.text);
  assert.deepEqual(v2.buttons.map((b) => b.disabled), [false, false]);
  assert.deepEqual(world.discord.refused, []);
});

test('a Dossier Correction its run can’t apply leaves the Dossier as it was, saying why, and the waiting Walkthrough stands with Approve on again', async (t) => {
  const world = await walkthroughPut(t, CODEMIND);
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  const v1 = productPost(world).messages[0]!;
  world.model.dossier = (run) => (run.prompt.includes('The person corrected Dossier v1') ? 'none' : CODEMIND.dossier);

  await correctDossier(world, 'Top-ups are open now.');
  await world.assistant.whenIdle();

  const dossier = productPost(world).messages[0]!;
  assert.equal(dossier.text, `${v1.text}\n-# Your Correction couldn't be applied: its Dossier run recorded no Dossier. Correct again.`);
  assert.deepEqual(dossier.buttons.map((b) => b.disabled), [false, false]);
  const card = cardIn(world);
  assert.ok(card.text.endsWith('-# Your Correction of its Dossier couldn’t be applied, so the Walkthrough stands as it was.'), card.text);
  assert.deepEqual(card.buttons.map((b) => b.disabled), [false, false, false]);
  assert.equal(world.model.walkthroughRuns.length, 1, 'nothing prepares it again');
  assert.equal(world.model.sortingRuns.length, 0, 'nothing was redone, so nothing is sorted');
  assert.deepEqual(world.discord.refused, []);
});

test('a Dossier Correction after which the signup page shows card fields leaves no Walkthrough, and its version line quotes no more than 300 characters', async (t) => {
  const world = await walkthroughPut(t, CODEMIND);
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  const v1 = cardIn(world);
  world.model.dossier = TOPUPS_OPEN;
  world.browser.page({ ...CODEMIND.signup!, paymentFields: true });
  const long = `Top-ups are open now. ${'Every build after the free ones costs ten cents. '.repeat(20)}`.slice(0, 1000).trim();

  await correctDossier(world, long);
  await world.assistant.whenIdle();

  const [post] = world.discord.forumPosts(PRODUCTS_FORUM);
  assert.equal(cardIn(world).id, v1.id);
  assert.equal(cardIn(world).text, `No Walkthrough after your Correction of its Dossier: its signup page asks for card details · v1 · **Codemind** · <#${post!.id}>`);
  const dossier = productPost(world).messages[0]!;
  assert.ok(dossier.text.includes('No Walkthrough: its signup page asks for card details.'), dossier.text);
  const line = dossier.text.split('\n').at(-1)!;
  const quoted = line.slice(line.indexOf('“') + 1, line.lastIndexOf('”'));
  assert.ok(quoted.endsWith('…') && quoted.length <= 300 && quoted.length > 290 && long.startsWith(quoted.slice(0, -1)), `${quoted.length}: ${quoted.slice(-20)}`);
  assert.deepEqual(world.discord.refused, []);
});

test('a Dossier put back whose rewrite fails reopens with the version it had, and its run isn’t tried again', async (t) => {
  const world = await dayPosted(t, [CODEMIND], (config) => {
    config.walkthroughs.on = false;
  });
  const v1 = productPost(world).messages[0]!;
  rejudges(world, CODEMIND.postId, { fit: 5, notAProduct: false, reason: 'a build service for teams' });
  await correct(world, 'Codemind', 'Not how I code.');
  await world.assistant.whenIdle();
  assert.equal(productPost(world).closed, true);
  world.model.dossier = () => 'none';

  rejudges(world, CODEMIND.postId, { fit: 8, notAProduct: false, reason: 'your coding agent hands off tasks over MCP; free allowance to start' });
  await correct(world, 'Codemind', 'Worth it after all.');
  await world.assistant.whenIdle();

  const back = productPost(world);
  assert.equal(back.closed, false);
  assert.equal(back.messages[0]!.text, v1.text, 'the version it had');
  assert.equal(world.model.dossierRuns.length, 2, 'one rewrite was tried');
  assert.ok(world.logs.some((l) => l.event === 'dossier.put-back-unwritten'));
  assert.deepEqual(world.discord.refused, []);
});

test('Add Offer takes at most 5 Offers from the person, and a Correct pop-up sent once a newer version has come is refused', async (t) => {
  const world = await dayPosted(t, [CODEMIND], (config) => {
    config.walkthroughs.on = false;
  });
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  for (const n of [1, 2, 3, 4, 5]) assert.ok(updateOf((await addOffer(world, { what: `Offer ${n} from the Launch page`, code: `PH${n}` })).sent), `Offer ${n} is kept`);
  const sixth = await addOffer(world, { what: 'Offer 6 from the Launch page' });
  assert.equal(sixth.sent.data?.content, 'A Dossier takes at most 5 Offers from you, and this one has them.');
  await world.assistant.whenIdle();
  assert.equal(productPost(world).messages[0]!.text.split('\n')[1], '**Open** · fit 8 · Mon Oct 12 · 6 Offers');

  // Two Correct pop-ups opened on v1; the first sent brings v2, and the second is then refused.
  world.model.dossier = TOPUPS_OPEN;
  const post = productPost(world);
  const opened = await Promise.all([tapDossier(world, 'Correct'), tapDossier(world, 'Correct')]);
  const [first, second] = opened.map((reply) => popupOf(reply)!);
  const send = (popup: SeenPopup, what: string) =>
    world.discord.submitPopup({ userId: PERSON, customId: popup.customId, channelId: post.id, messageId: post.messages[0]!.id, fields: { [popup.fields[0]!.customId]: what } });
  await send(first!, 'Top-ups are open now.');
  await world.assistant.whenIdle();
  const refused = await send(second!, 'Something else.');
  assert.equal(refused.data?.content, 'The Dossier changed since you opened Correct: it is v2 now. Correct again.');
  assert.equal(world.model.dossierRuns.length, 2, 'only the first Correction was written');
  assert.deepEqual(world.discord.refused, []);
});

test('a waiting Walkthrough prepared again after a Dossier Correction keeps the value the person set with Edit', async (t) => {
  const company = { type: 'text', name: 'company', label: 'Company', required: false, autocomplete: null, links: [] };
  const form = CODEMIND.signup!.forms![0]!;
  const withCompany = { ...CODEMIND, signup: { ...CODEMIND.signup!, forms: [{ ...form, fields: [...form.fields, company] }] } };
  const world = await walkthroughPut(t, withCompany);
  await world.advanceTo('2026-10-12T16:30:00Z'); // 09:30 PDT
  const v1 = cardIn(world);
  const line = v1.lines.find((l) => l.text.startsWith('**Company** · '))!;
  const popup = popupOf(await world.discord.tap({ userId: PERSON, customId: line.button!.customId, channelId: NEEDS_YOU, messageId: v1.id }))!;
  await world.discord.submitPopup({ userId: PERSON, customId: popup.customId, channelId: NEEDS_YOU, messageId: v1.id, fields: { [popup.fields[0]!.customId]: 'Acme' } });
  await world.assistant.whenIdle();
  assert.ok(cardIn(world).text.split('\n').includes('**Company** · Acme'), 'v2, the person’s Edit');
  // The signup page now asks for a team size too, so the run prepares it again, and leaves Company empty, as a plain run does.
  world.browser.page({
    ...withCompany.signup,
    forms: [{ ...withCompany.signup.forms[0]!, fields: [...withCompany.signup.forms[0]!.fields, { ...company, name: 'team', label: 'Team size' }] }],
  });
  world.model.dossier = TOPUPS_OPEN;

  await correctDossier(world, 'Top-ups are open now.');
  await world.assistant.whenIdle();

  const v3 = cardIn(world);
  assert.ok(v3.text.startsWith(`<@${PERSON}> **Walkthrough v3 · Codemind**\n`), v3.text);
  const fields = v3.text.split('\n');
  assert.ok(fields.includes('**Company** · Acme'), 'the person’s value stays');
  assert.ok(fields.includes('**Team size** · left empty'), v3.text);
  assert.deepEqual(world.discord.refused, []);
});
