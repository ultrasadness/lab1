// Dead tokens (#25, #70): a token a service refuses gets one notice in #needs-you, naming it, what waits on it and the
// `ops/token` command to replace it. The notice is edited in place, and each morning a one-line reply under it mentions
// the person, the day before's reply deleted (settled by the person on #70), so each dead token holds one card and at
// most one reminder. Only what needs the token waits, as each part that uses it asks `isDead` before it acts.
//
// A token is found dead at its first failed use, or by `ops/token --check`, whose report the bot reads (token-report.ts),
// and works again at its next good use, or once a check made after it was found dead says it works, as after `ops/token`
// replaced it. The notice then shrinks to one line, and what waited goes on. A dead Discord token never gets here: the
// bot can't post with it, and its healthchecks.io ping stops, so it reaches the person as that check's email.
import type { Clock } from './clock.ts';
import { HOLD_MS } from './discord-returns.ts';
import { text } from './discord/components.ts';
import { refused } from './discord/rest.ts';
import { errorText, type Log } from './log.ts';
import type { NeedsYou } from './needs-you.ts';
import { pacificDate, shortTime, timeFrom } from './pacific.ts';
import type { TokenCheck } from './token-report.ts';
import type { DeadToken, Store } from './store.ts';

/** How soon a close due while a token it waits on is dead is looked at again. */
const RECHECK_MS = 5 * 60_000;

/** The name a provider's own key goes by: new-api holds it, so no `ops/token` command replaces it. */
export const providerKey = (provider: string) => `provider:${provider}`;

/** What a part that uses a token asks of it: whether it is dead, and what its use found. */
export type TokenWatch = Pick<DeadTokens, 'isDead' | 'dead' | 'works'>;

export class DeadTokens {
  #store: Store;
  #needsYou: NeedsYou;
  #label: (provider: string) => string;
  #onBack: (name: string) => void;
  #clock: Clock;
  #log: Log;
  #plainWork: (work: Promise<void>) => void;
  /** The telling under way: one at a time, so a notice and its shrinking keep their order. */
  #telling: Promise<void> = Promise.resolve();

  constructor(options: {
    store: Store;
    needsYou: NeedsYou;
    /** A provider's name on Discord. */
    label(provider: string): string;
    /** Called once a token works again, so what waited on it goes on now. */
    onBack(name: string): void;
    clock: Clock;
    log: Log;
    /** Runs work outside the use that found the token dead, so Discord never holds it up. */
    plainWork(work: Promise<void>): void;
  }) {
    this.#store = options.store;
    this.#needsYou = options.needsYou;
    this.#label = options.label;
    this.#onBack = options.onBack;
    this.#clock = options.clock;
    this.#log = options.log;
    this.#plainWork = options.plainWork;
  }

  /** Whether the token is dead now, so what needs it waits. */
  isDead(name: string): boolean {
    return this.#store.deadToken(name) !== undefined;
  }

