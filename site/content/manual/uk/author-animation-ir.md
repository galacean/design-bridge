# Створення Animation IR

Більшість сцен IR створюють конвертери. Створення вручну допомагає зрозуміти модель і корисне для тестових даних та власних адаптерів джерел.
Розділ починається з мінімальної сцени, далі додає шари, ключові кадри й ресурси. Визначення полів див. в [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
і [довіднику API](../../api/?package=animation-ir).

## Мінімальна сцена

`IRScene` складається з вхідної композиції, списку композицій і реєстру ресурсів. `format` та `schemaVersion` — фіксовані значення.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.1.0',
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

## Час і координати

- Час вимірюється в **кадрах**; кожна композиція має власний `frameRate`. `60` кадрів при 30 fps — 2 секунди.
- Шар активний на напіввідкритому інтервалі `[inFrame, outFrame)`.
- Початок координат ліворуч угорі, X спрямований праворуч, Y вниз; одиниці — пікселі. Поворот у градусах, масштаб — коефіцієнт, кольори — RGBA в `0..1`.
- `position` — положення опори в системі батька, `anchor` — центр повороту й масштабу в локальних координатах шару.
- Масив `layers` задає порядок малювання знизу вгору; `parentId` успадковує лише перетворення й не змінює порядок.

![Початок координат ліворуч угорі, X спрямований праворуч, Y — вниз. Інтервал активності шару включає початок і виключає кінець; за 30fps 60 кадрів дорівнюють 2 секундам. position — положення anchor у системі координат батька.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/YzX8SbLMqk4AAAAAQHAAAAgADuimAQFr/original)

## Додавання шарів

Тип шару визначає обов'язковий вміст:

| Тип | Обов'язковий вміст |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content` (включно з `fontAssetId`) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime` (у кадрах композиції), `content.emission`, `localBounds` |
| `null` | Немає; зазвичай батько для перетворень |

Нижче додано одноколірне тло й текст, що рухається вниз; для тексту зареєстровано системний шрифт:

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

## Анімовані властивості

Анімовані властивості (`position`, `scale`, `rotation`, `opacity`) розрізняються за `type`:

- `{ type: 'static', value }`: фіксоване значення.
- `{ type: 'keyframed', keyframes }`: послідовність ключових кадрів. `frame` належить **кадровому простору композиції**, а не є зсувом від початку шару.
  Інтерполяцію визначають `outTangent` початкового та `inTangent` кінцевого кадру; `hold` утримує значення до наступного кадру.

`anchor` статичний; текст, геометрія, заливки й обведення теж статичні. Анімуйте їх перетворенням шару-власника.

## Ресурси

Зображення й шрифти реєструються в `scene.assets`, шари посилаються на них через `assetId` / `fontAssetId`. Джерела:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// Вбудовані джерела зберігають mimeType і дані Base64 без префікса data:.
```

Адаптер має розв'язувати відносні адреси за адресою джерела до запису. Системні шрифти залежать від середовища; валідація попереджає про переносність.

## Валідація й обробка помилок

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // За помилки кидає IRValidationError, за успіху звужує тип input до IRScene
```

Типові проблеми: повторні ID, зламані посилання на ресурси/прекомпозиції, цикли батьків, відсутність `localBounds` і неправильні часові інтервали.
`validateIRScene` повертає всі проблеми разом і зручний для редакторів; `assertIRScene` підходить для швидкої відмови на межі сервісу.
Успішна валідація підтверджує структуру, але не завантаження ресурсів і не збіг пікселів.

## Виведення

Валідний IR можна одразу передати конвертерам:

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

Далі: [Імпорт Lottie та SVG](../import-animation/), створення IR конвертерами.
