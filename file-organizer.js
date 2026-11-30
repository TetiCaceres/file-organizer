#!/usr/bin/env node
import fsp from "fs/promises";
import path from "path";
import { Scanner } from "./lib/scanner.js";
import { DuplicateFinder } from "./lib/duplicates.js";
import { Organizer, CATEGORY_NAMES } from "./lib/organizer.js";
import { Cleanup } from "./lib/cleanup.js";
import { describeError } from "./lib/errors.js";

const TOP_TYPES = 5; // скільки типів показувати окремо, решта йде в (other)
const PREVIEW_LIMIT = 10; // скільки файлів показувати у списку cleanup

const USAGE = `Usage:
  node file-organizer.js scan /path/to/directory
  node file-organizer.js duplicates /path/to/directory
  node file-organizer.js organize /source/directory --output /target/directory
  node file-organizer.js cleanup /path/to/directory --older-than 90 [--confirm]`;

// ---------- Допоміжні функції ----------

function formatSize(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  const digits = i === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[i]}`;
}

function progressBar(done, total, width = 20) {
  const ratio = total === 0 ? 1 : done / total;
  const filled = Math.round(ratio * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

function formatDate(date) {
  return date.toLocaleDateString("sv-SE"); // формат YYYY-MM-DD
}

// ---------- Обробка помилок ----------

/** Виводить повідомлення про помилку (ENOENT, EACCES, ...). */
function printError(error, target) {
  const text = describeError(error, target);
  const isUnexpected = text.startsWith("Unexpected error");
  console.error(isUnexpected ? `❌ ${text}` : `❌ Error: ${text}`);
}

/** Збирає елементи, пропущені через помилки (подія 'error-skipped'). */
function trackSkipped(emitter) {
  const items = [];
  emitter.on("error-skipped", ({ path: itemPath, error }) => {
    items.push({ path: itemPath, message: describeError(error) });
  });
  return items;
}

/** Друкує список проблемних елементів (перші 5 + кількість решти). */
function printIssues(title, items) {
  if (items.length === 0) return;
  console.log(`\n⚠️  ${title} (${items.length}):`);
  for (const item of items.slice(0, 5)) {
    console.log(`  ${item.path}: ${item.message}`);
  }
  if (items.length > 5) {
    console.log(`  ... and ${items.length - 5} more`);
  }
}

/** Перевіряє аргумент-шлях і повертає абсолютний шлях до директорії. */
async function resolveDirectory(dirArg, usageLine) {
  if (!dirArg) {
    console.error(usageLine);
    process.exit(1);
  }

  const dir = path.resolve(dirArg);
  try {
    const st = await fsp.stat(dir);
    if (!st.isDirectory()) {
      const notDir = new Error("not a directory");
      notDir.code = "ENOTDIR";
      throw notDir;
    }
  } catch (err) {
    printError(err, dir);
    process.exit(1);
  }
  return dir;
}

// ---------- Розбір аргументів ----------

/**
 * Розбирає аргументи (process.argv.slice(2) після назви команди):
 * позиційні (шлях) і прапорці.
 * valueFlags: прапорці зі значенням (--output /path або --output=/path)
 * boolFlags: прапорці без значення (--confirm)
 */
function parseArgs(args, { valueFlags = [], boolFlags = [] } = {}) {
  const positional = [];
  const flags = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }

    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);

    if (valueFlags.includes(name)) {
      const value = eq === -1 ? args[++i] : arg.slice(eq + 1);
      if (
        value === undefined ||
        value === "" ||
        (eq === -1 && value.startsWith("--"))
      ) {
        throw new Error(`Option --${name} requires a value`);
      }
      flags[name] = value;
    } else if (boolFlags.includes(name) && eq === -1) {
      flags[name] = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { positional, flags };
}

function parseArgsOrExit(args, spec, usageLine) {
  try {
    const parsed = parseArgs(args, spec);
    if (parsed.positional.length > 1) {
      throw new Error(`Unexpected argument: ${parsed.positional[1]}`);
    }
    return parsed;
  } catch (err) {
    console.error(`❌ ${err.message}\n${usageLine}`);
    process.exit(1);
  }
}

// ---------- Команда scan ----------

function printScanReport(stats) {
  const line = "━".repeat(34);
  console.log("\n📊 Scan Results:");
  console.log(line);
  console.log(`Total files: ${stats.totalFiles}`);
  console.log(`Total size: ${formatSize(stats.totalSize)}`);

  console.log("\nBy File Type:");
  const types = [...stats.byType.entries()].sort(
    (a, b) => b[1].totalSize - a[1].totalSize,
  );
  const shown = types.slice(0, TOP_TYPES);
  const rest = types.slice(TOP_TYPES);
  const rows = shown.map(([ext, v]) => [ext, v.count, v.totalSize]);
  if (rest.length > 0) {
    rows.push([
      "(other)",
      rest.reduce((s, [, v]) => s + v.count, 0),
      rest.reduce((s, [, v]) => s + v.totalSize, 0),
    ]);
  }
  const extW = Math.max(7, ...rows.map((r) => r[0].length));
  const cntW = Math.max(...rows.map((r) => String(r[1]).length), 1);
  const sizeW = Math.max(...rows.map((r) => formatSize(r[2]).length), 1);
  for (const [ext, count, size] of rows) {
    console.log(
      `  ${ext.padEnd(extW)} ${String(count).padStart(cntW)} files   ${formatSize(size).padStart(sizeW)}`,
    );
  }

  console.log("\nFile Age:");
  console.log(`  Last 7 days:    ${stats.age.last7} files`);
  console.log(`  Last 30 days:   ${stats.age.last30} files`);
  console.log(`  Older than 90:  ${stats.age.older90} files`);

  console.log("\nLargest files:");
  const nameW = Math.max(0, ...stats.largest.map((f) => f.name.length));
  stats.largest.forEach((f, i) => {
    console.log(`  ${i + 1}. ${f.name.padEnd(nameW)}  ${formatSize(f.size)}`);
  });

  if (stats.oldest) {
    console.log(
      `\nOldest file: ${stats.oldest.name} (modified ${stats.oldestDaysAgo} days ago)`,
    );
  }
}

async function runScan(args) {
  const usage = "Usage: node file-organizer.js scan /path/to/directory";
  const { positional } = parseArgsOrExit(args, {}, usage);
  const dir = await resolveDirectory(positional[0], usage);

  console.log(`📂 Scanning: ${dir}`);

  const scanner = new Scanner();
  const isTTY = process.stdout.isTTY;
  const skipped = trackSkipped(scanner);

  scanner.on("file-found", ({ processed, total }) => {
    if (isTTY) {
      process.stdout.write(
        `\rProcessing... ${progressBar(processed, total)} ${processed}/${total} files`,
      );
    }
  });
  scanner.on("scan-complete", (stats) => {
    if (isTTY) process.stdout.write("\n");
    else console.log(`Processed ${stats.totalFiles} files`);
    printScanReport(stats);
    printIssues("Skipped due to errors", skipped);
  });

  await scanner.scan(dir);
}

// ---------- Команда duplicates ----------

function printDuplicatesReport(result) {
  const line = "━".repeat(34);
  const { groups, totalWasted } = result;

  if (groups.length === 0) {
    console.log("\n✅ No duplicates found.");
    return;
  }

  console.log(
    `\nFound ${groups.length} duplicate groups (${formatSize(totalWasted)} wasted):`,
  );

  groups.forEach((g, i) => {
    console.log(`\n${line}`);
    console.log(
      `Group ${i + 1} (${g.files.length} copies, ${formatSize(g.size)} each):`,
    );
    console.log(`  SHA-256: ${g.hash.slice(0, 12)}...`);
    console.log("");
    for (const file of g.files) {
      console.log(`  📄 ${file}`);
    }
    console.log(`\n  Wasted space: ${formatSize(g.wasted)}`);
  });

  console.log(`\n${line}`);
  console.log(`💾 Total wasted space: ${formatSize(totalWasted)}`);
}

async function runDuplicates(args) {
  const usage = "Usage: node file-organizer.js duplicates /path/to/directory";
  const { positional } = parseArgsOrExit(args, {}, usage);
  const dir = await resolveDirectory(positional[0], usage);

  console.log(`🔍 Searching for duplicates in: ${dir}`);

  const finder = new DuplicateFinder();
  const isTTY = process.stdout.isTTY;
  const skipped = trackSkipped(finder);

  finder.on("file-processed", ({ processed, total }) => {
    if (isTTY) {
      process.stdout.write(
        `\rCalculating hashes... ${progressBar(processed, total)} ${processed}/${total} files`,
      );
    }
  });
  finder.on("duplicates-found", (result) => {
    if (isTTY) process.stdout.write("\n");
    else console.log(`Processed ${result.totalFiles} files`);
    printDuplicatesReport(result);
    printIssues("Skipped due to errors", skipped);
  });

  await finder.find(dir);
}

// ---------- Команда organize ----------

async function runOrganize(args) {
  const usage =
    "Usage: node file-organizer.js organize /source/directory --output /target/directory";
  const { positional, flags } = parseArgsOrExit(
    args,
    { valueFlags: ["output"] },
    usage,
  );

  const source = await resolveDirectory(positional[0], usage);
  if (!flags.output) {
    console.error(`❌ Option --output is required\n${usage}`);
    process.exit(1);
  }
  const target = path.resolve(flags.output);
  if (target === source) {
    console.error("❌ Target directory must differ from the source directory");
    process.exit(1);
  }

  console.log(`📦 Organizing: ${source}`);
  console.log(`Target: ${target}\n`);

  const organizer = new Organizer();
  const isTTY = process.stdout.isTTY;
  const skipped = trackSkipped(organizer);

  organizer.on("folders-start", () => console.log("Creating folders..."));
  organizer.on("folder-created", ({ name }) => console.log(`  ✓ ${name}/`));
  organizer.on("copy-start", ({ index, total }) => {
    if (index === 1) {
      console.log("");
      if (!isTTY) console.log(`Copying ${total} files...`);
    }
  });
  const updateProgress = ({ index, total }) => {
    if (isTTY) {
      process.stdout.write(
        `\rCopying files... ${progressBar(index, total)} ${index}/${total}`,
      );
    }
  };
  organizer.on("copy-complete", updateProgress);
  organizer.on("copy-error", updateProgress);

  let result;
  try {
    result = await organizer.organize(source, target);
  } catch (err) {
    // Наприклад, не вдалося створити цільову директорію
    if (isTTY) process.stdout.write("\n");
    printError(err, target);
    process.exit(1);
  }

  if (result.total === 0) {
    console.log("No files found to organize.");
    return;
  }
  if (isTTY) process.stdout.write("\n");

  console.log("\n✅ Organization complete!");
  console.log("\nSummary:");
  const labelW = Math.max(...CATEGORY_NAMES.map((n) => n.length)) + 1;
  const countW = Math.max(
    ...CATEGORY_NAMES.map((n) => String(result.byCategory[n].count).length),
  );
  const targetName = path.basename(target);
  for (const name of CATEGORY_NAMES) {
    const { count } = result.byCategory[name];
    console.log(
      `  ${(name + ":").padEnd(labelW)} ${String(count).padStart(countW)} files → ${targetName}/${name}/`,
    );
  }

  console.log(
    `\nTotal copied: ${result.copied} files (${formatSize(result.totalSize)})`,
  );
  printIssues("Failed to copy", result.errors);
  printIssues("Skipped due to errors", skipped);
}

// ---------- Команда cleanup ----------

async function runCleanup(args) {
  const usage =
    "Usage: node file-organizer.js cleanup /path/to/directory --older-than 90 [--confirm]";
  const { positional, flags } = parseArgsOrExit(
    args,
    { valueFlags: ["older-than"], boolFlags: ["confirm"] },
    usage,
  );

  const dir = await resolveDirectory(positional[0], usage);

  const rawDays = flags["older-than"];
  if (!/^[1-9]\d*$/.test(rawDays ?? "")) {
    console.error(
      `❌ --older-than must be a positive whole number of days\n${usage}`,
    );
    process.exit(1);
  }
  const days = Number(rawDays);
  const line = "━".repeat(34);

  console.log(`🧹 Cleanup: ${dir}`);
  console.log(`Looking for files older than ${days} days...`);

  const cleanup = new Cleanup();
  const skipped = trackSkipped(cleanup);

  const files = await cleanup.find(dir, days);

  if (files.length === 0) {
    console.log(`\n✅ No files older than ${days} days found.`);
    printIssues("Skipped due to errors", skipped);
    return;
  }

  const totalSize = files.reduce((sum, f) => sum + f.size, 0);

  console.log(`\nFound ${files.length} files to delete:`);
  console.log(`\n${line}`);
  for (const f of files.slice(0, PREVIEW_LIMIT)) {
    console.log(path.relative(dir, f.path));
    console.log(`  Size: ${formatSize(f.size)}`);
    console.log(`  Modified: ${f.daysOld} days ago (${formatDate(f.mtime)})\n`);
  }
  if (files.length > PREVIEW_LIMIT) {
    console.log(`... (${files.length - PREVIEW_LIMIT} more files)`);
  }
  console.log(line);
  console.log(`\nTotal: ${files.length} files (${formatSize(totalSize)})`);
  printIssues("Skipped due to errors", skipped);

  // Dry run: без --confirm нічого не видаляємо
  if (!flags.confirm) {
    console.log("\n⚠️  DRY RUN MODE: No files were deleted.");
    console.log("To actually delete these files, run with --confirm flag.");
    return;
  }

  console.log(
    `\n⚠️  DELETING ${files.length} files (${formatSize(totalSize)}). This action cannot be undone!\n`,
  );

  const isTTY = process.stdout.isTTY;
  const updateProgress = ({ processed, total }) => {
    if (isTTY) {
      process.stdout.write(
        `\rDeleting... ${progressBar(processed, total)} ${processed}/${total}`,
      );
    }
  };
  cleanup.on("file-deleted", updateProgress);
  cleanup.on("delete-error", updateProgress);

  const result = await cleanup.deleteFiles(files);
  if (isTTY) process.stdout.write("\n");

  console.log("\n✅ Cleanup complete!");
  console.log(
    `Deleted: ${result.deleted} files (${formatSize(result.freed)} freed)`,
  );
  printIssues("Failed to delete", result.failed);
}

// ---------- CLI ----------

async function main() {
  // process.argv: [node, скрипт, команда, ...аргументи]
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case "scan":
      await runScan(args);
      break;
    case "duplicates":
      await runDuplicates(args);
      break;
    case "organize":
      await runOrganize(args);
      break;
    case "cleanup":
      await runCleanup(args);
      break;
    default:
      if (command) console.error(`❌ Unknown command: ${command}\n`);
      console.error(USAGE);
      process.exit(command ? 1 : 0);
  }
}

main().catch((err) => {
  printError(err);
  process.exit(1);
});
