# Дизайн-файлы и веб-страницы

Глава описывает два направления вне Animation IR: HTML/CSS → Figma (`@galacean/html2figma`) и Figma `.fig` → GE (`@galacean/figma2ge`).
Их нужно явно объединять; единой цепочки без потерь нет.

## HTML / CSS → Figma

### Выбор входа

| Среда | Путь импорта | Описание |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` или `/node` | Playwright Chromium, чтение локальных файлов |
| Браузер | `@galacean/html2figma/browser` | iframe и `Document`, без Node.js |
| ZIP в браузере | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| Вывод браузера | `@galacean/html2figma/browser/clipboard`, `/browser/file` | Буфер обмена, загрузка `.fig` |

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

Сначала выполните `pnpm exec playwright install chromium` в своём проекте. `extractSceneDocument` сохраняет диагностику извлечения,
`extractScene` возвращает только корень сцены; оба принимают HTML-строку при втором аргументе `true`.
Ошибка структуры вызывает исключение при генерации файла; даже при успехе проверьте предупреждения.

### Браузер: HTML-строка или ZIP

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

Пример только с фигурами не требует шрифтов. ZIP `file` из выбора файла может содержать локальные CSS, изображения и шрифты:

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

Недостающие ресурсы отмечены в `diagnostics` как `RESOURCE_NOT_FOUND`; используйте тот же `createFigmaFileFromSceneDocuments` для
экспорта `projectDocument`. Корневой вход Node предоставляет собственный `extractSceneDocumentFromProject`.

### Макет, шрифты и буфер обмена

`.fig` по умолчанию использует `layoutMode: 'snapshot'`, сохраняя измеренные позиции и размеры; `layoutMode: 'auto-layout'` выводит перестраиваемый макет,
что может изменить вид. Генерация буфера обмена выводит Auto Layout.

Браузер кодирует реальные контуры глифов. Предоставьте байты шрифтов под CSS страницы либо в поддерживаемом Chromium
используйте Local Font Access с разрешением пользователя и HTTPS / localhost. `localFontAccess` поддерживает `auto` (по умолчанию), `disabled`, `required`.
Если шрифт уже прочитан в `fontBytes`:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

Документ должен использовать те же семейство, начертание и вес; загрузите CSS-шрифты до извлечения.

| Экспорт `.fig` | Умолчание при отсутствии видимых глифов | Опция |
| --- | --- | --- |
| Node.js | Предупреждение, возможны глифы-заглушки | `requireTextGlyphs: true` отклоняет отсутствие глифов |
| Браузер | Отклоняет отсутствие обязательных глифов | `requireTextGlyphs: false` разрешает запасной редактируемый текст |

Подстановка не гарантирует видимость или тот же макет в Figma. Цветные emoji в горизонтальном тексте слева направо можно захватить как изображения;
`rasterizeSyntheticText: true` при извлечении также превращает поддерживаемые синтетические стили шрифта в изображения и сообщает `TEXT_RASTERIZED`;
эти фрагменты больше не редактируются как текст.

Сначала подготовьте данные буфера, затем запишите их в обработчике нажатия кнопки:

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` — кнопка приложения; запись по-прежнему требует прав буфера обмена и безопасного контекста.
Node `createCurrentFigmaClipboard` асинхронно готовит данные; фактическую запись в буфер выполняет хост-приложение.

### Политики безопасности

HTML-извлечение запускает недоверенное или частично доверенное содержимое:

| Политика | Значения | Смысл |
| --- | --- | --- |
| Браузер `scriptPolicy` | `disabled` / `sandboxed` (по умолчанию) / `trusted` | Не выполнять / изолированный iframe / права вызывающей стороны |
| Node `scriptPolicy` | `trusted` (по умолчанию) / `disabled` | Выполнение входных скриптов |
| Node `networkPolicy` | `allow` (по умолчанию) / `offline` | Перехват HTTP(S)-запросов |
| Node `maxInputBytes`, `timeoutMs` | По умолчанию 10 MiB, 30 секунд | Размер входного HTML и срок извлечения |
| Браузер `timeoutMs`, `signal` | По умолчанию 60 секунд, опциональный `AbortSignal` | Срок и отмена; нет `maxInputBytes` |

Офлайн-режим Node **не** изолирует локальные файлы и не управляет последующей генерацией файлов/буфера.
Браузерный `disabled` отключает только скрипты, не запросы изображений/шрифтов; sandbox-скрипты тоже могут обращаться наружу.
Обрабатывайте недоверенные страницы в отдельном процессе с ограничениями файлов, сети и ресурсов на уровне ОС; не размещайте на странице ключи и внутренние адреса.

### Проверка и ожидаемый результат

- При генерации проверяются ZIP-записи, ссылки узлов, индексы blob и хеши изображений; обязательно проверьте `validation`.
- Структуру существующего `.fig` проверяйте из корня репозитория через `make verify-fig FILE="/absolute/path/design.fig"`.
- Результат — **снимок страницы**: поддерживаемый текст редактируется, но JS, CSS-анимации и логика не восстанавливаются. Для Flex/Grid, градиентов, теней, размытия и границ таблиц поддерживается подмножество.
- Встроенный SVG, доступные пиксели Canvas и статичный постер видео захватываются как изображения; кадры играющего видео не захватываются.
  `IMAGE_CAPTURE_MISSING` и `BACKGROUND_IMAGE_CAPTURE_MISSING` помогают найти недостающие пиксели.
- Браузер и Node создают глифы, но разбор, шейпинг, подстановка и права различаются; сложный, смешанный, RTL или вертикальный текст может отличаться.
- Node-экспорт обновляет источники шрифтов переданных узлов сцены; для неизменной базы сначала клонируйте сцену.
- Валидная структура не означает совпадение пикселей; перед публикацией проверьте результат в Figma.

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

- `decodeFigFile` поддерживает записи ZIP stored / deflate и deflate / zstd внутри `canvas.fig`; работает в браузере.
- `ConvertOptions` поддерживает `compositionName`, `compositionDuration` и `includeInvisibleNodes`.
- `result.scene` — упрощённый GE JSONScene; `result.debugMap` хранит соответствие узлов Figma и элементов GE для поиска проблем.
- `result.issues` содержит warning и error; сцена может вернуться и при проблемах. Пустой issues **не** означает полную точность.
- Интерактивные прототипы и чтение Figma URL / API не поддерживаются; вызывающая сторона предоставляет байты `.fig`.
- Пакет в разработке: Auto Layout, эффекты, текст и компоненты приближаются или опускаются. Перед публичными тестами проверьте права на `.fig`.

## Цепочка: веб → Figma → GE

Единой команды нет: через `html2figma` получите байты `.fig`, затем декодируйте и преобразуйте, как выше. У каждого этапа свои ограничения и диагностика;
погрешности накапливаются. Для важных страниц проверьте `validation` и `issues`, оцените результат в GE Runtime. До объединения на характерных страницах
убедитесь, что `.fig` читается через `decodeFigFile`.

Для живой проверки используйте страницы `/html2figma` и `/figma2ge` на стенде; см. [локальный стенд](../playground/).
