// A Registration session's own display (ADR 0006, #60): an Xvfb screen the session's own headed Chrome draws on, and a
// VNC server of its own on localhost, so that a Takeover's view shows that session alone. One websockify (main.ts)
// serves upstream noVNC 1.7.0 and routes each connection by a token to one display's VNC server: a token is a file in
// TOKEN_DIR, which websockify reads at each connection, so a token removed can't connect again. Revoking a token also
// restarts its display's VNC server, which drops a view still open, and leaves a mark in ENDED_DIR by which the view's
// page says the Takeover has ended (browser/takeover/takeover.js).
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/** A common desktop size for the page (ADR 0006), plus Chrome's tab strip and toolbar. */
export const SCREEN = { width: 1280, height: 800 + 88 };

export const TAKEOVER_DIR = process.env.TAKEOVER_DIR ?? '/tmp/takeover';
export const TOKEN_DIR = path.join(TAKEOVER_DIR, 'tokens');
export const ENDED_DIR = path.join(TAKEOVER_DIR, 'ended');

/** The display the throwaway reads use (main.ts), which no session takes. */
export const READ_DISPLAY = 99;
const VNC_BASE_PORT = 5900;
// How long Xvfb and a VNC server may take to start or stop before the service gives up on them.
const START_LIMIT_MS = 10_000;
const STOP_LIMIT_MS = 5_000;
// A VNC server that exits by itself is started again, at most this often.
const RESTART_GAP_MS = 2_000;

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The display numbers in use, from a session's start until its Xvfb has exited. */
const inUse = new Set<number>([READ_DISPLAY]);

/** Makes the folders a Takeover's tokens and ended marks live in, emptied: the tokens of an earlier run are gone. */
export function prepareTakeoverDirs() {
  fs.rmSync(TOKEN_DIR, { recursive: true, force: true });
  fs.mkdirSync(TOKEN_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(ENDED_DIR, { recursive: true });
}

/** Starts an X server on a display, once its socket is there, or throws. */
export async function startXvfb(n: number): Promise<ChildProcess> {
  // Xvfb runs as pwuser and can't make this directory itself.
  fs.mkdirSync('/tmp/.X11-unix', { recursive: true, mode: 0o1777 });
  // A display an earlier X server was killed on may have left its lock and socket.
  const socket = `/tmp/.X11-unix/X${n}`;
  fs.rmSync(`/tmp/.X${n}-lock`, { force: true });
  fs.rmSync(socket, { force: true });
  // Its keymap compiler warns about every keysym it lacks; a display that fails shows as an exit or a missing socket.
  const xvfb = spawn('Xvfb', [`:${n}`, '-screen', '0', `${SCREEN.width}x${SCREEN.height}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' });
  const deadline = Date.now() + START_LIMIT_MS;
  while (!fs.existsSync(socket) && xvfb.exitCode === null && Date.now() < deadline) await sleep(50);
  if (!fs.existsSync(socket)) {
    xvfb.kill('SIGKILL');
    throw new Error(`Xvfb didn't start on :${n}`);
  }
  return xvfb;
}

/** Ends a child process: SIGTERM, then SIGKILL if it hasn't exited within the limit. */
async function end(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), STOP_LIMIT_MS);
  try {
    await Promise.race([exited, sleep(STOP_LIMIT_MS * 2)]);
  } finally {
    clearTimeout(timer);
  }
}

/** Whether a local TCP port takes a connection now. */
function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1_000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export interface Display {
  /** The X display, such as `:3`, for the session's Chrome. */
  name: string;
  /** The live token for this display's view: the one minted already, or a new one. */
  mint(): string;
  /** Whether a token is live. */
  readonly minted: boolean;
  /** Removes the live token, marks it ended, and restarts the VNC server, so that an open view drops. */
  revoke(): Promise<void>;
  /** Revokes any token, and stops the VNC server and the X server. */
  stop(): Promise<void>;
}

/**
 * Starts a display of its own for a session: the lowest display number free, an X server on it, and a VNC server on
 * localhost that only websockify reaches. `id` names the session's token file.
 */
export async function startDisplay(id: string): Promise<Display> {
  let n = 1;
  while (inUse.has(n)) n++;
  inUse.add(n);
  const port = VNC_BASE_PORT + n;
  const tokenFile = path.join(TOKEN_DIR, id);
  let xvfb: ChildProcess;
  try {
    xvfb = await startXvfb(n);
  } catch (e) {
    inUse.delete(n);
    throw e;
  }
  xvfb.once('exit', () => inUse.delete(n));

  let vnc: ChildProcess | null = null;
  let token: string | null = null;
  let stopped = false;
  let lastStart = 0;

  const startVnc = async () => {
    lastStart = Date.now();
    const child = spawn('x11vnc', ['-display', `:${n}`, '-rfbport', String(port), '-localhost', '-noipv6', '-nopw', '-forever', '-shared', '-noxdamage', '-nolookup', '-quiet'], {
      stdio: 'ignore',
    });
    vnc = child;
    // One that exits by itself, not by revoke or stop, is started again, so that a later Takeover still has a view.
    child.once('exit', (code, signal) => {
      if (stopped || vnc !== child) return;
      vnc = null;
      log(`the VNC server of :${n} exited (${code ?? signal}); starting it again`);
      setTimeout(() => void (stopped || vnc || startVnc().catch((e) => log(`the VNC server of :${n} didn't start again: ${e}`))), Math.max(0, lastStart + RESTART_GAP_MS - Date.now()));
    });
    const deadline = Date.now() + START_LIMIT_MS;
    while (child.exitCode === null && !(await accepts(port))) {
      if (Date.now() > deadline) throw new Error(`the VNC server of :${n} didn't start`);
      await sleep(100);
    }
  };

  const stopVnc = async () => {
    const child = vnc;
    vnc = null;
    if (child) await end(child);
  };

  const removeToken = () => {
    if (!token) return;
    fs.rmSync(tokenFile, { force: true });
    // The mark by which a view's page says its Takeover has ended; the token can't connect again whatever it says.
    fs.writeFileSync(path.join(ENDED_DIR, token), '');
    token = null;
  };

  try {
    await startVnc();
  } catch (e) {
    stopped = true;
    await stopVnc();
    await end(xvfb);
    throw e;
  }

  return {
    name: `:${n}`,
    get minted() {
      return token !== null;
    },
    mint() {
      if (token) return token;
      const minted = randomBytes(24).toString('base64url');
      // Written beside the folder and moved in, so that websockify never reads half a line.
      const staging = path.join(TAKEOVER_DIR, `.${id}`);
      fs.writeFileSync(staging, `${minted}: 127.0.0.1:${port}\n`, { mode: 0o600 });
      fs.renameSync(staging, tokenFile);
      token = minted;
      return minted;
    },
    async revoke() {
      removeToken();
      if (stopped) return;
      await stopVnc();
      // One that won't start again leaves the session without a view, and the token is gone either way.
      await startVnc().catch((e) => log(`the VNC server of :${n} didn't start again: ${e instanceof Error ? e.message : e}`));
    },
    async stop() {
      stopped = true;
      removeToken();
      await stopVnc();
      await end(xvfb);
    },
  };
}
