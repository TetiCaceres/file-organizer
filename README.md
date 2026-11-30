# file-organizer

CLI-застосунок на Node.js для наведення порядку в директорії (наприклад, `Downloads`): аналізує стан папки, знаходить дублікати, сортує файли по категоріях і видаляє застарілі.

## Можливості

| Команда | Що робить |
|---|---|
| `scan` | Рекурсивно скануює директорію і виводить статистику: кількість, розміри, типи, вік файлів |
| `duplicates` | Знаходить файли з однаковим вмістом за SHA-256 хешем і рахує витрачене місце |
| `organize` | Копіює файли в цільову директорію по категоріях (Documents, Images, Archives, Code, Videos, Other) |
| `cleanup` | Знаходить файли старіші за вказану кількість днів і (за бажанням) видаляє їх |

## Вимоги

- Node.js **18** або новіший (перевірити: `node -v`)
- Зовнішні залежності не потрібні, `npm install` виконувати не обов'язково

## Встановлення

```bash
git clone <URL-вашого-репозиторію>
cd file-organizer
```

Проєкт використовує ES Modules (`"type": "module"` у `package.json`).

## Запуск

Загальний вигляд:

```bash
node file-organizer.js <команда> <директорія> [опції]
```

Те саме через npm scripts (подвійний дефіс `--` передає аргументи в скрипт):

```bash
npm run scan -- /path/to/directory
npm run duplicates -- /path/to/directory
npm run organize -- /source/directory --output /target/directory
npm run cleanup -- /path/to/directory --older-than 90
```

Запуск без аргументів виводить довідку.

---

## Команди

### `scan`

```bash
node file-organizer.js scan /path/to/directory
```

