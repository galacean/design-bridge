# Пути преобразования

Design Bridge включает восемь независимых пакетов для анимационных моделей, дизайна и шейдеров. Выбирайте путь по входу и цели;
не каждый ресурс обязан проходить через Animation IR.

## Обзор возможностей

| Пакет | Направление | Назначение |
| --- | --- | --- |
| `@galacean/animation-ir` | Независимая 2D-модель | Типы, ключевые кадры и валидация; единый источник IR |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | Импорт и экспорт поддерживаемых слоёв и анимаций Lottie |
| `@galacean/svg2ir` | SVG → IR / GE / статические слои | Импорт векторов, сцены и слои изображений/текста |
| `@galacean/ge-ir` | GE ↔ IR | Разбор и создание Galacean Effects JSONScene |
| `@galacean/dsl-ir` | DSL ↔ IR | Редактируемое представление, валидация и восстановление |
| `@galacean/html2figma` | HTML / CSS → Figma | Figma Scene, буфер обмена и файлы `.fig` |
| `@galacean/figma2ge` | Figma `.fig` → GE | Декодирование дизайна в GE; в разработке |
| `@galacean/shader2ge` | Фрагментный шейдер GLSL → GE | Полноэкранные материалы, текстуры и таймлайн |

Стрелки показывают доступные направления, а не отсутствие потерь. Результат зависит от диагностики, сопутствующих данных и целевой среды.

## Вход в IR

Для Lottie используйте [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/), SVG — [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/), GE — [convertGEToIR](../../api/ge-ir/current/convertGEToIR/). Диагностика описывает нормализованную, отброшенную или неподдерживаемую семантику.

## Двустороннее редактирование GE, IR и DSL

У каждого этапа `GE ↔ IR ↔ DSL` независимый API:

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

Конвертеры GE и DSL независимы; приложение явно связывает их через IR. При редактировании DSL и `IRToDSLPreservedData`
хранятся парой; специфичные данные GE управляются через `GEToIRPreservedData`. Двусторонность не гарантирует точное восстановление после любых правок.

Для размещения существующей системы частиц в новой композиции `convertDSLToIR` принимает `particleSources` и возвращает `sourceInstances`;
передайте исходный импорт GE и отображение ID через `sources` в `convertIRToGE`.
Требования размещения и пример: [Редактирование DSL](../dsl-editing/).

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

Вывод GE — JSONScene для совместимого Galacean Effects-плеера. Полный процесс см. в [редактировании с сохранением](../fidelity-editing/).

[Пример с подарочной коробкой в KiwiBeat](../kiwi-beat/) показывает, как экспортировать один и тот же DSL в Lottie и GE.

## HTML / CSS в Figma

Для получения дизайна из веб-страницы используйте `@galacean/html2figma`; Animation IR не требуется.
Он извлекает отрисованный макет, текст, изображения и поддерживаемые стили в Figma Scene, буфер обмена или `.fig`.

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

Проверьте `result.validation` перед использованием `result.bytes`. Корневой вход предназначен для Node.js и требует Playwright Chromium;
браузер извлекает через `@galacean/html2figma/browser` и формирует результат через `/browser/file` или `/browser/clipboard`.
HTML-строки, Document и виртуальные проекты/ZIP с ресурсами имеют разные входы; см.
[html2figma API](../../api/?package=html2figma).

Экспорт `.fig` по умолчанию использует снимок макета. Браузер кодирует контуры глифов и требует полноту видимых глифов;
предоставьте байты шрифтов либо Local Font Access. Умолчания, шрифты и буфер обмена: [Дизайн-файлы и веб-страницы](../design-to-ge/).

Это снимок страницы; JavaScript-интерактивность, CSS-таймлайны и логика приложения не превращаются в поведение Figma.
Текст редактируемый, но результат зависит от шрифтов, ресурсов и CSS. Скриптами, сетью и файловыми разрешениями управляет вызывающая сторона;
отключение скриптов или сети не изолирует полностью локальные файлы.

## Файл дизайна Figma в GE

Для импорта `.fig` в анимационную среду используйте отдельный `@galacean/figma2ge`:

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` — предоставленные вызывающей стороной байты `.fig`. Проверьте `result.issues` и передайте `result.scene` совместимому плееру.
Пакет разрабатывается; часть макета, эффектов, текста и компонентов приближается или опускается. Загрузки по Figma URL / API нет.
Используется внутренний Figma IR пакета, а не Animation IR.

`HTML / CSS → Figma → GE` требует явного объединения двух пакетов приложением; это не однокнопочный путь без потерь из сайта в плеер.
См. [figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md).

## GLSL-шейдер в GE

Для процедурных эффектов создавайте GE JSONScene напрямую через `@galacean/shader2ge`, без промежуточного IR.
Принимаются GE-шейдеры `main()` и `mainImage`; создаются полноэкранный Quad, шейдер, материалы и таймлайн.

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

Перед использованием `result.scene` проверьте `result.diagnostics`. Для преобразования плеер не нужен; воспроизведение требует совместимой GE Runtime
и WebGL 1.0. Поддерживаемые текстуры и часть uniform настраиваются; прочие значения вызывают предупреждения или подстановку.

Преобразование рассчитано на однопроходный фрагментный шейдер с фиксированной полноэкранной геометрией; нет GLSL ES 3.0, своих вершинных шейдеров,
буферов обратной связи и организации нескольких проходов. Он не заменяет GPU-компиляцию и проверку при выполнении.
См. [shader2ge API](../../api/?package=shader2ge).

## Компоновка и проверка

Выберите вход и цель, установите нужные пакеты. Сохраняйте диагностику и парные сопутствующие данные, проверяйте шрифты, ресурсы и
целевую среду. Валидная структура не гарантирует совпадения пикселей. См. [Среды и ограничения](../runtime-and-limits/).
