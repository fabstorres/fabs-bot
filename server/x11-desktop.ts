import type { Socket } from "bun";
import { type ButtonName, WHEEL_STEP } from "./fake-input";

const MAX_REQUEST_BYTES = 262_140;
const OP = {
  createWindow: 1, mapWindow: 8, internAtom: 16, changeProperty: 18, getProperty: 20, getInputFocus: 43, createPixmap: 53, createGC: 55, clearArea: 61, putImage: 72, getImage: 73, queryExtension: 98,
} as const;
const ATOM_TYPE = 4;
const BACKGROUND_PIXMAP = 0x1;
const INPUT_OUTPUT = 1;
const Z_PIXMAP = 2;
const ALL_PLANES = 0xffffffff;
const XTEST_FAKE_INPUT = 2;
const EVENT = { keyPress: 2, keyRelease: 3, buttonPress: 4, buttonRelease: 5, motion: 6 } as const;
const X_BUTTONS = { left: 1, middle: 2, right: 3 } as const;
const WHEEL_BUTTONS = { vertical: [4, 5], horizontal: [6, 7] } as const;
const LINUX_TO_X_KEY = 8;
const COOKIE_NAME = new TextEncoder().encode("MIT-MAGIC-COOKIE-1");
const ANY_DISPLAY = 0xffff;

type Setup = { root: number; depth: number; width: number; height: number; idBase: number; idMask: number };

function request(opcode: number, data: number, body: Uint8Array = new Uint8Array()) {
  const padded = Math.ceil(body.length / 4) * 4;
  const out = new Uint8Array(4 + padded);
  const view = new DataView(out.buffer);
  out[0] = opcode;
  out[1] = data;
  view.setUint16(2, (4 + padded) / 4, true);
  out.set(body, 4);
  return out;
}

function words(...values: number[]) {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setUint32(i * 4, v >>> 0, true));
  return out;
}

function shorts(...values: number[]) {
  const out = new Uint8Array(values.length * 2);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setUint16(i * 2, v & 0xffff, true));
  return out;
}

const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
};

const padded = (bytes: Uint8Array) => join(bytes, new Uint8Array((4 - (bytes.length % 4)) % 4));

function readSetup(data: Uint8Array): Setup {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const vendorLength = view.getUint16(24, true);
  const formats = view.getUint8(29);
  const screen = 40 + Math.ceil(vendorLength / 4) * 4 + formats * 8;
  return {
    idBase: view.getUint32(12, true),
    idMask: view.getUint32(16, true),
    root: view.getUint32(screen, true),
    width: view.getUint16(screen + 20, true),
    height: view.getUint16(screen + 22, true),
    depth: view.getUint8(screen + 38),
  };
}

function hello(cookie?: Uint8Array) {
  const name = cookie ? COOKIE_NAME : new Uint8Array();
  const data = cookie ?? new Uint8Array();
  return join(new Uint8Array([0x6c, 0]), shorts(11, 0, name.length, data.length, 0), padded(name), padded(data));
}

function packetSize(pending: Uint8Array, setUp: boolean) {
  const view = new DataView(pending.buffer, pending.byteOffset, pending.byteLength);
  if (!setUp) return pending.length < 8 ? 8 : 8 + view.getUint16(6, true) * 4;
  return pending.length < 32 ? 32 : 32 + (pending[0] === 1 ? view.getUint32(4, true) * 4 : 0);
}

export function xauthority(cookie: Uint8Array) {
  const field = (bytes: Uint8Array) => {
    const out = new Uint8Array(2 + bytes.length);
    new DataView(out.buffer).setUint16(0, bytes.length);
    out.set(bytes, 2);
    return out;
  };
  const family = new Uint8Array([ANY_DISPLAY >> 8, ANY_DISPLAY & 0xff]);
  return join(family, field(new Uint8Array()), field(new Uint8Array()), field(COOKIE_NAME), field(cookie));
}

class Writer {
  private queue: Uint8Array[] = [];
  constructor(private readonly connection: Socket<undefined>) {}

  end() {
    this.connection.end();
  }

  write(data: Uint8Array) {
    this.queue.push(data);
    this.flush();
  }

  flush() {
    while (this.queue.length) {
      const head = this.queue[0]!;
      const written = this.connection.write(head);
      if (written >= head.length) {
        this.queue.shift();
        continue;
      }
      this.queue[0] = head.subarray(Math.max(written, 0));
      return;
    }
  }
}