  /** A service refused the token: what waits on it stops, and the person hears, once until it works again. */
  dead(name: string, why: string): void {
    if (!this.#store.saveDeadToken(name, why, this.#clock.now().toISOString())) return;
    this.#log('token.dead', { token: name, why });
    this.#tell();
  }

  /**
   * A use of the token went through, so whatever had it dead is over; or, given when the service last took the token,
   * only a dead mark made before then, as a read on a cached access token proves nothing of the tokens behind it.
   */
  works(name: string, provenAt?: Date): void {
    const dead = this.#store.deadToken(name);
    if (!dead || (provenAt && Date.parse(dead.since) >= provenAt.getTime())) return;
    if (!this.#store.saveDeadTokenBack(dead.id, this.#clock.now().toISOString())) return;
    this.#log('token.works', { token: name });
    this.#tell();
    this.#onBack(name);
  }

  /**
   * What `ops/token --check` found, as its report holds it: a token it found dead is dead, unless it worked again
   * after that check, and one it found working works, if that check came after it was found dead. A token it couldn't
   * check, or the Discord token, changes nothing.
   */
  checked(checks: TokenCheck[]): void {
    for (const check of checks) {
      if (check.name === 'discord-bot-token' || check.state === 'unknown') continue;
      const last = this.#store.lastDeadToken(check.name);
      const open = last && !last.backAt;
      if (check.state === 'dead' && !open && !(last && last.backAt! >= check.checkedAt)) this.dead(check.name, `${check.why} (ops/token --check)`);
      if (check.state === 'works' && open && last.since < check.checkedAt) this.works(check.name);
    }
  }

  /**
   * When a close due at `due` may happen, as far as these tokens go (settled by the person on #70): while one is dead, a
   * close already due is looked at again in 5 minutes, and one that falls within 2 hours after the latest of them worked
   * again waits until those 2 hours end, as after a return to Discord.
   */
  closeTime(names: string[], due: Date): Date {
    const now = this.#clock.now().getTime();
    if (names.some((name) => this.isDead(name)) && due.getTime() <= now) return new Date(now + RECHECK_MS);
    const backs = names.flatMap((name) => this.#store.lastDeadToken(name)?.backAt ?? []).map((at) => Date.parse(at));
    const holdEnds = backs.length > 0 ? Math.max(...backs) + HOLD_MS : 0;
    return due.getTime() < holdEnds ? new Date(holdEnds) : due;
  }

  /** Says whatever a stop, or a Discord that refused, left unsaid: at start, and every 5 minutes. */
  resume(): void {
    this.#tell();
  }

  /**
   * The morning reminder: each notice of a token dead since an earlier day is edited to say since when, and a one-line
   * reply under it mentions the person, the day before's deleted. It waits in the telling, behind a notice or a shrink
   * under way, and each token is read again after each await, as one may work again meanwhile.
   */
  remind(): Promise<void> {
    this.#telling = this.#telling.then(() => this.#remindAll()).catch((error: unknown) => this.#log('token.remind-failed', { error: errorText(error) }));
    return this.#telling;
  }

  async #remindAll(): Promise<void> {
    const today = pacificDate(this.#clock.now());
    for (const { name } of this.#store.openDeadTokens()) {
      const d = this.#store.deadToken(name);
      if (!d?.cardMessageId || d.remindedOn === today || pacificDate(new Date(d.since)) === today) continue;
      // The day before's reply goes first, so the card never holds two. One Discord won't delete waits for tomorrow.
      if (d.reminderMessageId) {
        try {
          await this.#needsYou.delete(d.reminderMessageId);
        } catch (error) {
          this.#log('token.remind-failed', { token: name, error: errorText(error) });
          continue;
        }
      }
      // Kept before it is sent: an uncertain send counts as sent (ADR 0007), so a morning reminds once.
      this.#store.saveDeadTokenReminder(d.id, today, null);
      try {
        const { messageId } = await this.#needsYou.reply(d.cardMessageId, `Still dead: ${this.#what(d)}. Paused: ${pausedBy(name, this.#label)}.`);
        this.#store.saveDeadTokenReminder(d.id, today, messageId);
      } catch (error) {
        if (refused(error)) this.#store.saveDeadTokenReminder(d.id, d.remindedOn ?? '', null);
        this.#log('token.remind-failed', { token: name, error: errorText(error) });
        continue;
      }
      this.#log('token.reminded', { token: name });
      // A token that works again by now has its shrink waiting behind this, which deletes the reply.
      const still = this.#store.deadToken(name);
      if (still?.id !== d.id) continue;
      try {
        await this.#needsYou.edit(d.cardMessageId, this.#card(still));
      } catch (error) {
        this.#log('token.remind-failed', { token: name, error: errorText(error) });
      }
    }
  }

  #tell(): void {
    this.#telling = this.#telling.then(() => this.#sayUntold()).catch((error: unknown) => this.#log('token.telling-failed', { error: errorText(error) }));
    this.#plainWork(this.#telling);
  }

  async #sayUntold(): Promise<void> {
    for (const d of this.#store.untoldDeadTokens()) {
      if (!d.backAt) await this.#post(d);
      else await this.#shrink(d);
    }
  }

  /** Posts the notice once, marked before it is sent. An uncertain send counts as sent (ADR 0007). */
  async #post(d: DeadToken): Promise<void> {
    this.#store.saveDeadTokenCardIntended(d.id, true);
    try {
      const { messageId } = await this.#needsYou.post(this.#heading(d), this.#body(d));
      this.#store.saveDeadTokenCard(d.id, messageId);
    } catch (error) {
      if (refused(error)) this.#store.saveDeadTokenCardIntended(d.id, false);
      this.#log('token.notice-failed', { token: d.name, error: errorText(error) });
    }
  }

