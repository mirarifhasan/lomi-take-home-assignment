import { createHash, randomUUID } from 'node:crypto';
import { type ReadStream, createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';

export interface StoredFileInfo {
  size: number;
  sha256: string;
}

/**
 * Local-folder storage. The API owns the layout and is the only writer of original.pdf;
 * the worker writes only parsed.txt, at a path this service chose. Paths stored in the DB
 * are relative to STORAGE_ROOT so the root can move (or become a bucket) later.
 */
@Injectable()
export class StorageService {
  private readonly root: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.root = config.get('STORAGE_ROOT', { infer: true });
  }

  // ---- layout: documents/<documentId>/v<versionNo>/{original.pdf,parsed.txt} ----

  static pdfPath(documentId: string, versionNo: number): string {
    return `documents/${documentId}/v${versionNo}/original.pdf`;
  }

  static textPath(documentId: string, versionNo: number): string {
    return `documents/${documentId}/v${versionNo}/parsed.txt`;
  }

  /** Absolute path for a relative storage path; refuses anything that escapes the root. */
  resolve(relativePath: string): string {
    const absolute = path.resolve(this.root, relativePath);
    if (absolute !== this.root && !absolute.startsWith(this.root + path.sep)) {
      throw new Error(`Storage path escapes root: ${relativePath}`);
    }
    return absolute;
  }

  /**
   * Atomic write: stream to a temp file in the same directory (hashing as it goes), fsync,
   * then rename. Readers see either the complete file or nothing — never a partial one.
   */
  async writeAtomic(relativePath: string, source: Buffer | Readable): Promise<StoredFileInfo> {
    const target = this.resolve(relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${randomUUID()}.tmp`;

    const hash = createHash('sha256');
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        size += chunk.length;
        callback(null, chunk);
      },
    });

    try {
      const input = Buffer.isBuffer(source) ? Readable.from([source]) : source;
      await pipeline(input, meter, createWriteStream(tmp, { flags: 'wx' }));
      const handle = await open(tmp, 'r');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, target);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
    return { size, sha256: hash.digest('hex') };
  }

  read(relativePath: string): Promise<Buffer> {
    return readFile(this.resolve(relativePath));
  }

  /** For downloads: streamed, never buffered whole. */
  createReadStream(relativePath: string): ReadStream {
    return createReadStream(this.resolve(relativePath));
  }

  async exists(relativePath: string): Promise<boolean> {
    try {
      await access(this.resolve(relativePath));
      return true;
    } catch {
      return false;
    }
  }

  static sha256(data: Buffer | string): string {
    return createHash('sha256').update(data).digest('hex');
  }
}
