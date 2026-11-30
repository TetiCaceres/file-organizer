import fsp from "fs/promises";
import path from "path";
import { EventEmitter } from "events";

const DAY_MS = 24 * 60 * 60 * 1000;

class Scanner extends EventEmitter {
  /** Рекурсивно збирає шляхи до всіх файлів (власна рекурсивна функція). */
  async collectFiles(dir, result = []) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      this.emit("error-skipped", { path: dir, error: err });
      return result;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await this.collectFiles(fullPath, result);
      } else if (entry.isFile()) {
        result.push(fullPath);
      }
      // символічні посилання та спеціальні файли пропускаємо
    }
    return result;
  }

  async scan(rootDir) {
    const files = await this.collectFiles(rootDir);
    const total = files.length;
    this.emit("scan-start", { directory: rootDir, total });

    const now = Date.now();
    const byType = new Map(); // Map<extension, {count, totalSize}>
    const age = { last7: 0, last30: 0, older90: 0 };
    const all = [];
    let totalSize = 0;
    let processed = 0;

    for (const filePath of files) {
      let stats;
      try {
        stats = await fsp.stat(filePath);
      } catch (err) {
        this.emit("error-skipped", { path: filePath, error: err });
        processed++;
        continue;
      }

      const ext = path.extname(filePath).toLowerCase() || "(none)";
      const fileData = {
        path: filePath,
        name: path.basename(filePath),
        ext,
        size: stats.size,
        mtime: stats.mtime,
      };

      all.push(fileData);
      totalSize += fileData.size;

      const entry = byType.get(ext) || { count: 0, totalSize: 0 };
      entry.count++;
      entry.totalSize += fileData.size;
      byType.set(ext, entry);

      const ageDays = (now - stats.mtime.getTime()) / DAY_MS;
      if (ageDays <= 7) age.last7++;
      if (ageDays <= 30) age.last30++;
      if (ageDays > 90) age.older90++;

      processed++;
      this.emit("file-found", { ...fileData, processed, total });
    }

    const largest = [...all].sort((a, b) => b.size - a.size).slice(0, 3);
    const oldest = all.reduce(
      (min, f) => (!min || f.mtime < min.mtime ? f : min),
      null,
    );

    const statistics = {
      rootDir,
      totalFiles: all.length,
      totalSize,
      byType,
      age,
      largest,
      oldest,
      oldestDaysAgo: oldest
        ? Math.floor((now - oldest.mtime.getTime()) / DAY_MS)
        : null,
    };

    this.emit("scan-complete", statistics);
    return statistics;
  }
}

export { Scanner, DAY_MS };