type Waiting = { resolve: (reply: Uint8Array) => void; reject: (error: Error) => void };

class Connection {
  private sequence = 0;
  private nextId = 0;
  private open = true;
  private readonly waiting = new Map<number, Waiting>();
  private constructor(
    private readonly out: Writer,
    readonly setup: Setup,
  ) {}

  static async open(display: string, cookie?: Uint8Array): Promise<Connection> {
    const number = display.match(/^:(\d+)/)?.[1];
    if (!number) throw new Error(`can't read display ${display}`);
    let parts: Uint8Array[] = [];
    let size = 0;
    let need = 8;
    let connection: Connection | null = null;
    let writer: Writer | null = null;
    let ready: (connection: Connection) => void = () => {};
    let failed: (error: Error) => void = () => {};
    const connected = new Promise<Connection>((resolve, reject) => ((ready = resolve), (failed = reject)));
    const socket = await Bun.connect({
      unix: `/tmp/.X11-unix/X${number}`,
      socket: {
        data(s, chunk) {
          parts.push(new Uint8Array(chunk));
          size += chunk.length;
          if (size < need) return;
          let pending = join(...parts);
          while (pending.length >= (need = packetSize(pending, connection !== null))) {
            const packet = pending.subarray(0, need);
            pending = pending.subarray(need);
            if (connection) connection.receive(packet);
            else if (packet[0] === 1) ready((connection = new Connection(writer!, readSetup(packet))));
            else {
              failed(new Error(`Xwayland refused the connection: ${new TextDecoder().decode(packet.subarray(8, 8 + packet[1]!)).trim()}`));
              s.end();
              return;
            }
          }
          parts = pending.length ? [pending] : [];
          size = pending.length;
        },
        drain() {
          writer?.flush();
        },
        close() {
          if (connection) connection.closed();
          else failed(new Error("Xwayland closed the connection"));
        },
      },
    });
    writer = new Writer(socket);
    writer.write(hello(cookie));
    return connected;
  }

  id() {
    return (this.setup.idBase | (this.nextId++ & this.setup.idMask)) >>> 0;
  }

  send(opcode: number, data: number, body?: Uint8Array) {
    this.sequence = (this.sequence + 1) & 0xffff;
    if (this.open) this.out.write(request(opcode, data, body));
    return this.sequence;
  }

  call(opcode: number, data: number, body?: Uint8Array): Promise<Uint8Array> {
    if (!this.open) return Promise.reject(new Error("Xwayland closed the connection"));
    const sequence = this.send(opcode, data, body);
    return new Promise((resolve, reject) => this.waiting.set(sequence, { resolve, reject }));
  }

  atom(name: string): Promise<number> {
    const text = new TextEncoder().encode(name);
    return this.call(OP.internAtom, 0, join(shorts(text.length, 0), text)).then((r) => new DataView(r.buffer, r.byteOffset).getUint32(8, true));
  }

  receive(packet: Uint8Array) {
    if (packet[0]! > 1) return;
    const sequence = new DataView(packet.buffer, packet.byteOffset).getUint16(2, true);
    const waiting = this.waiting.get(sequence);
    this.waiting.delete(sequence);
    if (packet[0] === 1) waiting?.resolve(packet);
    else waiting?.reject(new Error(`the X server refused request ${packet[10]} with error ${packet[1]}`));
  }

  closed() {
    this.open = false;
    for (const waiting of this.waiting.values()) waiting.reject(new Error("Xwayland closed the connection"));
    this.waiting.clear();
  }

  end() {
    this.out.end();
  }
}

export class DesktopWindow {
  private constructor(
    private readonly x: Connection,
    private readonly width: number,
    private readonly height: number,
    private window = 0,
    private pixmap = 0,
    private gc = 0,
  ) {}

  static async open(display: string, width: number, height: number, cookie?: Uint8Array): Promise<DesktopWindow> {
    const desktop = new DesktopWindow(await Connection.open(display, cookie), width, height);
    await desktop.create();
    return desktop;
  }

