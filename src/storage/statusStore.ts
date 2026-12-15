import { join } from 'node:path';
import { writeJsonAtomicNode } from './atomic.js';

export type ConnectionState = 'open' | 'connecting' | 'qr' | 'close' | 'logged_out' | 'unknown';

export interface CollectorStatus {
  connection: ConnectionState;
  /** QR string for the panel to render; null when no pairing is pending. */
  qr: string | null;
  watchedCount: number;
  updatedAt: string;
}

/**
 * Publishes the collector state to `<dataDir>/.collector-status.json`.
 * The panel reads this file to show connection and QR in the browser.
 */
export class StatusStore {
  private readonly path: string;
  private connection: ConnectionState = 'unknown';
  private qr: string | null = null;
  private watchedCount = 0;

  constructor(dataDir: string) {
    this.path = join(dataDir, '.collector-status.json');
  }

  async setConnection(connection: string | undefined, qr: string | null): Promise<void> {
    this.qr = qr;
    if (qr) this.connection = 'qr';
    else if (connection === 'open') this.connection = 'open';
    else if (connection === 'connecting') this.connection = 'connecting';
    else if (connection === 'close') this.connection = 'close';
    else if (connection === 'logged_out') this.connection = 'logged_out';
    await this.flush();
  }

  async setWatchedCount(count: number): Promise<void> {
    this.watchedCount = count;
    await this.flush();
  }

  private async flush(): Promise<void> {
    const status: CollectorStatus = {
      connection: this.connection,
      qr: this.qr,
      watchedCount: this.watchedCount,
      updatedAt: new Date().toISOString(),
    };
    await writeJsonAtomicNode(this.path, status);
  }
}
