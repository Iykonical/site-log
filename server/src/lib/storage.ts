import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { env } from "../env.ts";

// Where photo bytes live. Routes only use this interface, so moving to a cloud
// bucket (needed in production: Render's disk is wiped on every deploy) means
// adding one class, not changing routes.
export interface PhotoStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<{ stream: Readable; size: number } | null>;
  delete(key: string): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class LocalDiskStorage implements PhotoStorage {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = resolve(dir);
  }

  // Keys are photo ids. Checking the shape rules out "../" path tricks.
  private path(key: string): string {
    if (!UUID.test(key)) throw new Error(`Invalid storage key: ${key}`);
    return join(this.dir, key);
  }

  async put(key: string, data: Buffer): Promise<void> {
    const target = this.path(key);
    await mkdir(this.dir, { recursive: true });
    // Write then rename, so a reader never sees a half-written file.
    const temp = `${target}.${randomUUID()}.tmp`;
    await writeFile(temp, data);
    await rename(temp, target);
  }

  async get(key: string): Promise<{ stream: Readable; size: number } | null> {
    const path = this.path(key);
    try {
      const { size } = await stat(path);
      return { stream: createReadStream(path), size };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}

export const storage: PhotoStorage = new LocalDiskStorage(env.UPLOAD_DIR);
