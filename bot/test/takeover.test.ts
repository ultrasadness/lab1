// Taking over a Registration from the phone (#60): Take over on a card has the browser service mint the token of the
// session's view, and the card becomes a link to it with Continue · no account made and I submitted. Continue sends the
// page back to a fill run, which fills the password again by reference, and plain code presses under a new *intended*
// mark; I submitted leaves it awaiting verification, anchored on the submit the browser service saw; neither by the
// 24-hour close counts as submitted, and hands it off. Each revokes the token, and Stop waits until the Takeover ends
// (settled by the person on #60). Each test reads what Discord, the browser, Gmail, GitHub and the log saw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEEDS_YOU, PERSON, PRODUCTS_FORUM, type World } from './harness/world.ts';
import { approve, walkthroughPut, WITH_PASSWORD } from './harness/walkthrough-day.ts';
import { finish, type FillTurn, type FillStep } from './harness/fake-model.ts';
import { updateOf } from './harness/fake-discord.ts';
import { until } from './harness/miner-day.ts';
import { offDiscord } from './harness/discord-cut.ts';
import { logged, registrationFile, standing, statusOf, tags, tapCard } from './harness/registration-views.ts';
import type { FakePage } from './harness/fake-browser.ts';
import type { Mail } from './harness/fake-gmail.ts';
import type { FixtureProduct } from './harness/dossier-fixtures.ts';

const SIGNUP = WITH_PASSWORD.signup!;
const PLUS_ADDRESS = 'you+codemind@gmail.com';
const VIEW = 'https://takeover.ts.net:8444/takeover.html?path=websockify%3Ftoken%3D';

/** The person's cards in #needs-you after the Walkthrough's own, which is the first. */
const laterCards = (world: World) => world.discord.cards(NEEDS_YOU).slice(1);

/** The Registration's id among the browser service's sessions, by which the person's hand in the view is named. */
const registrationOf = (world: World) => world.browser.sessions.at(-1)!.registration.split('-')[0]!;

/** A time this many seconds after 01:00 PDT on Oct 12, when `walkthroughPut` leaves the clock. */
const at = (seconds: number) => new Date(Date.parse('2026-10-12T08:00:00Z') + seconds * 1000);

/** The verification links the Product received, read through a call so that an assertion on them narrows nothing. */
const linksOpened = (world: World) => world.browser.linksOpened.map((l) => l.url);

/** Whether a fill run's turn is its finish alone. */
const finishes = (turns: FillTurn[]) => turns.length === 1 && (turns[0] as FillStep).tool === 'finish';

/**
 * Codemind's Registration, its first fill run filling the page and then stopping at `stop` in place of the button,
 * with each later run filling as the Walkthrough says.
 */
async function waiting(t: { after(fn: () => Promise<void>): void }, stop: Record<string, unknown> = { result: 'wall', wall: 'bot-check' }, product: FixtureProduct = WITH_PASSWORD, before?: (world: World) => void): Promise<World> {
  const world = await walkthroughPut(t, product, { before });
  const plain = world.model.fill;
  world.model.fill = (run, snapshot) => {
    const turns = plain(run, snapshot);
    return world.model.fillRuns.indexOf(run) === 0 && finishes(turns) ? [finish(stop)] : turns;
  };
  await approve(world);
  await world.assistant.whenIdle();
  return world;
}

/** The person taps Take over on the card waiting for them, and the bot does what follows the tap. */
async function takeOver(world: World, card = 1) {
  const reply = await tapCard(world, card, 'Take over');
  await world.assistant.whenIdle();
  return reply;
}

