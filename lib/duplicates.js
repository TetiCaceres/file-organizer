import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import { EventEmitter } from "events";
import { Scanner } from "./scanner.js";

/**
 * Обчислює SHA-256 хеш файлу через stream (файл читається по частинах,
 * тому великі файли не завантажуються в пам'ять повністю).
 */
export function calculateHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);

    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

class DuplicateFinder extends EventEmitter {
  async find(rootDir) {
    // Збір списку файлів повторно використовує обхід зі Scanner
    const scanner = new Scanner();
    scanner.on("error-skipped", (info) => this.emit("error-skipped", info));
    const files = await scanner.collectFiles(rootDir);

    const total = files.length;
    this.emit("scan-start", { directory: rootDir, total });

    const byHash = new Map(); // Map<hash, { size, paths }>
    let processed = 0;

    for (const filePath of files) {
      try {
        const { size } = await fsp.stat(filePath);

        // Порожні файли пропускаємо: у них однаковий хеш, але витраченого місця 0
        if (size > 0) {
          const hash = await calculateHash(filePath);
          const entry = byHash.get(hash);
          if (entry) {
            entry.paths.push(filePath);
          } else {
            byHash.set(hash, { size, paths: [filePath] });
          }
        }
      } catch (err) {
        this.emit("error-skipped", { path: filePath, error: err });
      }

      processed++;
      this.emit("file-processed", { path: filePath, processed, total });
    }

    // Дублікати: хеші, під якими більше одного файлу
    const groups = [];
    for (const [hash, { size, paths }] of byHash) {
      if (paths.length > 1) {
        groups.push({
          hash,
          size,
          files: paths.sort(),
          wasted: size * (paths.length - 1), // розмір × (кількість копій − 1 оригінал)
        });
      }
    }
    groups.sort((a, b) => b.wasted - a.wasted); // найбільш "марнотратні" групи першими

    const totalWasted = groups.reduce((sum, g) => sum + g.wasted, 0);
    const result = { rootDir, totalFiles: total, groups, totalWasted };

    this.emit("duplicates-found", result);
    return result;
  }
}

export { DuplicateFinder };
