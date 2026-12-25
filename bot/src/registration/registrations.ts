// Filling and pressing a Registration (#56, #11, ADR 0005, ADR 0006, ADR 0007, ADR 0014). Once a Walkthrough is
// approved, its Registration waits *queued* for one of the browser service's 5 sessions, which opens at the signup URL.
// Each page then gets a fill run, a Pi run that acts only through the fixed actions: the bot carries each one out on the
// session, supplying the approved value its key names, and the password by reference. The run ends by naming a button,
// a wall or why it is stuck, with the Rules it applied. Plain code takes it from there:
// - a named button: the page check, then the press, under an *intended* mark written right before it and marked *done*
//   after. A button whose label starts with Continue or Next leads to the next page's fill run, unless plain code's own
//   read of the page it led to shows no form with a visible field: that press was the final one. A page plain code
//   can't read leaves the press uncertain. Any other label is final;
// - after the final press the Registration moves on from the Walkthrough's "what happens on submit", and no model reads
//   its pages again;
// - a wall, a failed check, or more than 5 pages leaves it waiting on the person, its session open, with a card in
//   #needs-you that offers its route (#59, `cards.ts`): a Submit tap, whose Submit plain code presses on the page the
//   person saw, or Hand off; a wall nothing can get past ends it *abandoned* at once;
// - a page that newly asks for something, a required field with no approved value, other terms or another host, and a
//   page a fill run finds off the session's domains, get an amended Walkthrough (#115, `amended.ts`), which a
//   registration-role run proposes values for in the lane; its Approval has the page filled again in the same session,
//   adding a host it approves off the session's domains to them, and the person's Edit of a value is a Correction;
// - a form that refuses the password gets a new one, and one that refuses `+` the plain address, each in a new vault
//   item, and the page is filled again under the same Approval, its next fill run filling that field first;
// - a session lost before any press opens again at page 1; one lost after a press leaves it waiting on the person,
//   since a new session would press that button again (settled by the person on #56);
// - Take over on a card (#60) has the browser service mint the token of the session's view, and the card becomes the
//   Takeover's: the link, Continue · no account made and I submitted. Continue sends the page back to a fill run, the
//   password refilled by reference, and plain code presses under a new *intended* mark, even after a final press; I
//   submitted leaves it awaiting verification, its window anchored on the submit the browser service saw; neither by
//   the 24-hour close counts as submitted, and hands it off. Each revokes the token. Stop and Correct wait until the
//   Takeover ends (settled by the person on #60).
// Stop, on the status message or a card, writes a mark that the press's own store write checks, ends the fill run, and
// leaves the Registration *abandoned* with Start again, as does the close of one with nothing final pressed 24 hours
// after its Approval. Correct before the final press is Stop and a new version; after it, only
// the record changes. Everything a step needs is in the store, so a bot that stops picks up where it left off: a fill
// run that died is run again on the same page, a press that was intended and never marked done counts as pressed, and a
// session an outcome left open is closed.
import { keyHost } from '../root-domain.ts';
import { createHash } from 'node:crypto';
import type { BrowserService, CheckFailure, Refusal, Snapshot } from '../browser.ts';
import { inMinutes, type Clock } from '../clock.ts';
import type { Config } from '../config.ts';
import { asEdit, cut, escapeMarkdown, popup, text, type Button, type MediaGallery, type MessagePayload, type Section, type TextDisplay } from '../discord/components.ts';
import { refused, type DiscordRest, type Upload } from '../discord/rest.ts';
import { shortTime } from '../pacific.ts';
import type { Dossiers } from '../dossier/dossiers.ts';
import { errorText, type Log } from '../log.ts';
import { CORRECTION_FIELD } from '../miner/corrections.ts';
import type { NeedsYou } from '../needs-you.ts';
import { PasswordVaultUnavailable, type PasswordVault } from '../password-vault.ts';
import type { PersonalDatabase } from '../personal-database.ts';
import type { PiRunner } from '../pi-runs.ts';
import { NoProviderLeft } from '../providers.ts';
import { checkRulesApplied, type Rule } from '../rules/rules.ts';
import { unrecorded } from '../rules/sort-run.ts';
import {
  BEFORE_FINAL_PRESS,
  beforeFinalPress,
  type PressMark,
  type Refill,
  type Refused,
  type HandOff,
  type Takeover,
  type TakeoverFrom,
  type RegistrationCard,
  type RegistrationChange,
  type RegistrationState,
  type Replacement,
  type StoredRegistration,
  type Store,
  type WaitsOn,
} from '../store.ts';
import { refusalText, registrationFileOf } from '../walkthrough/registration-file.ts';
import { standingOf } from '../walkthrough/standing.ts';
import { cardText } from '../walkthrough/card.ts';
import { PROFILE_PATH } from '../walkthrough/prompt.ts';
import { hasPasswordField, VALUE_CHARS, type Walkthrough } from '../walkthrough/walkthrough.ts';
import type { Tapped } from '../walkthrough/walkthroughs.ts';
import {
  amendable,
  amendedCard,
  amendedCopy,
  amendedEditable,
  amendedEditId,
  amendedEditPopup,
  amendedHosts,
  amendedWalkthrough,
  amendmentHash,
  amendmentPrompt,
  askedOf,
  AMENDED_EDIT_FIELD,
  amendedFits,
  hostOn,
  readAmendment,
  shownOf,
  type Amendment,
  type AmendedShown,
  type StoredAmendment,
} from './amended.ts';
import {
  cardAction,
  cardFits,
  cardMadeFor,
  dueCard,
  endedText,
  endsAtOnce,
  forAmended,
  handoffCard,
  shrunkLine,
  signInProvider,
  stillShowingCard,
  submitTapCard,
  takeOverPlace,
  takeoverCard,
  takeoverLink,
  waitingCard,
  waitingFrom,
  type CardAction,
  type CardInput,
} from './cards.ts';
import { fillKeys, fillPrompt, snapshotText, type FillKey } from './fill-prompt.ts';
import { registrationAction, registrationStatus, type StatusInput } from './status.ts';
import type { Waiting } from '../discord-returns.ts';

/** After this many pages a Registration goes to the person (ADR 0006). */
const MAX_PAGES = 5;
/** How many fill runs one page gets under one Approval: the first, and one for each refusal answered or run that died. */
const FILL_RUNS_PER_PAGE = 3;
/** How many sessions one Approval may open: the first, and one for each session lost before any press. */
const SESSIONS_PER_APPROVAL = 3;
/** A button with such a label leads to a next page (#56); any other is the final press. */
const NEXT_PAGE = /^\s*(continue|next)\b/i;
/**
 * The refusals of a press that mean nothing was pressed: each is made before the click begins (browser/src/sessions.ts).
 * Any other answer, or none, may be a press.
 */
export const NOT_PRESSED = ['check-failed', 'changed', 'not-pressable', 'blocked', 'off-domain', 'stale', 'not-allowed', 'not-driving', 'bad-request', 'unknown-session'];
/** The page after a press is read once it has held still this long, or as it stands at the limit (CODING_STANDARDS.md). */
export const SETTLE = { stillMs: 1_500, readMs: 500, limitMs: 5_000 };
/** How long what Discord, GitHub or the browser service didn't take waits before it is tried again: a showing, a notice, a close. */
const RETRY_MINUTES = 5;
/** How long after its Approval a Registration with nothing final pressed closes *abandoned* (#11, #59). */
export const CLOSE_MS = 24 * 60 * 60_000;
/**
 * The states the 24-hour close reaches: each before the final press but one with a press under way, whose outcome
 * decides first, and which the lane moves on before the close comes round again.
 */
const CLOSABLE = BEFORE_FINAL_PRESS.filter((s) => s !== 'pressing');
/** How many times a page that changed before its Submit tap's screenshot is checked again before it gets Hand off alone. */
const RECHECKS = 2;
/** The largest screenshot a Submit tap sends: Discord refuses a bot's upload past 10 MiB. */
const SCREENSHOT_BYTES = 8 * 1024 * 1024;
/** How many sign-ins an `oauth-only` wall names, each at most this long. */
const PROVIDERS = { max: 6, chars: 40 };
/** A sign-in's name as a fill run may give it: words alone, never a link, since it reaches Discord and git (ADR 0006). */
const PROVIDER_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .,'&+()-]*$/u;

const WALLS = ['bot-check', 'oauth-only', 'phone', 'blocked', 'card', 'free-email', 'invite-only'];
// A required field with no approved value is no reason to stop: the page check finds it, and puts it to the person as
// an amended Walkthrough (#115).
const STUCK = ['password-refused', 'plus-refused', 'no-button', 'page-error', 'other'];
const ACTIVE: RegistrationState[] = ['filling', 'checking', 'pressing', 'queued'];
/** The states that hold no session: an outcome, or the Handoff its terms ask for. */
const ENDED: RegistrationState[] = ['registered', 'waitlisted', 'handed-off', 'abandoned'];
const EVERY: RegistrationState[] = ['held', 'queued', 'filling', 'checking', 'pressing', 'check-failed', 'at-wall', 'in-takeover', 'awaiting-verification', ...ENDED];

/** How a fill run ended its page, with the Rules it applied. */
type Finish = (
  | { result: 'button'; ref: string; label: string }
  | { result: 'wall'; wall: string; note: string | null; providers?: string[] }
  | { result: 'stuck'; reason: string; note: string | null }
) & {
  rulesApplied: string[];
};

/** The fill run now going on, and what its actions need. */
interface FillRun {
  productId: number;
  session: string;
  keys: FillKey[];
  /** The password, for a fill by reference; undefined when the Walkthrough has no password field. */
  password: string | undefined;
  /** What the form refused that this run hasn't filled again yet. It names no button until it has. */
  refill: Set<Refill>;
  /** The latest snapshot's buttons, by ref. */
  buttons: Map<string, string>;
  finish: Finish | null;
  /** Whether the session answered that it is gone. */
  sessionLost: boolean;
  /** The host of a page the session found off its domains, which goes to the person as an amended Walkthrough (#115). */
  offDomain: string | null;
  /** Whether the latest snapshot showed a password field, which a refill of the password needs. */
  passwordShown: boolean;
}

/** Who tapped, and on which message, as an Approval keeps it (ADR 0007). */
interface TapInteraction {
  messageId: string | undefined;
  userId?: string;
  interactionId?: string;
}

/** A card as `NeedsYou.post` takes it. */
type CardBuilt = { heading: string; body: (TextDisplay | Section | MediaGallery)[]; buttons: Button[]; files?: Upload[] };

/** Whether a step moved the Registration on, left it for a later try, or the Assistant stopped. */
type Stepped = 'moved' | 'later' | 'stopped';

/** What a page a Continue or Next led to shows, as plain code reads it. */
type NextPage = 'form' | 'no-form' | 'unreadable';

export class Registrations {
  #config: Config;
  #store: Store;
  #browser: BrowserService;
  #pi: PiRunner;
  #discord: DiscordRest;
  #needsYou: NeedsYou;
  #dossiers: Dossiers;
  #personalDatabase: PersonalDatabase;
  #passwordVault: PasswordVault;
  #fillsDue: () => void;
  #correctionsDue: () => void;
  #walkthroughsDue: () => void;
  #showApproval: (productId: number) => Promise<void>;
  #stoppedCard: (productId: number) => MessagePayload;
  #plainWork: (work: () => Promise<void>) => void;
  #finalPressed: (productId: number) => void;
  #takeoverSubmitted: (productId: number) => void;
  #clock: Clock;
  #log: Log;
  #filling: FillRun | undefined;
  /** Each Registration's password, read back for its fills, by the vault item holding it. In memory only. */
  #passwords = new Map<number, { itemId: string; value: string }>();
  /** Each Registration's showing under way, so that its edits go out in order. */
  #shows = new Map<number, Promise<void>>();
  /** What the Dossier's tags and `registration.md` last showed, since this bot started. */
  #standings = new Map<number, string>();
  #files = new Map<number, string>();
  /** The Registrations whose showing, or uncertain press's notice, Discord or GitHub didn't take: tried again shortly. */
  #unshown = new Set<number>();
  #cancelRetry: (() => void) | undefined;
  #submitsHeld: () => string | undefined;
  #closeTime: (due: Date) => Date;
  #takeoverCloseTime: (due: Date) => Date;
  /** Cancels the timer of the next 24-hour close. */
  #cancelClose: (() => void) | undefined;
  #stopped = false;

