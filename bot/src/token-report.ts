// The report of `ops/token`'s checks (#70): what each token's last check found, with no value of it. `ops/token --check
// --daily` writes it each morning and at every start of the bot, and `ops/token <name>` adds the passed check of a token
// it places. It is root's, in a folder of its own, and the bot only reads it, at start and every 5 minutes.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** What one token's check found: it works, a service refused it, or the check couldn't ask (#54's retro). */
export interface TokenCheck {
  name: string;
  state: 'works' | 'dead' | 'unknown';
  /** Why it is dead or couldn't be checked, or what showed it works. */
  why: string;
  checkedAt: string;
}

/** Each token's last check in the report, or none when there is no report yet. An entry that isn't one is skipped. */
export function readTokenReport(path: string): TokenCheck[] {
  if (!existsSync(path)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
  const tokens = (parsed as { tokens?: unknown } | null)?.tokens;
  if (!Array.isArray(tokens)) return [];
  return tokens.filter(
    (t): t is TokenCheck =>
      typeof t === 'object' &&
      t !== null &&
      typeof t.name === 'string' &&
      ['works', 'dead', 'unknown'].includes(t.state) &&
      typeof t.why === 'string' &&
      typeof t.checkedAt === 'string' &&
      !Number.isNaN(Date.parse(t.checkedAt)),
  );
}

/** Puts these checks in the report, each in place of its token's earlier one, and writes it whole, readable by the bot. */
export function writeTokenReport(path: string, checks: TokenCheck[]): void {
  const byName = new Map(readTokenReport(path).map((check) => [check.name, check]));
  for (const check of checks) byName.set(check.name, check);
  // Its folder is the check's StateDirectory=; `ops/token <name>` may come before the first check made it.
  mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
  const temporary = join(dirname(path), `.${Date.now()}-${process.pid}.new`);
  writeFileSync(temporary, `${JSON.stringify({ tokens: [...byName.values()] }, null, 2)}\n`);
  // Readable by the bot whatever the umask of the root shell that wrote it.
  chmodSync(temporary, 0o644);
  renameSync(temporary, path);
}
