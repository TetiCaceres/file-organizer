import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { constants as fsConstants } from "fs";
import { pipeline } from "stream/promises";
import { EventEmitter } from "events";
import { Scanner } from "./scanner.js";
import { describeError } from "./errors.js";

const LARGE_FILE_THRESHOLD = 10 * 1024 * 1024; // 10 MB

// Категорії та їхні розширення. Other: усе, чого немає в інших категоріях.
export const categories = {
  Documents: [".pdf", ".docx", ".doc", ".txt", ".md", ".xlsx", ".pptx"],
  Images: [".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp"],
  Archives: [".zip", ".rar", ".tar", ".gz", ".7z"],
  Code: [".js", ".py", ".java", ".cpp", ".html", ".css", ".json"],
  Videos: [".mp4", ".avi", ".mkv", ".mov", ".webm"],
  Other: [],
};

export const CATEGORY_NAMES = Object.keys(categories);

/** Визначає категорію за розширенням файлу. */
export function getCategory(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  for (const [name, extensions] of Object.entries(categories)) {
    if (extensions.includes(ext)) return name;
  }
  return "Other";
}

async function exists(p) {
  try {
    await fsp.lstat(p);
    return true;
  } catch {
    return false;
  }
}

/** file.pdf → file(1).pdf → file(2).pdf ..., якщо файл уже існує. */
async function getUniqueTargetPath(dir, fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);

  let candidate = path.join(dir, fileName);
  let n = 0;
  while (await exists(candidate)) {
    n++;
    candidate = path.join(dir, `${base}(${n})${ext}`);
  }
  return candidate;
}

/** Копіює файл без перезапису: малі через copyFile, великі через stream. */
async function copyOne(source, target, size) {
  try {
    if (size < LARGE_FILE_THRESHOLD) {
      await fsp.copyFile(source, target, fsConstants.COPYFILE_EXCL);
    } else {
      await pipeline(
        fs.createReadStream(source),
        fs.createWriteStream(target, { flags: "wx" }), // wx: помилка, якщо файл існує
      );
    }
  } catch (err) {
    // Прибираємо недокопійований файл (але не чужий, що вже існував)
    if (err.code !== "EEXIST") await fsp.unlink(target).catch(() => {});
    throw err;
  }
}

class Organizer extends EventEmitter {
  async organize(sourceDir, targetDir) {
    sourceDir = path.resolve(sourceDir);
    targetDir = path.resolve(targetDir);

    const scanner = new Scanner();
    scanner.on("error-skipped", (info) => this.emit("error-skipped", info));
    const allFiles = await scanner.collectFiles(sourceDir);

    // Якщо цільова папка всередині вихідної, не чіпаємо вже відсортовані файли
    const targetPrefix = targetDir + path.sep;
    const files = allFiles.filter((f) => !f.startsWith(targetPrefix));
    const total = files.length;

    const byCategory = {};
    for (const name of CATEGORY_NAMES) byCategory[name] = { count: 0, size: 0 };
    const result = {
      sourceDir,
      targetDir,
      total,
      copied: 0,
      totalSize: 0,
      byCategory,
      errors: [],
    };

    if (total === 0) return result;

    // Створюємо директорії категорій (recursive створює і проміжні папки)
    this.emit("folders-start");
    for (const name of CATEGORY_NAMES) {
      await fsp.mkdir(path.join(targetDir, name), { recursive: true });
      this.emit("folder-created", { name });
    }

    for (const [i, source] of files.entries()) {
      const index = i + 1;
      const category = getCategory(source);
      this.emit("copy-start", { source, category, index, total });

      try {
        const stats = await fsp.stat(source);
        const target = await getUniqueTargetPath(
          path.join(targetDir, category),
          path.basename(source),
        );

        await copyOne(source, target, stats.size);
        // Зберігаємо дату модифікації оригіналу (важливо для cleanup за віком)
        await fsp.utimes(target, stats.atime, stats.mtime);

        result.copied++;
        result.totalSize += stats.size;
        byCategory[category].count++;
        byCategory[category].size += stats.size;

        this.emit("copy-complete", {
          source,
          target,
          category,
          size: stats.size,
          index,
          total,
        });
      } catch (err) {
        result.errors.push({ path: source, message: describeError(err) });
        this.emit("copy-error", { source, error: err, index, total });
      }
    }

    return result;
  }
}

export { Organizer };
