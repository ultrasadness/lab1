// The person's side of a Takeover in the browser-seam tests (#60): a WebSocket to websockify through the Takeover's
// Unix socket, as noVNC opens one through `tailscale serve`, carrying the RFB protocol (RFC 6143) far enough to see the
// display's size and name, and to move, click and type, as the person does in the view.
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { socketPath } from './harness.ts';

/** The Takeover view's socket, beside the service's own. */
export const takeoverSocket = () => path.join(path.dirname(socketPath()), 'takeover.sock');

/** A plain GET of the view's own files, as the phone's browser makes one. */
export function getView(urlPath: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: takeoverSocket(), method: 'GET', path: urlPath, timeout: 10_000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('timeout', () => req.destroy(new Error('the Takeover view took too long')));
    req.on('error', reject);
    req.end();
  });
}

/** A connected view: the display it shows, and the person's input. */
export interface View {
  width: number;
  height: number;
  /** The desktop's name, which the VNC server takes from its display, such as `…:2`. */
  name: string;
  /** Resolves once the server ends the connection, as a revoke does. */
  closed: Promise<void>;
  click(x: number, y: number): Promise<void>;
  type(text: string): Promise<void>;
  close(): void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Connects to a view by its token, or rejects: websockify refuses a token it doesn't hold by closing the connection
 * before the WebSocket handshake ends.
 */
export function connectView(token: string, limitMs = 10_000): Promise<View> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(takeoverSocket());
    const timer = setTimeout(() => fail(new Error('the view took too long to connect')), limitMs);
    let settled = false;
    const fail = (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(e);
    };
    let closedResolve!: () => void;
    const closed = new Promise<void>((r) => (closedResolve = r));
    socket.on('close', () => {
      closedResolve();
      fail(new Error('the view closed before it connected'));
    });
    socket.on('error', (e) => fail(e));

    const key = randomBytes(16).toString('base64');
    socket.write(
      [
        `GET /websockify?token=${encodeURIComponent(token)} HTTP/1.1`,
        'Host: takeover.test',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        // noVNC asks for no subprotocol.
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ].join('\r\n'),
    );

    let buffer = Buffer.alloc(0);
    let upgraded = false;
    // The bytes of RFB the WebSocket's frames have carried so far, and those still to be read.
    let rfb = Buffer.alloc(0);
    const waiting: { n: number; resolve: (b: Buffer) => void }[] = [];
    const pump = () => {
      while (waiting.length > 0 && rfb.length >= waiting[0]!.n) {
        const { n, resolve: give } = waiting.shift()!;
        give(rfb.subarray(0, n));
        rfb = rfb.subarray(n);
      }
    };
    const readRfb = (n: number) => new Promise<Buffer>((give) => {
      waiting.push({ n, resolve: give });
      pump();
    });
    const send = (payload: Buffer) => {
      // A client's frames are masked (RFC 6455).
      const mask = randomBytes(4);
      const head = payload.length < 126 ? Buffer.from([0x82, 0x80 | payload.length]) : Buffer.from([0x82, 0x80 | 126, payload.length >> 8, payload.length & 0xff]);
      const body = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]!));
      socket.write(Buffer.concat([head, mask, body]));
    };

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = buffer.subarray(0, end).toString('latin1');
        buffer = buffer.subarray(end + 4);
        const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        if (!/^HTTP\/1\.1 101/.test(head) || !head.includes(accept)) return fail(new Error(`the view refused the WebSocket: ${head.split('\r\n')[0]}`));
        upgraded = true;
      }
      // The server's frames, unmasked.
      for (;;) {
        if (buffer.length < 2) return;
        const opcode = buffer[0]! & 0x0f;
        let length = buffer[1]! & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          length = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (buffer.length < offset + length) return;
        const payload = buffer.subarray(offset, offset + length);
        buffer = buffer.subarray(offset + length);
        if (opcode === 0x8) return socket.end();
        if (opcode === 0x2 || opcode === 0x0) {
          rfb = Buffer.concat([rfb, payload]);
          pump();
        }
      }
    });

    void (async () => {
      // The handshake of RFB 3.8, with no authentication: x11vnc runs on localhost only, behind the token.
      const version = (await readRfb(12)).toString('latin1');
      if (!version.startsWith('RFB ')) return fail(new Error(`not an RFB server: ${JSON.stringify(version)}`));
      send(Buffer.from('RFB 003.008\n', 'latin1'));
      const count = (await readRfb(1))[0]!;
      const types = [...(await readRfb(count))];
      if (!types.includes(1)) return fail(new Error(`the VNC server offers no plain connection: ${types.join(', ')}`));
      send(Buffer.from([1]));
      if ((await readRfb(4)).readUInt32BE(0) !== 0) return fail(new Error('the VNC server refused the connection'));
      send(Buffer.from([1]));
      const init = await readRfb(24);
      const width = init.readUInt16BE(0);
      const height = init.readUInt16BE(2);
      const name = (await readRfb(init.readUInt32BE(20))).toString('utf8');
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners('close');
      socket.on('close', () => closedResolve());

      const pointer = (mask: number, x: number, y: number) => send(Buffer.from([5, mask, x >> 8, x & 0xff, y >> 8, y & 0xff]));
      const key = (down: boolean, keysym: number) => {
        const message = Buffer.alloc(8);
        message[0] = 4;
        message[1] = down ? 1 : 0;
        message.writeUInt32BE(keysym, 4);
        send(message);
      };
      resolve({
        width,
        height,
        name,
        closed,
        async click(x, y) {
          pointer(0, x, y);
          await sleep(50);
          pointer(1, x, y);
          await sleep(50);
          pointer(0, x, y);
          await sleep(50);
        },
        async type(text) {
          // A printable ASCII character's keysym is its own code.
          for (const ch of text) {
            key(true, ch.charCodeAt(0));
            key(false, ch.charCodeAt(0));
            await sleep(30);
          }
        },
        close() {
          socket.destroy();
        },
      });
    })().catch((e: Error) => fail(e));
  });
}
