# Файли дизайну й вебсторінки

Розділ описує два напрямки поза Animation IR: HTML/CSS → Figma (`@galacean/html2figma`) і Figma `.fig` → GE (`@galacean/figma2ge`).
Їх потрібно явно поєднувати; єдиного ланцюжка без втрат немає.

## HTML / CSS → Figma

### Вибір входу

| Середовище | Шлях імпорту | Опис |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` або `/node` | Playwright Chromium, читання локальних файлів |
| Браузер | `@galacean/html2figma/browser` | iframe і `Document`, без Node.js |
| ZIP у браузері | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| Виведення браузера | `@galacean/html2figma/browser/clipboard`, `/browser/file` | Буфер обміну, завантаження `.fig` |

### Node.js: HTML-файл → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

Спершу виконайте `pnpm exec playwright install chromium` у своєму проєкті. `extractSceneDocument` зберігає діагностику витягування,
`extractScene` повертає лише корінь сцени; обидва приймають HTML-рядок за другого аргументу `true`.
Помилка структури викликає виняток під час генерації файлу; навіть за успіху перевірте попередження.

### Браузер: HTML-рядок або ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

Приклад лише з фігурами не потребує шрифтів. ZIP `file` з вибору файлу може містити локальні CSS, зображення й шрифти:

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

Відсутні ресурси позначено в `diagnostics` як `RESOURCE_NOT_FOUND`; використовуйте той самий `createFigmaFileFromSceneDocuments` для
експорту `projectDocument`. Кореневий вхід Node надає власний `extractSceneDocumentFromProject`.

### Макет, шрифти й буфер обміну

`.fig` типово використовує `layoutMode: 'snapshot'`, зберігаючи виміряні позиції й розміри; `layoutMode: 'auto-layout'` виводить перебудовуваний макет,
що може змінити вигляд. Генерація буфера обміну виводить Auto Layout.

Браузер кодує справжні контури гліфів. Надайте байти шрифтів під CSS сторінки або в підтримуваному Chromium
використовуйте Local Font Access із дозволом користувача й HTTPS / localhost. `localFontAccess` підтримує `auto` (типово), `disabled`, `required`.
Якщо шрифт уже прочитано в `fontBytes`:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

Документ має використовувати ті самі родину, стиль і вагу; завантажте CSS-шрифти до витягування.

| Експорт `.fig` | Типова поведінка за відсутніх видимих гліфів | Опція |
| --- | --- | --- |
| Node.js | Попередження, можливі гліфи-заглушки | `requireTextGlyphs: true` відхиляє відсутність гліфів |
| Браузер | Відхиляє відсутність обов'язкових гліфів | `requireTextGlyphs: false` дозволяє запасний редагований текст |

Підстановка не гарантує видимість або той самий макет у Figma. Кольорові emoji в горизонтальному тексті зліва направо можна захопити як зображення;
`rasterizeSyntheticText: true` під час витягування також перетворює підтримувані синтетичні стилі шрифту на зображення й повідомляє `TEXT_RASTERIZED`;
ці фрагменти більше не редагуються як текст.

Спершу підготуйте дані буфера, потім запишіть їх в обробнику натискання кнопки:

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` — кнопка застосунку; запис і далі потребує прав буфера обміну й безпечного контексту.
Node `createCurrentFigmaClipboard` асинхронно готує дані; фактичний запис у буфер виконує хост-застосунок.

### Політики безпеки

HTML-витягування запускає недовірений або частково довірений вміст:

| Політика | Значення | Зміст |
| --- | --- | --- |
| Браузер `scriptPolicy` | `disabled` / `sandboxed` (типово) / `trusted` | Не виконувати / ізольований iframe / права сторони виклику |
| Node `scriptPolicy` | `trusted` (типово) / `disabled` | Виконання вхідних скриптів |
| Node `networkPolicy` | `allow` (типово) / `offline` | Перехоплення HTTP(S)-запитів |
| Node `maxInputBytes`, `timeoutMs` | Типово 10 MiB, 30 секунд | Розмір вхідного HTML і строк витягування |
| Браузер `timeoutMs`, `signal` | Типово 60 секунд, необов'язковий `AbortSignal` | Строк і скасування; немає `maxInputBytes` |

Офлайн-режим Node **не** ізолює локальні файли й не керує подальшою генерацією файлів/буфера.
Браузерний `disabled` вимикає лише скрипти, не запити зображень/шрифтів; sandbox-скрипти теж можуть звертатися назовні.
Обробляйте недовірені сторінки в окремому процесі з обмеженнями файлів, мережі й ресурсів на рівні ОС; не розміщуйте на сторінці ключі й внутрішні адреси.

### Перевірка й очікуваний результат

- Під час генерації перевіряються ZIP-записи, посилання вузлів, індекси blob і хеші зображень; обов'язково перевірте `validation`.
- Структуру наявного `.fig` перевіряйте з кореня репозиторію через `make verify-fig FILE="/absolute/path/design.fig"`.
- Результат — **знімок сторінки**: підтримуваний текст редагується, але JS, CSS-анімації й логіка не відновлюються. Для Flex/Grid, градієнтів, тіней, розмиття й меж таблиць підтримується підмножина.
- Вбудований SVG, доступні пікселі Canvas і статичний постер відео захоплюються як зображення; кадри відтворюваного відео не захоплюються.
  `IMAGE_CAPTURE_MISSING` та `BACKGROUND_IMAGE_CAPTURE_MISSING` допомагають знайти відсутні пікселі.
- Браузер і Node створюють гліфи, але розбір, шейпінг, підстановка й права різняться; складний, змішаний, RTL або вертикальний текст може відрізнятися.
- Node-експорт оновлює джерела шрифтів переданих вузлів сцени; для незмінної бази спершу клонуйте сцену.
- Валідна структура не означає збіг пікселів; перед публікацією перевірте результат у Figma.

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- `decodeFigFile` підтримує записи ZIP stored / deflate і deflate / zstd усередині `canvas.fig`; працює в браузері.
- `ConvertOptions` підтримує `compositionName`, `compositionDuration` та `includeInvisibleNodes`.
- `result.scene` — спрощений GE JSONScene; `result.debugMap` зберігає відповідність вузлів Figma й елементів GE для пошуку проблем.
- `result.issues` містить warning і error; сцена може повернутися й за проблем. Порожній issues **не** означає повну точність.
- Інтерактивні прототипи й читання Figma URL / API не підтримуються; сторона виклику надає байти `.fig`.
- Пакет у розробці: Auto Layout, ефекти, текст і компоненти наближаються або пропускаються. Перед публічними тестами перевірте права на `.fig`.

## Ланцюжок: веб → Figma → GE

Єдиної команди немає: через `html2figma` отримайте байти `.fig`, потім декодуйте й перетворіть, як вище. Кожен етап має власні обмеження й діагностику;
похибки накопичуються. Для важливих сторінок перевірте `validation` та `issues`, оцініть результат у GE Runtime. До поєднання на характерних сторінках
переконайтеся, що `.fig` читається через `decodeFigFile`.

Для живої перевірки використовуйте сторінки `/html2figma` та `/figma2ge` на стенді; див. [локальний стенд](../playground/).