test('Take over mints a token, and its card becomes a link to the view, with Continue · no account made and I submitted', async (t) => {
  for (const [name, stop, buttons, from] of [
    ['a bot check', { result: 'wall', wall: 'bot-check' }, ['Take over', 'Hand off', 'Stop'], 'a bot check on page 1'],
    ['a stuck fill run', { result: 'stuck', reason: 'no-button' }, ['Take over', 'Hand off', 'Stop'], 'page 1, stuck: the page shows no button to press'],
    ['a phone check', { result: 'wall', wall: 'phone' }, ['Hand off', 'Take over', 'Stop'], 'a phone check on page 1'],
  ] as const) {
    await t.test(name, async (t) => {
      const world = await waiting(t, stop);
      assert.deepEqual(laterCards(world)[0]!.buttons.map((b) => b.label), buttons, "the card's route, as #10 orders it");

      const reply = await takeOver(world);

      const [minted, ...more] = world.browser.takeovers;
      assert.deepEqual(more, []);
      assert.equal(minted!.revokedAt, null, 'the token is live');
      const card = updateOf(reply)!;
      assert.match(card.text, new RegExp(`^<@\\d+> \\*\\*Takeover · Codemind\\*\\*\\nYou took over at ${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\. \\*\\*Open the view\\*\\* shows`));
      assert.match(card.text, /Tap the keyboard button in the view's side bar to type/);
      assert.deepEqual(
        card.buttons.map((b) => [b.label, b.url ?? null]),
        [
          ['Open the view', `${VIEW}${minted!.token}`],
          ['Continue · no account made', null],
          ['I submitted', null],
        ],
      );
      assert.equal(laterCards(world).length, 1, 'the card turned in place: no new card');
      assert.deepEqual(laterCards(world)[0]!.buttons.map((b) => b.label), ['Open the view', 'Continue · no account made', 'I submitted']);
      assert.equal(standing(world), `taken over by you, at ${from}`);
      assert.deepEqual(statusOf(world).buttons, [], 'neither Stop nor Correct while the Takeover goes on');
      assert.deepEqual(tags(world), ['Needs you']);
      assert.deepEqual(logged(world, 'registration.taken-over').map((l) => [l.from, l.page]), [['at-wall', 1]]);
      assert.ok(!JSON.stringify(world.logs).includes(minted!.token), 'no log line holds the token');
      assert.deepEqual(world.browser.presses, []);
    });
  }
});

test("Stop and Correct wait until the Takeover ends, and Take over asked again answers the same link", async (t) => {
  const world = await waiting(t);
  const [post] = world.discord.forumPosts(PRODUCTS_FORUM);
  const stop = statusOf(world).buttons.find((b) => b.label === 'Stop')!.customId;
  const correct = statusOf(world).buttons.find((b) => b.label === 'Correct')!.customId;
  const takeOverId = laterCards(world)[0]!.buttons.find((b) => b.label === 'Take over')!.customId;
  await takeOver(world);

  for (const customId of [stop, correct]) {
    const reply = await world.discord.tap({ userId: PERSON, customId, channelId: post!.id, messageId: statusOf(world).id });
    assert.match(reply.data!.content!, /^A Takeover is going on: end it first with Continue · no account made or I submitted/);
  }
  assert.equal(standing(world), 'taken over by you, at a bot check on page 1');

  // A tap on the card's Take over that Discord showed before it turned answers the same link.
  const again = await world.discord.tap({ userId: PERSON, customId: takeOverId, channelId: NEEDS_YOU, messageId: laterCards(world)[0]!.id });
  assert.equal(world.browser.takeovers.length, 1);
  assert.equal(updateOf(again)!.buttons[0]!.url, `${VIEW}${world.browser.takeovers[0]!.token}`);
});

test('Continue revokes the token, the password is filled again by reference, a fill run reads the page with the field the person filled, and plain code presses under a new intended mark', async (t) => {
  const world = await waiting(t);
  await takeOver(world);
  // The person fills the company the Walkthrough left empty, in the view.
  world.browser.personFills(registrationOf(world), 'company', 'Acme Holdings');

  const reply = await tapCard(world, 1, 'Continue · no account made');
  assert.match(updateOf(reply)!.text, /^✓ Codemind · Continue tapped [^·]+: no account made · <#\d+>$/);
  await world.assistant.whenIdle();

  assert.notEqual(world.browser.takeovers[0]!.revokedAt, null, 'the token is revoked');
  const [, second, ...more] = world.model.fillRuns;
  assert.equal(more.length, 0);
  assert.match(second!.prompt, /The person took this page over from their phone, and said nothing was submitted\. The page may have cleared the password: if it shows a password field, fill it again with fill_secret before you name a button\./);
  assert.match(second!.fillReplies[0]!.reply, /^f3 · text · filled with \[person\] · label: Company$/m, "the fill run sees the person's field by its mark");
  assert.ok(!second!.fillReplies.some((r) => r.reply.includes('Acme Holdings')), 'and never its value');
  assert.ok(second!.fillReplies.some((r) => r.tool === 'fill_secret' && /^Filled/.test(r.reply)), 'the password is filled again');

  const [item] = world.bitwarden.items;
  assert.deepEqual(
    world.browser.presses.map((p) => p.values),
    [{ email: PLUS_ADDRESS, password: item!.login.password, company: 'Acme Holdings' }],
    'the page check accepts what the person filled, and plain code presses once',
  );
  assert.equal(logged(world, 'registration.press-intended').length, 1);
  assert.deepEqual(logged(world, 'registration.takeover-ended').map((l) => l.how), ['continue']);
  assert.match(standing(world), /awaiting verification$/);
});

test('Continue after a final press whose form still showed means no account was made: the page is filled and pressed again under a new intended mark', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD);
  await approve(world);
  await world.assistant.whenIdle();
  await world.advanceTo(at(10).toISOString()); // the same form still shows 10 seconds after the press
  const [notice] = laterCards(world);
  assert.deepEqual(notice!.buttons.map((b) => b.label), ['Take over', 'Hand off']);

  await takeOver(world);
  assert.equal(standing(world), 'taken over by you, at the form still showing 10 seconds after “Create account” was pressed');
  await tapCard(world, 1, 'Continue · no account made');
  await world.assistant.whenIdle();

  const [item] = world.bitwarden.items;
  assert.equal(world.browser.presses.length, 2, 'pressed again');
  assert.equal(world.browser.presses[1]!.values.password, item!.login.password);
  assert.equal(logged(world, 'registration.press-intended').length, 2, 'each press under a mark of its own');
  assert.match(world.model.fillRuns[1]!.prompt, /fill it again with fill_secret/);
  assert.match(standing(world), /awaiting verification$/);
});

