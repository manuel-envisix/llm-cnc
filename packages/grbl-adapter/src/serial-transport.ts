import type { MachineTransport, Unsubscribe } from '@envisix/machine-core';
// Type-only import: the module itself is loaded lazily in open().
import type { SerialPort as SerialPortInstance } from 'serialport';

export interface SerialPortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  vendorId?: string;
  productId?: string;
}

/** Lists serial ports without opening any of them. */
export async function listSerialPorts(): Promise<SerialPortInfo[]> {
  const { SerialPort } = await import('serialport');
  const ports = await SerialPort.list();
  return ports.map((p) => ({
    path: p.path,
    ...(p.manufacturer ? { manufacturer: p.manufacturer } : {}),
    ...(p.serialNumber ? { serialNumber: p.serialNumber } : {}),
    ...(p.vendorId ? { vendorId: p.vendorId } : {}),
    ...(p.productId ? { productId: p.productId } : {}),
  }));
}

/**
 * Serial transport for a physical GRBL controller (8N1, no flow control). The `serialport` module
 * is loaded lazily so simulation mode never touches native serial code.
 */
export class SerialTransport implements MachineTransport {
  readonly description: string;
  private port: SerialPortInstance | null = null;
  private readonly lineListeners = new Set<(line: string) => void>();
  private readonly closeListeners = new Set<
    (reason: 'requested' | 'lost', error?: Error) => void
  >();
  private closing = false;

  constructor(
    private readonly path: string,
    private readonly baudRate = 115200,
  ) {
    this.description = `${path} @ ${baudRate}`;
  }

  get isOpen(): boolean {
    return this.port?.isOpen ?? false;
  }

  async open(): Promise<void> {
    const { SerialPort } = await import('serialport');
    const { ReadlineParser } = await import('@serialport/parser-readline');
    this.closing = false;
    const port = new SerialPort({ path: this.path, baudRate: this.baudRate, autoOpen: false });
    await new Promise<void>((resolve, reject) =>
      port.open((err) => (err ? reject(err) : resolve())),
    );
    this.port = port;
    const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
    parser.on('data', (line: string) => {
      const text = line.replace(/\r$/, '');
      for (const l of this.lineListeners) l(text);
    });
    port.on('close', (err?: Error | null) => {
      const reason = this.closing ? 'requested' : 'lost';
      for (const l of this.closeListeners) l(reason, err ?? undefined);
    });
    port.on('error', () => undefined);
  }

  async close(): Promise<void> {
    const port = this.port;
    if (!port) return;
    this.closing = true;
    this.port = null;
    if (port.isOpen) await new Promise<void>((resolve) => port.close(() => resolve()));
  }

  writeLine(line: string): void {
    this.port?.write(`${line}\n`);
  }

  writeRealtime(byte: number): void {
    this.port?.write(Buffer.from([byte]));
  }

  onLine(listener: (line: string) => void): Unsubscribe {
    this.lineListeners.add(listener);
    return () => this.lineListeners.delete(listener);
  }

  onClose(listener: (reason: 'requested' | 'lost', error?: Error) => void): Unsubscribe {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }
}
