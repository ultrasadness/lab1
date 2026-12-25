// The command FakeTailscale gives the bot: prints the tailnet's status as `tailscale status --json` does, or fails, as
// with tailscaled stopped. No trial saw the real one fail, so its words here are a guess; the bot reads any failure alike.
import { existsSync, readFileSync } from 'node:fs';

const path = process.argv[2]!;
if (!existsSync(path)) {
  process.stderr.write('failed to connect to local tailscaled; it doesn’t appear to be running\n');
  process.exit(1);
}
process.stdout.write(readFileSync(path, 'utf8'));
