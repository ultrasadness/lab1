// A Takeover through the socket and the view (#60): each session's own display and VNC server, the token minted for
// its view and revoked at the Takeover's end or the session's close, the fields the person fills in the view, and the
// form they submit there, as the browser service sees it. The person's side is an RFB client over websockify, as
// noVNC on the iPhone is (test/vnc.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approved, browser, containerId, ok, openSession, received, refused, run } from './harness.ts';
import { connectView, getView } from './vnc.ts';

const page = 'http://acme.test/session/takeover';
// Where the test page's big field and button sit on the display: below Chrome's toolbar, inside each whatever its height.
const NICKNAME = { x: 500, y: 330 };
const JOIN = { x: 500, y: 660 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until the view's connection ends, failing the test after the limit. */
async function dropsWithin(closed: Promise<void>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), ms)));
  const outcome = await Promise.race([closed.then(() => 'dropped' as const), late]);
  clearTimeout(timer);
  assert.equal(outcome, 'dropped', `the open view was still connected ${ms / 1000} s after the revoke`);
}

test('the view serves upstream noVNC 1.7.0, with the page a Takeover link opens', async () => {
  const pkg = await getView('/package.json');
  assert.equal(pkg.status, 200);
  assert.equal(JSON.parse(pkg.body).version, '1.7.0');
  const takeover = await getView('/takeover.html');
  assert.equal(takeover.status, 200);
  assert.ok(takeover.body.includes('src="takeover.js"'), 'the Takeover page loads its script');
  assert.ok(takeover.body.includes('noVNC_keyboard_button'), "the Takeover page keeps noVNC's keyboard button");
  // No token-shaped mark for a token never minted.
  assert.equal((await getView('/ended/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).status, 404);
});

test("taking over mints a token whose view shows that session's own display alone, 1280 wide, and the person drives", async (t) => {
  const first = await openSession(t, page);
  const second = await openSession(t, page);

  const { token } = await ok(browser().takeOver(first));
  const { token: other } = await ok(browser().takeOver(second));
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(token, other);
  // Asking again while the Takeover goes on answers the same link.
  assert.equal((await ok(browser().takeOver(first))).token, token);

  const view = await connectView(token);
  const otherView = await connectView(other);
  t.after(() => {
    view.close();
    otherView.close();
  });
  assert.equal(view.width, 1280);
  assert.ok(view.height >= 800, `the display is ${view.width}x${view.height}`);
  assert.notEqual(view.name, otherView.name, 'each view shows a display of its own');

  // While the person drives, neither a fill run nor plain code acts.
  assert.equal(await refused(browser().snapshot(first)), 'not-driving');
  assert.equal(await refused(browser().plainSnapshot(first)), 'not-driving');
});

test('ending a Takeover drops its open view, and its revoked token is refused; a new Takeover gets a new one', async (t) => {
  const session = await openSession(t, page);
  const { token } = await ok(browser().takeOver(session));
  const view = await connectView(token);
  t.after(() => view.close());

  const end = await ok(browser().endTakeover(session));
  assert.deepEqual([end.submittedAt, end.submits], [null, []]);
  await dropsWithin(view.closed, 5_000);
  await assert.rejects(connectView(token), /refused|closed/);
  // The page of a link that can't reconnect says its Takeover has ended.
  assert.equal((await getView(`/ended/${token}`)).status, 200);
  // Nobody drives once it ends.
  assert.equal(await refused(browser().snapshot(session)), 'not-driving');
  // websockify logged each connection by its path, the token in it cut.
  const { out } = await run('docker', ['logs', containerId()]);
  assert.match(out, /websockify: .*\[token\]/);
  assert.ok(!out.includes(token), "the service's log holds no token");

  const { token: again } = await ok(browser().takeOver(session));
  assert.notEqual(again, token);
  const next = await connectView(again);
  next.close();
});

test("a session's close revokes its token, and drops its view", async (t) => {
  const session = await openSession(t, page);
  const { token } = await ok(browser().takeOver(session));
  const view = await connectView(token);
  t.after(() => view.close());

  await ok(browser().closeSession(session));
  await dropsWithin(view.closed, 5_000);
  await assert.rejects(connectView(token), /refused|closed/);
  assert.equal((await getView(`/ended/${token}`)).status, 200);
});

test('a field the person types into in the view shows as [person], and the page check accepts it', async (t) => {
  const session = await openSession(t, page);
  const { snapshot } = await ok(browser().snapshot(session));
  const [email, nickname] = snapshot.forms[0]!.fields;
  assert.deepEqual([email?.label, nickname?.label], ['Email', 'Nickname']);
  await ok(browser().fill(session, email!.ref!, 'email', 'sam+acme@gmail.com'));
  // The nickname is required, and the Walkthrough gives it no value, so the check fails before the Takeover.
  await ok(browser().drive(session, 'plain-code'));
  assert.deepEqual((await ok(browser().check(session, approved))).failures.map((f) => `${f.rule} ${f.field}`), ['invalid Nickname']);

  const { token } = await ok(browser().takeOver(session));
  const view = await connectView(token);
  t.after(() => view.close());
  await view.click(NICKNAME.x, NICKNAME.y);
  await view.type('Sammy');
  // The keys go through the VNC server and X to Chrome, and a busy machine is slow at it: give them time to arrive.
  await sleep(2_000);
  await ok(browser().endTakeover(session));

  await ok(browser().drive(session, 'plain-code'));
  const after = await ok(browser().plainSnapshot(session));
  assert.deepEqual(
    after.snapshot.forms[0]!.fields.map((f) => `${f.label} ${f.filled ?? 'not filled'}`),
    ['Email email', 'Nickname [person]'],
  );
  assert.ok(!JSON.stringify(after.snapshot).includes('Sammy'), "the snapshot shows no value the person typed");
  const { pass, failures } = await ok(browser().check(session, approved));
  assert.deepEqual({ pass, failures }, { pass: true, failures: [] });
});

test("a value the page's own script changes while the person drives isn't theirs, and fails the check", async (t) => {
  const session = await openSession(t, `${page}?script`);
  const { snapshot } = await ok(browser().snapshot(session));
  await ok(browser().fill(session, snapshot.forms[0]!.fields[0]!.ref!, 'email', 'sam+acme@gmail.com'));

  const { token } = await ok(browser().takeOver(session));
  const view = await connectView(token);
  t.after(() => view.close());
  await view.click(NICKNAME.x, NICKNAME.y);
  await view.type('Sammy');
  await sleep(2_000);
  await ok(browser().endTakeover(session));

  await ok(browser().drive(session, 'plain-code'));
  const after = await ok(browser().plainSnapshot(session));
  assert.deepEqual(
    after.snapshot.forms[0]!.fields.map((f) => `${f.label} ${f.filled ?? 'not filled'}`),
    ['Email email', 'Nickname [person]'],
  );
  const { failures } = await ok(browser().check(session, approved));
  assert.deepEqual(failures.map((f) => `${f.rule} ${f.field}`), ['unapproved-value Email']);
});

test('a choice the person makes in a list the page builds from divs shows as [person], and the page check accepts it', async (t) => {
  const session = await openSession(t, `${page}?combobox`);
  const { token } = await ok(browser().takeOver(session));
  const view = await connectView(token);
  t.after(() => view.close());
  await view.click(NICKNAME.x, NICKNAME.y); // the plan's combobox, in the nickname's place
  await sleep(300);
  await view.click(JOIN.x, JOIN.y); // its option, opened over the Join button
  await sleep(2_000);
  await ok(browser().endTakeover(session));

  await ok(browser().drive(session, 'plain-code'));
  const after = await ok(browser().plainSnapshot(session));
  assert.deepEqual(
    after.snapshot.forms.flatMap((f) => f.fields).map((f) => `${f.label} ${f.filled ?? 'not filled'}`),
    ['Email not filled', 'Plan [person]'],
  );
  const { pass, failures } = await ok(browser().check(session, approved));
  assert.deepEqual({ pass, failures }, { pass: true, failures: [] });
});

test("a field the person fills on a page they moved on to in the view shows as [person], whatever the session filled before", async (t) => {
  const session = await openSession(t, `${page}?first`);
  const { snapshot } = await ok(browser().snapshot(session));
  await ok(browser().fill(session, snapshot.forms[0]!.fields[0]!.ref!, 'email', 'sam+acme@gmail.com'));

  const { token } = await ok(browser().takeOver(session));
  const view = await connectView(token);
  t.after(() => view.close());
  await view.click(JOIN.x, JOIN.y); // on to the next page, a document of its own
  await sleep(2_000);
  await view.click(NICKNAME.x, NICKNAME.y);
  await view.type('Sammy');
  await sleep(2_000);
  await ok(browser().endTakeover(session));

  await ok(browser().drive(session, 'plain-code'));
  const after = await ok(browser().plainSnapshot(session));
  assert.deepEqual(
    after.snapshot.forms[0]!.fields.map((f) => `${f.label} ${f.filled ?? 'not filled'}`),
    ['Email not filled', 'Nickname [person]'],
  );
});

test('a password the person types in the view is removed from later snapshots by its exact value, as a Secret the session filled is', async (t) => {
  const session = await openSession(t, `${page}?password`);
  const { token } = await ok(browser().takeOver(session));
  const view = await connectView(token);
  t.after(() => view.close());
  await view.click(NICKNAME.x, NICKNAME.y);
  await view.type('swordfish42');
  await sleep(2_000);
  await ok(browser().endTakeover(session));

  await ok(browser().drive(session, 'plain-code'));
  const { snapshot } = await ok(browser().plainSnapshot(session));
  assert.match(snapshot.text, /You typed \[password\]/, 'the page echoed it, and the snapshot shows its mark');
  assert.ok(!JSON.stringify(snapshot).includes('swordfish42'), 'the snapshot holds no password the person typed');
});

test('a form the person submits in the view is seen the moment it goes, and the end of the Takeover answers when', async (t) => {
  const session = await openSession(t, page);
  const { token } = await ok(browser().takeOver(session));
  const view = await connectView(token);
  t.after(() => view.close());
  await view.click(NICKNAME.x, NICKNAME.y);
  await view.type('Sam');

  const before = new Date().toISOString();
  await view.click(JOIN.x, JOIN.y);
  let posted = false;
  for (let i = 0; i < 50 && !posted; i++) {
    posted = (await received()).some((r) => r.url === '/api/session/takeover' && r.form.some(([k, v]) => k === 'nickname' && v === 'Sam'));
    if (!posted) await sleep(200);
  }
  assert.ok(posted, "the Product's server never got the form");
  const after = new Date().toISOString();

  const { submittedAt, submits } = await ok(browser().endTakeover(session));
  assert.ok(submittedAt && submittedAt >= before && submittedAt <= after, `seen at ${submittedAt}, between ${before} and ${after}`);
  assert.deepEqual(submits, [submittedAt], 'its submit event and its POST are one submit');
  // Ending it again answers the same.
  assert.deepEqual(await ok(browser().endTakeover(session)), { ok: true, submits, submittedAt });
  // A new Takeover counts its submits afresh.
  await ok(browser().takeOver(session));
  assert.deepEqual((await ok(browser().endTakeover(session))).submits, []);
});
