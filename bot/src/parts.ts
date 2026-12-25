// The parts the bot depends on (#26, #70): the browser service, new-api, GitHub as the Personal database reaches it,
// Gmail as the Signup mailbox reads it, and healthchecks.io. Each is checked every 5 minutes, or reports how its own
// work went. A part still down 10 minutes after its first failed check gets one silent #status line saying what it
// paused, as the spec's "Registrations paused: browser service won't start (sandbox off)" does, and one when it is
// back; a shorter outage gets neither. A dead token is no part down: its notice is dead-tokens.ts's.
import type { Clock } from './clock.ts';
import { refused } from './discord/rest.ts';
import { errorText, type Log } from './log.ts';
import { timeFrom } from './pacific.ts';
import type { Status } from './status.ts';
import type { Store } from './store.ts';

/** How long a part stays down before #status hears of it, from its first failed check (settled on #70). */
export const DOWN_LINE_MS = 10 * 60_000;

/** What a part's check found: undefined while it works, or what failed and since when, if the part keeps that itself. */
export type PartCheck = { why: string; since?: string } | undefined | 'unseen';

/**
 * How a part's own work has gone since the bot started, for a part that reports that rather than being asked: `unseen`
 * before its first try, then failing since its first failure, or undefined once a try went through. A restart forgets
 * it, so an outage the bot saw before keeps its record until a try says otherwise.
 */
export type WorkSeen = { since: string; why: string } | undefined | 'unseen';

/** A try that failed with `why`: failing since the first failure in a row. */
export const failedTry = (seen: WorkSeen, why: string, now: Date): WorkSeen => ({ since: typeof seen === 'object' ? seen.since : now.toISOString(), why });

export interface Part {
  /** Its name in the store. */
  name: string;
  /** Its name in a line. */
  label: string;
  /** What it pauses while it is down, as a line opens. */
  paused: string;
  check(): Promise<PartCheck>;
}

export class Parts {
  #parts: Part[];
  #store: Store;
  #status: Status;
  #clock: Clock;
  #log: Log;
  #plainWork: (work: Promise<void>) => void;
  /** The telling under way: one at a time, so a part's down and back lines keep their order. */
  #telling: Promise<void> = Promise.resolve();

  constructor(options: { parts: Part[]; store: Store; status: Status; clock: Clock; log: Log; plainWork(work: Promise<void>): void }) {
    this.#parts = options.parts;
    this.#store = options.store;
    this.#status = options.status;
    this.#clock = options.clock;
    this.#log = options.log;
    this.#plainWork = options.plainWork;
  }

  /**
   * Checks every part once, records what changed, and says what is due. A store that can't take the write leaves that
   * part as it was, for the next check to record.
   */
  async check(): Promise<void> {
    await Promise.all(
      this.#parts.map(async (part) => {
        const found = await part.check().catch((error: unknown): PartCheck => ({ why: errorText(error) }));
        if (found === 'unseen') return;
        const now = this.#clock.now().toISOString();
        try {
          const open = this.#store.partOutage(part.name);
          if (found) {
            this.#store.savePartDown(part.name, found.why, found.since ?? now);
            if (!open) this.#log('part.down', { part: part.name, why: found.why });
          } else if (open) {
            this.#store.savePartBack(open.id, now);
            this.#log('part.back', { part: part.name });
          }
        } catch (error) {
          this.#log('part.unsaved', { part: part.name, error: errorText(error) });
        }
      }),
    );
    this.#tell();
  }

  #tell(): void {
    this.#telling = this.#telling.then(() => this.#sayDue()).catch((error: unknown) => this.#log('part.telling-failed', { error: errorText(error) }));
    this.#plainWork(this.#telling);
  }

  async #sayDue(): Promise<void> {
    const now = this.#clock.now();
    for (const part of this.#parts) {
      const open = this.#store.partOutage(part.name);
      if (!open || open.notedAt || now.getTime() - Date.parse(open.since) < DOWN_LINE_MS) continue;
      await this.#say(`${part.paused} paused: ${part.label} down since ${this.#timeText(new Date(open.since))} (${open.why})`, (at) => this.#store.savePartNoted(open.id, at));
    }
    for (const outage of this.#store.untoldPartsBack()) {
      const part = this.#parts.find((p) => p.name === outage.part);
      const back = `${part?.label ?? outage.part} back at ${this.#timeText(new Date(outage.backAt!))}`;
      await this.#say(part ? `${part.paused} going on: ${back}` : back, (at) => this.#store.savePartBackNoted(outage.id, at));
    }
  }

  /** Says a line once, marked before it is sent. An uncertain send counts as said (ADR 0007). */
  async #say(line: string, mark: (at: string | null) => void): Promise<void> {
    mark(this.#clock.now().toISOString());
    try {
      await this.#status.say(line);
    } catch (error) {
      if (refused(error)) mark(null);
      this.#log('part.status-failed', { error: errorText(error) });
    }
  }

  /** `14:05 PT` today, or `14:05 PT Thu Oct 15` on another day. */
  #timeText(at: Date): string {
    return timeFrom(this.#clock.now(), at);
  }
}