  /** Shrinks the notice once the token works again, and deletes its reminder. Marked only after, since both can go twice. */
  async #shrink(d: DeadToken): Promise<void> {
    try {
      if (d.reminderMessageId) await this.#needsYou.delete(d.reminderMessageId);
      await this.#needsYou.shrink(d.cardMessageId!, `${this.#what(d)} works again, at ${this.#timeText(new Date(d.backAt!))}: what it paused goes on.`);
      this.#store.saveDeadTokenShrunk(d.id, this.#clock.now().toISOString());
    } catch (error) {
      this.#log('token.notice-failed', { token: d.name, error: errorText(error) });
    }
  }

  #card(d: DeadToken) {
    return this.#needsYou.card(this.#heading(d), this.#body(d));
  }

  #heading(d: DeadToken): string {
    const provider = providerOf(d.name);
    return provider ? `${this.#label(provider)} refused its own key` : `\`${d.name}\` is dead`;
  }

  #body(d: DeadToken) {
    const provider = providerOf(d.name);
    const since = new Date(d.since);
    const replace = provider
      ? `Replace the key in new-api's ${this.#label(provider)} channel.`
      : `Replace it on the VM: \`sudo ops/token ${d.name}\`.`;
    const lines = [`${capital(d.why)}, at ${this.#timeText(since)}.`, `Paused: ${pausedBy(d.name, this.#label)}.`, replace];
    return [text(lines.join('\n')), ...(d.remindedOn ? [text(`-# Dead since ${shortTime(since)} · reminded ${d.remindedOn}`)] : [])];
  }

  /** The token as a line names it. */
  #what(d: DeadToken): string {
    const provider = providerOf(d.name);
    return provider ? `${this.#label(provider)}'s own key` : `\`${d.name}\``;
  }

  /** `14:05 PT` today, or `14:05 PT Thu Oct 15` on another day. */
  #timeText(at: Date): string {
    return timeFrom(this.#clock.now(), at);
  }
}

/** What waits while the token is dead: only what needs it (#25). */
export function pausedBy(name: string, label: (provider: string) => string): string {
  const provider = providerOf(name);
  if (provider) return `nothing: each role on ${label(provider)} fails over to its next provider, if it has one`;
  if (name === 'producthunt-token') return 'the Miner, which skips each day until it works; the catch-up then judges the dates still in its window';
  if (name === 'gmail-refresh-token' || name === 'gmail-client-secret') return "reading the Signup mailbox, every Registration's submit, and its 24-hour close or hand-off";
  if (name === 'bitwarden-api-key' || name === 'bitwarden-master-password') return 'Approvals of Walkthroughs with a password field, and fills by reference';
  if (name === 'newapi-key-miner') return "the Miner's runs";
  if (name === 'newapi-key-registration') return 'the registration role’s runs: Dossiers, Walkthroughs and fill runs';
  if (name === 'newapi-key-mail') return 'mail runs';
  if (name === 'personal-database-deploy-key') return 'nothing: commits stay in the checkout, and go to GitHub once it works';
  if (name === 'healthchecks-ping-bot') return 'nothing, but no email would reach you if the bot stopped';
  if (name === 'healthchecks-ping-miner') return 'nothing, but no email would reach you if the Miner stopped finishing';
  if (name === 'healthchecks-ping-backup') return 'nothing, but no email would reach you if the nightly backup stopped';
  return 'nothing the bot runs yet';
}

function providerOf(name: string): string | undefined {
  return name.startsWith('provider:') ? name.slice('provider:'.length) : undefined;
}

const capital = (line: string) => `${line[0]!.toUpperCase()}${line.slice(1)}`;
