import fsp from "fs/promises";
import path from "path";
import { EventEmitter } from "events";
import { Scanner, DAY_MS } from "./scanner.js";
import { describeError } from "./errors.js";

class Cleanup extends EventEmitter {
  /** Знаходить файли, змінені більше ніж olderThanDays днів тому. Нічого не видаляє. */
  async find(rootDir, olderThanDays) {
    const scanner = new Scanner();
    scanner.on("error-skipped", (info) => this.emit("error-skipped", info));
    const paths = await scanner.collectFiles(rootDir);

    const now = Date.now();
    const files = [];

    for (const filePath of paths) {
      try {
        const stats = await fsp.stat(filePath);
        const daysOld = (now - stats.mtime.getTime()) / DAY_MS;

        if (daysOld > olderThanDays) {
          const file = {
            path: filePath,
            name: path.basename(filePath),
            size: stats.size,
            mtime: stats.mtime,
            daysOld: Math.floor(daysOld),
          };
          files.push(file);
          this.emit("file-found", file);
        }
      } catch (err) {
        this.emit("error-skipped", { path: filePath, error: err });
      }
    }

    files.sort((a, b) => a.mtime - b.mtime); // найстарші першими
    return files;
  }

  /** Видаляє переданий список файлів (fs.unlink). */
  async deleteFiles(files) {
    const total = files.length;
    let processed = 0;
    let deleted = 0;
    let freed = 0;
    const failed = [];

    for (const file of files) {
      processed++;
      try {
        await fsp.unlink(file.path);
        deleted++;
        freed += file.size;
        this.emit("file-deleted", { ...file, processed, total });
      } catch (err) {
        failed.push({ path: file.path, message: describeError(err) });
        this.emit("delete-error", { ...file, error: err, processed, total });
      }
    }

    const result = { total, deleted, freed, failed };
    this.emit("cleanup-complete", result);
    return result;
  }
}

export { Cleanup };