  constructor(options: {
    config: Config;
    store: Store;
    browser: BrowserService;
    pi: PiRunner;
    discord: DiscordRest;
    needsYou: NeedsYou;
    dossiers: Dossiers;
    personalDatabase: PersonalDatabase;
    passwordVault: PasswordVault;
    /** Queues the filling of each Registration now due, in the background lane. */
    fillsDue(): void;
    /** Queues the work of the Walkthrough Corrections sent, in the background lane. */
    correctionsDue(): void;
    /** Queues the preparation of each Walkthrough now due, in the background lane. */
    walkthroughsDue(): void;
    /** Shows a Registration whose Approval isn't shown yet: its card's line, its status message, the tags and git. */
    showApproval(productId: number): Promise<void>;
    /** What the card of an Approval held on Bitwarden becomes once the person stops it. */
    stoppedCard(productId: number): MessagePayload;
    /** Does plain-code work at once, outside the lane, such as showing again what Discord didn't take. */
    plainWork(work: () => Promise<void>): void;
    /** Called once a final press leaves a Registration awaiting verification, for the read 10 seconds on (#59). */
    finalPressed(productId: number): void;
    /** Called once I submitted leaves a Registration awaiting verification (#60), for its mail to be looked for. */
    takeoverSubmitted(productId: number): void;
    /** Why no form may be submitted now, if none may, as while a Gmail token is dead (#70). */
    submitsHeld(): string | undefined;
    /**
     * When a 24-hour close due then may happen: later while the bot is off Discord or a Gmail token is dead, or just after
     * (#70).
     */
    closeTime(due: Date): Date;
    /** When a Takeover's close due then may happen: later while the bot is off Discord, or just back on it (#70). */
    takeoverCloseTime(due: Date): Date;
    clock: Clock;
    log: Log;
  }) {
    this.#config = options.config;
    this.#store = options.store;
    this.#browser = options.browser;
    this.#pi = options.pi;
    this.#discord = options.discord;
    this.#needsYou = options.needsYou;
    this.#dossiers = options.dossiers;
    this.#personalDatabase = options.personalDatabase;
    this.#passwordVault = options.passwordVault;
    this.#fillsDue = options.fillsDue;
    this.#correctionsDue = options.correctionsDue;
    this.#walkthroughsDue = options.walkthroughsDue;
    this.#showApproval = options.showApproval;
    this.#stoppedCard = options.stoppedCard;
    this.#plainWork = options.plainWork;
    this.#finalPressed = options.finalPressed;
    this.#takeoverSubmitted = options.takeoverSubmitted;
    this.#submitsHeld = options.submitsHeld;
    this.#closeTime = options.closeTime;
    this.#takeoverCloseTime = options.takeoverCloseTime;
    this.#clock = options.clock;
    this.#log = options.log;
  }

  stop(): void {
    this.#stopped = true;
    this.#cancelRetry?.();
    this.#cancelClose?.();
  }