  private async create() {
    const [windowType, desktopType] = await Promise.all([this.x.atom("_NET_WM_WINDOW_TYPE"), this.x.atom("_NET_WM_WINDOW_TYPE_DESKTOP")]);
    const { root, depth } = this.x.setup;
    this.pixmap = this.x.id();
    this.gc = this.x.id();
    this.window = this.x.id();
    this.x.send(OP.createPixmap, depth, join(words(this.pixmap, root), shorts(this.width, this.height)));
    this.x.send(OP.createGC, 0, words(this.gc, this.pixmap, 0));
    this.x.send(OP.createWindow, depth, join(words(this.window, root), shorts(0, 0, this.width, this.height, 0, INPUT_OUTPUT), words(0, BACKGROUND_PIXMAP, this.pixmap)));
    this.x.send(OP.changeProperty, 0, join(words(this.window, windowType, ATOM_TYPE), new Uint8Array([32, 0, 0, 0]), words(1, desktopType)));
    this.x.send(OP.mapWindow, 0, words(this.window));
  }

  async paint(pixels: Uint8Array) {
    const rowBytes = this.width * 4;
    const rowsPerRequest = Math.floor((MAX_REQUEST_BYTES - 24) / rowBytes);
    for (let y = 0; y < this.height; y += rowsPerRequest) {
      const rows = Math.min(rowsPerRequest, this.height - y);
      const header = join(words(this.pixmap, this.gc), shorts(this.width, rows, 0, y), new Uint8Array([0, this.x.setup.depth, 0, 0]));
      this.x.send(OP.putImage, Z_PIXMAP, join(header, pixels.subarray(y * rowBytes, (y + rows) * rowBytes)));
    }
    this.x.send(OP.clearArea, 0, join(words(this.window), shorts(0, 0, 0, 0)));
    await this.x.call(OP.getInputFocus, 0).catch(() => {});
  }

  async managed(timeoutMs: number) {
    const state = await this.x.atom("WM_STATE");
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const reply = await this.x.call(OP.getProperty, 0, words(this.window, state, 0, 0, 0));
      if (reply[1]) return true;
      await Bun.sleep(50);
    }
    return false;
  }

  close() {
    this.x.end();
  }
}

export class XScreen {
  private readonly wheel = { vertical: 0, horizontal: 0 };
  private constructor(
    private readonly x: Connection,
    private readonly xtest: number,
  ) {}

  static async open(display: string, cookie?: Uint8Array): Promise<XScreen> {
    const x = await Connection.open(display, cookie);
    const name = new TextEncoder().encode("XTEST");
    const reply = await x.call(OP.queryExtension, 0, join(shorts(name.length, 0), name));
    if (!reply[8]) {
      x.end();
      throw new Error("the X server has no XTEST");
    }
    return new XScreen(x, reply[9]!);
  }

  private fake(type: number, detail: number, x = 0, y = 0) {
    const root = type === EVENT.motion ? this.x.setup.root : 0;
    this.x.send(this.xtest, XTEST_FAKE_INPUT, join(new Uint8Array([type, detail, 0, 0]), words(0, root, 0, 0), shorts(x, y), words(0, 0)));
  }

  move(x: number, y: number) {
    this.fake(EVENT.motion, 0, Math.round(x), Math.round(y));
  }

  button(name: ButtonName, down: boolean) {
    this.fake(down ? EVENT.buttonPress : EVENT.buttonRelease, X_BUTTONS[name]);
  }

  scroll(axis: "vertical" | "horizontal", value: number) {
    this.wheel[axis] += value;
    while (Math.abs(this.wheel[axis]) >= WHEEL_STEP) {
      const forward = this.wheel[axis] > 0;
      const button = WHEEL_BUTTONS[axis][forward ? 1 : 0];
      this.fake(EVENT.buttonPress, button);
      this.fake(EVENT.buttonRelease, button);
      this.wheel[axis] -= forward ? WHEEL_STEP : -WHEEL_STEP;
    }
  }

  key(code: number, down: boolean) {
    this.fake(down ? EVENT.keyPress : EVENT.keyRelease, code + LINUX_TO_X_KEY);
  }

  releaseWheel() {
    this.wheel.vertical = 0;
    this.wheel.horizontal = 0;
  }

  async capture() {
    const { root, width, height } = this.x.setup;
    const reply = await this.x.call(OP.getImage, Z_PIXMAP, join(words(root), shorts(0, 0, width, height), words(ALL_PLANES)));
    const pixels = reply.subarray(32);
    return { pixels, width, height, stride: pixels.length / height };
  }

  close() {
    this.x.end();
  }
}
