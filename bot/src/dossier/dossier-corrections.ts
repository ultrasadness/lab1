// Corrections of Dossiers and the Offers the person adds (#66, #33, #19 §5, #40 §1–§2).
// - Correct on a Dossier opens "What did it get wrong?", with the Dossier's version, Offer count and Fit above it.
//   Once sent, the card shows "re-checking after your Correction…" with both buttons off, and a Walkthrough still
//   waiting on the person has Approve off too. A registration-role run then writes the whole Dossier again from fresh
//   reads (`Dossiers.rewrite`), and the new version replaces the card in place, quoting the Correction. A Walkthrough
//   that waited is checked against it: it comes back unchanged, or as a new version on the same card. One approved
//   meanwhile, or before, is left as it is: a Dossier Correction changes only the Dossier then. The Fit stays the
//   Miner's, which only a Correction of the Launch's line changes (settled by the person on #66). Once done, another
//   registration-role run sorts the Correction under the Dossier Rules (#49), and `dossier.md` says what came of it.
// - Add Offer opens a pop-up taking what the Offer gives, its code, and its deadline or cap. The Offer joins the list
//   as **From you:**, in every later version too. It is no Correction, so nothing is sorted; once a Walkthrough is
//   approved, the pop-up says that using the Offer would need a new Approval.
// Each step is kept in the store before its work, so a stop picks up where it left off.
import type { Clock } from '../clock.ts';
import { asEdit, cut, popup, POPUP_TITLE_LIMIT, type MessagePayload, type Popup } from '../discord/components.ts';
import { fence } from '../fence.ts';
import { errorText, type Log } from '../log.ts';
import { CORRECTION_FIELD } from '../miner/corrections.ts';
import { count } from '../miner/day-post.ts';
import { dayLabel, pacificDate } from '../pacific.ts';
import type { PersonalDatabase } from '../personal-database.ts';
import type { PiRunner } from '../pi-runs.ts';
import { NoProviderLeft } from '../providers.ts';
import type { Proposals } from '../rules/proposals.ts';
import { runSort } from '../rules/sort-run.ts';
import { decidedText, INTEREST_SCOPE_PATH, sortingPrompt, sortKey, type SortedItem } from '../rules/sorting.ts';
import type { DossierCorrection, Store } from '../store.ts';
import { addOfferId, correctDossierId } from './card.ts';
import { FROM_YOU_LIMITS, type Dossier, type FromYouOffer } from './dossier.ts';
import { readsSignup, type Dossiers } from './dossiers.ts';
import { dossierFile, dossierFileOf } from './files.ts';

/** What became of a Walkthrough that waited on a Dossier Correction, as the Walkthroughs report it. */
export type Rechecked = NonNullable<DossierCorrection['walkthroughOutcome']>;

/** What the Walkthroughs do for a Dossier Correction: show where its waiting card stands, and check it once done. */
export interface WaitingWalkthroughs {
  /** Draws the Product's waiting Walkthrough card again as the store now has it. */
  redraw(productId: number): Promise<void>;
  /**
   * Checks the Walkthrough version that waited against the Dossier now written, and keeps what came of it, showing
   * nothing. `unapplied` says why the Dossier couldn't be written again, if it couldn't.
   */
  recheck(productId: number, version: number, unapplied: string | null): Promise<{ outcome: Rechecked; note: string | null } | 'stopped'>;
  /** Shows what came of that Walkthrough, as kept; showing it again shows the same. */
  showRechecked(productId: number, version: number, outcome: Rechecked, note: string | null): Promise<void>;
  /** Arms the lapse of each Walkthrough waiting, which a Walkthrough under a Dossier Correction is again once it is done. */
  armLapse(): void;
}

/** What a tap or a pop-up answers with, and the work it leaves to do; or why it is refused. */
export type Answered = { update: MessagePayload; work?: () => Promise<void> } | { popup: Popup } | { refused: string };

