// Dossiers (#47): for each of a date's Launches at or above its line, plain code reads the Product's pages, a
// registration-role run writes the Dossier, and the bot posts it silently as the first message of the Product's one
// post in the Products forum, and queues its folder for the Personal database.
// A Product is keyed by the root domain its landing page is on, or on a shared host by the project its address names
// (#66), so a Launch of a Product that already has a Dossier gets no second post: it is a re-Launch, added to that
// Dossier as a new version written again from fresh reads, citing it as the new Launch, and the post is bumped with a
// silent line, keeping its first title (#33, #40 §3). A Product whose Walkthrough ended without an Approval gets a
// fresh one, and a withdrawn one's post reopens. A re-Launch is known only at or above its day's line, since only
// those Launches' landing pages are read (settled by the person on #66). Each step is kept in the store as it
// happens, so a pass that stops picks up where it left off: a Dossier already written isn't written again, and a post
// marked as started is looked for on Discord before it is created again. A try that writes no Dossier, as its landing
// page won't load or its run fails or hits its cap, is counted in the store (#100), and the Dossier waits for the
// Miner's next start, when the queue's pass tries it again; the date's list doesn't wait on it. A Launch gets at most
// `dossiers.tries` such tries, whichever path asks for them, and #status names the one at the limit. A run the
// Assistant stops itself, or one a crash cuts short, doesn't count (settled by the person on #100).
// A Correction that puts a Dossier's Launch below its day's line withdraws it (#48), unless another Launch of the
// Product is still at or above its own day's line (#66): the post stays as the record, closed and tagged *Skipped*, its
// first message replaced, `dossier.md` says so, and a Walkthrough still waiting ends. One that puts it back above the
// line reopens the post with the Dossier written again from fresh reads, as a new version with the Launch's new Fit,
// and a fresh Walkthrough follows.
// Once an open or waitlisted Product's post is up, its Walkthrough is due (#53). The post's tags, and what the
// Dossier's Register line says of the Walkthrough, follow where the Product stands.
import type { BrowserService, PageRead } from '../browser.ts';
import type { Clock } from '../clock.ts';
import type { Config } from '../config.ts';
import { asEdit, cut, escapeMarkdown, silentMessage, text, textOf, type MessagePayload } from '../discord/components.ts';
import { refused, type DiscordRest } from '../discord/rest.ts';
import { errorText, type Log } from '../log.ts';
import { NoProviderLeft } from '../providers.ts';
import { launchUrl } from '../miner/day-post.ts';
import { dayLabel, fullDate } from '../pacific.ts';
import type { PersonalDatabase } from '../personal-database.ts';
import { capText, type PiRunner } from '../pi-runs.ts';
import type { RawInputs } from '../raw-inputs.ts';
import { keyHost, onRootDomain, productKey } from '../root-domain.ts';
import type { Status } from '../status.ts';
import type { DossierTries, Launch, ModelRequest, Product, Relaunch, Store, StoredDossier } from '../store.ts';
import { REGISTER_NOTE_MAX, standingOf } from '../walkthrough/standing.ts';
import { CARD_NOTE_CHARS, dossierCard, FIRST_VERSION, overBy, postTitle, type CardExtra, type DossierCardState } from './card.ts';
import { readDossier, SOURCE_KEYS, type Dossier, type DossierChange, type DossierLaunch, type DossierRecord, type FromYouOffer, type Offer, type SourceKey } from './dossier.ts';
import { dossierFileOf, dossierPath, newProductFiles } from './files.ts';
import { outcomeOf } from '../miner/day-line.ts';
import { dayLaunches } from '../miner/day-view.ts';
import { citedUrl, hostOf, pathOf, pricingLink, signupLink } from './pages.ts';
import { dossierPrompt, type PageInput, type Read } from './prompt.ts';

/** A Launch at or above its date's line. */
export interface DossierLaunchInput {
  launch: Launch;
  date: string;
  fit: number;
  featuredCount: number;
}

/**
 * Whether each Dossier is posted or, if it couldn't be written, kept for a later try; or the Assistant stopped the
 * work; or why one or more is neither yet, such as a post Discord didn't take.
 */
export type Written = 'done' | 'stopped' | { problem: string };

/**
 * Where one Launch's Dossier stands once asked for: posted, kept for a later try, stopped with the Assistant, or why it
 * is neither yet.
 */
type Outcome = 'posted' | 'kept' | 'stopped' | { problem: string };

/**
 * How one try at a Dossier ended: with the Product it is filed under, its re-Launch with the landing page just read,
 * without a Dossier and why, or stopped.
 */
type Tried = { product: Product } | { relaunch: Product; landing: Landing } | { unwritten: string } | 'stopped';

/** The landing page read, and the Product key it is on. */
export type Landing = Read & { rootDomain: string };

/** What writing a Product's Dossier again asks for (#66). */
export interface RewriteAsk {
  product: Product;
  /** Its Launches as the new version lists them, oldest first. */
  launches: DossierLaunch[];
  /** The landing page as the caller just read it, if it did. */
  landing?: Landing;
  /** Whether the signup page is read again: while the Product has no Registration, or is waitlisted (#40 §1). */
  readSignup: boolean;
  change: DossierChange;
  correction?: { version: number; shown: string; text: string };
}

/** A Dossier written again, not kept yet; or why it couldn't be; or the Assistant stopped the run. */
export type Rewritten = { written: StoredDossier } | { unwritten: string } | 'stopped';

/**
 * What a Dossier run recorded, the request that recorded it, and whether the Assistant stopped the run after; or why
 * it recorded none; or that it was stopped first.
 */
type Recorded = { record: DossierRecord; runId: string; request: ModelRequest; stopped: boolean } | { unwritten: string } | 'stopped';

const onProductHunt = (host: string) => onRootDomain(host, 'producthunt.com');

/** Product Hunt's redirect, the only URL a HEAD is sent to (#41). */
const isProductHuntRedirect = (url: string) => onProductHunt(hostOf(url)) && pathOf(url).startsWith('/r/');

/** Why a read that ended on Product Hunt is no landing page. */
function stoppedOnProductHunt({ botCheck }: PageRead): string {
  if (!botCheck) return 'its website redirect leads back to Product Hunt';
  return `its website redirect stops at a bot check${botCheck === 'unknown' ? '' : ` (${botCheck})`} on Product Hunt`;
}

