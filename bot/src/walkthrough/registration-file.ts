// A Product's `registration.md` in the Personal database (#33, ADR 0007): a view the bot writes from the live store,
// never read back. Until the Product has a Registration it says so, or why no Walkthrough is offered. Each Correction
// of its Walkthrough gets a line, with what came of its sort once that has settled, and each Approval gets one naming
// the Signup identity and the vault item then holding the password, never the password (ADR 0004). A vault item that
// replaces another gets a line, then the final press as *submitted*, and the outcome, in bold (#56), with how its
// verification mail was used or put to the person, and its hand-off for want of one (#58). Each amended Walkthrough
// approved gets a line naming what its page asked for, and each Edit of one a Correction's line (#115). An Approval that
// Start again's Approval followed keeps how it ended. A line, once written, says the same thing whatever happens after,
// and every date carries its year and zone (#37).
import { sortKey, sortNote } from '../rules/sorting.ts';
import { fullTime } from '../pacific.ts';
import { plain } from '../personal-database.ts';
import { handOffCause, type Refused, type Store } from '../store.ts';
import { acceptedTerms } from '../registration/amended.ts';
import { hasPasswordField, type Walkthrough } from './walkthrough.ts';

/** What a form refused, as a replacement item's notes and `registration.md` say it (ADR 0014). */
export const refusalText: Record<Refused, string> = { password: 'the form refused its password', plus: 'the form refused the + in its address' };

export const registrationPath = (rootDomain: string) => `products/${rootDomain}/registration.md`;

/** The file's content: its title, then where the Registration stands and its dated lines. */
export function registrationFile(title: string, state: { noWalkthrough: string | null; registered: boolean; lines: string[] }): string {
  const standing = state.registered ? [] : [state.noWalkthrough ? `No Registration: no Walkthrough, since ${state.noWalkthrough}.` : 'No Registration yet.'];
  return [
    `# ${title} · Registration`,
    '',
    '<!-- Appended by the bot at milestones from the live store. Edits here are not read back. -->',
    ...standing,
    ...(state.lines.length > 0 ? [...(standing.length > 0 ? [''] : []), ...state.lines.map((l) => `- ${l}`)] : []),
    '',
  ].join('\n');
}