/** The Add Offer pop-up's fields. */
const OFFER_FIELDS = { what: 'what', code: 'code', limit: 'limit' } as const;

export class DossierCorrections {
  #store: Store;
  #pi: PiRunner;
  #dossiers: Dossiers;
  #walkthroughs: () => WaitingWalkthroughs;
  #personalDatabase: PersonalDatabase;
  #proposals: Proposals;
  #correctionsDue: () => void;
  #clock: Clock;
  #log: Log;

  constructor(options: {
    store: Store;
    pi: PiRunner;
    dossiers: Dossiers;
    /** The Walkthroughs, which are made after this. */
    walkthroughs: () => WaitingWalkthroughs;
    personalDatabase: PersonalDatabase;
    proposals: Proposals;
    /** Queues the work of the Dossier Corrections sent, in the background lane. */
    correctionsDue(): void;
    clock: Clock;
    log: Log;
  }) {
    this.#store = options.store;
    this.#pi = options.pi;
    this.#dossiers = options.dossiers;
    this.#walkthroughs = options.walkthroughs;
    this.#personalDatabase = options.personalDatabase;
    this.#proposals = options.proposals;
    this.#correctionsDue = options.correctionsDue;
    this.#clock = options.clock;
    this.#log = options.log;
  }

  /**
   * The action and Product a Dossier's button or pop-up names, by its id, and for a Correct pop-up, the version it was
   * opened on; undefined if it names none.
   */
  static productOf(customId: string): { action: 'correct' | 'add-offer'; productId: number; version: number | null } | undefined {
    const m = customId.match(/^(correct|add-offer):dossier:(\d+)(?::(\d+))?$/);
    return m ? { action: m[1] as 'correct' | 'add-offer', productId: Number(m[2]), version: m[3] === undefined ? null : Number(m[3]) } : undefined;
  }

  // ---------- Taps and pop-ups ----------