export class Dossiers {
  #config: Config;
  #store: Store;
  #browser: BrowserService;
  #pi: PiRunner;
  #discord: DiscordRest;
  #personalDatabase: PersonalDatabase;
  #rawInputs: RawInputs;
  #status: Status;
  #walkthroughsDue: () => void;
  #walkthroughWithdrawn: (productId: number) => Promise<void>;
  #clock: Clock;
  #log: Log;

  constructor(options: {
    config: Config;
    store: Store;
    browser: BrowserService;
    pi: PiRunner;
    discord: DiscordRest;
    personalDatabase: PersonalDatabase;
    rawInputs: RawInputs;
    status: Status;
    /** Queues the preparation of each Walkthrough now due. */
    walkthroughsDue(): void;
    /** Shows the end of the Product's Walkthrough that its Dossier's withdrawal ended. */
    walkthroughWithdrawn(productId: number): Promise<void>;
    clock: Clock;
    log: Log;
  }) {
    this.#config = options.config;
    this.#store = options.store;
    this.#browser = options.browser;
    this.#pi = options.pi;
    this.#discord = options.discord;
    this.#personalDatabase = options.personalDatabase;
    this.#rawInputs = options.rawInputs;
    this.#status = options.status;
    this.#walkthroughsDue = options.walkthroughsDue;
    this.#walkthroughWithdrawn = options.walkthroughWithdrawn;
    this.#clock = options.clock;
    this.#log = options.log;
  }

