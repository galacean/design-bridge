# Робота з локальним стендом

Сайт містить документацію й статичні приклади. Для живого перетворення, налаштування параметрів і перегляду результату використовуйте
стенд `web-packages` із репозиторію. Це локальний Vite + React-застосунок налагодження, не npm-бібліотека.

## Запуск

Потрібні Node.js 24+ і pnpm 10+.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

Відкрийте `http://localhost:8080`. Виробничої збірки стенда немає; він працює лише на dev-сервері.

Для Node/Playwright-витягування HTML один раз встановіть Chromium:

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## Вибір сторінки за метою

| Хочу… | Відкрити | Примітка |
| --- | --- | --- |
| Lottie → GE, перегляд і відео | `/lottie2ge` | Рекомендований початок |
| Редагувати DSL і дивитися GE | `/dsl2ge` | Живий перегляд і експорт JSON |
| Налагодити GLSL-шейдер | `/shader2ge` | Правки, параметри, перегляд GE |
| Веб у Figma | `/html2figma` | ZIP / HTML → Figma Scene, буфер і `.fig` |
| Імпорт `.fig` | `/figma2ge` | Декодування, перетворення, перегляд |
| Правки GE через DSL/IR | `/ge2dsl-bundle`, `/ir-editing` | Поділ, правки, відновлення |
| Точність циклу | `/ge2ir`, `/ge2dsl` | Порівняння циклу GE |
| Порівняти малювання | `/frame-test` | Покадрово Lottie і GE |
| Порівняти SVG | `/svg-frame-test` | SVG/GE, перегляд і експорт |
| Пакетна регресія кадрів | `/auto-frame-test`, `/ge-auto-frame-test`, `/svg-auto-frame-test` | Lottie, цикл GE або SVG |
| Перевірити DSL | `/dsl-validator` | Формат і семантика |

## Порядок вивчення

1. `/lottie2ge`: завантажте Lottie, вивчіть результат і діагностику, порівняйте з [Lottie та SVG](../import-animation/).
2. `/ir-editing` або `/ge2dsl-bundle`: розділіть GE на редаговані дані й зберіть назад для розуміння [збереження](../fidelity-editing/).
3. `/frame-test`: порівняйте джерело й GE одного ресурсу, навчіться оцінювати наближення й втрати.
4. `/shader2ge`, `/html2figma`, `/figma2ge`: вивчіть решту шляхів за потреби.

## Локальні входи й виходи

Шляхи відносно `web-packages/`. Селектори GE, DSL і Lottie читають HTTP(S) JSON URL зі списків, не сканують локальні каталоги:

| Шлях | Призначення |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Lottie, порівняння кадрів і пакетна регресія |
| `tests/fixtures/ge/urls.txt` | Цикли GE, редагування DSL / IR |
| `tests/fixtures/dsl/urls.txt` | DSL → GE і перевірка формату |
| `tmp/dsl-input` | Пакетний GE → DSL; не додається до селектора DSL |
| `tmp/output` | Збережені сцени й зображення |
| `tmp/html-input` | Тимчасові завантаження HTML/ZIP; очищає API |

По одному URL на рядок; порожні рядки й повтори ігноруються. Порожній список не обирає вхід, відсутність списку й неправильний URL дають помилку.
Читання браузером потребує CORS; для підтримуваного разового імпорту використовуйте вибір файлу.
Порівняння SVG використовує локальні приклади `tmp/svg_input` та `tmp/svg_dynamic_tests/`; виведення `tmp/` ігнорується Git.

Встановлення вище готує Chromium для Node HTML; CLI регресії кадрів використовує локальний Chrome, Chromium або Edge,
за збою пошуку задайте `CHROME_EXECUTABLE`. Стенд і локальні файлові API використовуйте лише на машині розробки.

## Налагодження власних перетворень

- Після правок `packages/*/src` dev-сервер бере джерела workspace без попередньої збірки.
- Відтворіть проблему на сторінці, збережіть мінімальний вхід як fixture потрібного пакета.
- Тести одного пакета: `pnpm --filter @galacean/lottie-ir test`.
- Подробиці сторінок, пакетних API й каталогів див. у репозиторії:
  [web-packages README](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md).

За відмінностей спершу читайте [середовища й обмеження](../runtime-and-limits/), потім перевіряйте [контракт API](../../api/).