  #now(): string {
    return this.#clock.now().toISOString();
  }

  // ---------- The lane's job ----------

  /**
   * Closes each session an outcome left open, then moves each Registration that can move as far as it goes: those with
   * a session first, so that they free it, then the queued ones, oldest Approval first. Only a Registration whose
   * Approval is shown is moved, so that its status message, with Stop, is up before anything is filled. One that can't
   * go on for now, such as while all 5 sessions are taken or Bitwarden is unavailable, is left for a later try, and so
   * is one whose step failed and a session that didn't close. Returns whether one is left.
   */
  async work(): Promise<boolean> {
    this.#armClose();
    const unclosed = !(await this.#closeEnded());
    const later = new Set<number>();
    for (;;) {
      if (this.#stopped) return false;
      // A page that waits for its amended Walkthrough to be prepared needs a run, so it is the lane's too (#115).
      const due = this.#store.registrationsIn([...ACTIVE, 'check-failed']).filter((x) => x.shownAt !== null && !later.has(x.productId) && (x.state !== 'check-failed' || amendedDue(x)));
      const r = due.find((x) => x.state !== 'queued') ?? due[0];
      if (!r) break;
      let stepped: Stepped;
      try {
        stepped = await this.#step(r);
      } catch (error) {
        this.#log('registration.step-failed', { productId: r.productId, state: r.state, error: errorText(error) });
        stepped = 'later';
      }
      if (stepped === 'stopped') return false;
      if (stepped === 'later') later.add(r.productId);
    }
    // A press under way when its 24 hours ended, and refused since, leaves the Registration waiting: its close is due now.
    this.#armClose();
    return unclosed || later.size > 0;
  }

  async #step(r: StoredRegistration): Promise<Stepped> {
    // A press under way keeps a stopped Registration from being abandoned: what the press led to is settled first.
    if (r.state !== 'pressing' && (await this.#endedByStop(r.productId))) return 'moved';
    // While no form may be submitted, as while a Gmail token is dead, a Registration takes no session, and one under way
    // stops before its final press (#70): one waiting at its final button's check waits here, and a press under way is
    // still settled.
    const atFinal = r.state === 'checking' && !NEXT_PAGE.test(r.submitTap?.button.label ?? r.button ?? '');
    const held = r.state === 'queued' || atFinal ? this.#submitsHeld() : undefined;
    if (held) return this.#hold(r, held);
    switch (r.state) {
      case 'queued':
        return this.#open(r);
      case 'filling':
        return this.#fillPage(r);
      case 'checking':
        // The person's Submit on a Submit tap is pressed on the page it approved, and a page that changed before its
        // screenshot is checked again (#59). The tap is kept until the press is marked or the page waits again.
        if (r.submitTap) {
          const { fingerprint, button, rechecks } = r.submitTap;
          return this.#checkAndPress(r, this.#walkthroughOn(r, r.page), button.ref, button.label, fingerprint ? { approvedPage: fingerprint } : { recheck: rechecks ?? 1 });
        }
        // The bot stopped during the page check, so nothing was pressed: the page gets its fill run again.
        this.#save(r.productId, { state: 'filling' });
        return 'moved';
      case 'pressing':
        return this.#recoverPress(r);
      case 'check-failed':
        return this.#prepareAmendment(r);
      default:
        return 'later';
    }
  }

  /** Changes a Registration that hasn't been abandoned meanwhile. */
  #save(productId: number, change: RegistrationChange): void {
    this.#store.saveRegistration(productId, change);
  }

  /** What an Approval of a Registration approved: its Walkthrough version, and each amended Walkthrough approved under it (#115). */
  #approved(productId: number, version: number): { base: Walkthrough; amendments: Amendment[] } {
    return { base: this.#store.walkthrough(productId, version)!.walkthrough, amendments: this.#store.approvedAmendments(productId, version) };
  }

  /** The Walkthrough the Registration fills: its approved version, with what each amended Walkthrough approved under it adds. */
  #walkthrough(r: StoredRegistration): Walkthrough {
    const { base, amendments } = this.#approved(r.productId, r.version);
    return amendedWalkthrough(base, amendments);
  }

  /** The same, as one page is filled and checked: with the signup host approved for that page. */
  #walkthroughOn(r: StoredRegistration, page: number): Walkthrough {
    const { base, amendments } = this.#approved(r.productId, r.version);
    return { ...amendedWalkthrough(base, amendments), signupHost: hostOn(base, amendments, page) };
  }

  /** The domains the Registration's session holds: the Walkthrough's own, then each host an amended Walkthrough approved. */
  #domains(r: StoredRegistration): string[] {
    const { base, amendments } = this.#approved(r.productId, r.version);
    return [...new Set([...ownDomains(base), ...amendedHosts(amendments).map((h) => h.toLowerCase())])];
  }

  /** The hosts amended Walkthroughs approved that are off the Walkthrough's own domains, which its session is given. */
  #addedHosts(r: StoredRegistration): string[] {
    const { base, amendments } = this.#approved(r.productId, r.version);
    return amendedHosts(amendments).filter((h) => !onDomains(h.toLowerCase(), ownDomains(base)));
  }

  /**
   * Whether the Registration is *abandoned*, by a Stop or a Correction acted on now, or before. A press under way keeps
   * a stopped one from being abandoned, since its outcome decides.
   */
  async #endedByStop(productId: number): Promise<boolean> {
    const r = this.#store.registration(productId)!;
    if (r.stopAt && r.state !== 'abandoned') await this.#abandon(productId);
    return this.#store.registration(productId)!.state === 'abandoned';
  }

  /** Opens the Registration's session at the signup URL, if one of the 5 is free. */
  async #open(r: StoredRegistration): Promise<Stepped> {
    const w = this.#walkthrough(r);
    const n = r.sessionsOpened + 1;
    if (n > SESSIONS_PER_APPROVAL) return this.#wait(r.productId, 'at-wall', { kind: 'stuck', reason: 'session-lost', note: null });
    // A session an earlier Approval left open, as when its close failed before Start again, is closed first.
    if (r.sessionId && !(await this.#close(r.productId, r.sessionId))) return this.#hold(r, "its earlier session didn't close");
    // The session's name is kept before it is asked for, so one whose answer never came is never asked for again.
    this.#save(r.productId, { sessionsOpened: n });
    const domains = this.#domains(r);
    let opened;
    try {
      opened = await this.#browser.openSession({ registration: `${r.productId}-v${r.version}-${n}`, url: w.startUrl, domains });
    } catch (error) {
      // A service the request never reached opened nothing, so that session's name is free again.
      if (unreached(error)) this.#save(r.productId, { sessionsOpened: n - 1 });
      this.#log('registration.session-unopened', { productId: r.productId, kind: 'unreachable', message: errorText(error) });
      return this.#hold(r, "the browser service can't be reached");
    }
    if (!opened.ok) {
      if (opened.error.kind !== 'already-open') this.#save(r.productId, { sessionsOpened: n - 1 });
      this.#log('registration.session-unopened', { productId: r.productId, kind: opened.error.kind, message: opened.error.message });
      const why = opened.error.kind === 'full' ? 'all 5 browser sessions are in use' : `its signup page won't open (${opened.error.kind})`;
      return this.#hold(r, why);
    }
    // The session is kept at once, so that it is closed whatever comes next.
    this.#store.saveRegistration(r.productId, { sessionId: opened.session }, { evenIfAbandoned: true });
    // A Stop while the session opened has abandoned the Registration, so the session it got is closed.
    if (await this.#endedByStop(r.productId)) {
      await this.#close(r.productId, opened.session);
      return 'moved';
    }
    this.#save(r.productId, { state: 'filling', page: 1, fillRuns: 0, refill: [], waitsOn: null });
    this.#log('registration.session-opened', { productId: r.productId, version: r.version, url: w.startUrl });
    await this.#show(r.productId);
    return 'moved';
  }

  /** One fill run on the Registration's page, then what its finish asks for. */
  async #fillPage(r: StoredRegistration): Promise<Stepped> {
    const { productId } = r;
    const w = this.#walkthroughOn(r, r.page);
    const product = this.#store.product(productId)!;
    const session = r.sessionId!;
    if (r.fillRuns >= FILL_RUNS_PER_PAGE) return this.#wait(productId, 'at-wall', { kind: 'stuck', reason: 'fill-runs-spent', note: null });
    const noProvider = this.#pi.noProviderLeft('registration');
    if (noProvider) return this.#hold(r, noProvider);
    let password: string | undefined;
    try {
      if (r.replacementIntended) await this.#makeReplacement(r, w);
      if (hasPasswordField(w)) password = await this.#password(this.#store.registration(productId)!, w);
    } catch (error) {
      if (!(error instanceof PasswordVaultUnavailable)) throw error;
      // Fills by reference are held while Bitwarden is unavailable (ADR 0004), and no run is spent.
      this.#log('password-vault.unavailable', { productId, why: error.message });
      return this.#hold(r, 'Bitwarden is unavailable');
    }
    // A host an amended Walkthrough approved off the session's domains is added to them (#115); adding one it has is
    // nothing, so a session that opened before the Approval, or again since, holds each.
    for (const host of this.#addedHosts(r)) {
      const added = await this.#browser.addDomain(session, host);
      if (!added.ok) return this.#sessionRefused(r, added.error);
    }
    const driven = await this.#browser.drive(session, 'fill-run');
    if (!driven.ok) return this.#sessionRefused(r, driven.error);
    this.#save(productId, { waitsOn: null });
    await this.#show(productId);

    const now = this.#store.registration(productId)!;
    const run: FillRun = {
      productId,
      session,
      keys: fillKeys(w, now.plainAddress),
      password,
      refill: new Set(now.refill),
      buttons: new Map(),
      finish: null,
      sessionLost: false,
      offDomain: null,
      passwordShown: false,
    };
    this.#filling = run;
    let result;
    try {
      result = await this.#pi.run({
        kind: 'fill',
        role: 'registration',
        item: product.rootDomain,
        prompt: fillPrompt({ walkthrough: w, page: r.page, plainAddress: now.plainAddress, refill: now.refill }),
        onAction: (action, _runId, rules) => this.#act(run, action, rules),
      });
    } catch (error) {
      if (!(error instanceof NoProviderLeft)) throw error;
      // No provider served it, so it spent nothing and counts as no fill run.
      return this.#hold(r, error.message);
    } finally {
      this.#filling = undefined;
    }
    // A fill run counts towards the page's bound once it is over, but one the Assistant stopped as it shut down, or
    // that a crash cut off, doesn't, as a Dossier's doesn't (#100).
    if (result.outcome !== 'stopped') this.#save(productId, { fillRuns: r.fillRuns + 1 });
    const { finish } = run;
    this.#log('registration.fill-run', {
      productId,
      page: r.page,
      runId: result.runId,
      outcome: result.outcome,
      finish: finish?.result ?? null,
      ...(finish && finish.result !== 'button' ? { why: finish.result === 'wall' ? finish.wall : finish.reason } : {}),
      ...(finish ? { rulesApplied: finish.rulesApplied } : {}),
    });
    if (await this.#endedByStop(productId)) return 'moved';
    if (result.outcome === 'stopped') return 'stopped';
    const after = this.#store.registration(productId)!;
    // A session that is gone makes whatever the run finished with moot.
    if (run.sessionLost) return this.#sessionLost(after);
    // So does a page off the session's domains, which goes to the person as an amended Walkthrough naming its host (#115),
    // unless it is a sign-in provider's, which is #10's `oauth-only` wall (settled by the person on #115).
    if (run.offDomain) {
      const provider = signInProvider(run.offDomain);
      if (provider) return this.#wait(productId, 'at-wall', { kind: 'wall', wall: 'oauth-only', note: null, providers: [provider] });
      return this.#wait(productId, 'check-failed', offDomainWait(run.offDomain));
    }
    if (!finish) {
      // A fill run that died, or ended with no finish, is run again on the same page under the same Approval (#11).
      await this.#browser.drive(session, 'none').catch(() => {});
      return 'moved';
    }
    if (finish.result === 'button') return this.#checkAndPress(after, w, finish.ref, finish.label);
    if (finish.result === 'wall') {
      return this.#wait(productId, 'at-wall', { kind: 'wall', wall: finish.wall, note: finish.note, ...(finish.providers ? { providers: finish.providers } : {}) });
    }
    // Neither a refused password nor a refused `+` is a wall (#10): plain code answers it, and the page is filled again.
    if (finish.reason === 'password-refused' && hasPasswordField(w) && after.vaultItemId) {
      this.#intendReplacement(after, 'password');
      this.#save(productId, { refill: [...new Set<Refill>([...after.refill, 'password'])] });
      this.#log('registration.password-refused', { productId, page: r.page });
      return 'moved';
    }
    if (finish.reason === 'plus-refused' && !after.plainAddress) {
      if (hasPasswordField(w) && after.vaultItemId) this.#intendReplacement(after, 'plus');
      this.#save(productId, { plainAddress: true, refill: [...new Set<Refill>([...after.refill, 'email'])] });
      this.#log('registration.plus-refused', { productId, page: r.page });
      return 'moved';
    }
    return this.#wait(productId, 'at-wall', { kind: 'stuck', reason: finish.reason, note: finish.note });
  }

  // ---------- The fixed actions ----------

  /**
   * Carries out one fixed action of the fill run on the Registration's session. The model names refs and keys; the
   * approved value of a key, and the password, come from here. A refusal says what to do next, and never a value.
   */
  async #act(run: FillRun, action: unknown, rules: readonly Rule[]): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
    const a = (typeof action === 'object' && action !== null ? action : {}) as Record<string, unknown>;
    const name = typeof a.action === 'string' ? a.action : '';
    const refuse = (error: string) => {
      this.#log('registration.action', { productId: run.productId, action: name, ok: false, why: error });
      return { ok: false as const, error };
    };
    const registration = this.#store.registration(run.productId);
    if (this.#filling !== run || !registration || registration.stopAt || registration.state !== 'filling') return refuse('This Registration was stopped. Reply with one short line and stop.');
    if (run.finish) return refuse('The page is finished already. Reply with one short line and stop.');
    if (run.offDomain) return refuse(OFF_DOMAIN);
    const ref = (value: unknown) => (typeof value === 'string' && /^[a-z]\d+$/.test(value) ? value : undefined);
    const key = (wanted: FillKey['action']) => {
      const found = run.keys.find((k) => k.key === a.key);
      if (!found) return `No key ${JSON.stringify(a.key)} is approved. The keys are: ${run.keys.map((k) => k.key).join(', ') || 'none'}.`;
      if (found.action !== wanted) return `The key ${found.key} goes in with ${found.action}.`;
      return found;
    };
    try {
      let answer: { ok: true } | { ok: false; error: Refusal };
      let done = 'Done.';
      switch (name) {
        case 'snapshot': {
          const shot = await this.#browser.snapshot(run.session, 'fill-run');
          if (shot.ok) {
            run.buttons = new Map(shot.snapshot.forms.flatMap((f) => f.submits.flatMap((b) => (b.ref ? [[b.ref, b.label] as const] : []))));
            run.passwordShown = shot.snapshot.forms.some((f) => f.fields.some((x) => x.type === 'password'));
            done = snapshotText(shot);
          }
          answer = shot;
          break;
        }
        case 'fill': {
          const field = ref(a.field);
          const k = key('fill');
          if (!field) return refuse('fill takes a field ref from the latest snapshot, such as f1.');
          if (typeof k === 'string') return refuse(k);
          answer = await this.#browser.fill(run.session, field, k.key, k.value!);
          if (answer.ok && k.of === 'email') run.refill.delete('email');
          done = `Filled ${field} with ${k.key}.`;
          break;
        }
        case 'choose': {
          const field = ref(a.field);
          const k = key('choose');
          if (!field) return refuse('choose takes a field ref from the latest snapshot, such as f1.');
          if (typeof k === 'string') return refuse(k);
          answer = await this.#browser.choose(run.session, field, k.key, k.value!);
          done = `Chose ${k.key} in ${field}.`;
          break;
        }
        case 'fill_secret': {
          const field = ref(a.field);
          if (!field) return refuse('fill_secret takes a field ref from the latest snapshot, such as f2.');
          // An emailed code is plain code's to fill, once there is one (#58).
          if (a.secret !== 'password') return refuse('No code is known for this page. Only the password is filled by reference here.');
          if (run.password === undefined) return refuse('The Walkthrough approves no password, so none is filled.');
          answer = await this.#browser.fillSecret(run.session, field, run.password);
          if (answer.ok) {
            run.refill.delete('password');
            run.refill.delete('password-again');
          }
          done = `Filled ${field} with the password, by reference.`;
          break;
        }
        case 'open': {
          const link = ref(a.link);
          if (!link) return refuse('open takes a link ref from the latest snapshot, such as l1.');
          answer = await this.#browser.open(run.session, link);
          done = `Opened ${link}. Take a snapshot to see the page.`;
          break;
        }
        case 'finish': {
          const finish = this.#finishOf(run, a, rules);
          if (typeof finish === 'string') return refuse(finish);
          run.finish = finish;
          // From here on the run drives nothing, whatever it calls next.
          await this.#browser.drive(run.session, 'none').catch(() => {});
          this.#log('registration.action', { productId: run.productId, action: name, ok: true });
          return { ok: true, message: 'Finished. Reply with one short line and stop.' };
        }
        default:
          return refuse(`No action ${JSON.stringify(name)}. The actions are snapshot, fill, fill_secret, choose, open and finish.`);
      }
      if (answer.ok) {
        this.#log('registration.action', { productId: run.productId, action: name, ok: true });
        return { ok: true, message: done };
      }
      if (gone(answer.error.kind)) run.sessionLost = true;
      // The page itself is off the session's domains: plain code puts it to the person, and the run is over (#115).
      if (answer.error.kind === 'off-domain' && answer.error.host) {
        run.offDomain = answer.error.host;
        return refuse(OFF_DOMAIN);
      }
      return refuse(`${answer.error.kind}: ${answer.error.message}`);
    } catch (error) {
      return refuse(`The browser can't be reached (${errorText(error)}). Call finish with result stuck and reason page-error.`);
    }
  }

  /** A finish as the run named it, or what is wrong with it, for the model to fix. */
  #finishOf(run: FillRun, a: Record<string, unknown>, rules: readonly Rule[]): Finish | string {
    const checked = checkRulesApplied({ record: { rulesApplied: a.rulesApplied } }, rules);
    if (!checked.ok) return checked.error;
    const rulesApplied = (checked.record as { record: { rulesApplied?: string[] } }).record.rulesApplied ?? [];
    const note = typeof a.note === 'string' && a.note.trim() ? a.note.replace(/\s+/g, ' ').trim().slice(0, 200) : null;
    if (a.result === 'button') {
      // The password a Takeover's Continue asks for again is refilled only where the page shows a field for it, as a
      // page the person moved on to may not (#60).
      const due = [...run.refill].filter((f) => f !== 'password-again' || run.passwordShown);
      if (due.length > 0) {
        const what = [...new Set(due.map((f) => (f === 'email' ? 'the email field with its key' : 'the password field with fill_secret')))];
        return `The form refused what it held before: fill ${what.join(' and ')} again first, then name the button.`;
      }
      const label = typeof a.button === 'string' ? run.buttons.get(a.button) : undefined;
      if (label === undefined) return `finish with result button names a button ref of the latest snapshot: ${[...run.buttons.keys()].join(', ') || 'it shows none, so finish stuck with reason no-button'}.`;
      return { result: 'button', ref: a.button as string, label, rulesApplied };
    }
    if (a.result === 'wall') {
      if (!WALLS.includes(String(a.wall))) return `wall must be one of ${WALLS.join(', ')}.`;
      if (a.wall !== 'oauth-only') return { result: 'wall', wall: String(a.wall), note, rulesApplied };
      // Whether Google is among them decides the route (#10), so the run names what the page offers.
      const providers = (Array.isArray(a.providers) ? a.providers : [])
        .flatMap((p) => (typeof p === 'string' ? [p.replace(/\s+/g, ' ').trim().slice(0, PROVIDERS.chars)] : []))
        .filter((p) => PROVIDER_NAME.test(p))
        .slice(0, PROVIDERS.max);
      if (providers.length === 0) return 'An oauth-only wall needs providers: the name of each sign-in the page offers, in words, such as "Google" or "GitHub".';
      return { result: 'wall', wall: 'oauth-only', note, providers, rulesApplied };
    }
    if (a.result === 'stuck') return STUCK.includes(String(a.reason)) ? { result: 'stuck', reason: String(a.reason), note, rulesApplied } : `reason must be one of ${STUCK.join(', ')}.`;
    return 'result must be button, wall or stuck.';
  }

  // ---------- The page check and the press ----------

  /**
   * Plain code checks the filled page, and presses the named button if it passes (ADR 0005). With `approvedPage`, the
   * fingerprint of the page a Submit tap approved, the values the person saw on it pass too. A page that changed since,
   * or before its Submit tap's screenshot (`recheck`), is checked again and never pressed: it waits for a new Submit
   * tap, which shows the person the page as it now stands, even when it now passes (#59).
   */
  async #checkAndPress(r: StoredRegistration, w: Walkthrough, ref: string, label: string, how: { approvedPage?: string; recheck?: number } = {}): Promise<Stepped> {
    const { approvedPage } = how;
    const { productId } = r;
    const session = r.sessionId!;
    this.#save(productId, { state: 'checking', button: label });
    await this.#show(productId);
    const driven = await this.#browser.drive(session, 'plain-code');
    if (!driven.ok) return this.#sessionRefused(r, driven.error);
    const request = {
      button: ref,
      signupHost: w.signupHost,
      terms: w.terms.map((t) => t.href),
      identity: [w.identity.plusAddress, w.identity.plainAddress],
      ...(approvedPage ? { approvedPage } : {}),
    };
    const button = { ref, label };
    const changed = () => {
      this.#log('registration.page-changed', { productId, page: r.page });
      return this.#checkAndPress(r, w, ref, label, { recheck: 0 });
    };
    const failed = (error: Refusal) => (gone(error.kind) ? this.#sessionLost(r) : this.#wait(productId, 'check-failed', refusedCheck(error, button)));
    const check = await this.#browser.check(session, request);
    if (!check.ok && check.error.kind === 'changed') return changed();
    if (!check.ok) return failed(check.error);
    this.#log('registration.checked', { productId, page: r.page, pass: check.pass, failures: check.failures.map((f) => f.rule), ...(approvedPage ? { submitTap: true } : {}) });
    if (!check.pass || how.recheck !== undefined) {
      // The page as it failed, by its fingerprint, is the only one its Submit tap's screenshot may show.
      const at = await this.#browser.fingerprint(session);
      if (!at.ok) return failed(at.error);
      const recheck = how.recheck !== undefined ? { rechecks: how.recheck, changed: true } : {};
      return this.#wait(productId, 'check-failed', { ...failedCheck(check.failures, button), page: at.fingerprint, ...recheck });
    }
    const fingerprint = await this.#browser.fingerprint(session);
    if (!fingerprint.ok) return failed(fingerprint.error);

    // The stop mark is checked in the same store write that marks the press intended, right before it (#11).
    const mark = {
      productId,
      version: r.version,
      session,
      page: r.page,
      button: label,
      fingerprint: fingerprint.fingerprint,
      shape: fingerprint.shape,
      final: !NEXT_PAGE.test(label),
      intendedAt: this.#now(),
    };
    // A Gmail token that died while the page was filled or checked holds the final press here.
    const held = mark.final ? this.#submitsHeld() : undefined;
    if (held) {
      // The page waits filled, and is filled again once submits go on: that run is the hold's, so the page gets back the
      // one it just spent. A Submit tap's page is pressed again as it approved, with no run.
      const now = this.#store.registration(productId)!;
      if (!now.submitTap) this.#save(productId, { fillRuns: Math.max(0, now.fillRuns - 1) });
      return this.#hold(now, held);
    }
    const id = this.#store.intendPress(mark);
    if (id === 'stopped') {
      await this.#endedByStop(productId);
      return 'moved';
    }
    this.#log('registration.press-intended', { productId, page: r.page, button: label, final: mark.final, press: id, session, fingerprint: mark.fingerprint.slice(0, 16) });
    // The status message says so while the press goes on; the press never waits on Discord.
    const shown = this.#show(productId);
    let pressed: { uncertain?: string } | { refusal: Refusal };
    try {
      const answer = await this.#browser.press(session, request);
      if (answer.ok) pressed = answer.uncertain ? { uncertain: answer.uncertain } : {};
      else if (NOT_PRESSED.includes(answer.error.kind)) pressed = { refusal: answer.error };
      else pressed = { uncertain: `the browser service answered ${answer.error.kind}` };
    } catch (error) {
      pressed = { uncertain: `the browser service gave no answer (${errorText(error)})` };
    }
    if ('refusal' in pressed) {
      // Only a refusal means nothing was pressed (ADR 0007), so only then is the mark taken back.
      this.#store.dropPress(id);
      this.#save(productId, { state: 'checking' });
      this.#log('registration.press-refused', { productId, page: r.page, press: id, kind: pressed.refusal.kind });
      await shown;
      if (await this.#endedByStop(productId)) return 'moved';
      if (pressed.refusal.kind === 'unknown-session') return this.#sessionLost(r);
      if (pressed.refusal.kind === 'changed' || pressed.refusal.check) return changed();
      return this.#wait(productId, 'check-failed', refusedCheck(pressed.refusal, button));
    }
    // Done is kept before anything else waits, so that only the press itself is ever uncertain.
    const uncertain = pressed.uncertain ?? null;
    this.#store.savePressDone(id, this.#now(), uncertain);
    this.#log('registration.pressed', { productId, page: r.page, button: label, press: id, ...(uncertain ? { uncertain } : {}) });
    await shown;
    return this.#afterPress(productId, { page: r.page, button: label, final: mark.final, uncertain });
  }

  /**
   * What a press that is done leads to. One whose outcome isn't known counts as pressed: the Registration waits for
   * verification, is never pressed again, and the person is told (ADR 0007). A final press moves it on from the
   * Walkthrough's "what happens on submit", and any other to the next page.
   */
  async #afterPress(productId: number, press: Pick<PressMark, 'page' | 'button' | 'final' | 'uncertain'>): Promise<Stepped> {
    const r = this.#store.registration(productId)!;
    const w = this.#walkthrough(r);
    if (press.uncertain) return this.#uncertainPress(productId, press, press.uncertain);
    let final = press.final;
    if (!final) {
      // Plain code reads the page the press led to, never a model: with no form left to fill, the account may exist.
      const next: NextPage = r.sessionId ? await this.#nextPage(r.sessionId) : 'unreadable';
      this.#log('registration.next-page', { productId, page: press.page + 1, next });
      // A page plain code can't read may be the account's, so the press counts as pressed (settled by the person on #56).
      if (next === 'unreadable') return this.#uncertainPress(productId, press, `the page "${press.button}" led to couldn't be read, so it isn't known whether that made the account`);
      final = next === 'no-form';
    }
    if (!final) {
      this.#save(productId, { state: 'filling', page: press.page + 1, fillRuns: 0, refill: [], waitsOn: null });
      // A Stop during a press that turned out not to be the final one ends the Registration now: nothing was submitted.
      if (await this.#endedByStop(productId)) return 'moved';
      if (press.page + 1 > MAX_PAGES) return this.#wait(productId, 'at-wall', { kind: 'wall', wall: 'too-many-pages', note: null });
      await this.#show(productId);
      return 'moved';
    }
    const state = ({ 'verification-email': 'awaiting-verification', waitlist: 'waitlisted', 'logged-in': 'registered' } as const)[w.onSubmit];
    const outcome = state !== 'awaiting-verification';
    const at = this.#now();
    // No fill reads the password once the form is submitted.
    this.#passwords.delete(productId);
    // One awaiting verification keeps its session, whose page plain code reads 10 seconds on (#59).
    this.#save(productId, { state, submittedAt: at, button: press.button, refill: [], waitsOn: null, ...(outcome ? { endedAt: at } : { stillCheck: 'due' }) });
    this.#log('registration.submitted', { productId, page: press.page, button: press.button, state });
    // A Correction sent during the press now fixes only the record.
    if (this.#store.registration(productId)!.stopCause === 'correct') this.#correctionsDue();
    // The session closes at the outcome (ADR 0006). One awaiting verification keeps its session for the code or link.
    if (outcome && r.sessionId) await this.#close(productId, r.sessionId);
    await this.#show(productId);
    if (!outcome) this.#finalPressed(productId);
    return 'moved';
  }

  /** A press that counts as pressed though its outcome isn't known: the Registration waits for verification, and the person is told. */
  async #uncertainPress(productId: number, press: Pick<PressMark, 'page' | 'button'>, uncertain: string): Promise<Stepped> {
    this.#passwords.delete(productId);
    this.#save(productId, { state: 'awaiting-verification', submittedAt: this.#now(), button: press.button, uncertain, refill: [], waitsOn: null, stillCheck: 'due' });
    this.#log('registration.uncertain-press', { productId, page: press.page, button: press.button, uncertain });
    // A Correction sent during the press now fixes only the record.
    if (this.#store.registration(productId)!.stopCause === 'correct') this.#correctionsDue();
    await this.#show(productId);
    await this.#tellUncertain(productId);
    this.#finalPressed(productId);
    return 'moved';
  }

  /**
   * What the session's page shows, read by plain code once the page has held still, so that a page still loading isn't
   * taken for one with nothing to fill: a form with a visible field, none, or nothing it could read.
   */
  async #nextPage(session: string): Promise<NextPage> {
    const shot = await settledSnapshot(this.#browser, session, () => this.#stopped);
    if (!shot) return 'unreadable';
    return shot.forms.some((f) => f.fields.length > 0) ? 'form' : 'no-form';
  }

  /** As after a stop during a press: an *intended* mark without *done* counts as pressed, and is never pressed again. */
  async #recoverPress(r: StoredRegistration): Promise<Stepped> {
    const open = this.#store.openPress(r.productId);
    if (open) {
      const uncertain = 'the bot stopped after marking the press and before hearing that it was done';
      this.#store.savePressDone(open.id, this.#now(), uncertain);
      return this.#afterPress(r.productId, { ...open, uncertain });
    }
    // The bot stopped after a press was done and before what it led to was kept: that is settled now. A press that was
    // refused has no mark, so its page is filled again.
    const last = this.#store.lastPress(r.productId);
    if (last && last.session === r.sessionId && last.page === r.page) return this.#afterPress(r.productId, last);
    this.#save(r.productId, { state: 'filling' });
    return 'moved';
  }

  // ---------- The amended Walkthrough (#115) ----------

  /**
   * Prepares the amended Walkthrough a page that newly asks for something waits on: plain code reads what the page asks
   * for, and a registration-role run proposes a value for each field that isn't plain code's to fill. One that can't be
   * prepared, such as one whose run records no values, waits at Hand off and Stop instead. One whose run no provider can
   * serve now is left for a later try, which spends nothing until one can.
   */
  async #prepareAmendment(r: StoredRegistration): Promise<Stepped> {
    const { productId } = r;
    const wait = r.waitsOn as CheckWait;
    const rules = wait.rules ?? [];
    const w = this.#walkthroughOn(r, r.page);
    const host = rules.find((x) => x.rule === 'off-host')?.host ?? null;
    const fieldsRead = !host || onDomains(host, this.#domains(r));
    let snapshot: Snapshot | null = null;
    if (rules.some((x) => amendable(x) && x.rule !== 'off-host')) {
      if (!r.sessionId) return this.#sessionLost(r);
      const driven = await this.#browser.drive(r.sessionId, 'plain-code');
      if (!driven.ok) return this.#sessionRefused(r, driven.error);
      const shot = await this.#browser.snapshot(r.sessionId, 'plain-code');
      if (!shot.ok) return gone(shot.error.kind) ? this.#sessionLost(r) : this.#unamended(r, wait, `plain code couldn't read page ${r.page} (${shot.error.kind})`);
      snapshot = shot.snapshot;
    }
    const asked = askedOf(rules, snapshot, w, r.page);
    if ('none' in asked) return this.#unamended(r, wait, asked.none);
    if ('fillAgain' in asked) {
      // The fill run left empty only what the Walkthrough approves: the page gets another, within its 3 (#56).
      this.#log('registration.filled-again', { productId, page: r.page });
      this.#save(productId, { state: 'filling', waitsOn: null });
      await this.#show(productId);
      return 'moved';
    }
    let fields = asked.asked.map((a) => a.field);
    let rulesApplied: string[] = [];
    let runId: string | null = null;
    const proposing = asked.asked.flatMap((a) => (a.shown ? [a.shown] : []));
    if (proposing.length > 0) {
      // A run no provider can serve spends nothing, so it is tried again with the lane's next pass.
      if (this.#pi.noProviderLeft('registration')) return 'later';
      const product = this.#store.product(productId)!;
      const base = this.#store.walkthrough(productId, r.version)!;
      await this.#personalDatabase.sync();
      const profile = this.#personalDatabase.find(PROFILE_PATH) ?? null;
      const { dossier } = this.#store.latestDossier(productId)!;
      let kept: { fields: Walkthrough['fields']; rulesApplied: string[] } | undefined;
      let result;
      try {
        result = await this.#pi.run({
          kind: 'amended-walkthrough',
          role: 'registration',
          item: product.rootDomain,
          prompt: amendmentPrompt({ profile, dossier, approved: cardText({ productId, version: r.version, walkthrough: w, cause: base.cause }), page: r.page, snapshot: snapshot!, fields: proposing }),
          onRecord: (record) => {
            if (kept) return { ok: false, error: 'The values are recorded already; reply with one short line and stop.' };
            const checked = readAmendment(record, asked.asked);
            if (!checked.ok) return checked;
            kept = checked;
            return { ok: true, message: 'Recorded the values.' };
          },
        });
      } catch (error) {
        if (error instanceof NoProviderLeft) return 'later';
        throw error;
      }
      if (await this.#endedByStop(productId)) return 'moved';
      if (!kept) return result.outcome === 'stopped' ? 'stopped' : this.#unamended(r, wait, unrecorded(result, 'values'));
      ({ fields, rulesApplied } = kept);
      runId = result.runId;
    }
    if (await this.#endedByStop(productId)) return 'moved';
    const amendment: Amendment = { page: r.page, host, terms: asked.terms, fields, fieldsRead, rulesApplied };
    // Its card must fit Discord as an Edit's version will, with the longest line an Edit adds; an Edit is checked again.
    if (!this.#fits({ productId, version: 0, ofVersion: r.version, amendment, cause: { kind: 'edited', field: 'x'.repeat(200) } })) {
      return this.#unamended(r, wait, "it doesn't fit on one Discord card");
    }
    const hash = amendmentHash(this.#approvedVersions(productId, r.version), amendment);
    const version = this.#store.saveAmendment({ productId, ofVersion: r.version, amendment, hash, cause: { kind: 'prepared' }, runId, preparedAt: this.#now() });
    this.#save(productId, { waitsOn: { ...wait, amended: { version } } });
    this.#log('registration.amended', { productId, page: r.page, version, runId, rules: rules.map((x) => x.rule) });
    await this.#show(productId);
    return 'moved';
  }

  /** Leaves a page that couldn't get its amended Walkthrough waiting at Hand off and Stop, saying why. */
  async #unamended(r: StoredRegistration, wait: CheckWait, why: string): Promise<Stepped> {
    this.#log('registration.amended-unprepared', { productId: r.productId, page: r.page, why });
    this.#save(r.productId, { waitsOn: { ...wait, amended: { none: why } } });
    await this.#show(r.productId);
    return 'moved';
  }

  /** The versions approved under an Approval so far: the Walkthrough's, then each amended Walkthrough approved. */
  #approvedVersions(productId: number, ofVersion: number): number[] {
    return [ofVersion, ...this.#store.amendmentsOf(productId).flatMap((a) => (a.ofVersion === ofVersion && a.approvedAt ? [a.version] : []))];
  }

  /** Whether a version not kept yet would fit on its card. */
  #fits(stored: Pick<StoredAmendment, 'productId' | 'version' | 'ofVersion' | 'amendment' | 'cause'>): boolean {
    return amendedFits(this.#amendedShown({ ...stored, hash: '', runId: null, preparedAt: '', approvedAt: null, copyIntended: false, copyMessageId: null }, 0));
  }

  /** An amended Walkthrough's version as its card and its copy show it. */
  #amendedShown(stored: StoredAmendment, cardId: number): AmendedShown {
    const r = this.#store.registration(stored.productId)!;
    return shownOf(this.#store, stored, cardId, new Date(Date.parse(r.approvedAt) + CLOSE_MS));
  }

  /**
   * The copy of each amended Walkthrough version shown on a card in the Product's post, once, as each Walkthrough
   * version gets one (#12). One Discord refused is sent again shortly; an uncertain send counts as sent.
   */
  async #copiesNow(productId: number): Promise<void> {
    const shown = Math.max(0, ...this.#store.registrationCards(productId).flatMap((c) => (c.kind === 'amended' && c.intended ? [c.amendment] : [])));
    for (const a of this.#store.amendmentsOf(productId)) {
      if (a.copyIntended || a.version > shown) continue;
      this.#store.saveAmendmentCopyIntended(productId, a.version, true);
      try {
        const copy = amendedCopy(this.#amendedShown(a, 0), this.#config.discord.needsYouChannelId, new Date(a.preparedAt));
        const { messageId } = await this.#discord.sendMessage(this.#store.product(productId)!.threadId!, copy);
        this.#store.saveAmendmentCopy(productId, a.version, messageId);
      } catch (error) {
        this.#log('registration.amended-copy-unposted', { productId, version: a.version, error: errorText(error) });
        if (refused(error)) {
          this.#store.saveAmendmentCopyIntended(productId, a.version, false);
          this.#tryAgainLater(productId);
        }
      }
    }
  }

  /**
   * The person's Edit of a value an amended Walkthrough proposed: a new version on the same card, with a fresh Approve,
   * and a Correction, kept done with it since the Edit fixes its item, which is sorted as any other (#11, #115).
   */
  #saveAmendedEdit(tapped: Extract<CardAction, { action: 'edit' }>, entered: string): Tapped {
    const card = this.#store.registrationCard(tapped.cardId);
    if (card?.kind !== 'amended') return { refused: 'That card is no longer on record.' };
    const { productId } = card;
    if (card.endedAt || !cardFits(card, this.#store.registration(productId)!)) return { refused: 'It has moved on since: its status message says where it stands.' };
    if (tapped.version !== card.amendment) return { refused: 'It changed since you opened Edit; the card shows the current version.' };
    const stored = this.#store.amendment(productId, card.amendment)!;
    const f = stored.amendment.fields[tapped.field];
    if (!f || !amendedEditable(f)) return { refused: 'That value can’t be edited.' };
    const value = entered.replace(/\s+/g, ' ').trim();
    let next: string | null;
    if (f.key === 'choice') {
      // The pop-up's radio group carries each option cut to Discord's 100 characters.
      const picked = f.options!.find((o) => o.slice(0, 100) === value);
      if (!picked) return { refused: `Pick one of ${f.options!.join(', ')}.` };
      next = picked;
    } else {
      if (value.length > VALUE_CHARS) return { refused: `A value is at most ${VALUE_CHARS} characters. Edit it again.` };
      next = value || null;
    }
    if (next === f.value) return { refused: 'That is its value already.' };
    const amendment = { ...stored.amendment, fields: stored.amendment.fields.map((x, i) => (i === tapped.field ? { ...x, value: next } : x)) };
    const cause = { kind: 'edited' as const, field: f.label };
    // Nothing is kept of an Edit whose version the card can't show, so the card the person has stays the one to act on.
    if (!this.#fits({ productId, version: stored.version + 1, ofVersion: stored.ofVersion, amendment, cause })) {
      return { refused: 'That value makes the card too long for Discord. Edit it again with a shorter one.' };
    }
    const at = this.#now();
    const said = (v: string | null) => (v === null ? 'left empty' : `“${v}”`);
    const text = `${f.label} should be ${said(next)}, not ${said(f.value)}`;
    const version = this.#store.saveAmendment(
      { productId, ofVersion: stored.ofVersion, amendment, hash: amendmentHash(this.#approvedVersions(productId, stored.ofVersion), amendment), cause, runId: null, preparedAt: at },
      { of: stored.version, text, at },
    );
    this.#store.saveAmendedCardVersion(card.id, version);
    this.#log('registration.amended-edited', { productId, version, field: tapped.field });
    const built = amendedCard(this.#amendedShown(this.#store.amendment(productId, version)!, card.id));
    return {
      update: this.#needsYou.card(built.heading, built.body, { buttons: built.buttons }),
      work: async () => {
        await this.#show(productId);
        this.#correctionsDue();
      },
    };
  }

  // ---------- Waiting, and sessions ----------

  /**
   * Leaves the Registration waiting on the person, its session open, with a card in #needs-you that its showing posts.
   * Each wall is recorded beside the walls the read predicted (#10), and one nothing can get past ends it *abandoned*
   * at once.
   */
  async #wait(productId: number, state: 'at-wall' | 'check-failed', waitsOn: WaitsOn): Promise<Stepped> {
    if (await this.#endedByStop(productId)) return 'moved';
    if (waitsOn.kind === 'wall') {
      const r = this.#store.registration(productId)!;
      const predicted = this.#walkthrough(r).walls.map((x) => x.kind);
      this.#store.saveWallMet({ productId, version: r.version, page: r.page, wall: waitsOn.wall, predicted, at: this.#now() });
      this.#log('registration.wall-met', { productId, page: r.page, wall: waitsOn.wall, predicted });
      const note = endsAtOnce(waitsOn);
      if (note) {
        // A Stop that came meanwhile abandons it on the lane's next step instead.
        if (!this.#store.abandonAtWall(productId, note, this.#now())) return 'moved';
        this.#passwords.delete(productId);
        this.#log('registration.abandoned', { productId, note });
        if (r.sessionId) await this.#close(productId, r.sessionId);
        await this.#show(productId);
        return 'moved';
      }
    }
    this.#save(productId, { state, waitsOn, submitTap: null });
    this.#log('registration.waiting', { productId, state, waitsOn });
    await this.#show(productId);
    return 'moved';
  }

  /** Leaves the Registration where it is for a later try, saying why on its status message. */
  async #hold(r: StoredRegistration, why: string): Promise<Stepped> {
    const waitsOn: WaitsOn = { kind: 'held', why };
    if (JSON.stringify(r.waitsOn) !== JSON.stringify(waitsOn)) {
      this.#save(r.productId, { waitsOn });
      await this.#show(r.productId);
    }
    return 'later';
  }

  #sessionRefused(r: StoredRegistration, error: Refusal): Promise<Stepped> {
    return gone(error.kind) ? this.#sessionLost(r) : this.#hold(r, `the browser service refused (${error.kind})`);
  }

  /**
   * A session gone before the final press, as when the browser service restarted. Before any press the Registration
   * queues for a new one; after one, a new session would press that button again, so it waits on the person (settled
   * by the person on #56).
   */
  async #sessionLost(r: StoredRegistration): Promise<Stepped> {
    if (await this.#endedByStop(r.productId)) return 'moved';
    this.#log('registration.session-lost', { productId: r.productId, page: r.page });
    // The service has the session no more, so there is none to close.
    this.#save(r.productId, { sessionId: null, submitTap: null });
    if (this.#store.pressedUnder(r.productId, r.version)) return this.#wait(r.productId, 'at-wall', { kind: 'stuck', reason: 'session-lost', note: null });
    this.#save(r.productId, { state: 'queued', page: 0, fillRuns: 0, refill: [], waitsOn: null });
    await this.#show(r.productId);
    return 'moved';
  }

  /**
   * Closes a Registration's session, and only then lets go of it, so that one whose close failed, or that a stop cut
   * off, is closed by the next pass. A session the service no longer has counts as closed. Returns whether it is.
   */
  async #close(productId: number, session: string): Promise<boolean> {
    try {
      const closed = await this.#browser.closeSession(session);
      if (!closed.ok && closed.error.kind !== 'unknown-session') throw new Error(`${closed.error.kind}: ${closed.error.message}`);
    } catch (error) {
      this.#log('registration.session-unclosed', { productId, error: errorText(error) });
      this.#tryAgainLater();
      return false;
    }
    if (this.#store.registration(productId)?.sessionId === session) this.#store.saveRegistration(productId, { sessionId: null }, { evenIfAbandoned: true });
    // A session is free, so a queued Registration can have it.
    this.#fillsDue();
    return true;
  }

  /** Closes the session of a Registration whose verification is over (#58), if it has one. */
  async closeSession(productId: number): Promise<void> {
    const r = this.#store.registration(productId);
    if (r?.sessionId) await this.#close(productId, r.sessionId);
  }

  /** Closes each session an outcome left open. Returns whether every one is closed. */
  async #closeEnded(): Promise<boolean> {
    let closed = true;
    for (const r of this.#store.registrationsIn(ENDED)) {
      if (r.sessionId && !(await this.#close(r.productId, r.sessionId))) closed = false;
    }
    return closed;
  }

  // ---------- The password ----------

  /** The Registration's password, read back from its vault item once, and held at the last door from then on. */
  async #password(r: StoredRegistration, w: Walkthrough): Promise<string> {
    if (!r.vaultItemId) throw new PasswordVaultUnavailable('the Registration has no vault item');
    const kept = this.#passwords.get(r.productId);
    if (kept?.itemId === r.vaultItemId) return kept.value;
    const value = await this.#passwordVault.readPassword(r.vaultItemId, w.product);
    this.#passwords.set(r.productId, { itemId: r.vaultItemId, value });
    return value;
  }

  /** Keeps that a replacement vault item is to be made, before `bw` is asked for it (ADR 0007). */
  #intendReplacement(r: StoredRegistration, refused: Refused): void {
    // Each refused password gets a narrower one than the last (ADR 0014).
    const shape = refused === 'password' ? r.replacedItems.filter((x) => x.refused === 'password').length + 1 : 0;
    const replacement: Replacement = { notes: `Replaces item ${r.vaultItemId}: ${refusalText[refused]}.`, refused, shape };
    this.#save(r.productId, { replacementIntended: replacement });
  }

  /**
   * Makes the replacement vault item the store says is due: the Assistant only creates items (ADR 0004), so a new
   * password, or the plain address, goes into a new item whose notes name the item it replaces. A refused `+` keeps the
   * password the page may hold already, so the account's password is the new item's either way (ADR 0014). One that
   * may have been made already is read back first.
   */
  async #makeReplacement(r: StoredRegistration, w: Walkthrough): Promise<void> {
    const replacement = r.replacementIntended!;
    const password = replacement.refused === 'plus' ? await this.#password(r, w) : undefined;
    const login = { name: w.product, website: `https://${w.rootDomain}`, username: r.plainAddress ? w.identity.plainAddress : w.identity.plusAddress, notes: replacement.notes };
    const found = await this.#passwordVault.findItem(login);
    const itemId = found ?? (await this.#passwordVault.createItem(password ? { ...login, password } : { ...login, replacement: replacement.shape }));
    this.#store.saveReplacementItem(r.productId, itemId, replacement.refused, this.#now());
    if (password) this.#passwords.set(r.productId, { itemId, value: password });
    else this.#passwords.delete(r.productId);
    this.#log(found ? 'vault-item.found' : 'vault-item.replaced', { productId: r.productId, itemId, replaces: r.vaultItemId, refused: replacement.refused });
  }

  // ---------- Stop, Correct and Start again ----------

  /**
   * The person tapped a button of a Registration: Stop, Correct or Start again on its status message, or Stop or Correct
   * on the card of an Approval held on Bitwarden. Undefined if it isn't one.
   */
  tap(customId: string, interaction: TapInteraction): Tapped | Promise<Tapped> | undefined {
    const ofCard = cardAction(customId);
    if (ofCard) return this.#tapCard(ofCard, interaction);
    const tapped = registrationAction(customId);
    if (!tapped) return undefined;
    const { action, productId } = tapped;
    const r = this.#store.registration(productId);
    if (!r) return { refused: 'That Registration is no longer on record.' };
    if (tapped.version !== null && tapped.version !== r.version) return { refused: staleText(tapped.version, r.version) };
    // While its Approval is held on Bitwarden it has no status message, and its buttons are on its card.
    const onCard = r.state === 'held';
    // A status message whose send was uncertain is known by the tap on it (ADR 0007).
    if (!onCard && r.statusIntended && !r.statusMessageId && interaction.messageId) this.#store.saveRegistrationStatus(productId, interaction.messageId);
    const w = this.#walkthrough(r);
    switch (action) {
      case 'stop': {
        const stopped = this.#store.stopRegistration(productId, this.#now(), 'stop');
        if (stopped !== 'stopped') return { refused: stopRefused(stopped, r) };
        this.#log('registration.stopped', { productId, by: 'stop', state: r.state });
        return { update: onCard ? this.#stoppedCard(productId) : asEdit(this.#status(productId)), work: () => this.#stopNow(productId) };
      }
      case 'correct': {
        if (r.state === 'in-takeover') return { refused: IN_TAKEOVER };
        if (r.state === 'handed-off' || r.state === 'abandoned' || (r.stopAt && beforeFinalPress(r))) return { refused: 'There is nothing to correct on it now.' };
        const note = beforeFinalPress(r)
          ? 'This stops the Registration: nothing is submitted, and the new version needs your Approval.'
          : 'The form is already submitted, so this fixes only the record.';
        return { popup: popup(customId, `Correct · Walkthrough v${r.version} · ${w.product}`, [note], CORRECTION_FIELD) };
      }
      default: {
        if (!this.#config.walkthroughs.on) return { refused: 'Walkthroughs are switched off, so none can be prepared now.' };
        if (r.state !== 'abandoned') return { refused: 'Only an abandoned Registration starts again.' };
        if (this.#next(r).kind !== 'none') return { refused: 'A new Walkthrough is on its way already, or none is offered any more.' };
        this.#store.saveStartAgain(productId, this.#store.latestWalkthrough(productId)!.version);
        this.#log('registration.start-again', { productId });
        return {
          update: asEdit(this.#status(productId)),
          work: async () => {
            this.#walkthroughsDue();
            await this.#show(productId);
          },
        };
      }
    }
  }

  /** The person sent the Correct pop-up of a Registration. Undefined if it isn't one. */
  submit(customId: string, field: (customId: string) => string | undefined): Tapped | undefined {
    const ofCard = cardAction(customId);
    if (ofCard?.action === 'edit') return this.#saveAmendedEdit(ofCard, field(AMENDED_EDIT_FIELD) ?? '');
    const sent = registrationAction(customId);
    if (sent?.action !== 'correct') return undefined;
    const { productId } = sent;
    const r = this.#store.registration(productId);
    if (!r) return { refused: 'That Registration is no longer on record.' };
    if (sent.version !== null && sent.version !== r.version) return { refused: staleText(sent.version, r.version) };
    const said = (field(CORRECTION_FIELD.customId) ?? '').trim();
    if (!said) return { refused: 'Say what the Walkthrough got wrong, and Correct again.' };
    if (r.state === 'handed-off') return { refused: 'There is nothing to correct on it now.' };
    const at = this.#now();
    // Before the final press, Correct is Stop plus a new version; after it, it fixes only the record (#11).
    const stopped = this.#store.stopRegistration(productId, at, 'correct');
    if (stopped === 'in-takeover') return { refused: IN_TAKEOVER };
    if (stopped === 'stopped-already') return { refused: 'It was stopped already, so there is nothing to correct. Start again prepares a fresh Walkthrough.' };
    const ofApproved = stopped === 'stopped' ? 'before-final-press' : 'after-final-press';
    const id = this.#store.saveWalkthroughCorrection({ productId, version: r.version, text: said, submittedAt: at, ofApproved });
    this.#log('registration.corrected', { id, productId, version: r.version, ofApproved });
    return {
      update: r.state === 'held' ? this.#stoppedCard(productId) : asEdit(this.#status(productId)),
      work: async () => {
        if (ofApproved === 'before-final-press') await this.#stopNow(productId);
        this.#correctionsDue();
      },
    };
  }

  /** Ends the stopped Registration's fill run, or its amended Walkthrough's run, if one is going, and abandons it. */
  async #stopNow(productId: number): Promise<void> {
    const { rootDomain } = this.#store.product(productId)!;
    this.#pi.abort('fill', rootDomain);
    this.#pi.abort('amended-walkthrough', rootDomain);
    await this.#abandon(productId);
  }

  /** Ends a stopped Registration *abandoned*, once, and closes its session. Nothing final was pressed. */
  async #abandon(productId: number): Promise<void> {
    const r = this.#store.registration(productId);
    if (!r?.stopAt) return;
    const note =
      r.stopCause === 'correct' ? 'stopped by your Correction; nothing submitted' : r.stopCause === 'closed' ? 'Closed after 24 hours; nothing was submitted' : 'stopped by you; nothing submitted';
    if (!this.#store.abandonStopped(productId, note, this.#now())) return;
    this.#passwords.delete(productId);
    this.#log('registration.abandoned', { productId, note });
    // A Correction that stopped it prepares its new version now.
    if (r.stopCause === 'correct') this.#correctionsDue();
    if (r.sessionId) await this.#close(productId, r.sessionId);
    if (r.shownAt) await this.#show(productId);
    else await this.#showApproval(productId);
  }

  // ---------- Showing ----------

  /** Where a new Walkthrough stands for an abandoned Registration. */
  #next(r: StoredRegistration): StatusInput['next'] {
    const none = this.#store.noWalkthrough(r.productId);
    if (none) return { kind: 'no-walkthrough', why: none.why };
    if (this.#store.openWalkthroughs().some((v) => v.productId === r.productId)) return { kind: 'waiting' };
    const latest = this.#store.latestWalkthrough(r.productId)!;
    const correcting = this.#store.walkthroughCorrectionsOf(r.productId).some((c) => !c.doneAt && c.ofApproved !== 'after-final-press');
    if (correcting || r.startAgainFrom === latest.version) return { kind: 'preparing' };
    return { kind: 'none' };
  }

  #status(productId: number): MessagePayload {
    const registration = this.#store.registration(productId)!;
    return registrationStatus({
      registration,
      walkthrough: this.#walkthrough(registration),
      next: this.#next(registration),
      verification: this.#store.verification(productId) ?? null,
      needsYouChannelId: this.#config.discord.needsYouChannelId,
      amendedBy: this.#store.amendmentsOf(productId).flatMap((a) => (a.ofVersion === registration.version && a.approvedAt ? [a.version] : [])),
    });
  }

  /**
   * Shows where the Registration now stands, after any showing of it under way. One that Discord or GitHub didn't take
   * is tried again in a few minutes, and at the next start.
   */
  #show(productId: number): Promise<void> {
    const next = (this.#shows.get(productId) ?? Promise.resolve())
      .then(() => this.#showNow(productId))
      .catch((error: unknown) => {
        this.#log('registration.show-failed', { productId, error: errorText(error) });
        this.#tryAgainLater(productId);
      });
    this.#shows.set(productId, next);
    return next;
  }

  /**
   * The status message edited in place, the post's tags and the Dossier's Register line, and `registration.md`, each
   * only when what it says has changed.
   */
  async #showNow(productId: number): Promise<void> {
    const r = this.#store.registration(productId);
    // Until its Approval is shown there is no status message to edit.
    if (!r?.shownAt) return;
    const product = this.#store.product(productId)!;
    const status = this.#status(productId);
    const standing = JSON.stringify(standingOf(this.#store, product, this.#config.discord.needsYouChannelId));
    const file = registrationFileOf(this.#store, productId, `Registration ${r.state}`);
    const key = createHash('sha256').update(JSON.stringify([status, standing, file.content])).digest('hex');
    if (r.shownKey !== key) {
      if (r.statusMessageId) await this.#discord.editMessage(product.threadId!, r.statusMessageId, asEdit(status));
      if (this.#standings.get(productId) !== standing) {
        await this.#dossiers.restand(productId);
        this.#standings.set(productId, standing);
      }
      if (this.#files.get(productId) !== file.content) {
        this.#personalDatabase.queue(file);
        await this.#personalDatabase.sync();
        this.#files.set(productId, file.content);
      }
      this.#store.saveRegistration(productId, { shownKey: key }, { evenIfAbandoned: true });
    }
    await this.#cardsNow(productId);
    await this.#copiesNow(productId);
  }

  // ---------- Cards in #needs-you (#59) ----------

  /**
   * Brings the Registration's cards in line with where it stands: ends each that no longer fits, with the line it
   * shrinks to, adds the one it is due, sends each not yet sent, and shrinks each ended one. A card Discord refused is
   * sent again shortly; one whose send was uncertain counts as sent, and is known by the tap on it (ADR 0007).
   */
  async #cardsNow(productId: number): Promise<void> {
    const r = this.#store.registration(productId)!;
    const at = this.#now();
    for (const c of this.#store.registrationCards(productId)) {
      if (!c.endedAt && !cardFits(c, r)) this.#store.endRegistrationCard(c.id, at, this.#line(c, endedText(r)));
    }
    const due = dueCard(r);
    if (due && !this.#store.registrationCards(productId).some((c) => cardMadeFor(c, due, r.version))) {
      this.#store.addRegistrationCard({ ...due, productId, version: r.version, createdAt: at });
    }
    for (const c of this.#store.registrationCards(productId)) {
      if (!c.endedAt && !c.intended) await this.#sendCard(c);
      else if (c.endedAt && c.messageId && !c.shrunkAt) await this.#shrinkCard(c);
    }
  }

  /** The line a card of this Registration shrinks to. */
  #line(c: RegistrationCard, what: string): string {
    const w = this.#store.walkthrough(c.productId, c.version)!.walkthrough;
    return shrunkLine(w.product, what, this.#store.product(c.productId)!.threadId!);
  }

  #cardInput(c: RegistrationCard): CardInput {
    const registration = this.#store.registration(c.productId)!;
    return {
      registration,
      // What the person approved under that Approval, each amended Walkthrough's values included, as a Handoff gives them.
      walkthrough: (({ base, amendments }) => amendedWalkthrough(base, amendments))(this.#approved(c.productId, c.version)),
      threadId: this.#store.product(c.productId)!.threadId!,
      closesAt: new Date(Date.parse(registration.approvedAt) + CLOSE_MS),
    };
  }

  async #sendCard(c: RegistrationCard): Promise<void> {
    // A Takeover's card is the card tapped, turned in place by the tap's answer, and is never sent on its own (#60).
    if (c.kind === 'takeover') return;
    let built: CardBuilt | null;
    if (c.kind === 'waiting') built = waitingCard(c, this.#cardInput(c));
    else if (c.kind === 'handoff') built = handoffCard(c, this.#cardInput(c));
    else if (c.kind === 'submit-tap') built = await this.#submitTapCard(c);
    else if (c.kind === 'amended') built = amendedCard(this.#amendedShown(this.#store.amendment(c.productId, c.amendment)!, c.id));
    else built = stillShowingCard(c, this.#cardInput(c));
    // A Submit tap whose page changed before its screenshot is checked again instead.
    if (!built) return;
    this.#store.saveRegistrationCardIntended(c.id, true);
    try {
      const { messageId } = await this.#needsYou.post(built.heading, built.body, { buttons: built.buttons, ...(built.files ? { files: built.files } : {}) });
      this.#store.saveRegistrationCardMessage(c.id, messageId);
      this.#log('registration.card-posted', { productId: c.productId, card: c.id, kind: c.kind });
    } catch (error) {
      this.#log('registration.card-unposted', { productId: c.productId, card: c.id, kind: c.kind, error: errorText(error) });
      if (refused(error)) {
        this.#store.saveRegistrationCardIntended(c.id, false);
        this.#tryAgainLater(c.productId);
      }
    }
  }

  /**
   * A Submit tap: a screenshot of the page as it stands, its named button outlined, each field that failed the check
   * marked and each filled by reference masked, with Submit bound to that page's fingerprint, taken before and after
   * the screenshot so that both are of one page. A page that won't hold still, or can't be shown, gets Hand off and
   * Stop alone.
   */
  async #submitTapCard(c: RegistrationCard & { kind: 'submit-tap' }): Promise<CardBuilt | null> {
    const input = this.#cardInput(c);
    const fallback = (why: string) => {
      this.#log('registration.submit-tap-unshown', { productId: c.productId, card: c.id, why });
      return waitingCard({ ...c, kind: 'waiting' }, input);
    };
    const session = input.registration.sessionId;
    const check = c.waitsOn.kind === 'check' ? c.waitsOn : null;
    if (!session || !check?.button || !check.page) return fallback('it has no session, button or page');
    try {
      const driven = await this.#browser.drive(session, 'plain-code');
      if (!driven.ok) return fallback(driven.error.kind);
      const marks = { outline: check.button.ref, mark: (check.rules ?? []).flatMap((x) => (x.ref ? [x.ref] : [])) };
      const before = await this.#browser.fingerprint(session);
      if (!before.ok) return fallback(before.error.kind);
      const shot = await this.#browser.screenshot(session, marks);
      if (!shot.ok) return fallback(shot.error.kind);
      const after = await this.#browser.fingerprint(session);
      if (!after.ok) return fallback(after.error.kind);
      // The screenshot shows the page the check failed, or the page is checked again: its card would name failures of
      // another page, and its Submit would let through what the person never saw named (CODING_STANDARDS.md).
      if (before.fingerprint !== check.page || after.fingerprint !== check.page) {
        const rechecks = (check.rechecks ?? 0) + 1;
        if (rechecks > RECHECKS) return fallback("the page didn't hold still");
        this.#store.endRegistrationCard(c.id, this.#now(), this.#line(c, 'the page changed before its screenshot'));
        if (this.#store.saveSubmitTap(c.productId, { fingerprint: null, button: check.button, at: this.#now(), rechecks })) {
          this.#log('registration.page-changed', { productId: c.productId, page: c.page, before: 'screenshot' });
          this.#fillsDue();
        }
        return null;
      }
      if (shot.png.length > SCREENSHOT_BYTES) return fallback(`its screenshot is ${shot.png.length} bytes`);
      this.#store.saveSubmitTapFingerprint(c.id, after.fingerprint);
      return submitTapCard({ ...c, fingerprint: after.fingerprint }, input, shot.png);
    } catch (error) {
      return fallback(errorText(error));
    }
  }

  async #shrinkCard(c: RegistrationCard): Promise<void> {
    try {
      await this.#needsYou.shrink(c.messageId!, c.endedLine!);
      this.#store.saveRegistrationCardShrunk(c.id, this.#now());
    } catch (error) {
      this.#log('registration.card-unshrunk', { productId: c.productId, card: c.id, error: errorText(error) });
      this.#tryAgainLater(c.productId);
    }
  }

  /**
   * The person tapped a button of one of a Registration's cards: Hand off or Stop on what waits on them, or Done on a
   * Handoff. A card that has ended shrinks to its line.
   */
  #tapCard(tapped: CardAction, interaction: TapInteraction): Tapped | Promise<Tapped> {
    const { messageId } = interaction;
    const card = this.#store.registrationCard(tapped.cardId);
    if (!card) return { refused: 'That card is no longer on record.' };
    // A card whose send was uncertain is known by the tap on it (ADR 0007).
    if (!card.messageId && messageId) this.#store.saveRegistrationCardMessage(card.id, messageId);
    const { productId } = card;
    const r = this.#store.registration(productId)!;
    const at = this.#now();
    const end = (what: string) => {
      const line = this.#line(card, what);
      this.#store.endRegistrationCard(card.id, at, line, true);
      return this.#needsYou.shrunk(line);
    };
    if (card.endedAt) {
      this.#store.saveRegistrationCardShrunk(card.id, at);
      return { update: this.#needsYou.shrunk(card.endedLine!) };
    }
    if (!cardFits(card, r)) return { update: end(endedText(r)) };
    switch (tapped.action) {
      case 'stop': {
        const stopped = this.#store.stopRegistration(productId, at, 'stop');
        if (stopped !== 'stopped') return { refused: stopRefused(stopped, r) };
        this.#log('registration.stopped', { productId, by: 'stop', state: r.state });
        return { update: end('stopped by you; nothing submitted'), work: () => this.#stopNow(productId) };
      }
      case 'takeover':
        return this.#takeOver(card, at);
      case 'continue':
      case 'submitted': {
        const t = r.takeover;
        if (card.kind !== 'takeover' || r.state !== 'in-takeover' || !t) return { refused: 'No Takeover is going on there.' };
        if (t.ending) return { refused: `${t.ending.how === 'continue' ? 'Continue' : 'I submitted'} was tapped already, and is being carried out.` };
        const how = tapped.action === 'continue' ? ('continue' as const) : ('submitted' as const);
        // The end is kept before the tap is answered; the token is revoked and what the browser service saw is asked
        // for after, and again on a later pass if it can't be reached.
        if (!this.#store.saveInTakeover(productId, { takeover: { ...t, ending: { how, at } } })) return { refused: 'It has moved on since: its status message says where it stands.' };
        this.#log('registration.takeover-ending', { productId, how });
        return {
          update: end(how === 'continue' ? `Continue tapped ${shortTime(new Date(at))}: no account made` : `I submitted tapped ${shortTime(new Date(at))}`),
          work: async () => {
            await this.#show(productId);
            await this.#endTakeover(productId);
          },
        };
      }
      case 'approve': {
        if (card.kind !== 'amended') return { refused: 'There is nothing to approve on it.' };
        if (tapped.version !== card.amendment) return { refused: 'That Approve is for an earlier version: the card shows the current one.' };
        // The person approves this version alone (ADR 0007): filling resumes on its page in the same session, and the
        // 24-hour clock keeps running from the Approval that started the Registration (#10).
        const approval = { productId, version: tapped.version, userId: interaction.userId ?? '', interactionId: interaction.interactionId ?? '', approvedAt: at };
        if (!this.#store.approveAmendment(approval)) return { refused: 'It has moved on since: its status message says where it stands.' };
        this.#log('registration.amended-approved', { productId, page: card.page, version: tapped.version });
        return {
          update: end(`amended Walkthrough v${tapped.version} approved ${shortTime(new Date(at))}`),
          work: async () => {
            await this.#show(productId);
            this.#fillsDue();
          },
        };
      }
      case 'edit': {
        if (card.kind !== 'amended') return { refused: 'There is nothing to edit on it.' };
        if (tapped.version !== card.amendment) return { refused: 'That Edit is for an earlier version: the card shows the current one.' };
        const f = this.#store.amendment(productId, card.amendment)?.amendment.fields[tapped.field];
        if (!f || !amendedEditable(f)) return { refused: 'That value can’t be edited.' };
        return { popup: amendedEditPopup(amendedEditId(card.id, tapped.version, tapped.field), f) };
      }
      case 'submit': {
        if (card.kind !== 'submit-tap' || !card.fingerprint || card.fingerprint !== tapped.fingerprint || card.waitsOn.kind !== 'check' || !card.waitsOn.button) {
          return { refused: 'That Submit is for another screenshot than this card shows.' };
        }
        const { button } = card.waitsOn;
        // The person approves this page alone, as an Approval of its fingerprint: plain code presses it only while it
        // has that fingerprint (#11, ADR 0007).
        const approval = { version: card.version, userId: interaction.userId ?? '', interactionId: interaction.interactionId ?? '' };
        if (!this.#store.saveSubmitTap(productId, { fingerprint: card.fingerprint, button, at }, approval)) return { refused: 'It has moved on since: its status message says where it stands.' };
        this.#log('registration.submit-tapped', { productId, page: card.page, button: button.label, fingerprint: card.fingerprint.slice(0, 16) });
        return {
          update: end(`Submit tapped ${shortTime(new Date(at))}`),
          work: async () => {
            await this.#show(productId);
            this.#fillsDue();
          },
        };
      }
      case 'handoff': {
        if (card.kind === 'takeover') return { refused: IN_TAKEOVER };
        if (card.kind === 'handoff' || card.kind === 'amended') return { refused: "That card can't be handed off." };
        const handOff: HandOff =
          card.kind === 'waiting' || card.kind === 'submit-tap'
            ? { at, from: waitingFrom(card.waitsOn, card.page), wall: card.waitsOn.kind === 'wall' ? card.waitsOn.wall : null, submitted: false }
            : { at, from: `the form still showing 10 seconds after “${card.button}” was pressed`, wall: null, submitted: true };
        const states: RegistrationState[] = card.kind === 'still-showing' ? ['awaiting-verification'] : ['at-wall', 'check-failed'];
        if (!this.#store.handOffRegistration(productId, states, handOff)) return { refused: 'It has moved on since: its status message says where it stands.' };
        this.#passwords.delete(productId);
        this.#log('registration.handed-off', { productId, why: `handed off by you, at ${handOff.from}` });
        return {
          update: end('handed off to you'),
          work: async () => {
            if (r.sessionId) await this.#close(productId, r.sessionId);
            await this.#show(productId);
          },
        };
      }
      default: {
        if (card.kind !== 'handoff' || !this.#store.saveHandOffDone(productId, at)) return { refused: 'There is nothing to be done on it now.' };
        this.#log('registration.hand-off-done', { productId });
        return { update: end('done: registered'), work: () => this.#show(productId) };
      }
    }
  }

  /**
   * In a few minutes: shows a Registration again, and tells of its uncertain press, after Discord or GitHub didn't take
   * it; and has the lane's next pass close each session an outcome left open, after the browser service didn't.
   */
  #tryAgainLater(unshown?: number): void {
    if (unshown !== undefined) this.#unshown.add(unshown);
    if (this.#stopped || this.#cancelRetry) return;
    this.#cancelRetry = inMinutes(this.#clock, RETRY_MINUTES, () => {
      this.#cancelRetry = undefined;
      this.#fillsDue();
      this.#plainWork(async () => {
        const due = [...this.#unshown];
        this.#unshown.clear();
        for (const id of due) {
          await this.#endTakeover(id);
          await this.#tellUncertain(id);
          await this.#show(id);
        }
      });
    });
  }

  /** Something the status message says of a Registration changed elsewhere, such as its new Walkthrough being shown. */
  changed(productId: number): Promise<void> {
    this.#armClose();
    return this.#show(productId);
  }

  /** Plain code read the same form still showing 10 seconds after the final press: a notice goes to the person (#59). */
  stillShowing(productId: number, button: string): Promise<void> {
    const r = this.#store.registration(productId)!;
    // One notice for each Approval, even when a restart reads the page again before marking the read done.
    if (!this.#store.registrationCards(productId).some((c) => c.kind === 'still-showing' && c.version === r.version)) {
      this.#store.addRegistrationCard({ kind: 'still-showing', button, productId, version: r.version, createdAt: this.#now() });
    }
    return this.#show(productId);
  }

  // ---------- The 24-hour close (#11, #59) ----------

  /**
   * Arms the close of the Registration whose 24 hours with nothing final pressed end first, counted from the Approval
   * that started it, in whatever state before the final press it is (settled by the person on #59).
   */
  #armClose(): void {
    this.#cancelClose?.();
    this.#cancelClose = undefined;
    if (this.#stopped) return;
    const open = this.#store.registrationsIn(CLOSABLE).filter((r) => !r.stopAt);
    // A Takeover whose end was tapped ends by that, not by the close.
    const takenOver = this.#store.registrationsIn(['in-takeover']).filter((r) => !r.takeover?.ending);
    if (open.length + takenOver.length === 0) return;
    const due = Math.min(...open.map((r) => this.#closesAt(r).getTime()), ...takenOver.map((r) => this.#takeoverCloseTime(this.#takeoverClosesAt(r)).getTime()));
    this.#cancelClose = this.#clock.at(new Date(due), () => {
      this.#cancelClose = undefined;
      this.#plainWork(() => this.#closeDue());
    });
  }

  /** Closes each Registration with nothing final pressed 24 hours after its Approval, as a Stop does, then arms the next. */
  async #closeDue(): Promise<void> {
    const now = this.#clock.now().getTime();
    for (const r of this.#store.registrationsIn(['in-takeover'])) {
      if (this.#stopped) return;
      if (r.takeover?.ending || this.#takeoverCloseTime(this.#takeoverClosesAt(r)).getTime() > now) continue;
      try {
        await this.#closeTakeover(r);
      } catch (error) {
        this.#log('registration.close-failed', { productId: r.productId, error: errorText(error) });
      }
    }
    for (const r of this.#store.registrationsIn(CLOSABLE)) {
      if (this.#stopped) return;
      if (r.stopAt || this.#closesAt(r).getTime() > now) continue;
      if (this.#store.stopRegistration(r.productId, this.#now(), 'closed') !== 'stopped') continue;
      this.#log('registration.stopped', { productId: r.productId, by: 'closed', state: r.state });
      try {
        await this.#stopNow(r.productId);
      } catch (error) {
        this.#log('registration.close-failed', { productId: r.productId, error: errorText(error) });
      }
    }
    this.#armClose();
  }

  /** When a Registration with nothing final pressed closes: 24 hours after its Approval, held while the person couldn't answer (#70). */
  #closesAt(r: StoredRegistration): Date {
    return this.#closeTime(new Date(Date.parse(r.approvedAt) + CLOSE_MS));
  }

  /** Each Registration with nothing final pressed, a Takeover's included, and when it closes: for a return to Discord's card (#70). */
  waiting(): Waiting[] {
    const open = this.#store.registrationsIn(CLOSABLE).filter((r) => !r.stopAt);
    const takenOver = this.#store.registrationsIn(['in-takeover']).filter((r) => !r.takeover?.ending);
    const item = (r: StoredRegistration, at: Date, kind: Waiting['kind'] = 'registration'): Waiting => ({
      kind,
      product: this.#walkthrough(r).product,
      threadId: this.#store.product(r.productId)?.threadId ?? null,
      at,
    });
    return [...open.map((r) => item(r, this.#closesAt(r))), ...takenOver.map((r) => item(r, this.#takeoverCloseTime(this.#takeoverClosesAt(r)), 'takeover'))];
  }

  // ---------- The Takeover (#60) ----------

  /**
   * When a Takeover with neither Continue nor I submitted closes: 24 hours after the Approval, as the wait it started
   * from would have, or, from awaiting verification, 24 hours after the final press, when that wait hands it off.
   */
  #takeoverClosesAt(r: StoredRegistration): Date {
    if (r.takeover?.fromState === 'awaiting-verification') {
      const pressed = this.#store.lastPress(r.productId)?.intendedAt ?? r.submittedAt ?? r.approvedAt;
      return new Date(Date.parse(pressed) + CLOSE_MS);
    }
    return new Date(Date.parse(r.approvedAt) + CLOSE_MS);
  }

  /**
   * The person tapped Take over (#60). The browser service mints the token of the session's view, and only then is the
   * Takeover kept and the card turned into its own: the link, Continue · no account made and I submitted. The tap waits
   * for the mint, at most 2 s, since Discord takes a tap's answer for 3 s. Asked again of a Takeover going on, as from
   * a card Discord didn't turn, it answers the same link.
   */
  async #takeOver(card: RegistrationCard, at: string): Promise<Tapped> {
    const { productId } = card;
    const r = this.#store.registration(productId)!;
    let from: { state: TakeoverFrom; text: string } | null = null;
    if ((card.kind === 'waiting' || card.kind === 'submit-tap') && (r.state === 'at-wall' || r.state === 'check-failed') && takeOverPlace(card.waitsOn)) {
      from = { state: r.state, text: waitingFrom(card.waitsOn, card.page) };
    } else if (card.kind === 'still-showing' && r.state === 'awaiting-verification' && !this.#store.verification(productId)) {
      from = { state: 'awaiting-verification', text: `the form still showing 10 seconds after “${card.button}” was pressed` };
    } else if (card.kind !== 'takeover' || r.state !== 'in-takeover' || r.takeover?.ending) {
      return { refused: "That can't be taken over: its status message says where it stands." };
    }
    const session = r.sessionId;
    if (!session) return { refused: 'Its browser session is closed, so there is nothing to take over. Hand off gives you the steps instead.' };
    let minted;
    try {
      minted = await this.#browser.takeOver(session);
    } catch (error) {
      this.#log('registration.takeover-unminted', { productId, error: errorText(error) });
      // The service may still mint it once it gets there: the token, which no link holds, is given back, and nobody
      // drives, unless a Takeover kept meanwhile holds it.
      this.#plainWork(async () => {
        if (this.#store.registration(productId)?.state !== 'in-takeover') await this.#browser.endTakeover(session).catch(() => {});
      });
      return { refused: "The browser service didn't open the view in time. Try again, or use Hand off." };
    }
    if (!minted.ok) {
      this.#log('registration.takeover-unminted', { productId, kind: minted.error.kind });
      if (!gone(minted.error.kind)) return { refused: `The browser service didn't open the view (${minted.error.kind}). Try again, or use Hand off.` };
      // A session gone before the final press is lost as any other is: it opens again, or waits on the person (#56).
      if (r.state === 'at-wall' || r.state === 'check-failed') {
        this.#plainWork(async () => {
          // Only one still waiting where it was: a Hand off meanwhile has ended it already.
          const now = this.#store.registration(productId)!;
          if (now.state !== 'at-wall' && now.state !== 'check-failed') return;
          await this.#sessionLost(now);
          // One queued again waits in the lane for a session.
          this.#fillsDue();
        });
      }
      return { refused: 'Its browser session is gone, so there is nothing to take over.' };
    }
    if (from) {
      const takeover: Takeover = { at, from: from.text, fromState: from.state, card: card.id };
      // Kept before the link goes out (CODING_STANDARDS.md). A tap that lost a race to another Take over of the same
      // card shares its token, and answers its link; one that moved on otherwise gives its token back.
      if (this.#store.takeOverRegistration(productId, takeover)) {
        this.#log('registration.taken-over', { productId, from: from.state, page: r.page });
        // Its close comes 24 hours after the Approval, or after the final press for one taken over from the notice,
        // which no timer armed yet waits for.
        this.#armClose();
      } else {
        const now = this.#store.registration(productId)!;
        if (now.state !== 'in-takeover' || now.takeover?.card !== card.id || now.takeover.ending) {
          // Given back after the tap is answered, which waits on nothing but the mint.
          this.#plainWork(async () => void (await this.#browser.endTakeover(session).catch(() => {})));
          return { refused: 'It has moved on since: its status message says where it stands.' };
        }
      }
    }
    const turned = this.#store.registrationCard(card.id) as RegistrationCard & { kind: 'takeover' };
    const now = this.#store.registration(productId)!;
    const built = takeoverCard(turned, { ...this.#cardInput(turned), link: takeoverLink(this.#config.browser.takeoverUrl, minted.token), closesAt: this.#takeoverClosesAt(now) });
    return { update: this.#needsYou.card(built.heading, built.body, { buttons: built.buttons }), work: () => this.#show(productId) };
  }

  /**
   * Carries out the end of a Takeover the person tapped, once the browser service has revoked its token and said what
   * it saw. Continue means no account was made, even after a press: the page goes back to a fill run, which refills
   * the password by reference before it names a button, and plain code presses under a new *intended* mark. I
   * submitted leaves it awaiting verification, anchored on the last form the person submitted in the view, or on the
   * Takeover's start if the service saw none, whose verification then goes to the person. A service that can't be
   * reached leaves it for a later pass.
   */
  async #endTakeover(productId: number): Promise<void> {
    const r = this.#store.registration(productId);
    const t = r?.takeover;
    if (!r || r.state !== 'in-takeover' || !t?.ending) return;
    let submits: string[] = [];
    if (r.sessionId) {
      let answer;
      try {
        answer = await this.#browser.endTakeover(r.sessionId);
      } catch (error) {
        this.#log('registration.takeover-unended', { productId, error: errorText(error) });
        this.#tryAgainLater(productId);
        return;
      }
      // A session gone took its token with it, and nothing it saw is left to ask for.
      if (!answer.ok && !gone(answer.error.kind)) {
        this.#log('registration.takeover-unended', { productId, kind: answer.error.kind });
        this.#tryAgainLater(productId);
        return;
      }
      if (answer.ok) submits = answer.submits;
    }
    const { how, at } = t.ending;
    const { ending: _, ...rest } = t;
    if (how === 'continue') {
      const w = this.#walkthrough(r);
      const refill: Refill[] = hasPasswordField(w) ? [...new Set<Refill>([...r.refill, 'password-again'])] : r.refill;
      const ended: Takeover = { ...rest, ended: { how, at } };
      if (!this.#store.saveInTakeover(productId, { state: 'filling', fillRuns: 0, refill, waitsOn: null, submittedAt: null, uncertain: null, stillCheck: null, submitTap: null, takeover: ended })) return;
      this.#log('registration.takeover-ended', { productId, how, page: r.page });
      await this.#show(productId);
      this.#fillsDue();
      return;
    }
    // I submitted moves on as the Walkthrough's "what happens on submit" says, as a final press does (settled by the
    // person on #60).
    const state = ({ 'verification-email': 'awaiting-verification', waitlist: 'waitlisted', 'logged-in': 'registered' } as const)[this.#walkthrough(r).onSubmit];
    const outcome = state !== 'awaiting-verification';
    const ended: Takeover = { ...rest, ended: { how, at, submittedAt: submits.at(-1) ?? null, submits } };
    const change = { state, submittedAt: submits.at(-1) ?? t.at, refill: [], waitsOn: null, stillCheck: null, submitTap: null, takeover: ended, ...(outcome ? { endedAt: this.#now() } : {}) };
    if (!this.#store.saveInTakeover(productId, change)) return;
    this.#passwords.delete(productId);
    this.#log('registration.takeover-ended', { productId, how, page: r.page, submittedAt: submits.at(-1) ?? null, state });
    // The session closes at the outcome (ADR 0006); one awaiting verification keeps it for the code or link.
    if (outcome && r.sessionId) await this.#close(productId, r.sessionId);
    await this.#show(productId);
    if (!outcome) this.#takeoverSubmitted(productId);
  }

  /** A Takeover that ended with neither Continue nor I submitted by its 24-hour close: it counts as submitted, and is handed off. */
  async #closeTakeover(r: StoredRegistration): Promise<void> {
    const t = r.takeover!;
    const at = this.#now();
    const wall = r.waitsOn?.kind === 'wall' ? r.waitsOn.wall : null;
    // A verification mail that comes later moves it on, as one handed off for want of one does (#58, settled by the
    // person on #60).
    const change = { submittedAt: r.submittedAt ?? t.at, handedOffAt: at, takeover: { ...t, ended: { how: 'closed' as const, at } } };
    if (!this.#store.handOffRegistration(r.productId, ['in-takeover'], { at, from: t.from, wall, submitted: true, takeover: true }, change)) return;
    this.#passwords.delete(r.productId);
    this.#log('registration.handed-off', { productId: r.productId, why: `the Takeover at ${t.from} ended with neither Continue nor I submitted` });
    // The session's close takes its token with it.
    if (r.sessionId) await this.#close(r.productId, r.sessionId);
    await this.#show(r.productId);
  }

  /**
   * Tells the person, once, what was uncertain about a press that counts as pressed. One Discord refused is sent again
   * shortly; an uncertain send counts as sent.
   */
  async #tellUncertain(productId: number): Promise<void> {
    const r = this.#store.registration(productId)!;
    if (!r.uncertain || r.uncertainTold) return;
    const w = this.#walkthrough(r);
    const product = this.#store.product(productId)!;
    this.#store.saveRegistration(productId, { uncertainTold: true }, { evenIfAbandoned: true });
    try {
      // The button's label and what went wrong come from the page and the browser service, so they go as plain text.
      await this.#needsYou.post(`An uncertain press · ${escapeMarkdown(cut(w.product, 60))}`, [
        text(
          `The Assistant was pressing **${escapeMarkdown(r.button ?? 'a button')}** on ${escapeMarkdown(w.signupHost)}, and doesn't know whether the press went through: ${escapeMarkdown(r.uncertain)}. ` +
            `It counts as pressed, so it is never pressed again, and the Registration now waits for the Product's verification mail. If no account was made, nothing more happens by itself. See <#${product.threadId}>.`,
        ),
      ]);
    } catch (error) {
      this.#log('registration.uncertain-untold', { productId, error: errorText(error) });
      if (refused(error)) {
        this.#store.saveRegistration(productId, { uncertainTold: false }, { evenIfAbandoned: true });
        this.#tryAgainLater(productId);
      }
    }
  }

  /**
   * As after a stop: a stop mark not yet acted on abandons its Registration where the lane doesn't take it up, what a
   * Registration's status message, tags and file don't show yet is shown, and the lane takes up the rest: a press left
   * *intended*, which counts as pressed, and a session an outcome left open.
   */
  async resume(): Promise<void> {
    this.#armClose();
    for (const r of this.#store.registrationsIn(EVERY)) {
      try {
        if (r.stopAt && beforeFinalPress(r) && !ACTIVE.includes(r.state)) await this.#abandon(r.productId);
        await this.#endTakeover(r.productId);
        await this.#tellUncertain(r.productId);
        await this.#show(r.productId);
      } catch (error) {
        this.#log('registration.resume-failed', { productId: r.productId, error: errorText(error) });
      }
    }
    this.#fillsDue();
  }
}

/**
 * The session's page as plain code reads it once it has held still (CODING_STANDARDS.md): read until its URL and its
 * forms' fields and buttons stay the same for 1.5 s, or as it stands 5 s on. Null when the last read got no page.
 */
export async function settledSnapshot(browser: BrowserService, session: string, stopped: () => boolean): Promise<Snapshot | null> {
  const start = Date.now();
  const read = async (): Promise<Snapshot | null> => {
    try {
      const shot = await browser.snapshot(session, 'plain-code');
      return shot.ok ? shot.snapshot : null;
    } catch {
      return null;
    }
  };
  const shape = (s: Snapshot | null) => (s ? JSON.stringify([s.url, s.forms.map((f) => [f.fields.map((x) => [x.type, x.label]), f.submits.map((b) => [b.label, b.disabled])])]) : null);
  let seen = await read();
  let still = Date.now();
  while (!stopped() && Date.now() - still < SETTLE.stillMs && Date.now() - start < SETTLE.limitMs) {
    await new Promise((resolve) => setTimeout(resolve, SETTLE.readMs));
    const next = await read();
    if (shape(next) !== shape(seen)) still = Date.now();
    seen = next;
  }
  return seen;
}

/** Why a tap or a pop-up from an earlier Approval does nothing. */
const staleText = (was: number, now: number) => `Nothing was done: that was shown for Walkthrough v${was}, and v${now} is the one approved now. Use the status message as it stands.`;

/** A Walkthrough's own domains, which its session opens with: the Product's root domain and the signup host. */
const ownDomains = (w: Walkthrough) => [...new Set([keyHost(w.rootDomain), w.signupHost].map((d) => d.toLowerCase()))];

/** Whether a host is on one of a session's domains, as the browser service judges it. */
const onDomains = (host: string, domains: string[]) => domains.some((d) => host === d || host.endsWith(`.${d}`));

/** Whether a refusal means the session is gone: closed, or closed by the service at its 60-second action limit. */
const gone = (kind: string) => kind === 'unknown-session' || kind === 'timeout';

/** Whether a request to the browser service failed before it reached the service, so that it did nothing there. */
const unreached = (error: unknown) => ['ECONNREFUSED', 'ENOENT'].includes(String((error as { code?: unknown } | null)?.code));

/** What a Registration waits on after a page check failed: each rule, as the status message says it and as its card routes it. */
function failedCheck(failures: CheckFailure[], button: { ref: string; label: string }): CheckWait {
  const rules = failures.map(({ rule, field, ref, secret, validity, host }) => ({ rule, field, ref, ...(secret ? { secret } : {}), ...(validity ? { validity } : {}), ...(host ? { host } : {}) }));
  // What the page newly asks for goes to an amended Walkthrough, which the lane prepares (#115).
  return { kind: 'check', failures: failures.map(failureText), rules, button, ...(forAmended(rules) ? { amended: 'due' as const } : {}) };
}

/** What a Registration waits on once a fill run found its page off the session's domains: an amended Walkthrough naming its host. */
const offDomainWait = (host: string): CheckWait => ({
  kind: 'check',
  failures: [failureText({ rule: 'off-host', field: null, host })],
  rules: [{ rule: 'off-host', field: null, ref: null, host }],
  amended: 'due',
});

/** Whether a Registration waits for its amended Walkthrough to be prepared. */
const amendedDue = (r: StoredRegistration) => r.waitsOn?.kind === 'check' && r.waitsOn.amended === 'due';

/** Why a Stop does nothing, by what the store answered it. */
function stopRefused(stopped: 'stopped-already' | 'too-late' | 'over' | 'in-takeover', r: StoredRegistration): string {
  switch (stopped) {
    case 'in-takeover':
      return IN_TAKEOVER;
    case 'too-late':
      return `Too late to stop: ${r.button ? `“${r.button}”` : 'its final button'} is being pressed, or was, and nothing can be unsent.`;
    case 'stopped-already':
      return 'It is stopped already.';
    case 'over':
      return 'It has ended; there is nothing left to stop.';
  }
}

/** Why Stop, Correct and Hand off wait while the person holds a Takeover (settled by the person on #60). */
const IN_TAKEOVER = 'A Takeover is going on: end it first with Continue · no account made or I submitted, on its card in #needs-you.';

/** What a fill run is told once its page is off the session's domains. */
const OFF_DOMAIN = "The page is off the Walkthrough's domains, so it goes to the person now. Reply with one short line and stop.";

/** What a Registration waits on after the browser service refused its check or press for a reason of its own, such as a disabled button. */
/** What a Registration waits on after its page check failed. */
type CheckWait = Extract<WaitsOn, { kind: 'check' }>;

const refusedCheck = (refusal: Refusal, button: { ref: string; label: string }): CheckWait => ({
  kind: 'check',
  failures: [`${refusal.kind}: ${refusal.message}`],
  refusal: refusal.kind,
  button,
});

/** One failed rule of the page check, as the status message says it. */
function failureText(f: { rule: string; field: string | null; validity?: string; host?: string }): string {
  if (f.rule === 'off-host' && f.host) return `off-host: the page is on ${f.host}`;
  return `${f.rule}${f.validity ? ` (${f.validity})` : ''}${f.field ? ` on “${f.field.replace(/\s+/g, ' ').trim().slice(0, 80)}”` : ''}`;
}