  /**
   * Writes and posts the Dossier of each Launch that has none yet, in the order given. One that can't be written is
   * kept for a later try, and doesn't stop the rest; the outcome says why each one neither posted nor kept is so.
   * A Dossier kept for a later try is tried only by the queue's pass (`queued`), and none at the limit at all.
   */
  async writeFor(launches: DossierLaunchInput[], { queued = false } = {}): Promise<Written> {
    const problems: string[] = [];
    // Read once for the pass, as GitHub has it, so an edit the person made there counts from the next pass.
    let interestScope: Promise<string> | undefined;
    const readInterestScope = () =>
      (interestScope ??= this.#personalDatabase.sync().then(() => this.#personalDatabase.read('profile/interest-scope.md')));
    for (const input of launches) {
      let outcome: Outcome;
      try {
        outcome = await this.#write(input, readInterestScope, queued);
      } catch (error) {
        outcome = error instanceof NoProviderLeft ? this.#waitForProvider(input.launch.postId, error.message) : { problem: `the Assistant hit an error (${errorText(error)})` };
      }
      if (outcome === 'stopped') return 'stopped';
      if (typeof outcome !== 'string') {
        this.#log('dossier.unsettled', { postId: input.launch.postId, problem: outcome.problem });
        problems.push(`the Dossier for ${input.launch.name.trim()} couldn't be written: ${outcome.problem}`);
      }
    }
    await this.#noteStopped();
    return problems.length > 0 ? { problem: problems.join('; ') } : 'done';
  }

  /**
   * The Launches whose Dossier was kept for a later try and waits for the queue's pass: those under the limit not tried
   * since `since`, the Miner's latest start, and those a later try wrote whose post isn't up yet.
   */
  queued(since: Date): string[] {
    const due = this.#store.unwrittenDossiers().filter((t) => !this.#atLimit(t) && (t.waiting || t.unwrittenAt < since.toISOString()));
    const noProvider = this.#pi.noProviderLeft('registration');
    // A try needs a run, and a post doesn't. Each one due then waits for a provider, not for the next day's start.
    if (noProvider) for (const { postId, waiting } of due) if (!waiting) this.#waitForProvider(postId, noProvider);
    // A re-Launch added to its Dossier whose bump line or reopened post isn't shown yet needs no run either.
    return [...new Set([...(noProvider ? [] : due.map((t) => t.postId)), ...this.#store.unpostedTriedDossiers(), ...this.#store.unshownRelaunches().map((r) => r.postId)])];
  }

  /** The Launches whose Dossier waits for the registration role to have a provider again, which each 30-minute pass tries. */
  waitingForProvider(): string[] {
    return this.#store.unwrittenDossiers().filter((t) => t.waiting && !this.#atLimit(t)).map((t) => t.postId);
  }

  /** Whether a Launch's Dossier has had every try the limit allows. */
  #atLimit(tries: DossierTries | undefined): boolean {
    return tries !== undefined && tries.tries >= this.#config.dossiers.tries;
  }

  async #write(input: DossierLaunchInput, interestScope: () => Promise<string>, queued: boolean): Promise<Outcome> {
    const { launch } = input;
    let product = this.#store.productOfLaunch(launch.postId);
    let landing: Landing | undefined;
    if (!product) {
      const tries = this.#store.dossierTries(launch.postId);
      // One at the limit is tried no more, and one kept for a later try waits for the queue's pass.
      if (this.#atLimit(tries) || (tries && !queued)) return 'kept';
      // Nothing is read for a run that can't start.
      const noProvider = this.#pi.noProviderLeft('registration');
      if (noProvider) return this.#waitForProvider(launch.postId, noProvider);
      const tried = await this.#try(input, interestScope);
      if (tried === 'stopped') return tried;
      if ('unwritten' in tried) return this.#unwritten(launch, tried.unwritten);
      if ('relaunch' in tried) ({ relaunch: product, landing } = tried);
      else product = tried.product;
    }
    const relaunch = this.#store.relaunch(launch.postId);
    if (relaunch && relaunch.version === null) {
      if (!landing) {
        const tries = this.#store.dossierTries(launch.postId);
        if (this.#atLimit(tries) || (tries && !queued)) return 'kept';
        const noProvider = this.#pi.noProviderLeft('registration');
        if (noProvider) return this.#waitForProvider(launch.postId, noProvider);
      }
      const added = await this.#addLaunch(product, input, landing);
      if (added === 'stopped') return added;
      if (added !== 'added') return this.#unwritten(launch, added.unwritten);
    }
    const added = this.#store.relaunch(launch.postId);
    if (added && added.version !== null && !added.shownAt) return this.#showRelaunch(added, input);
    if (product.withdrawnAt) return this.#putBack(product, input);
    await this.#ensurePost(product);
    this.#walkthroughsDue();
    return 'posted';
  }

  /**
   * One try at the Dossier of a Launch filed under no Product: its landing page read, then, unless that page is on a
   * Product's root domain already, its run.
   */
  async #try(input: DossierLaunchInput, interestScope: () => Promise<string>): Promise<Tried> {
    const { launch } = input;
    const landing = await this.#readLanding(launch);
    if ('problem' in landing) return { unwritten: landing.problem };
    const known = this.#store.productByDomain(landing.rootDomain);
    if (!known) return this.#writeNew(input, landing, await interestScope());
    const registered = Boolean(this.#store.registration(known.id));
    this.#store.saveRelaunch({ postId: launch.postId, productId: known.id, registered, at: this.#clock.now().toISOString() });
    this.#log('dossier.re-launch', { postId: launch.postId, rootDomain: known.rootDomain, productId: known.id, registered });
    return { relaunch: known, landing };
  }

  /**
   * Adds a re-Launch to its Product's Dossier: written again from fresh reads, with the new Launch last, as the next
   * version, kept with how many Offers it brought and whether its day's list names it. A Product whose last
   * Walkthrough ended without an Approval is due a fresh one.
   */
  async #addLaunch(product: Product, input: DossierLaunchInput, landing: Landing | undefined): Promise<'added' | 'stopped' | { unwritten: string }> {
    const { launch, date } = input;
    const latest = this.#store.latestDossier(product.id)!;
    const registration = this.#store.registration(product.id);
    const added: DossierLaunch = { postId: launch.postId, date, slug: launch.slug, fit: input.fit, rank: launch.rank, featuredCount: input.featuredCount };
    // In the order of their days: a re-Launch whose rewrite succeeds only after a later one's goes before it.
    const launches = [...latest.dossier.launches.filter((l) => l.postId !== launch.postId), added].sort((a, b) => a.date.localeCompare(b.date) || a.postId.localeCompare(b.postId));
    const rewritten = await this.rewrite({
      product,
      launches,
      ...(landing ? { landing } : {}),
      readSignup: readsSignup(registration),
      change: { kind: 'launch', postId: launch.postId },
    });
    if (rewritten === 'stopped' || 'unwritten' in rewritten) return rewritten;
    const { written } = rewritten;
    const relaunch = this.#store.relaunch(launch.postId)!;
    const brought = broughtOffers(latest.dossier, written.dossier, launch.makerComments.length > 0);
    // A Product with a Registration gets a line in the day's list only for a new Offer (#9), as settled before that
    // list goes out; one decided after keeps the line the list was posted with.
    const listed = !relaunch.registered || brought > 0 || Boolean(this.#store.dayPost(date).postedAt);
    const fresh = !registration && this.#walkthroughEnded(product.id);
    this.#store.saveDossierVersion({
      ...written,
      also: () => {
        this.#store.saveRelaunchAdded(launch.postId, written.version, brought, listed);
        if (fresh) this.#store.saveProductFreshWalkthrough(product.id, 'launch');
      },
    });
    this.#log('dossier.rewritten', { productId: product.id, version: written.version, change: 'launch', postId: launch.postId, newOffers: brought, runId: written.runId });
    return 'added';
  }

  /**
   * Shows a re-Launch added to its Dossier: `dossier.md`, the new version in the card, a withdrawn post reopened, and
   * the bump line that moves the post to the top of the forum, sent once. While a withdrawn post's tags can't be read,
   * it is left as it is, to be reopened at a later try.
   */
  async #showRelaunch(relaunch: Relaunch, input: DossierLaunchInput): Promise<Outcome> {
    const product = this.#store.product(relaunch.productId)!;
    const { launch, date } = input;
    if (product.threadId) {
      const back = { ...product, withdrawnAt: null };
      const tags = await this.#tagIds(back);
      if (!tags && product.withdrawnAt) return { problem: "its post can't be reopened while the Products forum's tags can't be read" };
      // Queued before Discord changes and written after, so a stop between the two loses nothing.
      this.#personalDatabase.queue(dossierFileOf(this.#store, product.id, `its Launch of ${fullDate(date)} added`, null));
      await this.#discord.editThread(product.threadId, { archived: false, ...(tags ? { applied_tags: tags } : {}) });
      await this.#discord.editMessage(product.threadId, product.threadId, asEdit(await this.#card(back)));
      if (product.withdrawnAt) this.#store.saveProductPutBack(product.id);
      if (!relaunch.bumpIntended) {
        // Marked before it is sent; an uncertain send counts as sent (ADR 0007).
        this.#store.saveRelaunchBumpIntended(launch.postId, true);
        try {
          const line = relaunch.registered
            ? `-# Launched again ${dayLabel(date)} as “${escapeMarkdown(cut(launch.name.trim(), 80))}” · added to the Dossier above`
            : `-# Launched again ${dayLabel(date)} · fit ${input.fit} · new Dossier above${product.freshWalkthrough && this.#config.walkthroughs.on ? ` · Walkthrough in <#${this.#config.discord.needsYouChannelId}>` : ''}`;
          const { messageId } = await this.#discord.sendMessage(product.threadId, silentMessage([text(line)]));
          this.#store.saveRelaunchBump(launch.postId, messageId);
        } catch (error) {
          if (refused(error)) this.#store.saveRelaunchBumpIntended(launch.postId, false);
          throw error;
        }
      }
    } else {
      this.#personalDatabase.queue(dossierFileOf(this.#store, product.id, `its Launch of ${fullDate(date)} added`));
      await this.#ensurePost(product);
    }
    this.#store.saveRelaunchShown(launch.postId, this.#clock.now().toISOString());
    this.#log('dossier.re-launch-shown', { postId: launch.postId, productId: product.id });
    this.#walkthroughsDue();
    return 'posted';
  }

  /** Counts a try that ended without the Launch's Dossier, and keeps why, for a later try. */
  #unwritten(launch: Launch, why: string): 'kept' {
    this.#store.saveDossierUnwritten(launch.postId, why, this.#clock.now().toISOString());
    this.#log('dossier.unwritten', { postId: launch.postId, tries: this.#store.dossierTries(launch.postId)!.tries, why });
    return 'kept';
  }