  /** The person tapped Correct or Add Offer on a Dossier: the pop-up to open, or why it can't. */
  popup(customId: string): Answered | undefined {
    const tapped = DossierCorrections.productOf(customId);
    if (!tapped) return undefined;
    const found = this.#open(tapped.productId);
    if ('refused' in found) return found;
    const { name, version, dossier } = found;
    if (tapped.action === 'add-offer') return { popup: this.#offerPopup(tapped.productId, name) };
    const offers = dossier.record.offers.length + this.#store.fromYouOffers(tapped.productId).length;
    const fit = dossier.launches.at(-1)!.fit;
    return {
      popup: popup(
        // The pop-up names the version it shows, so one sent after a newer version came is refused.
        `${correctDossierId(tapped.productId)}:${version}`,
        cut(`Correct · ${name}`, POPUP_TITLE_LIMIT),
        [`Dossier v${version} · ${count(offers, 'Offer')} · fit ${fit}`, '-# The Fit is the Miner’s: to change it, Correct the Launch’s line in the day’s list.'],
        CORRECTION_FIELD,
      ),
    };
  }

  /** The person sent a Dossier's Correct or Add Offer pop-up, whose fields `field` reads by id. */
  async submit(customId: string, field: (customId: string) => string | undefined): Promise<Answered | undefined> {
    const sent = DossierCorrections.productOf(customId);
    if (!sent) return undefined;
    const found = this.#open(sent.productId);
    if ('refused' in found) return found;
    if (sent.version !== null && sent.version !== found.version) {
      return { refused: `The Dossier changed since you opened Correct: it is v${found.version} now. Correct again.` };
    }
    return sent.action === 'add-offer' ? this.#addOffer(sent.productId, field) : this.#correct(sent.productId, found.version, field(CORRECTION_FIELD.customId) ?? '');
  }

  /** The Product's latest Dossier, unless it can't be corrected or added to now. */
  #open(productId: number): { name: string; version: number; dossier: Dossier } | { refused: string } {
    const product = this.#store.product(productId);
    const latest = product && this.#store.latestDossier(productId);
    if (!product || !latest) return { refused: 'That Dossier is no longer on record.' };
    if (product.withdrawnAt) return { refused: 'Its Dossier was withdrawn after your Correction of its Launch’s line; Correct that line to put it back.' };
    if (this.#store.pendingDossierCorrection(productId)) return { refused: 'It is being re-checked after your Correction already.' };
    return { name: latest.dossier.name.trim(), version: latest.version, dossier: latest.dossier };
  }

  /** Keeps the Correction, and answers with the card re-checking: both buttons off, as is Approve on a waiting Walkthrough. */
  async #correct(productId: number, version: number, entered: string): Promise<Answered> {
    const text = entered.trim();
    if (!text) return { refused: 'Say what the Dossier got wrong, and Correct again.' };
    const waiting = this.#store.openWalkthroughs().find((w) => w.productId === productId)?.version ?? null;
    const id = this.#store.saveDossierCorrection({ productId, version, text, submittedAt: this.#clock.now().toISOString(), walkthroughVersion: waiting });
    this.#log('dossier.correction-submitted', { id, productId, version, walkthroughVersion: waiting });
    return {
      update: asEdit(await this.#dossiers.card(productId, { kind: 're-checking' })),
      work: async () => {
        try {
          if (waiting !== null) await this.#walkthroughs().redraw(productId);
        } finally {
          this.#correctionsDue();
        }
      },
    };
  }

  /** The Add Offer pop-up, saying that a Walkthrough already approved would need a new Approval to use the Offer. */
  #offerPopup(productId: number, name: string): Popup {
    const registration = this.#store.registration(productId);
    const texts = [
      '-# For an Offer you saw that the Assistant couldn’t, such as on the Launch page. It is cited as from you, and is no Correction.',
      ...(registration ? [`-# Walkthrough v${registration.version} is approved already, so using this Offer would need a new Approval.`] : []),
    ];
    return popup(
      addOfferId(productId),
      cut(`Add Offer · ${name}`, POPUP_TITLE_LIMIT),
      texts,
      { customId: OFFER_FIELDS.what, label: 'What it gives', maxLength: FROM_YOU_LIMITS.what, oneLine: true },
      { customId: OFFER_FIELDS.code, label: 'Code', maxLength: FROM_YOU_LIMITS.code, oneLine: true, required: false },
      { customId: OFFER_FIELDS.limit, label: 'Deadline or cap', maxLength: FROM_YOU_LIMITS.limit, oneLine: true, required: false },
    );
  }