/** The file as the store now has it, with its commit's message saying what changed. */
export function registrationFileOf(store: Store, productId: number, change: string): { path: string; content: string; message: string } {
  const product = store.product(productId)!;
  const { dossier } = store.latestDossier(productId)!;
  const dated: { at: string; line: string }[] = [];
  for (const c of store.walkthroughCorrectionsOf(productId)) {
    if (!c.doneAt) continue;
    const sort = sortNote(store.sortOf(sortKey('walkthrough', c.id)));
    // The person's Edit of a value an amended Walkthrough proposed is a Correction that made its next version (#115).
    if (store.amendment(productId, c.version)) {
      const line = `amended Walkthrough v${c.version} corrected by your Edit: ${plain(c.text)}, as v${c.redoneVersion}`;
      dated.push({ at: c.submittedAt, line: `${fullTime(new Date(c.submittedAt))} · ${line}${sort ? `; ${plain(sort)}` : ''}` });
      continue;
    }
    const came =
      c.ofApproved === 'after-final-press'
        ? ', which fixes only the record: the form was already submitted'
        : c.withdrawn
          ? `, so no Walkthrough is offered: ${plain(c.withdrawn)}`
          : c.unapplied
            ? `, which couldn't be applied: ${plain(c.unapplied)}`
            : `, prepared again as v${c.redoneVersion}`;
    dated.push({ at: c.submittedAt, line: `${fullTime(new Date(c.submittedAt))} · Walkthrough v${c.version} corrected: you wrote "${plain(c.text)}"${came}${sort ? `; ${plain(sort)}` : ''}` });
  }
  const registration = store.registration(productId);
  if (registration) {
    const r = registration;
    const { walkthrough } = store.walkthrough(productId, r.version)!;
    // Each vault item in turn: the one made at the first Approval with a password field, then each replacement.
    const items = [...r.replacedItems.map((x) => x.itemId), ...(r.vaultItemId ? [r.vaultItemId] : [])];
    const itemAt = (at: string) => items[r.replacedItems.filter((x) => x.at <= at).length];
    for (const a of store.walkthroughApprovals(productId)) {
      const approved = store.walkthrough(productId, a.version)?.walkthrough ?? walkthrough;
      const item = hasPasswordField(approved) ? itemAt(a.approvedAt) : undefined;
      const vaultItem = item ? ` · password in the Password vault, item ${item}` : '';
      const handedOff = a.version === r.version && handOffCause(r) === 'terms-ban' ? ' · handed off: its terms ban accounts made by a bot' : '';
      dated.push({ at: a.approvedAt, line: `${fullTime(new Date(a.approvedAt))} · Walkthrough v${a.version} approved · ${identityText(approved)}${vaultItem}${handedOff}` });
    }
    // Each amended Walkthrough approved, by what its page asked for (#115).
    for (const a of store.amendmentApprovals(productId)) {
      const amended = store.amendment(productId, a.version)?.amendment;
      if (!amended) continue;
      const asked = [
        ...amended.fields.map((f) => plain(f.label)),
        ...(acceptedTerms(amended).length > 0 ? [`the terms at ${acceptedTerms(amended).map((t) => t.href).join(' and ')}`] : []),
        ...(amended.host ? [`its host ${amended.host}`] : []),
      ];
      dated.push({ at: a.approvedAt, line: `${fullTime(new Date(a.approvedAt))} · amended Walkthrough v${a.version} approved: page ${amended.page} asked for ${asked.join(', ')}` });
    }
    for (const [i, replaced] of r.replacedItems.entries()) {
      const line = `${refusalText[replaced.refused]}: item ${items[i + 1]} in the Password vault replaces item ${replaced.itemId}, which stays there for you to delete`;
      dated.push({ at: replaced.at, line: `${fullTime(new Date(replaced.at))} · ${line}` });
    }
    for (const ended of r.history) dated.push({ at: ended.endedAt, line: `${fullTime(new Date(ended.endedAt))} · **abandoned**: ${plain(ended.endNote)}` });
    const address = r.plainAddress ? walkthrough.identity.plainAddress : walkthrough.identity.plusAddress;
    // A form the person submitted in a Takeover (#60), by I submitted or by a Takeover that ended with neither button,
    // unless plain code's final press came before it, which stays the submit.
    const how = r.takeover?.ended?.how;
    const byTakeover = how === 'submitted' || (how === 'closed' && r.takeover!.fromState !== 'awaiting-verification') ? r.takeover : null;
    if (r.submittedAt && byTakeover) {
      const seen = byTakeover.ended!.how === 'submitted' && !byTakeover.ended!.submittedAt && byTakeover.fromState !== 'awaiting-verification' ? " · the browser didn't see a form submitted" : '';
      dated.push({ at: r.submittedAt, line: `${fullTime(new Date(r.submittedAt))} · submitted by you in a Takeover at ${plain(byTakeover.from)}, as ${address}${seen}` });
    } else if (r.submittedAt) {
      const uncertain = r.uncertain ? ` · it isn't known whether the press went through (${plain(r.uncertain)}), so it counts as pressed` : '';
      dated.push({
        at: r.submittedAt,
        line: `${fullTime(new Date(r.submittedAt))} · submitted: pressed "${plain(r.button ?? 'its button')}" on ${walkthrough.signupHost}, as ${address}${uncertain}`,
      });
    }
    // A Takeover's close keeps the time too, so that a later mail moves it on, and its own line says it (#60).
    if (r.handedOffAt && !r.handOff?.takeover) dated.push({ at: r.handedOffAt, line: `${fullTime(new Date(r.handedOffAt))} · **handed off**: submitted; no verification mail yet` });
    if (r.handOff?.takeover) {
      dated.push({ at: r.handOff.at, line: `${fullTime(new Date(r.handOff.at))} · **handed off**: your Takeover at ${plain(r.handOff.from)} ended with neither Continue nor I submitted` });
    } else if (r.handOff) {
      dated.push({ at: r.handOff.at, line: `${fullTime(new Date(r.handOff.at))} · **handed off** by you, at ${plain(r.handOff.from)}` });
    }
    // Each Submit tap is an Approval of one page as its screenshot showed it (#59, ADR 0007).
    for (const a of store.submitTapApprovals(productId)) {
      dated.push({ at: a.approvedAt, line: `${fullTime(new Date(a.approvedAt))} · Submit tapped: you approved a page as its screenshot showed it (fingerprint ${a.versionHash.slice(0, 12)})` });
    }
    const v = store.verification(productId);
    // Only a state and a date from the mail, never what it says or why plain code didn't use it (ADR 0010).
    if (v?.way === 'person') {
      dated.push({ at: v.receivedAt, line: `${fullTime(new Date(v.receivedAt))} · verification mail came${v.spam ? ', in Spam' : ''}, and you verify it in Gmail` });
    } else if (v?.doneAt) {
      const how = v.way === 'code' ? `filled the emailed code and pressed "${plain(v.button ?? 'its button')}"` : 'opened the verification link';
      const uncertain = v.uncertain ? ` · it isn't known whether that went through (${plain(v.uncertain)}), so it counts as done` : '';
      dated.push({ at: v.doneAt, line: `${fullTime(new Date(v.doneAt))} · verified: plain code ${how}${uncertain}` });
    }
    // Done on a Handoff card makes it *registered* with no verification mail used (#59).
    const byYou = r.state === 'registered' && !v && handOffCause(r) ? ': you finished it on your own device' : '';
    if (r.endedAt && (r.state === 'registered' || r.state === 'waitlisted')) dated.push({ at: r.endedAt, line: `${fullTime(new Date(r.endedAt))} · **${r.state}**${byYou}` });
    if (r.endedAt && r.state === 'abandoned') dated.push({ at: r.endedAt, line: `${fullTime(new Date(r.endedAt))} · **abandoned**: ${plain(r.endNote ?? 'nothing submitted')}` });
  }
  dated.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const content = registrationFile(plain(product.title), {
    noWalkthrough: store.noWalkthrough(productId)?.why ?? null,
    registered: Boolean(registration),
    lines: dated.map((d) => d.line),
  });
  return { path: registrationPath(product.rootDomain), content, message: `Registration file: ${dossier.name.trim()} (${product.rootDomain}), ${change}` };
}

/** The Signup identity as the Walkthrough approved it: its names, if it has any, and its plus-address. */
function identityText(w: Walkthrough): string {
  const value = (key: string) => w.fields.find((f) => f.key === key)?.value ?? null;
  const first = value('first-name');
  const last = value('last-name');
  const name = value('full-name') ?? ([first, last].filter(Boolean).join(' ') || null);
  return `${name ? `${plain(name)}, ` : ''}${w.identity.plusAddress}`;
}
