// Пояснення для типових кодів помилок Node.js
const REASONS = {
  ENOENT: "No such file or directory",
  EACCES: "Permission denied",
  EPERM: "Operation not permitted",
  ENOTDIR: "Not a directory",
  EISDIR: "Is a directory (expected a file)",
  EEXIST: "File already exists",
  ENOSPC: "No space left on device",
  EMFILE: "Too many open files",
  EBUSY: "Resource is busy or locked",
  EROFS: "Read-only file system",
  ENAMETOOLONG: "File name is too long",
};

/**
 * Перетворює помилку на зрозуміле повідомлення.
 * target: необов'язковий шлях, який додається в кінець повідомлення.
 */
export function describeError(error, target) {
  const where = target ? `: ${target}` : "";
  const reason = REASONS[error?.code];
  if (reason) return `${reason}${where}`;

  const code = error?.code ? ` (${error.code})` : "";
  return `Unexpected error${code}: ${error?.message ?? error}${where}`;
}