  /** Keeps the person's Offer, and answers with the card showing it; `dossier.md` follows. No Correction is made. */
  async #addOffer(productId: number, field: (customId: string) => string | undefined): Promise<Answered> {
    const value = (id: string, max: number) => {
      const v = (field(id) ?? '').replace(/\s+/g, ' ').trim();
      return v ? v.slice(0, max) : null;
    };
    const what = value(OFFER_FIELDS.what, FROM_YOU_LIMITS.what);
    if (!what) return { refused: 'Say what the Offer gives, and Add Offer again.' };
    const fromYou = this.#store.fromYouOffers(productId);
    if (fromYou.length >= FROM_YOU_LIMITS.offers) return { refused: `A Dossier takes at most ${FROM_YOU_LIMITS.offers} Offers from you, and this one has them.` };
    const offer: FromYouOffer = {
      what,
      code: value(OFFER_FIELDS.code, FROM_YOU_LIMITS.code),
      limit: value(OFFER_FIELDS.limit, FROM_YOU_LIMITS.limit),
      addedAt: this.#clock.now().toISOString(),
    };
    // Kept only while the card still fits Discord with it, so no Offer can leave a card that can't be drawn.
    if (!this.#dossiers.fitsWith(productId, [...fromYou, offer])) return { refused: 'That Offer won’t fit on the Dossier’s card. Add it again, shorter.' };
    this.#store.saveFromYouOffer(productId, offer);
    // Queued with the Offer, before the answer goes out, so a stop after it still writes the file at the next start.
    this.#personalDatabase.queue(dossierFileOf(this.#store, productId, 'an Offer from you added'));
    this.#log('dossier.offer-added', { productId });
    return { update: asEdit(await this.#dossiers.card(productId)), work: () => this.#personalDatabase.sync() };
  }

  // ---------- The Corrections' work ----------

  /**
   * Works through every Dossier Correction whose work isn't done, oldest first, then sorts each one whose Dossier was
   * written again and isn't sorted yet. Returns whether one is left for later.
   */
  async work(): Promise<boolean> {
    let left = false;
    for (const { id } of this.#store.unfinishedDossierCorrections()) {
      let done: 'done' | 'stopped' | { problem: string };
      try {
        done = await this.#finish(id);
      } catch (error) {
        done = { problem: error instanceof NoProviderLeft ? error.message : `the Assistant hit an error (${errorText(error)})` };
      }
      if (done === 'stopped') return false;
      if (done !== 'done') {
        left = true;
        this.#log('dossier.correction-unfinished', { id, problem: done.problem });
      }
    }
    for (const c of this.#store.unsortedDossierCorrections()) {
      try {
        if ((await this.#sort(c)) === 'stopped') return false;
      } catch (error) {
        left = true;
        this.#log('dossier.correction-unsorted', { id: c.id, error: errorText(error) });
      }
    }
    return left;
  }

  /**
   * The Correction's rewrite, then what came of it shown: the Walkthrough that waited checked against the new version,
   * `dossier.md` written again, and the card replaced in place, or open again saying why the Correction couldn't be
   * applied.
   */
  async #finish(id: number): Promise<'done' | 'stopped' | { problem: string }> {
    let c = this.#store.dossierCorrection(id)!;
    const { productId } = c;
    const product = this.#store.product(productId)!;
    if (c.redoneVersion === null && c.unapplied === null) {
      if (product.withdrawnAt) {
        // A Correction of its Launch's line withdrew it meanwhile.
        this.#store.saveDossierCorrectionUnapplied(id, 'its Dossier was withdrawn meanwhile');
      } else {
        const noProvider = this.#pi.noProviderLeft('registration');
        if (noProvider) return { problem: noProvider };
        const latest = this.#store.latestDossier(productId)!;
        const registration = this.#store.registration(productId);
        const rewritten = await this.#dossiers.rewrite({
          product,
          launches: latest.dossier.launches,
          readSignup: readsSignup(registration),
          change: { kind: 'corrected', text: c.text, at: c.submittedAt },
          correction: { version: c.version, shown: await this.#dossiers.shownText(productId, c.version), text: c.text },
        });
        if (rewritten === 'stopped') return 'stopped';
        if ('unwritten' in rewritten) {
          this.#store.saveDossierCorrectionUnapplied(id, rewritten.unwritten);
        } else {
          const { written } = rewritten;
          this.#store.saveDossierVersion({ ...written, also: () => this.#store.saveDossierCorrectionRedone(id, written.version) });
        }
      }
      c = this.#store.dossierCorrection(id)!;
      this.#log('dossier.corrected', { id, productId, version: c.redoneVersion, unapplied: c.unapplied });
    }
    // What came of the Walkthrough that waited is kept before it is shown, so showing it again runs nothing again.
    if (c.walkthroughVersion !== null && c.walkthroughOutcome === null) {
      const rechecked = await this.#walkthroughs().recheck(productId, c.walkthroughVersion, c.unapplied);
      if (rechecked === 'stopped') return 'stopped';
      this.#store.saveDossierCorrectionWalkthrough(id, rechecked.outcome, rechecked.note);
      c = this.#store.dossierCorrection(id)!;
    }
    if (c.walkthroughVersion !== null) await this.#walkthroughs().showRechecked(productId, c.walkthroughVersion, c.walkthroughOutcome!, c.walkthroughNote);
    // Queued before Discord changes and written after, so a stop between the two loses nothing.
    if (c.redoneVersion !== null) this.#personalDatabase.queue(dossierFileOf(this.#store, productId, 'after your Correction'));
    try {
      const note = c.unapplied ? `Your Correction couldn't be applied: ${c.unapplied}. Correct again.` : undefined;
      await this.#dossiers.showCard(productId, { kind: 'open', ...(note ? { note } : {}) });
    } finally {
      await this.#personalDatabase.sync();
    }
    this.#store.saveDossierCorrectionDone(id, this.#clock.now().toISOString());
    this.#log('dossier.correction-done', { id, productId, version: c.redoneVersion });
    this.#walkthroughs().armLapse();
    return 'done';
  }

  /** A version of the Product's Dossier, by its number. */
  #versionOf(productId: number, version: number): Dossier {
    return this.#store.dossierVersions(productId).find((v) => v.version === version)!.dossier;
  }

  // ---------- Sorting ----------

  /**
   * Once a Correction's Dossier is written again and shown, a registration-role run sorts it under the Dossier Rules
   * (#49), and `dossier.md` shows what came of it.
   */
  async #sort(c: DossierCorrection): Promise<'done' | 'stopped'> {
    const key = sortKey('dossier', c.id);
    let sort = this.#store.sortOf(key);
    if (!sort) {
      if ((await this.#runSort(c)) === 'stopped') return 'stopped';
      sort = this.#store.sortOf(key)!;
    }
    if (sort.outcome === 'proposed') await this.#proposals.post(sort);
    else await this.#showSort(c, sort.outcome === 'declined' ? 'is declined' : 'is fix only');
    this.#store.saveSortShown(key, this.#clock.now().toISOString());
    this.#log('dossier.correction-sorted', { id: c.id, outcome: sort.outcome });
    return 'done';
  }

  /** Shows in `dossier.md` what the person decided on the proposal a Dossier Correction's sort made. */
  async showDecision(id: number): Promise<void> {
    const c = this.#store.dossierCorrection(id)!;
    await this.#showSort(c, decidedText(this.#store.sortOf(sortKey('dossier', id))!));
  }

  async #showSort(c: DossierCorrection, what: string): Promise<void> {
    this.#personalDatabase.queue(dossierFileOf(this.#store, c.productId, `your Correction of Dossier v${c.version} ${what}`));
    await this.#personalDatabase.sync();
  }

  async #runSort(c: DossierCorrection): Promise<'stopped' | void> {
    const product = this.#store.product(c.productId)!;
    const name = this.#versionOf(c.productId, c.version).name.trim();
    const item: SortedItem = {
      name: `${name} Dossier`,
      day: dayLabel(pacificDate(new Date(c.submittedAt))),
      taughtOn: `Dossier v${c.version} of ${name} (${product.rootDomain})`,
      scope: 'dossier',
      correction: c.text,
    };
    await this.#personalDatabase.sync();
    const interestScope = this.#personalDatabase.read(INTEREST_SCOPE_PATH);
    const prompt = sortingPrompt({
      interestScope,
      what: 'the Dossier it wrote of a Product',
      scope: 'dossier',
      item: ['The Product:', fence(name), `Key: ${product.rootDomain}`],
      before: dossierFile(this.#versionOf(c.productId, c.version)),
      correction: c.text,
      after: dossierFile(this.#versionOf(c.productId, c.redoneVersion!)),
    });
    return runSort({
      pi: this.#pi,
      store: this.#store,
      clock: this.#clock,
      log: this.#log,
      correction: sortKey('dossier', c.id),
      role: 'registration',
      runItem: product.rootDomain,
      scope: 'dossier',
      item,
      interestScope,
      prompt,
    });
  }
}
