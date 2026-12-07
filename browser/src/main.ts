// Starts the browser service: a display and one sandboxed headed Chrome for Testing for the throwaway reads, websockify
// for the Takeover view, and the socket. Each Registration's session gets a display and a Chrome of its own (sessions.ts).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright-core';
import { autoconsentVersion } from './cookie-banners.ts';
import { prepareTakeoverDirs, READ_DISPLAY, SCREEN, startXvfb, TOKEN_DIR } from './displays.ts';
import { createReader } from './reader.ts';
import { redirectOf } from './redirect.ts';
import { listen } from './server.ts';
import { createSessions, launchSandboxed } from './sessions.ts';

const SOCKET_PATH = process.env.SOCKET_PATH ?? '/run/browser/browser.sock';
// The Takeover view's socket, beside the service's own, which `tailscale serve` passes the tailnet's HTTPS to (#60).
const TAKEOVER_SOCKET_PATH = process.env.TAKEOVER_SOCKET_PATH ?? path.join(path.dirname(SOCKET_PATH), 'takeover.sock');
const NOVNC_DIR = '/opt/novnc';
const WEBSOCKIFY_DIR = '/opt/websockify';

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

function fail(why: string): never {
  console.error(`${new Date().toISOString()} ${why}`);
  process.exit(1);
}

/**
 * One websockify for every session's view: it serves noVNC's files and routes each WebSocket by its token to one
 * display's VNC server. A token is the only key to a view, so its log lines go out with any token-shaped string cut.
 */
function startWebsockify() {
  fs.rmSync(TAKEOVER_SOCKET_PATH, { force: true });
  const websockify = spawn(
    'python3',
    ['-m', 'websockify', `--unix-listen=${TAKEOVER_SOCKET_PATH}`, '--unix-listen-mode=660', '--web', NOVNC_DIR, '--file-only', '--token-plugin', 'TokenFile', '--token-source', TOKEN_DIR],
    { env: { ...process.env, PYTHONPATH: WEBSOCKIFY_DIR }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  for (const stream of [websockify.stdout, websockify.stderr]) {
    let rest = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) console.log(`websockify: ${line.replace(/[A-Za-z0-9_-]{24,}/g, '[token]')}`);
    });
  }
  websockify.on('exit', (code, signal) => stopping || fail(`websockify exited (${code ?? signal})`));
}

prepareTakeoverDirs();
await startXvfb(READ_DISPLAY).then(
  (xvfb) => xvfb.on('exit', (code) => fail(`Xvfb exited (${code})`)),
  (e: Error) => fail(e.message),
);
let stopping = false;
let browser: Browser;
try {
  browser = await launchSandboxed(chromium, `:${READ_DISPLAY}`, SCREEN);
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
browser.on('disconnected', () => stopping || fail('the browser went away'));
log(`Chrome for Testing ${browser.version()}, headed, sandbox on`);
startWebsockify();

const reader = createReader(browser);
const sessions = createSessions(chromium);
const server = await listen(SOCKET_PATH, {
  health: () => ({ browser: browser.version(), autoconsent: autoconsentVersion }),
  read: reader.read,
  redirect: redirectOf,
  sessions,
});
log(`listening on ${SOCKET_PATH}, and the Takeover view on ${TAKEOVER_SOCKET_PATH}`);

process.on('SIGTERM', () => {
  stopping = true;
  server.close();
  sessions
    .closeAll()
    .then(() => browser.close())
    .finally(() => process.exit(0));
});
