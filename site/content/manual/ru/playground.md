# Работа с локальным стендом

Сайт содержит документацию и статичные примеры. Для живого преобразования, настройки параметров и просмотра результата используйте
стенд `web-packages` из репозитория. Это локальное Vite + React-приложение отладки, не npm-библиотека.

## Запуск

Нужны Node.js 24+ и pnpm 10+.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

Откройте `http://localhost:8080`. Производственной сборки стенда нет; он работает только на dev-сервере.

Для Node/Playwright-извлечения HTML один раз установите Chromium:

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## Выбор страницы по цели

| Хочу… | Открыть | Примечание |
| --- | --- | --- |
| Lottie → GE, просмотр и видео | `/lottie2ge` | Рекомендуемое начало |
| Править DSL и смотреть GE | `/dsl2ge` | Живой просмотр и экспорт JSON |
| Отладить GLSL-шейдер | `/shader2ge` | Правки, параметры, просмотр GE |
| Веб в Figma | `/html2figma` | ZIP / HTML → Figma Scene, буфер и `.fig` |
| Импорт `.fig` | `/figma2ge` | Декодирование, преобразование, просмотр |
| Правки GE через DSL/IR | `/ge2dsl-bundle`, `/ir-editing` | Разделение, правки, восстановление |
| Точность цикла | `/ge2ir`, `/ge2dsl` | Сравнение цикла GE |
| Сравнить отрисовку | `/frame-test` | Покадрово Lottie и GE |
| Сравнить SVG | `/svg-frame-test` | SVG/GE, просмотр и экспорт |
| Пакетная регрессия кадров | `/auto-frame-test`, `/ge-auto-frame-test`, `/svg-auto-frame-test` | Lottie, цикл GE или SVG |
| Проверить DSL | `/dsl-validator` | Формат и семантика |

## Порядок изучения

1. `/lottie2ge`: загрузите Lottie, изучите результат и диагностику, сравните с [Lottie и SVG](../import-animation/).
2. `/ir-editing` или `/ge2dsl-bundle`: разделите GE на редактируемые данные и соберите обратно для понимания [сохранения](../fidelity-editing/).
3. `/frame-test`: сравните исходник и GE одного ресурса, научитесь оценивать приближения и потери.
4. `/shader2ge`, `/html2figma`, `/figma2ge`: изучите остальные пути по необходимости.

## Локальные входы и выходы

Пути относительно `web-packages/`. Селекторы GE, DSL и Lottie читают HTTP(S) JSON URL из списков, не сканируют локальные каталоги:

| Путь | Назначение |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Lottie, сравнение кадров и пакетная регрессия |
| `tests/fixtures/ge/urls.txt` | Циклы GE, редактирование DSL / IR |
| `tests/fixtures/dsl/urls.txt` | DSL → GE и проверка формата |
| `tmp/dsl-input` | Пакетный GE → DSL; не добавляется в селектор DSL |
| `tmp/output` | Сохранённые сцены и изображения |
| `tmp/html-input` | Временные загрузки HTML/ZIP; очищает API |

По одному URL на строку; пустые строки и повторы игнорируются. Пустой список не выбирает вход, отсутствие списка и неверный URL дают ошибку.
Чтение браузером требует CORS; для поддерживаемого разового импорта используйте выбор файла.
Сравнение SVG использует локальные примеры `tmp/svg_input` и `tmp/svg_dynamic_tests/`; вывод `tmp/` игнорируется Git.

Установка выше готовит Chromium для Node HTML; CLI регрессии кадров использует локальный Chrome, Chromium или Edge,
при сбое поиска задайте `CHROME_EXECUTABLE`. Стенд и локальные файловые API используйте только на машине разработки.

## Отладка своих преобразований

- После правок `packages/*/src` dev-сервер берёт исходники workspace без предварительной сборки.
- Воспроизведите проблему на странице, сохраните минимальный вход как fixture нужного пакета.
- Тесты одного пакета: `pnpm --filter @galacean/lottie2ir test`.
- Подробности страниц, пакетных API и каталогов см. в репозитории:
  [web-packages README](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md).

При отличиях сначала читайте [среды и ограничения](../runtime-and-limits/), затем проверяйте [контракт API](../../api/).
