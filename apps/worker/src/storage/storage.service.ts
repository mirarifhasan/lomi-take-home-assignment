import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';

/**
 * The worker's view of the shared storage folder. It reads what the API stored and writes only
 * parsed.txt, at the path the API put in the job payload.
 */
@Injectable()
export class StorageService {
  private static readonly WRITABLE_FILE = 'parsed.txt';
  private readonly root: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.root = config.get('STORAGE_ROOT', { infer: true });
  }

  read(relativePath: string): Promise<Buffer> {
    return readFile(this.resolve(relativePath));
  }

  /**
   * Atomic write: temp file in the same directory, fsync, rename. A reader sees the complete
   * file or nothing, so a worker killed mid-write never leaves a half-written parsed.txt.
   */
  async writeAtomic(relativePath: string, data: Buffer): Promise<{ sha256: string }> {
    if (path.basename(relativePath) !== StorageService.WRITABLE_FILE) {
      throw new Error(`The worker may only write ${StorageService.WRITABLE_FILE}, not ${relativePath}`);
    }
    const target = this.resolve(relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${randomUUID()}.tmp`;
    try {
      const handle = await open(tmp, 'wx');
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, target);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
    return { sha256: StorageService.sha256(data) };
  }

  static sha256(data: Buffer | string): string {
    return createHash('sha256').update(data).digest('hex');
  }

  /** Absolute path for a relative storage path; refuses anything that escapes the root. */
  private resolve(relativePath: string): string {
    const absolute = path.resolve(this.root, relativePath);
    if (!absolute.startsWith(this.root + path.sep)) {
      throw new Error(`Storage path escapes root: ${relativePath}`);
    }
    return absolute;
  }
}
