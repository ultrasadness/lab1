// The bot's time on Discord, and each return to it (#25, #70). While the bot is off Discord the person can't answer
// it, so the closes that end a wait on them hold: a Registration's 24-hour close, a Takeover's close, and a
// verification's hand-off. A login after more than 15 minutes off is a return (settled by the person on #70), as after
// a gateway outage or a bot that was down; a close due while the bot was off, or within 2 hours of the return, then
// waits until those 2 hours end. The return gets one card in #needs-you listing what waits on the person, with when it
// lapses, closes or is handed off, or one silent #status line when nothing does.
import type { Clock } from './clock.ts';
import { escapeMarkdown, text } from './discord/components.ts';
import { refused } from './discord/rest.ts';
import { errorText, type Log } from './log.ts';
import type { NeedsYou } from './needs-you.ts';
import { timeFrom } from './pacific.ts';
import type { Status } from './status.ts';
import type { Store } from './store.ts';

/** How long off Discord makes a login a return (settled on #70). */
export const OFF_MS = 15 * 60_000;
/** How long after a return the closes still wait. */
export const HOLD_MS = 2 * 60 * 60_000;
/** How soon a close due while the bot is off Discord is looked at again. */
const OFF_RECHECK_MS = 5 * 60_000;
/** The most the return card's list takes, leaving its heading, mention and footer room within Discord's 4,000. */
const LIST_CHARS = 3_600;

/** One thing that waits on the person at a return, and when it ends unanswered. */
export interface Waiting {
  kind: 'walkthrough' | 'registration' | 'takeover' | 'verification';
  product: string;
  threadId: string | null;
  /** When it lapses, closes or is handed off, the hold included. */
  at: Date;
}

export class DiscordReturns {
  #store: Store;
  #needsYou: NeedsYou;
  #status: Status;
  #loggedIn: () => boolean;
  #waiting: () => Waiting[];
  #clock: Clock;
  #log: Log;
  #plainWork: (work: Promise<void>) => void;
  #telling: Promise<void> = Promise.resolve();
  /** A login the store couldn't take, kept until it can, so the return it may be isn't lost. */
  #unsavedLogin: Date | undefined;

  constructor(options: {
    store: Store;
    needsYou: NeedsYou;
    status: Status;
    /** Whether the bot is logged in to Discord's gateway now. */
    loggedIn(): boolean;
    /** What waits on the person now, for a return's card. */
    waiting(): Waiting[];
    clock: Clock;
    log: Log;
    plainWork(work: Promise<void>): void;
  }) {
    this.#store = options.store;
    this.#needsYou = options.needsYou;
    this.#status = options.status;
    this.#loggedIn = options.loggedIn;
    this.#waiting = options.waiting;
    this.#clock = options.clock;
    this.#log = options.log;
    this.#plainWork = options.plainWork;
  }

  /**
   * The bot logged in to Discord's gateway: a return, if it had been off for more than 15 minutes. The return and the
   * time go in one store write; a store that can't take it keeps the login, for the next 5 minutes to save.
   */
  loggedIn(): void {
    this.#login(this.#clock.now());
  }