  /** Keeps why the Launch's Dossier waits for a provider. Its role being out says nothing of it, so no try counts (#46). */
  #waitForProvider(postId: string, why: string): 'kept' {
    this.#store.saveDossierWaiting(postId, why, this.#clock.now().toISOString());
    this.#log('dossier.waiting', { postId, why });
    return 'kept';
  }

  /** Tells #status, once, of each Dossier at the limit, which won't be tried again. */
  async #noteStopped(): Promise<void> {
    for (const tries of this.#store.unwrittenDossiers().filter((t) => this.#atLimit(t) && !t.stopNotedAt)) {
      const launch = this.#store.launch(tries.postId)!;
      const line = stoppedLine(launch.name.trim(), launch.date, tries);
      // Marked before it is said; an uncertain send counts as said (ADR 0007).
      this.#store.saveDossierStopNoted(tries.postId, this.#clock.now().toISOString());
      try {
        await this.#status.say(line);
        this.#log('dossier.stopped', { postId: tries.postId, tries: tries.tries, why: tries.why });
      } catch (error) {
        if (refused(error)) this.#store.saveDossierStopNoted(tries.postId, null);
        this.#log('dossier.status-failed', { postId: tries.postId, error: errorText(error) });
      }
    }
  }

  /**
   * Closes the post of the Product a Launch is filed under, if it has one still open, as a Correction put the Launch
   * below its day's line: the first message becomes the one given, the post is tagged *Skipped*, `dossier.md` says what
   * withdrew it (`why`), and a Walkthrough still waiting ends. A Product another of whose Launches is at or above its
   * own day's line keeps its Dossier (#66). While the forum's tags can't be read, the post is left as it is, to be
   * withdrawn at a later try.
   */
  async withdraw(postId: string, first: (product: Product) => MessagePayload, why: string): Promise<'done' | { problem: string }> {
    const product = this.#store.productOfLaunch(postId);
    if (!product?.threadId || product.withdrawnAt) return 'done';
    const keeping = this.#store.productLaunchIds(product.id).find((other) => other !== postId && this.#atOrAboveLine(other));
    if (keeping) {
      this.#log('dossier.kept', { postId, productId: product.id, by: keeping });
      return 'done';
    }
    const { dossier } = this.#store.latestDossier(product.id)!;
    const tags = await this.#tagIds({ ...product, withdrawnAt: this.#clock.now().toISOString() });
    if (!tags) return { problem: `the Dossier for ${dossier.name} can't be withdrawn while the Products forum's tags can't be read` };
    // Queued before Discord changes and written after, so a stop between the two loses nothing.
    this.#personalDatabase.queue(dossierFileOf(this.#store, product.id, 'withdrawn after your Correction', why));
    // An archived post can't be edited, so it is opened first, and closed once its first message is replaced.
    await this.#discord.editThread(product.threadId, { archived: false });
    await this.#discord.editMessage(product.threadId, product.threadId, asEdit(first(product)));
    await this.#discord.editThread(product.threadId, { applied_tags: tags, archived: true });
    // The waiting Walkthrough ends with it in the same write; its card follows, or at the next start after a stop.
    this.#store.saveProductWithdrawn(product.id, this.#clock.now().toISOString(), why);
    this.#log('dossier.withdrawn', { postId, productId: product.id, threadId: product.threadId });
    await this.#walkthroughWithdrawn(product.id);
    return 'done';
  }

  /** The Fit a Launch's line now shows, its first judgment's or one a Correction gave; as kept, while its day has no line. */
  #shownFit(l: DossierLaunch): number {
    if (!this.#store.dayLine(l.date)) return l.fit;
    return dayLaunches(this.#store, l.date).find((shown) => shown.postId === l.postId)?.fit ?? l.fit;
  }

  /** Whether a Launch's line, as its day now shows it, is at or above that day's line. */
  #atOrAboveLine(postId: string): boolean {
    const date = this.#store.launch(postId)?.date;
    const line = date && this.#store.dayLine(date);
    if (!date || !line) return false;
    const shown = dayLaunches(this.#store, date).find((l) => l.postId === postId);
    return shown !== undefined && outcomeOf(shown, line.line) === 'dossier';
  }

  /**
   * Reopens a withdrawn Product's post, as a Correction put its Launch back above the line: its Dossier is written
   * again from fresh reads of all three pages (#40 §3), as a new version giving the Launch its new Fit, and a fresh
   * Walkthrough is due if the one it had ended. A rewrite that can't be done puts the latest version back as it was,
   * so no run is tried again for it. While the forum's tags can't be read, the post is left as it is, to be put back
   * at a later try.
   */
  async #putBack(product: Product, input: DossierLaunchInput): Promise<'posted' | 'stopped' | { problem: string }> {
    const threadId = product.threadId!;
    const tags = await this.#tagIds({ ...product, withdrawnAt: null });
    // writeFor names the Dossier this is about.
    if (!tags) return { problem: "its post can't be reopened while the Products forum's tags can't be read" };
    const latest = this.#store.latestDossier(product.id)!;
    // A version written to end this withdrawal, before a stop, is the one put back, and a rewrite tried for it that
    // failed isn't run again: the latest version is put back as it was.
    const written = latest.dossier.change?.kind === 'put-back' && latest.dossier.change.withdrawnAt === product.withdrawnAt;
    if (!written && product.putBackTried !== product.withdrawnAt) {
      const noProvider = this.#pi.noProviderLeft('registration');
      if (noProvider) return { problem: noProvider };
      const registration = this.#store.registration(product.id);
      const rewritten = await this.rewrite({
        product,
        launches: latest.dossier.launches,
        readSignup: readsSignup(registration),
        change: { kind: 'put-back', postId: input.launch.postId, withdrawnAt: product.withdrawnAt! },
      });
      if (rewritten === 'stopped') return 'stopped';
      if ('unwritten' in rewritten) {
        this.#store.saveProductPutBackTried(product.id, product.withdrawnAt!);
        this.#log('dossier.put-back-unwritten', { productId: product.id, why: rewritten.unwritten });
      } else {
        this.#store.saveDossierVersion(rewritten.written);
        this.#log('dossier.rewritten', { productId: product.id, version: rewritten.written.version, change: 'put-back', runId: rewritten.written.runId });
      }
    }
    // Queued before Discord changes and written after, so a stop between the two loses nothing.
    this.#personalDatabase.queue(dossierFileOf(this.#store, product.id, 'put back after your Correction', null));
    const back = { ...product, withdrawnAt: null };
    await this.#discord.editThread(threadId, { archived: false });
    await this.#discord.editMessage(threadId, threadId, asEdit(await this.#card(back)));
    await this.#discord.editThread(threadId, { applied_tags: tags });
    this.#store.saveProductPutBack(product.id, this.#walkthroughEnded(product.id) ? 'put-back' : null);
    this.#log('dossier.put-back', { productId: product.id, threadId });
    this.#walkthroughsDue();
    return 'posted';
  }

  /**
   * Whether the Product's last Walkthrough ended without an Approval, dismissed, lapsed or withdrawn with its Dossier,
   * so a new Dossier brings a fresh one (#40 §3). A Product with a Registration, or a wall that rules one out, gets none.
   */
  #walkthroughEnded(productId: number): boolean {
    const latest = this.#store.latestWalkthrough(productId);
    if (!latest || this.#store.registration(productId) || this.#store.noWalkthrough(productId)) return false;
    return Boolean(latest.dismissedAt || latest.withdrawnAt || (latest.lapsedAt && !latest.againTappedAt));
  }

  /**
   * Shows where a posted Product now stands: its Dossier's Register line and its post's tags, as the store has them.
   * While the forum's tags can't be read, the tags are left as they are. A withdrawn Dossier's post is left as it is.
   */
  async restand(productId: number, state: DossierCardState = this.#stateOf(productId)): Promise<void> {
    const product = this.#store.product(productId)!;
    // A withdrawn Dossier's post shows its withdrawal until a Correction puts it back.
    if (product.withdrawnAt) return;
    const threadId = product.threadId!;
    const tags = await this.#tagIds(product);
    // An archived post can't be edited, so it is opened first.
    await this.#discord.editThread(threadId, { archived: false, ...(tags ? { applied_tags: tags } : {}) });
    await this.#discord.editMessage(threadId, threadId, asEdit(await this.#card(product, state)));
  }

  /** Where a Dossier's card stands when nothing says otherwise: re-checking while a Correction of it is under way. */
  #stateOf(productId: number): DossierCardState {
    return this.#store.pendingDossierCorrection(productId) ? { kind: 're-checking' } : { kind: 'open' };
  }

  /** Shows the Product's latest Dossier in its card, in the state given, with its tags as the store has them. */
  showCard(productId: number, state: DossierCardState): Promise<void> {
    return this.restand(productId, state);
  }

  /** A version of the Product's Dossier as its card showed it, open, for a run's prompt. */
  async shownText(productId: number, version: number): Promise<string> {
    const product = this.#store.product(productId)!;
    const { dossier } = this.#store.dossierVersions(productId).find((v) => v.version === version)!;
    const { registerNote } = standingOf(this.#store, product, this.#config.discord.needsYouChannelId);
    const url = await this.#personalDatabase.fileUrl(dossierPath(product.rootDomain));
    const extra: CardExtra = { version, fromYou: this.#store.fromYouOffers(productId), state: { kind: 'open' } };
    return textOf(dossierCard(dossier, productId, url, registerNote, extra).message.components);
  }

  /**
   * The Dossier's card as it now reads, its Register line saying where the Walkthrough stands: re-checking while a
   * Correction of it is under way, unless a state is given.
   */
  async #card(product: Product, state: DossierCardState = this.#stateOf(product.id)): Promise<MessagePayload> {
    const { dossier } = this.#store.latestDossier(product.id)!;
    const { registerNote } = standingOf(this.#store, product, this.#config.discord.needsYouChannelId);
    return dossierCard(dossier, product.id, await this.#personalDatabase.fileUrl(dossierPath(product.rootDomain)), registerNote, this.extraOf(product.id, state)).message;
  }

  /** The landing page the Launch's website redirect leads to, and the root domain it is on. */
  async #readLanding(launch: Launch): Promise<Landing | { problem: string }> {
    const read = await this.#readTowardLanding(launch.website);
    if ('problem' in read) return read;
    if (!onProductHunt(read.page.finalHost)) return this.#landingAt(launch.website, read);
    // Product Hunt's website is read only through the redirect; one that leads back there is no landing page. A bot
    // check there, such as the Cloudflare challenge the VM's browser met from 2026-10-31 (#85), is named instead,
    // since behind it the redirect may still lead to a landing page: a HEAD of it still says where, as #41 allows.
    if (!read.page.botCheck) return { problem: stoppedOnProductHunt(read.page) };
    const address = await this.#addressPastBotCheck(launch);
    if (!address) return { problem: stoppedOnProductHunt(read.page) };
    const landing = await this.#readTowardLanding(address);
    if ('problem' in landing) return landing;
    if (onProductHunt(landing.page.finalHost)) return { problem: stoppedOnProductHunt(landing.page) };
    return this.#landingAt(address, landing);
  }

  /** A read on the way to the landing page, or why it won't load. */
  async #readTowardLanding(url: string): Promise<Read | { problem: string }> {
    const readAt = this.#clock.now();
    const read = await this.#browser.read(url);
    return read.ok ? { page: read.page, readAt } : { problem: `its landing page won't load (${read.error})` };
  }

  /**
   * Where a HEAD of the Launch's redirect points, unless that is nowhere or back on Product Hunt. It logs either way,
   * naming the Launch's website, so a line in the journal is enough to try that link again (#104).
   */
  async #addressPastBotCheck(launch: Launch): Promise<string | null> {
    const { postId, website } = launch;
    if (!isProductHuntRedirect(website)) {
      this.#log('dossier.redirect-unread', { postId, website, why: "not Product Hunt's redirect, so no HEAD was sent" });
      return null;
    }
    const head = await this.#browser.redirect(website);
    if (head.ok && head.location && !onProductHunt(hostOf(head.location))) {
      this.#log('dossier.redirect-head', { postId, website, status: head.status, location: head.location });
      return head.location;
    }
    this.#log('dossier.redirect-unread', { postId, website, ...(head.ok ? { status: head.status, location: head.location } : { error: head.error }) });
    return null;
  }

  /** A read as the Launch's landing page, kept under the root domain it is on. */
  #landingAt(url: string, read: Read): Landing | { problem: string } {
    const root = productKey(read.page.finalUrl, this.#config.dossiers.sharedHosts);
    if (!root) return { problem: 'its landing page has no host' };
    this.#keep(root, url, read.page, read.readAt);
    return { ...read, rootDomain: root };
  }

  /** Reads a page the landing page links to; one that won't load is left out, saying why. */
  async #readLinked(which: string, href: string | undefined, root: string): Promise<PageInput> {
    if (!href) return { missing: `the landing page links to no ${which}` };
    const readAt = this.#clock.now();
    const read = await this.#browser.read(href);
    if (!read.ok) {
      this.#log('dossier.page-unread', { url: href, error: read.error });
      return { missing: `the landing page links to a ${which}, but it won't load (${read.error})` };
    }
    this.#keep(root, href, read.page, readAt);
    return { page: read.page, readAt };
  }

  /** Keeps a read as it came for 90 days, outside git, for Rule cases. */
  #keep(root: string, url: string, page: PageRead, readAt: Date): void {
    this.#rawInputs.keep('pages', keyHost(root), JSON.stringify({ url, readAt: readAt.toISOString(), page }));
  }

  /** Reads the rest of a new Product's pages, runs its Dossier, and keeps the Product with it. */
  async #writeNew(input: DossierLaunchInput, landing: Landing, interestScope: string): Promise<Tried> {
    const { launch, date } = input;
    const root = landing.rootDomain;
    const { sharedHosts } = this.#config.dossiers;
    const pricing = await this.#readLinked('pricing page', pricingLink(landing.page, root, sharedHosts), root);
    const signupHref = signupLink(landing.page, root, sharedHosts);
    const signup = await this.#readLinked('signup page', signupHref, root);
    const launchLink = launchUrl(launch.slug);
    const links: Dossier['links'] = {
      launch: launchLink,
      // The Maker comments are one source, linked at the first of them.
      ...(launch.makerComments[0] ? { 'maker-comment': `${launchLink}?comment=${encodeURIComponent(launch.makerComments[0].id)}` } : {}),
      'landing-page': citedUrl(landing.page),
      ...('page' in pricing ? { 'pricing-page': citedUrl(pricing.page) } : {}),
      ...('page' in signup ? { 'signup-page': citedUrl(signup.page) } : {}),
    };
    const given = new Set<SourceKey>([...(Object.keys(links) as SourceKey[]), 'interest-scope']);
    const base: Omit<Dossier, 'record'> = {
      name: launch.name.trim(),
      tagline: launch.tagline.trim(),
      rootDomain: root,
      launches: [{ postId: launch.postId, date, slug: launch.slug, fit: input.fit, rank: launch.rank, featuredCount: input.featuredCount }],
      links,
      readAt: landing.readAt.toISOString(),
      startUrl: signupHref ?? landing.page.finalUrl,
    };

    const recorded = await this.#runDossier(
      base,
      given,
      dossierPrompt({ interestScope, launch, date, landing, pricing, signup, given: [...given] }),
      FIRST_VERSION,
    );
    if (recorded === 'stopped' || 'unwritten' in recorded) return recorded;
    const { runId } = recorded;
    const dossier: Dossier = { ...base, record: recorded.record };
    const at = this.#clock.now().toISOString();
    const { provider, model } = recorded.request;
    const id = this.#store.saveNewProduct({
      postId: launch.postId,
      title: postTitle(dossier),
      dossier: { dossier, runId, provider, model, writtenAt: at },
      files: newProductFiles(dossier, 1),
    });
    this.#log('dossier.written', { postId: launch.postId, rootDomain: root, productId: id, state: dossier.record.state, runId, provider, model });
    if (recorded.stopped) return 'stopped';
    return { product: this.#store.product(id)! };
  }

  /**
   * A Dossier run: the model records the Dossier, plain code checks it against the sources the run was given, and a
   * Dossier too long for Discord, as `extra` shows it, is turned back once to be shortened (#40 §4).
   */
  async #runDossier(
    base: Omit<Dossier, 'record'>,
    given: ReadonlySet<SourceKey>,
    prompt: string,
    extra: CardExtra,
  ): Promise<Recorded> {
    const root = base.rootDomain;
    let kept: { record: DossierRecord; request: ModelRequest; final: boolean } | undefined;
    const result = await this.#pi.run({
      kind: 'dossier',
      role: 'registration',
      item: root,
      prompt,
      onRecord: (record, runId) => {
        if (kept?.final) return { ok: false, error: 'The Dossier is recorded already; reply with one short line and stop.' };
        const read = readDossier(record, given);
        if (!read.ok) return read;
        // The forwarder records each model reply before it ends, so the reply holding this tool call is the latest.
        const request = this.#store.lastModelRequest(runId);
        if (!request) return { ok: false, error: 'No model request of this run is on record.' };
        if (kept) {
          // The one rewrite may shorten only What it is, For you and Note (#40 §4); every other part stays as first
          // recorded, and no source the first record cited is dropped.
          kept = { record: shortenedFrom(kept.record, read.record), request, final: true };
          return { ok: true, message: 'Recorded the shortened Dossier.' };
        }
        const over = overBy({ ...base, record: read.record }, 0, extra);
        kept = { record: read.record, request, final: over === 0 };
        if (over === 0) return { ok: true, message: 'Recorded the Dossier.' };
        this.#log('dossier.over-length', { rootDomain: root, runId, over });
        return {
          ok: false,
          error:
            `The Dossier runs ${over.toLocaleString('en-US')} characters over Discord's 4,000. Call record_dossier once more ` +
            'with whatItIs, forYou and note shortened by at least that much, and every other part as it was.',
        };
      },
    });
    if (kept) return { record: kept.record, runId: result.runId, request: kept.request, stopped: result.outcome === 'stopped' };
    if (result.outcome === 'stopped') return 'stopped';
    const why =
      result.outcome === 'capped'
        ? `its Dossier run hit its ${capText(result.cap!)}`
        : result.outcome === 'failed'
          ? `its Dossier run failed (${result.error ?? 'no reason given'})`
          : 'its Dossier run recorded no Dossier';
    return { unwritten: why };
  }

  /**
   * Writes a Product's Dossier again as its next version (#40 §1, #66), not kept yet: from fresh reads of its landing
   * and pricing pages, and its signup page when asked, by a registration-role run. A page that won't load is given as
   * its earlier read, kept in the raw inputs, which the version's foot then names; with none kept, a pricing or
   * signup page is left out, and a landing page leaves the Dossier unwritten.
   */
  async rewrite(ask: RewriteAsk): Promise<Rewritten> {
    const { product } = ask;
    const key = product.rootDomain;
    const previous = this.#store.latestDossier(product.id)!;
    const prev = previous.dossier;
    const { sharedHosts } = this.#config.dossiers;
    // Each Launch with the Fit its day's line now shows, which a Correction of that line may have changed.
    const dossierLaunches = ask.launches.map((l) => ({ ...l, fit: this.#shownFit(l) }));
    const launches = dossierLaunches.map((l) => this.#store.launch(l.postId)!);
    const first = launches[0]!;
    const latest = launches.at(-1)!;
    const asRead: Partial<Record<SourceKey, string>> = {};
    const startedAt = this.#clock.now();
    const fresh = ask.landing ?? (await this.#readLanding(latest));
    let landing: Read;
    if ('problem' in fresh) {
      const stored = this.#storedRead(key, prev.links['landing-page']);
      if (!stored) return { unwritten: fresh.problem };
      this.#log('dossier.page-as-read', { productId: product.id, page: 'landing-page', why: fresh.problem });
      asRead['landing-page'] = stored.readAt.toISOString();
      landing = { ...stored, earlier: `it couldn't be read again, as ${fresh.problem}` };
    } else {
      landing = fresh;
    }
    const pricing = await this.#readAgain(product.id, 'pricing-page', pricingLink(landing.page, key, sharedHosts), prev, asRead);
    const signupHref = ask.readSignup ? signupLink(landing.page, key, sharedHosts) : undefined;
    const signup = ask.readSignup ? await this.#readAgain(product.id, 'signup-page', signupHref, prev, asRead) : this.#notReadAgain(prev, key, asRead);
    const withComments = [...launches].reverse().find((l) => l.makerComments.length > 0);
    const links: Dossier['links'] = {
      launch: launchUrl(first.slug),
      ...(launches.length > 1 ? { 'new-launch': launchUrl(latest.slug) } : {}),
      ...(withComments ? { 'maker-comment': `${launchUrl(withComments.slug)}?comment=${encodeURIComponent(withComments.makerComments[0]!.id)}` } : {}),
      'landing-page': citedUrl(landing.page),
      ...('page' in pricing ? { 'pricing-page': citedUrl(pricing.page) } : {}),
      ...('page' in signup ? { 'signup-page': citedUrl(signup.page) } : {}),
    };
    const given = new Set<SourceKey>([...(Object.keys(links) as SourceKey[]), 'interest-scope']);
    const base: Omit<Dossier, 'record'> = {
      name: prev.name,
      tagline: prev.tagline,
      rootDomain: key,
      launches: dossierLaunches,
      links,
      readAt: ('problem' in fresh ? startedAt : fresh.readAt).toISOString(),
      startUrl: ask.readSignup ? (signupHref ?? landing.page.finalUrl) : prev.startUrl,
      ...(Object.keys(asRead).length > 0 ? { asRead } : {}),
      change: ask.change,
    };
    await this.#personalDatabase.sync();
    const interestScope = this.#personalDatabase.read('profile/interest-scope.md');
    // Every Launch after the first, so the Offer a re-Launch brings reaches the run whichever Launch is the latest.
    const laterLaunches = launches.slice(1).map((launch, i) => ({ launch, date: dossierLaunches[i + 1]!.date }));
    const prompt = dossierPrompt({
      interestScope,
      launch: first,
      date: dossierLaunches[0]!.date,
      landing,
      pricing,
      signup,
      given: [...given],
      ...(laterLaunches.length > 0 ? { laterLaunches } : {}),
      makerComments: withComments?.makerComments ?? [],
      ...(ask.correction ? { correction: ask.correction } : {}),
    });
    const extra: CardExtra = { version: previous.version + 1, fromYou: this.#store.fromYouOffers(product.id), state: { kind: 'open' } };
    const recorded = await this.#runDossier(base, given, prompt, extra);
    if (recorded === 'stopped' || 'unwritten' in recorded) return recorded;
    const { provider, model } = recorded.request;
    return {
      written: {
        productId: product.id,
        version: previous.version + 1,
        dossier: { ...base, record: recorded.record },
        runId: recorded.runId,
        provider,
        model,
        writtenAt: this.#clock.now().toISOString(),
      },
    };
  }

  /** Reads a page the landing page links to again; one that won't load is its earlier read, if one is kept. */
  async #readAgain(productId: number, source: 'pricing-page' | 'signup-page', href: string | undefined, prev: Dossier, asRead: Partial<Record<SourceKey, string>>): Promise<PageInput> {
    const which = SOURCE_NAMES_PLAIN[source];
    if (!href) return { missing: `the landing page links to no ${which}` };
    const readAt = this.#clock.now();
    const read = await this.#browser.read(href);
    if (read.ok) {
      this.#keep(prev.rootDomain, href, read.page, readAt);
      return { page: read.page, readAt };
    }
    this.#log('dossier.page-unread', { url: href, error: read.error });
    const stored = this.#storedRead(prev.rootDomain, prev.links[source]);
    if (!stored) return { missing: `the landing page links to a ${which}, but it won't load (${read.error})` };
    this.#log('dossier.page-as-read', { productId, page: source, why: read.error });
    asRead[source] = stored.readAt.toISOString();
    return { ...stored, earlier: `it won't load now (${read.error})` };
  }

  /** The signup page's earlier read, for a Product whose signup page isn't read again since it has a Registration. */
  #notReadAgain(prev: Dossier, key: string, asRead: Partial<Record<SourceKey, string>>): PageInput {
    const stored = this.#storedRead(key, prev.links['signup-page']);
    if (!stored) return { missing: "the signup page isn't read again once the Product has a Registration" };
    asRead['signup-page'] = stored.readAt.toISOString();
    return { ...stored, earlier: 'not read again, as the Product has a Registration' };
  }

  /** The latest read kept of the page a Dossier cites at this link, for as long as the raw inputs keep it. */
  #storedRead(key: string, link: string | undefined): Read | undefined {
    if (!link) return undefined;
    for (const body of this.#rawInputs.all('pages', keyHost(key))) {
      try {
        const kept = JSON.parse(body) as { readAt: string; page: PageRead };
        if (citedUrl(kept.page) === link) return { page: kept.page, readAt: new Date(kept.readAt) };
      } catch {
        // A kept read that doesn't parse is no read to give.
      }
    }
    return undefined;
  }

  /**
   * Whether the Product's latest Dossier still fits one Discord message with these Offers from the person, cut as far
   * as a card may be, and with the longest Register note and card note it may carry.
   */
  fitsWith(productId: number, fromYou: FromYouOffer[]): boolean {
    const { dossier, version } = this.#store.latestDossier(productId)!;
    const extra: CardExtra = { version, fromYou, state: { kind: 'open', note: 'x'.repeat(CARD_NOTE_CHARS) } };
    try {
      dossierCard(dossier, productId, `https://github.com/${'x'.repeat(120)}`, 'x'.repeat(REGISTER_NOTE_MAX), extra);
      return true;
    } catch {
      return false;
    }
  }

  /** What the card shows beside the Product's latest Dossier, in the state given. */
  extraOf(productId: number, state: DossierCardState = { kind: 'open' }): CardExtra {
    return { version: this.#store.latestDossier(productId)!.version, fromYou: this.#store.fromYouOffers(productId), state };
  }

  /** The Product's Dossier card as it now reads, in the state given. */
  card(productId: number, state: DossierCardState = this.#stateOf(productId)): Promise<MessagePayload> {
    return this.#card(this.#store.product(productId)!, state);
  }

  /** Posts the Product's Dossier as the first message of its post, once. */
  async #ensurePost(product: Product): Promise<void> {
    if (product.threadId) return;
    const forumId = this.#config.discord.productsForumId;
    if (product.postIntended) {
      // A stop between Discord taking the post and the store hearing back: the post is there, under its title.
      const found = await this.#discord.findForumPost(forumId, product.title, new Date(product.createdAt));
      if (found) {
        this.#store.saveProductPost(product.id, found);
        this.#log('dossier.post-read-back', { productId: product.id, threadId: found });
        return;
      }
    }
    const { dossier } = this.#store.latestDossier(product.id)!;
    const { message, shortened } = dossierCard(dossier, product.id, await this.#personalDatabase.fileUrl(dossierPath(product.rootDomain)), null, this.extraOf(product.id));
    const tags = (await this.#tagIds(product)) ?? [];
    this.#store.saveProductPostIntended(product.id);
    const { threadId } = await this.#discord.createForumPost(forumId, product.title, message, tags);
    this.#store.saveProductPost(product.id, threadId);
    this.#log('dossier.posted', { productId: product.id, rootDomain: product.rootDomain, threadId, shortened });
  }

  /**
   * The forum tags for where the Product stands, by the names the person gave them: *no account* for a Product with
   * no Walkthrough to come, *Skipped* once its Dossier is withdrawn, and for an open or waitlisted Product the tag of
   * where its Walkthrough or Registration stands. Undefined if the forum's tags can't be read.
   */
  async #tagIds(product: Product): Promise<string[] | undefined> {
    const names = standingOf(this.#store, product, this.#config.discord.needsYouChannelId).tags;
    if (names.length === 0) return [];
    // A tag only labels the post, so a forum whose tags can't be read leaves the post's tags as they are.
    let tags: { id: string; name: string }[];
    try {
      tags = await this.#discord.forumTags(this.#config.discord.productsForumId);
    } catch (error) {
      this.#log('dossier.tags-unread', { error: errorText(error) });
      return undefined;
    }
    return names.flatMap((name) => {
      const tag = tags.find((t) => t.name.toLowerCase() === name);
      if (!tag) this.#log('dossier.tag-missing', { tag: name });
      return tag ? [tag.id] : [];
    });
  }
}

/**
 * How many Offers a re-Launch brought: those of the version it was added in that cite the new Launch, or the Maker
 * comment once it is the new Launch's, and that the version before didn't have: none with the same code, and none
 * giving the same with no code, so an old Offer with a new code counts as new.
 */
function broughtOffers(before: Dossier, after: Dossier, newComments: boolean): number {
  const known = (o: Offer) =>
    before.record.offers.some((b) => (o.code !== null ? b.code === o.code : b.code === null && b.what.toLowerCase() === o.what.toLowerCase()));
  return after.record.offers.filter((o) => (o.sources.includes('new-launch') || (newComments && o.sources.includes('maker-comment'))) && !known(o)).length;
}

/** Whether a rewrite reads the signup page again: while the Product has no Registration, or is waitlisted (#40 §1). */
export const readsSignup = (registration: { state: string } | undefined) => !registration || registration.state === 'waitlisted';

/** Each page a Dossier reads again after its landing page, as a sentence names it. */
const SOURCE_NAMES_PLAIN = { 'pricing-page': 'pricing page', 'signup-page': 'signup page' } as const;

/** The #status line saying a Launch's Dossier won't be tried again, and why its tries wrote none. */
function stoppedLine(name: string, date: string, { tries, why }: DossierTries): string {
  const ended = tries === 1 ? `Its one try ended without one, because ${why}` : `Its ${tries} tries ended without one, the last because ${why}`;
  return `Dossiers: ${name}'s Dossier (${dayLabel(date)}) won't be tried again. ${ended}.`;
}

/** The first record with the rewrite's What it is, For you and Note, each citing what either version cited. */
function shortenedFrom(first: DossierRecord, rewrite: DossierRecord): DossierRecord {
  const merged = <P extends { sources: SourceKey[] }>(a: P, b: P): P => ({
    ...b,
    sources: SOURCE_KEYS.filter((k) => a.sources.includes(k) || b.sources.includes(k)),
  });
  return {
    ...first,
    whatItIs: merged(first.whatItIs, rewrite.whatItIs),
    forYou: merged(first.forYou, rewrite.forYou),
    note: first.note && (rewrite.note ? merged(first.note, rewrite.note) : first.note),
  };
}
