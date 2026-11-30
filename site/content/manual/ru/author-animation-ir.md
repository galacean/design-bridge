# Создание Animation IR

Большинство сцен IR создают конвертеры. Ручное создание помогает понять модель и полезно для тестовых данных и собственных адаптеров источников.
Глава начинается с минимальной сцены, затем добавляет слои, ключевые кадры и ресурсы. Определения полей см. в [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
и [справочнике API](../../api/?package=animation-ir).

## Минимальная сцена

`IRScene` состоит из входной композиции, списка композиций и реестра ресурсов. `format` и `schemaVersion` — фиксированные значения.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.0.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## Время и координаты

- Время измеряется в **кадрах**; у каждой композиции свой `frameRate`. `60` кадров при 30 fps — 2 секунды.
- Слой активен на полуоткрытом интервале `[inFrame, outFrame)`.
- Начало координат слева сверху, X направлен вправо, Y вниз; единицы — пиксели. Поворот в градусах, масштаб — коэффициент, цвета — RGBA в `0..1`.
- `position` — положение опоры в системе родителя, `anchor` — центр поворота и масштаба в локальных координатах слоя.
- Массив `layers` задаёт порядок рисования снизу вверх; `parentId` наследует только преобразования и не меняет порядок.

![Начало координат слева сверху, X направлен вправо, Y — вниз. Интервал активности слоя включает начало и исключает конец; при 30fps 60 кадров равны 2 секундам. position — положение anchor в системе координат родителя.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/Jt5dSowJwO0AAAAAQHAAAAgADuimAQFr/original)

## Добавление слоёв

Тип слоя определяет обязательное содержимое:

| Тип | Обязательное содержимое |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content` (включая `fontAssetId`) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime` (в кадрах композиции), `content.emission`, `localBounds` |
| `null` | Нет; обычно родитель для преобразований |

Ниже добавлены одноцветный фон и движущийся вниз текст; для текста зарегистрирован системный шрифт:

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## Анимируемые свойства

Анимируемые свойства (`position`, `scale`, `rotation`, `opacity`) различаются по `type`:

- `{ type: 'static', value }`: фиксированное значение.
- `{ type: 'keyframed', keyframes }`: последовательность ключевых кадров. `frame` находится в **кадровом пространстве композиции**, а не относительно начала слоя.
  Интерполяцию определяют `outTangent` начального и `inTangent` конечного кадра; `hold` удерживает значение до следующего кадра.

`anchor` статичен; текст, геометрия, заливки и обводки тоже статичны. Анимируйте их преобразованием содержащего слоя.

## Ресурсы

Изображения и шрифты регистрируются в `scene.assets`, слои ссылаются на них через `assetId` / `fontAssetId`. Источники:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// Встроенные источники хранят mimeType и данные Base64 без префикса data:.
```

Адаптер должен разрешать относительные адреса по адресу источника до записи. Системные шрифты зависят от среды; валидация выдаёт предупреждение о переносимости.

## Валидация и обработка ошибок

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // При ошибке бросает IRValidationError, при успехе сужает тип input до IRScene
```

Частые проблемы: повторяющиеся ID, битые ссылки на ресурсы/прекомпозиции, циклы родителей, отсутствие `localBounds` и неверные временные интервалы.
`validateIRScene` возвращает все проблемы сразу и удобен для редакторов; `assertIRScene` подходит для немедленного отказа на границе сервиса.
Успешная валидация подтверждает структуру, но не загрузку ресурсов и не совпадение пикселей.

## Вывод

Валидный IR можно сразу передать конвертерам:

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

Далее: [Импорт Lottie и SVG](../import-animation/), создание IR конвертерами.