| Аргумент | Опис |
|---|---|
| `directory` | Директорія для сканування (обов'язковий) |

Звіт містить загальну кількість і розмір файлів, статистику по розширеннях (топ-5 типів, решта в `(other)`), розподіл за віком (7 днів, 30 днів, старіші за 90 днів), топ-3 найбільших файли та найстаріший файл.

Приклад:

```
📂 Scanning: /Users/student/Downloads
Processing... ████████████████████ 247/247 files

📊 Scan Results:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Total files: 247
Total size: 1.2 GB

By File Type:
  .pdf    89 files   456 MB
  .zip    23 files   234 MB
  ...

File Age:
  Last 7 days:    45 files
  Last 30 days:   89 files
  Older than 90:  56 files

Largest files:
  1. video_lecture.mp4  450 MB
  ...

Oldest file: old_report.pdf (modified 365 days ago)
```

### `duplicates`

```bash
node file-organizer.js duplicates /path/to/directory
```

| Аргумент | Опис |
|---|---|
| `directory` | Директорія для пошуку дублікатів (обов'язковий) |

Для кожного файлу обчислюється SHA-256 (через `fs.createReadStream()`, тому великі файли не завантажуються в пам'ять). Файли з однаковим хешем групуються. Витрачене місце = розмір файлу × (кількість копій − 1).

Порожні файли (0 байтів) ігноруються: у них однаковий хеш, але витраченого місця немає.

Приклад:

```
Found 2 duplicate groups (8.7 MB wasted):

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Group 1 (3 copies, 3.2 MB each):
  SHA-256: a3f2e1b8c4d5...

  📄 /Users/student/Downloads/lecture.pdf
  📄 /Users/student/Downloads/lecture(1).pdf
  📄 /Users/student/Downloads/backup/lecture_copy.pdf

  Wasted space: 6.4 MB
```

### `organize`

```bash
node file-organizer.js organize /source/directory --output /target/directory
```

| Аргумент | Опис |
|---|---|
| `source` | Вихідна директорія (обов'язковий) |
| `--output <dir>` | Цільова директорія (обов'язкова опція). Створюється автоматично |

Оригінальні файли **не видаляються**. Категорії визначаються за розширенням:

| Категорія | Розширення |
|---|---|
| Documents | `.pdf .docx .doc .txt .md .xlsx .pptx` |
| Images | `.png .jpg .jpeg .gif .svg .webp .bmp` |
| Archives | `.zip .rar .tar .gz .7z` |
| Code | `.js .py .java .cpp .html .css .json` |
| Videos | `.mp4 .avi .mkv .mov .webm` |
| Other | усе інше |

Особливості:

- Файли менше 10 MB копіюються через `fs.copyFile()`, файли 10 MB і більше через streams (`pipeline()`).
- Якщо файл із такою назвою вже існує в цілі, він не перезаписується: `file.pdf` → `file(1).pdf` → `file(2).pdf`.
- Дата модифікації оригіналу зберігається в копії (щоб `cleanup` працював коректно і для відсортованої папки).
- Якщо `--output` лежить усередині source, уже відсортовані файли повторно не копіюються.

### `cleanup`

```bash
# Режим попереднього перегляду (dry run), нічого не видаляє
node file-organizer.js cleanup /path/to/directory --older-than 90

# Показати список і видалити
node file-organizer.js cleanup /path/to/directory --older-than 90 --confirm
```

| Аргумент | Опис |
|---|---|
| `directory` | Директорія для очищення (обов'язковий) |
| `--older-than <days>` | Видаляти файли, змінені більше ніж `<days>` днів тому. Ціле число від 1 (обов'язкова опція) |
| `--confirm` | Фактично видалити файли. Без цього прапорця працює лише dry run |

Вік визначається за датою останньої модифікації (`mtime`). У списку показуються перші 10 файлів (найстаріші першими) і кількість решти; підсумок рахується по всіх знайдених файлах.

> ⚠️ Видалення через `--confirm` незворотне. Спершу завжди запускайте команду без цього прапорця.

---

## Архітектура

Кожна команда реалізована як клас, що наслідується від `EventEmitter`. Класи відповідають лише за бізнес-логіку і повідомляють про прогрес подіями, а `file-organizer.js` підписується на них і відповідає за вивід (прогрес-бар, звіти). Завдяки цьому класи можна повторно використовувати без консолі, наприклад у GUI чи веб-сервері.

| Клас | Файл | Події |
|---|---|---|
| `Scanner` | `lib/scanner.js` | `scan-start`, `file-found`, `scan-complete`, `error-skipped` |
| `DuplicateFinder` | `lib/duplicates.js` | `scan-start`, `file-processed`, `duplicates-found`, `error-skipped` |
| `Organizer` | `lib/organizer.js` | `folders-start`, `folder-created`, `copy-start`, `copy-complete`, `copy-error`, `error-skipped` |
| `Cleanup` | `lib/cleanup.js` | `file-found`, `file-deleted`, `delete-error`, `cleanup-complete`, `error-skipped` |

## Обробка помилок

Усі файлові операції обгорнуті в `try...catch`. Код помилки перетворюється на зрозуміле повідомлення (`lib/errors.js`):

| Код | Повідомлення |
|---|---|
| `ENOENT` | No such file or directory |
| `EACCES` | Permission denied |
| `EPERM` | Operation not permitted |
| `ENOTDIR` | Not a directory |
| `EISDIR` | Is a directory (expected a file) |
| `EEXIST` | File already exists |
| `ENOSPC` | No space left on device |
| `EMFILE` | Too many open files |
| `EBUSY` | Resource is busy or locked |
| `EROFS` | Read-only file system |
| `ENAMETOOLONG` | File name is too long |
| інші | Unexpected error (код): текст помилки |

Приклад:

```
❌ Error: No such file or directory: /path/that/does/not/exist
```

- Критичні помилки (директорії не існує, немає доступу до цілі) завершують програму з кодом виходу `1`.
- Помилки на окремих файлах і папках (наприклад, немає прав) не зупиняють роботу: такі елементи пропускаються, а в кінці виводиться список з причинами.

## Структура проєкту

```
file-organizer/
├── package.json
├── .gitignore
├── README.md
├── file-organizer.js     # точка входу: розбір аргументів, вивід, підписка на події
└── lib/
    ├── scanner.js        # Scanner: команда scan
    ├── duplicates.js     # DuplicateFinder: команда duplicates
    ├── organizer.js      # Organizer: команда organize
    ├── cleanup.js        # Cleanup: команда cleanup
    └── errors.js         # пояснення кодів помилок файлової системи
```