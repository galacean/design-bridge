# Импорт Lottie и SVG

Глава показывает два основных входа по схеме «вход → IR → валидация → вывод». Вы научитесь превращать Lottie или SVG в
сцену Galacean Effects (GE) и читать диагностику.

## Lottie → IR → GE

`@galacean/lottie2ir` принимает JSON-объект Lottie или сериализованную строку. Преобразование синхронное; при ошибке бросается `LottieConverterError`.

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie2ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- `resourceBaseUrl` должен быть абсолютным и разрешает относительные пути изображений/шрифтов; внешние ресурсы не скачиваются.
- Записи `diagnostics` содержат `action` (`normalized`, `approximated`, `dropped`, `unsupported`) и JSON-путь,
  позволяющий найти приближённые или отброшенные возможности.
- `convertIRToGE` возвращает `scene` (GE JSONScene), `diagnostics` и `itemLayerIds` (соответствие элементов GE и слоёв IR).

### ZIP с ресурсами

Ресурсы часто поставляются ZIP-архивом. Сначала извлеките JSON и ресурсы, затем конвертируйте; ресурсы архива становятся Data URL.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie2ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

Статический залитый точечный текст со встроенными `chars` преобразуется в Shape с сохранением контуров, но теряет текстовую редактируемость.
Недостающие или неподдерживаемые глифы возвращаются к шрифтовому тексту с `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`.
Авторские маски поддерживают подмножество упорядоченных замкнутых статичных непрозрачных путей add/subtract/intersect; неподдерживаемая запись отбрасывает всю группу,
сообщая `LOTTIE_UNSUPPORTED_MASK`. IR сохраняет яркостные маски, не экспортируемые в GE; читайте диагностику импорта и GE-экспорта вместе.

## SVG → GE

В `@galacean/svg2ir` [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) преобразует SVG-строку в сцену GE.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` — GE JSONScene; `warnings` перечисляет отброшенные или упрощённые возможности SVG. Длительность статического SVG задаёт `durationSeconds`;
SVG со SMIL использует активный интервал. Контекст `splitSVG` сохраняет специфичные данные SVG и переиспользует разобранный IR без повторного разбора.

### Только IR

Для дальнейшего редактирования IR вызовите [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/), результат:
`{ ir, warnings }`. Далее используйте `convertIRToGE` или `convertIRToDSL`.

### Экспорт статических слоёв

Для дизайна и разделения текста/изображений используйте `convertSVGToLayers`, возвращающий Promise:

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` — размеры холста, `data` — слои изображений и текста. `loadImage` возвращает байты и MIME, не Base64, и подходит для авторизуемых изображений; иначе используется `fetch`. Data URL читать не нужно.
Сигнатура обработчика: [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/).

- Создавайте слои в порядке `data`. Родной SVG-текст редактируется, текст в изображениях не распознаётся; границы — в пикселях холста.
- Браузер запекает самодостаточную статичную графику в прозрачный PNG, включая поддерживаемые градиенты, фильтры, узоры, обрезку и маски.
  Групповые эффекты могут объединить дочернюю графику; родные текст и изображения остаются отдельно.
- Запекание требует SVG, Canvas и изображений; Node сообщает о незапекаемой графике. Смешанные группы с текстом/изображениями и внешние рисуемые ресурсы не всегда запекаются.
- `rasterScale` по умолчанию `2`: меняется лишь разрешение растра, не отображаемый размер. Предел рабочего растра — 16 миллионов пикселей.
  Запечённая векторная геометрия не редактируется; режимы смешивания кроме normal упрощаются с предупреждением.
- Статический экспорт удаляет SMIL без выборки кадров; `strict: true` отклоняет неподдерживаемые функции и упрощение стилей; успешное запекание даёт только уведомление.

Это возможности статических слоёв, а не новая поддержка фильтров или узоров в SVG → IR → GE.

## Чтение диагностики

| Поле | Смысл | Совет |
| --- | --- | --- |
| `info` + `normalized` | Семантика нормализована | Обычно ничего не нужно |
| `warning` + `approximated` | Приближённый эффект | Оцените в целевом плеере |
| `warning` + `dropped` | Возможность отброшена | Оцените влияние, при необходимости измените ресурс |
| `warning` + `unsupported` | Возможность не поддерживается | Измените дизайн или выберите другой путь |

Диагностика — прямое свидетельство различий форматов. Записывайте её в журнал и проверяйте характерные кадры до сохранения или публикации.
Остальные шесть пакетов: [Пути преобразования](../conversion/) или [Рекомендации](../best-practices/).