  /** Saves a login at `at`, and the return it is, if any. Returns whether the store took it. */
  #login(at: Date): boolean {
    let offSince: string | undefined;
    try {
      const on = this.#store.discordOnAt();
      offSince = on && at.getTime() - Date.parse(on) > OFF_MS ? on : undefined;
      this.#store.saveDiscordLogin(at.toISOString(), offSince);
    } catch (error) {
      this.#unsavedLogin = at;
      this.#log('discord.on-unsaved', { error: errorText(error) });
      return false;
    }
    this.#unsavedLogin = undefined;
    if (offSince) {
      this.#log('discord.returned', { offSince });
      this.#tell();
    }
    return true;
  }

  /** Every 5 minutes, and at a stop: the bot is still on Discord, if it is, and a login the store didn't take is saved. */
  stillOn(): void {
    if (this.#unsavedLogin && !this.#login(this.#unsavedLogin)) return;
    if (!this.#loggedIn()) return;
    try {
      this.#store.saveDiscordOnAt(this.#clock.now().toISOString());
    } catch (error) {
      this.#log('discord.on-unsaved', { error: errorText(error) });
    }
  }

  /** Says a return a stop, or a Discord that refused, left unsaid. */
  resume(): void {
    this.#tell();
  }

  /**
   * When a close due at `due` may happen: then, unless the bot is off Discord, or the close falls before the end of the
   * 2 hours after the latest return, which it then waits for. While the bot is off Discord, one already due is looked
   * at again shortly, as the return that ends it moves it on.
   */
  closeTime(due: Date): Date {
    const now = this.#clock.now().getTime();
    if (!this.#loggedIn() && due.getTime() <= now) return new Date(now + OFF_RECHECK_MS);
    const latest = this.#store.latestDiscordReturn();
    const holdEnds = latest ? Date.parse(latest.returnedAt) + HOLD_MS : 0;
    return due.getTime() < holdEnds ? new Date(holdEnds) : due;
  }

  #tell(): void {
    this.#telling = this.#telling.then(() => this.#sayUntold()).catch((error: unknown) => this.#log('discord.return-telling-failed', { error: errorText(error) }));
    this.#plainWork(this.#telling);
  }

  /** The latest return's card or line, once, marked before it is sent. An uncertain send counts as sent (ADR 0007). */
  async #sayUntold(): Promise<void> {
    const r = this.#store.latestDiscordReturn();
    if (!r || r.toldIntended) return;
    const [off, back] = [new Date(r.offSince), new Date(r.returnedAt)];
    const waiting = this.#waiting().sort((a, b) => a.at.getTime() - b.at.getTime());
    this.#store.saveDiscordReturnIntended(r.id, true);
    try {
      if (waiting.length === 0) {
        await this.#status.say(`Back on Discord at ${this.#timeText(back)}, off since ${this.#timeText(off)}: nothing waited on you`);
      } else {
        const lines = [`Off Discord from ${this.#timeText(off)} to ${this.#timeText(back)}. What waits on you:`];
        // The card stays within Discord's 4,000 characters: the soonest go in, and a last line counts the rest.
        for (const [i, w] of waiting.entries()) {
          const line = `- ${this.#line(w)}`;
          if ([...lines, line].join('\n').length > LIST_CHARS) {
            lines.push(`- and ${waiting.length - i} more, each in its Product's post.`);
            break;
          }
          lines.push(line);
        }
        const { messageId } = await this.#needsYou.post(`Back on Discord after ${duration(back.getTime() - off.getTime())}`, [
          text(lines.join('\n')),
          text(`-# The closes waited while the bot was off Discord, and wait until ${this.#timeText(new Date(back.getTime() + HOLD_MS))}.`),
        ]);
        this.#store.saveDiscordReturnMessage(r.id, messageId);
      }
      this.#log('discord.return-told', { waiting: waiting.length });
    } catch (error) {
      if (refused(error)) this.#store.saveDiscordReturnIntended(r.id, false);
      this.#log('discord.return-telling-failed', { error: errorText(error) });
    }
  }

  #line(w: Waiting): string {
    const name = `**${escapeMarkdown(w.product)}**${w.threadId ? ` in <#${w.threadId}>` : ''}`;
    const at = this.#timeText(w.at);
    if (w.kind === 'walkthrough') return `Walkthrough ${name} waits for your Approval: it lapses at ${at}.`;
    if (w.kind === 'registration') return `Registration ${name} has nothing final pressed: it closes at ${at}.`;
    if (w.kind === 'takeover') return `Registration ${name} is taken over by you: the Takeover closes at ${at}.`;
    return `Registration ${name} waits for its verification mail: it is handed to you at ${at}.`;
  }

  /** `14:05 PT` today, or `14:05 PT Thu Oct 15` on another day. */
  #timeText(at: Date): string {
    return timeFrom(this.#clock.now(), at);
  }
}

/** `3 h 20 min`, `45 min`, or `2 days 4 h`. */
function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const [days, hours, mins] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  if (days > 0) return `${days} day${days === 1 ? '' : 's'}${hours > 0 ? ` ${hours} h` : ''}`;
  return hours > 0 ? `${hours} h${mins > 0 ? ` ${mins} min` : ''}` : `${mins} min`;
}
