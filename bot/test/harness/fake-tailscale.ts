// A fake tailnet, as `tailscale status --json` prints it to the bot's user. What it prints is anchored to that command
// on the VM on 2026-12-25 (#70), run as the `ubuntu` user without sudo, which the daemon's socket (mode 666) allows:
// `Self` and each of `Peer`'s values hold `HostName`, `DNSName` (the machine's MagicDNS name, with a trailing dot), `OS`,
// and `KeyExpiry` as an RFC 3339 time, which `Self` lacked there since its key expiry is off. An iPhone's `HostName` was
// `localhost`, its `DNSName` its name in the admin console. Nothing else of that output is read, so nothing else is
// printed here.
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * One machine on the tailnet: its host name, its name in the admin console (by default its host name), and when its key
 * expires, or null with key expiry off.
 */
export interface Machine {
  hostName: string;
  name?: string;
  os: string;
  keyExpiry: string | null;
}

export class FakeTailscale {
  #path: string;

  constructor(path: string) {
    this.#path = path;
    this.machines({ hostName: 'vm', os: 'linux', keyExpiry: null });
  }

  /** The command the bot runs in place of `tailscale status --json`. */
  get command(): string[] {
    return [process.execPath, fileURLToPath(new URL('./fake-tailscale-cli.ts', import.meta.url)), this.#path];
  }

  /** The tailnet as the VM sees it: the VM itself first, then its peers. */
  machines(self: Machine, ...peers: Machine[]): void {
    const node = (m: Machine) => ({
      HostName: m.hostName,
      DNSName: `${m.name ?? m.hostName}.tail0000.ts.net.`,
      OS: m.os,
      ...(m.keyExpiry ? { KeyExpiry: m.keyExpiry } : {}),
    });
    const status = { Self: node(self), Peer: Object.fromEntries(peers.map((p, i) => [`nodekey:${i + 1}`, node(p)])) };
    writeFileSync(this.#path, JSON.stringify(status));
  }

  /** The command fails, as with tailscaled stopped. No trial saw the real one fail; any failure is read alike. */
  down(): void {
    rmSync(this.#path, { force: true });
  }
}
