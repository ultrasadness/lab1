// The bot's healthchecks.io ping (#26): its check emails the person once 15 minutes pass without one, saying only that
// the Assistant can't reach them on Discord. The Miner's check is pinged the same way, once a catch-up leaves every
// date in its window posted (#70). A ping URL is a token (ADR 0009), so it is never logged.
import type { Clock } from './clock.ts';
import type { TokenWatch } from './dead-tokens.ts';
import { failedTry, type WorkSeen } from './parts.ts';
import { errorText, type Log } from './log.ts';
import type { Store } from './store.ts';

/** How often the bot pings; its check on healthchecks.io has this period and 10 minutes' grace. */
export const PING_MINUTES = 5;
const TIMEOUT_MS = 10_000;
/** The ping URL, by its name in the credentials folder. */
const PING_TOKEN = 'healthchecks-ping-bot';

/**
 * Pings a check once. A ping healthchecks.io doesn't take waits for the next, and one it answers 404, as once the check
 * is deleted, finds its ping URL dead (#70).
 */
export async function pingCheck(options: { url: string; token: string; tokens: Pick<TokenWatch, 'dead' | 'works'>; log: Log }): Promise<'answered' | { why: string }> {
  const { url, token, tokens, log } = options;
  try {
    const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS) });
    await response.body?.cancel();
    if (!response.ok) log('health.ping-failed', { token, status: response.status });
    if (response.status === 404) tokens.dead(token, 'healthchecks.io knows no check by it (404)');
    if (response.ok) tokens.works(token);
    // Any answer below a 5xx shows healthchecks.io is up.
    return response.status >= 500 ? { why: `it answered ${response.status}` } : 'answered';
  } catch (error) {
    // Only the error's name or code: a fetch error's message can hold the URL, which is a token.
    const e = error as Error & { cause?: { code?: unknown } };
    const code = typeof e.cause?.code === 'string' ? e.cause.code : e.name;
    log('health.ping-failed', { token, error: code });
    return { why: `no answer: ${code}` };
  }
}

export class HealthPing {
  #url: string;
  #loggedIn: () => boolean;
  #store: Store;
  #tokens: Pick<TokenWatch, 'dead' | 'works'>;
  #failing: WorkSeen = 'unseen';
  #clock: Clock;
  #log: Log;

  constructor(options: {
    url: string;
    /** Whether the bot is logged in to Discord, where it reaches the person. */
    loggedIn: () => boolean;
    store: Store;
    /** What each ping says of the ping URL (#70). */
    tokens: Pick<TokenWatch, 'dead' | 'works'>;
    clock: Clock;
    log: Log;
  }) {
    this.#tokens = options.tokens;
    this.#url = options.url;
    this.#loggedIn = options.loggedIn;
    this.#store = options.store;
    this.#clock = options.clock;
    this.#log = options.log;
  }

  /**
   * Pings the check once, if the bot can reach the person and its store takes a write; a ping healthchecks.io doesn't
   * take waits for the next.
   */
  async ping(): Promise<void> {
    if (!this.#loggedIn()) {
      this.#log('health.ping-withheld', { why: 'not logged in to Discord' });
      return;
    }
    try {
      this.#store.savePingWrite(this.#clock.now().toISOString());
    } catch (error) {
      this.#log('health.ping-withheld', { why: 'the store can’t take a write', error: errorText(error) });
      return;
    }
    const pinged = await pingCheck({ url: this.#url, token: PING_TOKEN, tokens: this.#tokens, log: this.#log });
    this.#failing = pinged === 'answered' ? undefined : failedTry(this.#failing, pinged.why, this.#clock.now());
  }

  /** Since when pings have failed to reach healthchecks.io, if they do now: a part down (#70). */
  failing(): WorkSeen {
    return this.#failing;
  }
}
