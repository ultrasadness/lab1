// The tailnet's key expiries (#26, #70): the person reaches the VM over Tailscale, from the iPhone, for SSH and the
// Takeover view, and a machine whose node key expires leaves the tailnet until it logs in again. At start and each
// morning the bot reads `tailscale status --json`, as its own user may, and each machine whose key expires within 14
// days gets one card in #needs-you, once for that expiry. A machine with key expiry off has no `KeyExpiry`.
import { execFile } from 'node:child_process';
import type { Clock } from './clock.ts';
import { text } from './discord/components.ts';
import { refused } from './discord/rest.ts';
import { errorText, type Log } from './log.ts';
import type { NeedsYou } from './needs-you.ts';
import { shortTime } from './pacific.ts';
import type { Store } from './store.ts';

/** How long before a key expires its card goes out (settled on #70). */
export const WARN_MS = 14 * 24 * 60 * 60_000;
const COMMAND_TIMEOUT_MS = 10_000;

interface Machine {
  name: string;
  keyExpiry: string;
  /** Whether it is the VM itself. */
  self: boolean;
}

export class TailscaleKeys {
  #command: string[];
  #store: Store;
  #needsYou: NeedsYou;
  #clock: Clock;
  #log: Log;

  constructor(options: { command: string[]; store: Store; needsYou: NeedsYou; clock: Clock; log: Log }) {
    this.#command = options.command;
    this.#store = options.store;
    this.#needsYou = options.needsYou;
    this.#clock = options.clock;
    this.#log = options.log;
  }

  /** Reads the tailnet once, and warns of each key expiring soon that hasn't had its card. */
  async check(): Promise<void> {
    let machines: Machine[];
    try {
      machines = machinesIn(await this.#status());
    } catch (error) {
      this.#log('tailscale.unread', { error: errorText(error) });
      return;
    }
    const now = this.#clock.now().getTime();
    for (const machine of machines) {
      if (Date.parse(machine.keyExpiry) - now > WARN_MS || this.#store.tailscaleWarned(machine.name, machine.keyExpiry)) continue;
      await this.#warn(machine);
    }
  }

  /** The card, marked before it is sent. An uncertain send counts as sent (ADR 0007). */
  async #warn(machine: Machine): Promise<void> {
    const { name, keyExpiry } = machine;
    const at = new Date(keyExpiry);
    const expired = at.getTime() <= this.#clock.now().getTime();
    this.#store.saveTailscaleWarningIntended(name, keyExpiry, true);
    const leaves = machine.self
      ? 'the VM leaves the tailnet: no SSH to it from the iPhone, and no Takeover view, until it logs in again'
      : `${name} leaves the tailnet until it logs in again`;
    const lines = [
      expired ? `Its key expired at ${shortTime(at)}, so ${leaves}.` : `Once it does, ${leaves}.`,
      `Turn off its key expiry in the Tailscale admin console (Machines › ${name} › Disable key expiry), or log it in to Tailscale again.`,
    ];
    try {
      const { messageId } = await this.#needsYou.post(`Tailscale key of ${name} ${expired ? 'expired' : `expires ${shortTime(at)}`}`, [text(lines.join('\n'))]);
      this.#store.saveTailscaleWarningCard(name, keyExpiry, messageId);
      this.#log('tailscale.warned', { machine: name, keyExpiry });
    } catch (error) {
      if (refused(error)) this.#store.saveTailscaleWarningIntended(name, keyExpiry, false);
      this.#log('tailscale.warn-failed', { machine: name, error: errorText(error) });
    }
  }

  #status(): Promise<string> {
    const [command, ...args] = this.#command;
    return new Promise((resolve, reject) => {
      execFile(command!, args, { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) reject(new Error(`${this.#command.join(' ')} failed: ${String(stderr).trim().split('\n').at(-1) || error.message}`));
        else resolve(String(stdout));
      });
    });
  }
}

/** The machines with a key expiry, from what `tailscale status --json` printed: `Self`, then `Peer`'s values. */
function machinesIn(printed: string): Machine[] {
  const status = JSON.parse(printed) as { Self?: unknown; Peer?: Record<string, unknown> | null };
  const nodes = [{ node: status.Self, self: true }, ...Object.values(status.Peer ?? {}).map((node) => ({ node, self: false }))];
  return nodes.flatMap(({ node, self }) => {
    const { HostName, DNSName, KeyExpiry } = (node ?? {}) as { HostName?: unknown; DNSName?: unknown; KeyExpiry?: unknown };
    // The admin console names a machine by its MagicDNS name, `iphone` of `iphone.tail0000.ts.net.`, where its
    // HostName may be `localhost`, as an iPhone's was on 2026-12-25 (#70).
    const name = typeof DNSName === 'string' && DNSName.split('.')[0] ? DNSName.split('.')[0]! : HostName;
    if (typeof name !== 'string' || typeof KeyExpiry !== 'string' || Number.isNaN(Date.parse(KeyExpiry))) return [];
    return [{ name, keyExpiry: KeyExpiry, self }];
  });
}
