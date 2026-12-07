# Імпорт Lottie та SVG

Розділ показує два основні входи за схемою «вхід → IR → валідація → виведення». Ви навчитеся перетворювати Lottie або SVG на
сцену Galacean Effects (GE) і читати діагностику.

## Lottie → IR → GE

`@galacean/lottie-ir` приймає JSON-об'єкт Lottie або серіалізований рядок. Перетворення синхронне; за помилки кидається `LottieConverterError`.

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie-ir';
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

- `resourceBaseUrl` має бути абсолютним і розв'язує відносні шляхи зображень/шрифтів; зовнішні ресурси не завантажуються.
- Записи `diagnostics` містять `action` (`normalized`, `approximated`, `dropped`, `unsupported`) і JSON-шлях,
  що дозволяє знайти наближені або відкинуті можливості.
- `convertIRToGE` повертає `scene` (GE JSONScene), `diagnostics` та `itemLayerIds` (відповідність елементів GE і шарів IR).

### ZIP із ресурсами

Ресурси часто постачаються ZIP-архівом. Спершу витягніть JSON і ресурси, потім конвертуйте; ресурси архіву стають Data URL.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

Статичний залитий точковий текст із вбудованими `chars` перетворюється на Shape зі збереженням контурів, але втрачає редагованість тексту.
Відсутні або непідтримувані гліфи повертаються до шрифтового тексту з `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`.
Авторські маски підтримують підмножину впорядкованих замкнутих статичних непрозорих шляхів add/subtract/intersect; непідтримуваний запис відкидає всю групу,
повідомляючи `LOTTIE_UNSUPPORTED_MASK`. IR зберігає маски яскравості, що не експортуються в GE; читайте діагностику імпорту й GE-експорту разом.

## SVG → GE

У `@galacean/svg2ir` [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) перетворює SVG-рядок на сцену GE.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` — GE JSONScene; `warnings` перелічує відкинуті або спрощені можливості SVG. Тривалість статичного SVG задає `durationSeconds`;
SVG зі SMIL використовує активний інтервал. Контекст `splitSVG` зберігає специфічні дані SVG і повторно використовує розібраний IR без повторного розбору.

### Лише IR

Для подальшого редагування IR викличте [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/), результат:
`{ ir, warnings }`. Далі використовуйте `convertIRToGE` або `convertIRToDSL`.

### Експорт статичних шарів

Для дизайну й поділу тексту/зображень використовуйте `convertSVGToLayers`, що повертає Promise:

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

`size` — розміри полотна, `data` — шари зображень і тексту. `loadImage` повертає байти й MIME, не Base64, і підходить для авторизованих зображень; інакше використовується `fetch`. Data URL читати не потрібно.
Сигнатура обробника: [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/).

- Створюйте шари в порядку `data`. Рідний SVG-текст редагується, текст у зображеннях не розпізнається; межі — у пікселях полотна.
- Браузер запікає самодостатню статичну графіку в прозорий PNG, включно з підтримуваними градієнтами, фільтрами, візерунками, обрізанням і масками.
  Групові ефекти можуть об'єднати дочірню графіку; рідні текст і зображення лишаються окремо.
- Запікання потребує SVG, Canvas і зображень; Node повідомляє про графіку, яку не може запекти. Змішані групи з текстом/зображеннями й зовнішні мальовані ресурси не завжди запікаються.
- `rasterScale` типово `2`: змінюється лише роздільність растра, не відображуваний розмір. Межа робочого растра — 16 мільйонів пікселів.
  Запечена векторна геометрія не редагується; режими змішування крім normal спрощуються з попередженням.
- Статичний експорт видаляє SMIL без вибірки кадрів; `strict: true` відхиляє непідтримувані функції й спрощення стилів; успішне запікання дає лише повідомлення.

Це можливості статичних шарів, а не нова підтримка фільтрів або візерунків у SVG → IR → GE.

## Читання діагностики

| Поле | Зміст | Порада |
| --- | --- | --- |
| `info` + `normalized` | Семантику нормалізовано | Зазвичай нічого не потрібно |
| `warning` + `approximated` | Наближений ефект | Оцініть у цільовому плеєрі |
| `warning` + `dropped` | Можливість відкинуто | Оцініть вплив, за потреби змініть ресурс |
| `warning` + `unsupported` | Можливість не підтримується | Змініть дизайн або оберіть інший шлях |

Діагностика — пряме свідчення відмінностей форматів. Записуйте її в журнал і перевіряйте характерні кадри до збереження чи публікації.
Решта шість пакетів: [Шляхи перетворення](../conversion/) або [Рекомендації](../best-practices/).