/** The page the person's submit leads to, and the link the Product mails. */
const CHECK_EMAIL: FakePage = { url: 'https://app.codemindhq.dev/check-email', title: 'Check your email', text: `We sent a link to ${PLUS_ADDRESS}.` };
const LINK = 'https://app.codemindhq.dev/verify-email?token=Qm3xZ8pL2vR9tN4kW7yBc5';
const linkMail = (when: Date): Mail => ({
  from: 'Codemind <hello@codemindhq.dev>',
  to: PLUS_ADDRESS,
  subject: 'Confirm your Codemind address',
  text: `Confirm your address: ${LINK}\nThe link expires in 10 minutes.`,
  receivedAt: when.toISOString(),
});

/** Delivers a mail to the Signup mailbox, then moves the clock 5 s past its receipt, for the bot's next read. */
async function deliver(world: World, mail: Mail): Promise<void> {
  world.gmail.deliver(mail);
  await world.advanceTo(new Date(Date.parse(mail.receivedAt!) + 5000).toISOString());
}

test('I submitted leaves it awaiting verification, its window anchored on the submit the browser saw: a link 20 s after it is opened, though I submitted came 90 s after', async (t) => {
  const product = { ...WITH_PASSWORD, signup: { ...SIGNUP, next: CHECK_EMAIL.url } };
  const world = await waiting(t, { result: 'wall', wall: 'bot-check' }, product, (w) => {
    w.browser.page(CHECK_EMAIL);
    w.browser.page({ url: LINK, title: 'Address confirmed', text: 'Your address is confirmed.' });
  });
  await takeOver(world);
  const registration = registrationOf(world);

  await world.advanceTo(at(30).toISOString());
  world.browser.personSubmits(registration, at(30));
  // The mail comes while the person is still in the view: it waits for the Takeover's end, and no mail run reads it.
  await deliver(world, linkMail(at(50)));
  assert.deepEqual(linksOpened(world), []);
  assert.deepEqual(world.model.runs.filter((r) => r.kind === 'mail'), []);

  await world.advanceTo(at(120).toISOString());
  const reply = await tapCard(world, 1, 'I submitted');
  assert.match(updateOf(reply)!.text, /^✓ Codemind · I submitted tapped [^·]+ · <#\d+>$/);
  await world.assistant.whenIdle();

  assert.notEqual(world.browser.takeovers[0]!.revokedAt, null, 'the token is revoked');
  assert.deepEqual(linksOpened(world), [LINK], 'plain code opened the link by reference');
  assert.deepEqual(logged(world, 'registration.verification-mail').map((l) => [l.delaySeconds, l.way]), [[20, 'link']]);
  assert.deepEqual(world.browser.presses, [], 'plain code pressed nothing: the person submitted');
  assert.equal(world.browser.personSubmitted.length, 1);
  assert.match(standing(world), /\*\*registered\*\*$/);
  assert.match(registrationFile(world), /^- 2026-10-12 01:00 PT · submitted by you in a Takeover at a bot check on page 1, as you\+codemind@gmail\.com$/m);
  assert.deepEqual(logged(world, 'registration.takeover-ended').map((l) => [l.how, l.submittedAt]), [['submitted', at(30).toISOString()]]);
});

test("I submitted with no submit the browser saw puts the verification mail to the person, since nothing anchors its window", async (t) => {
  const world = await waiting(t);
  await takeOver(world);
  await world.advanceTo(at(20).toISOString());
  await tapCard(world, 1, 'I submitted');
  await world.assistant.whenIdle();
  assert.match(statusOf(world).text, /The browser didn't see you submit a form in your Takeover, so its verification mail goes to you\./);

  await deliver(world, { ...linkMail(at(40)) });

  assert.deepEqual(linksOpened(world), [], 'plain code opens nothing');
  const card = laterCards(world).at(-1)!;
  assert.match(card.text, /^<@\d+> \*\*Verify Codemind in Gmail\*\*\n.*The Assistant didn't use it: the browser didn't see the form submitted in your Takeover, so it isn't known when it was\./);
  assert.deepEqual(logged(world, 'registration.verification-mail').map((l) => l.way), ['person']);
});

test('a Takeover that ends with neither button by its 24-hour close counts as submitted: it is handed off, and its token revoked', async (t) => {
  const world = await waiting(t);
  await takeOver(world);
  const [session] = world.browser.openSessions;

  await world.advanceTo('2026-10-13T08:00:00Z');
  await world.assistant.whenIdle();

  assert.equal(standing(world), '**handed off** to you: your Takeover at a bot check on page 1 ended with neither Continue nor I submitted, so it counts as submitted');
  assert.notEqual(world.browser.takeovers[0]!.revokedAt, null, 'the token is revoked');
  assert.ok(!world.browser.openSessions.includes(session!), 'its session closed');
  assert.deepEqual(tags(world), ['handed off']);
  const [takeover, handoff] = laterCards(world);
  assert.match(takeover!.text, /^✓ Codemind · handed off to you · <#\d+>$/);
  assert.match(handoff!.text, /^<@\d+> \*\*Hand off · Codemind\*\*\nYour Takeover at a bot check on page 1 ended with neither Continue nor I submitted, so it counts as submitted: the account may exist\.\n1\. Open https:\/\/app\.codemindhq\.dev\/ and log in as `you\+codemind@gmail\.com`/);
  assert.match(registrationFile(world), /^- 2026-10-13 01:00 PT · \*\*handed off\*\*: your Takeover at a bot check on page 1 ended with neither Continue nor I submitted$/m);
  assert.deepEqual(world.browser.presses, []);
});

test('a Takeover whose close falls while the bot is off Discord waits until 2 hours after its return, whose card names it', async (t) => {
  const world = await waiting(t);
  await takeOver(world);
  // Its close is due at 01:00 PDT Oct 13, 24 hours on.
  await world.advanceTo('2026-10-13T06:58:00Z');
  const back = await offDiscord(world);
  await world.stepThrough('2026-10-13T09:00:00Z', 5);
  assert.doesNotMatch(standing(world), /handed off/, 'no close while the person can’t answer');

  await back();
  assert.match(world.discord.cards(NEEDS_YOU).at(-1)!.text, /^- Registration \*\*Codemind\*\* in <#\d+> is taken over by you: the Takeover closes at 04:00 PT\.$/m);
  await world.stepThrough('2026-10-13T10:55:00Z', 5);
  assert.doesNotMatch(standing(world), /handed off/);
  await world.advanceTo('2026-10-13T11:00:00Z');
  await world.assistant.whenIdle();
  assert.match(standing(world), /^\*\*handed off\*\* to you: your Takeover/);
});

test("an end the browser service can't take yet keeps the Takeover, and nothing is filled, until a later pass revokes the token", async (t) => {
  const world = await waiting(t);
  await takeOver(world);
  world.browser.down = true;
  await tapCard(world, 1, 'Continue · no account made');
  await world.assistant.whenIdle();

  assert.equal(standing(world), 'taken over by you, at a bot check on page 1');
  assert.match(statusOf(world).text, /Continue was tapped, and is being carried out\./);
  assert.equal(world.model.fillRuns.length, 1, 'no fill run while the token may be live');
  assert.equal(world.browser.takeovers[0]!.revokedAt, null);

  world.browser.down = false;
  await world.advanceTo(at(5 * 60).toISOString());
  await world.assistant.whenIdle();
  assert.notEqual(world.browser.takeovers[0]!.revokedAt, null);
  assert.equal(world.model.fillRuns.length, 2);
  assert.match(standing(world), /awaiting verification$/);
});

test("a Takeover from the 10-second notice that ends with neither button closes 24 hours after the final press, handed off", async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD);
  await approve(world);
  await world.assistant.whenIdle();
  await world.advanceTo(at(10).toISOString());
  await takeOver(world);

  await world.advanceTo('2026-10-13T08:00:00Z');
  await world.assistant.whenIdle();
  assert.match(standing(world), /^\*\*handed off\*\* to you: your Takeover at the form still showing 10 seconds after “Create account” was pressed ended with neither Continue nor I submitted/);
  assert.notEqual(world.browser.takeovers[0]!.revokedAt, null, 'the token is revoked');
  assert.deepEqual(world.browser.openSessions, []);
  assert.equal(world.browser.presses.length, 1, 'nothing is pressed again');
});

test('two taps of Take over that cross keep one Takeover, and the token both answered stays live', async (t) => {
  const world = await waiting(t);
  const release = world.browser.pause('/session/takeover');
  const first = tapCard(world, 1, 'Take over');
  const second = tapCard(world, 1, 'Take over');
  await until(() => world.browser.requestsTo('/session/takeover') === 2);
  release();
  const replies = await Promise.all([first, second]);
  await world.assistant.whenIdle();

  const [minted, ...more] = world.browser.takeovers;
  assert.deepEqual(more, []);
  assert.equal(minted!.revokedAt, null, 'the link the card shows still connects');
  for (const reply of replies) assert.equal(updateOf(reply)!.buttons[0]!.url, `${VIEW}${minted!.token}`);
  assert.equal(standing(world), 'taken over by you, at a bot check on page 1');
});

test('a Take over that crosses a Hand off gives its token back, and one the browser service is too slow for, or whose session is gone, is refused', async (t) => {
  await t.test('crossing a Hand off', async (t) => {
    const world = await waiting(t);
    const release = world.browser.pause('/session/takeover');
    const taking = tapCard(world, 1, 'Take over');
    await until(() => world.browser.requestsTo('/session/takeover') === 1);
    await tapCard(world, 1, 'Hand off');
    release();
    const reply = await taking;
    await world.assistant.whenIdle();
    assert.match(reply.data!.content!, /^It has moved on since/);
    assert.notEqual(world.browser.takeovers[0]!.revokedAt, null, 'its token is given back');
    assert.match(standing(world), /\*\*handed off\*\* to you, at a bot check on page 1/);
  });

  await t.test('too slow', async (t) => {
    const world = await waiting(t);
    const release = world.browser.pause('/session/takeover');
    const reply = await tapCard(world, 1, 'Take over');
    release();
    await world.assistant.whenIdle();
    assert.match(reply.data!.content!, /^The browser service didn't open the view in time/);
    assert.ok(world.browser.takeovers.every((m) => m.revokedAt !== null), 'a token minted late is given back');
    assert.deepEqual(logged(world, 'registration.takeover-unminted').length, 1);
    assert.equal(standing(world), 'at a wall on page 1: bot-check', 'it still waits at its wall');
  });

  await t.test('its session gone', async (t) => {
    const world = await waiting(t);
    world.browser.loseSessions();
    const reply = await tapCard(world, 1, 'Take over');
    await world.assistant.whenIdle();
    assert.match(reply.data!.content!, /^Its browser session is gone, so there is nothing to take over/);
    assert.equal(world.browser.sessions.length, 2, 'nothing was pressed, so it opened again');
  });
});

test('Continue onto a page with no password field names its button without one, since there is none to fill again', async (t) => {
  const step2: FakePage = {
    url: 'https://app.codemindhq.dev/step-2',
    title: 'About you',
    text: 'About you',
    forms: [{ formElement: true, action: null, method: 'post', fields: [{ type: 'text', name: 'company', label: 'Company', required: false, autocomplete: null, links: [] }], submits: [{ label: 'Finish', disabled: false }], links: [] }],
  };
  const product = { ...WITH_PASSWORD, signup: { ...SIGNUP, next: step2.url } };
  const world = await waiting(t, { result: 'wall', wall: 'bot-check' }, product, (w) => w.browser.page(step2));
  await takeOver(world);
  // The person gets past the check and on to the next page in the view, then says nothing was made.
  world.browser.personSubmits(registrationOf(world), at(0));
  await tapCard(world, 1, 'Continue · no account made');
  await world.assistant.whenIdle();

  const [, second] = world.model.fillRuns;
  assert.match(second!.prompt, /if it shows a password field, fill it again/);
  assert.ok(!second!.fillReplies.some((r) => /fill the password field with fill_secret again first/.test(r.reply)), 'its button is not refused');
  assert.deepEqual(world.browser.presses.map((p) => p.button), ['Finish']);
});

test('I submitted moves on as "what happens on submit" says: a Product that logs straight in is registered, its session closed', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD, { change: (w) => ({ ...w, onSubmit: 'logged-in' }) });
  const plain = world.model.fill;
  world.model.fill = (run, snapshot) => {
    const turns = plain(run, snapshot);
    return world.model.fillRuns.indexOf(run) === 0 && finishes(turns) ? [finish({ result: 'wall', wall: 'bot-check' })] : turns;
  };
  await approve(world);
  await world.assistant.whenIdle();
  await takeOver(world);
  world.browser.personSubmits(registrationOf(world), at(0));
  await tapCard(world, 1, 'I submitted');
  await world.assistant.whenIdle();

  assert.match(standing(world), /\*\*registered\*\*$/);
  assert.deepEqual(world.browser.openSessions, []);
  assert.deepEqual(logged(world, 'registration.takeover-ended').map((l) => l.state), ['registered']);
});

test('a verification mail after a Takeover closed with neither button is put to the person, and makes it registered', async (t) => {
  const world = await waiting(t);
  await takeOver(world);
  await world.advanceTo('2026-10-13T08:00:00Z');
  await world.assistant.whenIdle();
  assert.match(standing(world), /^\*\*handed off\*\*/);

  await deliver(world, linkMail(new Date('2026-10-13T09:00:00Z')));
  assert.match(standing(world), /\*\*registered\*\* · verify it in Gmail$/);
  assert.match(laterCards(world).at(-1)!.text, /^<@\d+> \*\*Verify Codemind in Gmail\*\*/);
  assert.deepEqual(linksOpened(world), [], 'its session is closed, so plain code opens nothing');
});

test('after I submitted, the search starts at the first submit the browser saw, and each mail is measured from the latest submit before it', async (t) => {
  const product = { ...WITH_PASSWORD, signup: { ...SIGNUP, next: CHECK_EMAIL.url } };
  const world = await waiting(t, { result: 'wall', wall: 'bot-check' }, product, (w) => {
    w.browser.page(CHECK_EMAIL);
    w.browser.page({ url: LINK, title: 'Address confirmed', text: 'Your address is confirmed.' });
  });
  await takeOver(world);
  const registration = registrationOf(world);
  world.browser.personSubmits(registration, at(0));
  await deliver(world, linkMail(at(20)));
  // A second form, such as an onboarding one, after the mail came.
  await world.advanceTo(at(50).toISOString());
  world.browser.personSubmits(registration, at(50));
  await tapCard(world, 1, 'I submitted');
  await world.assistant.whenIdle();

  assert.deepEqual(linksOpened(world), [LINK]);
  assert.deepEqual(logged(world, 'registration.verification-mail').map((l) => [l.delaySeconds, l.way]), [[20, 'link']]);
});

test('I submitted on a Takeover from the 10-second notice, with no submit in the view, measures the mail from the final press before it', async (t) => {
  const product = { ...WITH_PASSWORD, signup: { ...SIGNUP } };
  const world = await walkthroughPut(t, product, { before: (w) => w.browser.page({ url: LINK, title: 'Address confirmed', text: 'Your address is confirmed.' }) });
  await approve(world);
  await world.assistant.whenIdle();
  await world.advanceTo(at(10).toISOString());
  await takeOver(world);
  await deliver(world, linkMail(at(30)));
  await world.advanceTo(at(60).toISOString());
  await tapCard(world, 1, 'I submitted');
  await world.assistant.whenIdle();

  assert.deepEqual(logged(world, 'registration.verification-mail').map((l) => [l.delaySeconds, l.way]), [[30, 'link']]);
  assert.doesNotMatch(statusOf(world).text, /didn't see you submit/);
});

test('a Take over while plain code reads a verification mail from Gmail keeps the session: the mail waits for the Takeover to end', async (t) => {
  const world = await walkthroughPut(t, WITH_PASSWORD, { before: (w) => w.browser.page({ url: LINK, title: 'Address confirmed', text: 'Your address is confirmed.' }) });
  await approve(world);
  await world.assistant.whenIdle();
  await world.advanceTo(at(10).toISOString()); // the 10-second notice
  const id = world.gmail.deliver(linkMail(at(20)));
  // The reader's own read goes through; plain code's read of it again waits on a slow Gmail.
  const release = world.gmail.pauseAfterReads(id, 1);
  const read = world.advanceTo(at(25).toISOString());
  await until(() => world.gmail.readsOf(id).length === 2);

  // The tap alone: the bot's work waits on that read until it is let go.
  await tapCard(world, 1, 'Take over');
  release();
  await read;
  await world.assistant.whenIdle();
  assert.equal(standing(world), 'taken over by you, at the form still showing 10 seconds after “Create account” was pressed');
  assert.deepEqual(linksOpened(world), [], 'plain code opened nothing while the person drives');
  assert.equal(world.browser.takeovers[0]!.revokedAt, null, 'the view stays open');
  assert.equal(logged(world, 'registration.verification-mail-left').length, 1);

  await world.advanceTo(at(40).toISOString());
  await tapCard(world, 1, 'I submitted');
  await world.assistant.whenIdle();
  assert.deepEqual(linksOpened(world), [LINK], 'its end lets plain code take the mail');
  assert.deepEqual(logged(world, 'registration.verification-mail').map((l) => [l.delaySeconds, l.way]), [[20, 'link']]);
});
