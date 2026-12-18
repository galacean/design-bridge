# Руководство по редактированию DSL

DSL — JSON для редактирования человеком и моделью. Время в **секундах**, цвета — строки, анимация — сегменты кривых; читать и писать проще, чем Animation IR.
`@galacean/dsl-ir` предоставляет валидацию и двустороннее преобразование IR. Поля описаны в [Composition](../../api/dsl-ir/current/Composition/) и других типах;
авторитетное определение — [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts).

## Структура документа

Документ DSL состоит из `meta` и `layers`:

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // Секунды
    fps: 30,
    width: 750,
    height: 400,
    loop: true,
    background_color: '#101020',
  },
  layers: [{
    id: 'title',
    name: 'title',
    type: 'text',
    width: 400,
    height: 60,
    description: { self: 'Title text', composite: 'Title text' },
    position: {
      a: true,
      animation: [{
        t: [0, 1], // Время начала и конца сегмента (секунды)
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // Кубическая кривая Безье
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- Типы слоёв: `null` (трансформация), `layer` (изображение, нужен `asset`), `text` (нужен `text`), `particle` (нужен `particle`).
- `{ a: false, value }` задаёт статическое значение, `{ a: true, animation: [...] }` — сегментную анимацию. Конец и начало соседних сегментов могут различаться,
  выражая мгновенный сброс.
- **Начальное значение** `position.z` определяет перекрытие соседних слоёв: больше — выше; порядок массива не определяет перекрытие.
- `time_range`, `rotation`, `scale`, `anchor`, `opacity` можно опустить. При восстановлении берутся исходные значения, при новом преобразовании — умолчания.
- Локальное начало текста — пересечение точки горизонтального выравнивания и базовой линии первой строки; размеры не добавляют сдвиг. Используется смещение границ IR-текста, преобразование родителя неизменно,
  опора текста применяется только один раз.

## Сначала валидация, затем преобразование

`validateDSL` принимает любой вход, никогда не бросает исключений и возвращает `result` (`'pass'` или `'fail'`), `errors` и `warnings`:

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

Проблема содержит стабильный `code`, JSON `path` и необязательный `layerId`. Сначала проверяйте так ручные правки и вывод модели;
верните `errors` модели без изменений для самокоррекции.

## Создание с нуля

Новому DSL сопутствующие данные не нужны:

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

Полученный `scene` соответствует Animation IR; далее используйте `convertIRToGE`.

Чтобы получить черновик DSL по тексту или изображению, см. [пример KiwiBeat](../kiwi-beat/).

## Редактирование существующей сцены

Экспортируйте IR в DSL и сохраните `preservedData` вместе с DSL:

```ts
import { convertIRToDSL } from '@galacean/dsl-ir';

const { dsl, preservedData } = convertIRToDSL(scene);
const edited = structuredClone(dsl);

edited.layers[0].opacity = { a: false, value: 0.5 };

const result = convertDSLToIR(edited, {
  preservedData,
  onChange: change => console.info(change.kind, change.op, change.field),
  onWarning: warning => console.warn(warning.code, warning.message),
});
```

- `onChange` сообщает применённые правки, `onWarning` — безопасно пропущенные (новые слои, смена типа). Предупреждения не прерывают преобразование.
- `preservedData` можно сохранять через `JSON.stringify`, но не менять и не использовать внутреннюю структуру как контракт.
- Восстановление поддерживает правки полей существующих слоёв, удаление и перестановку внутри одного родителя.
- Прекомпозиции разворачиваются в DSL; общие экземпляры редактируют один исходный слой. При конфликте одного поля сохраняется исходное значение и выдаётся warning.
- Невалидный DSL, чужие сопутствующие данные или правка позиции без сохранения глубины вызывают исключение. При ошибке сохраняйте последнюю рабочую сцену, заменяйте лишь при успехе.

## Совмещение с GE

При редактировании GE сопутствующие данные GE и DSL **независимы**. Получив новый IR из DSL, согласуйте данные GE до экспорта:

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);
const edited = structuredClone(editable.dsl);

edited.meta.duration = 4;

const updated = convertDSLToIR(edited, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, updated.scene, imported.preservedData);
const output = convertIRToGE(updated.scene, { preservedData: gePreserved });
```

Без `updateGEToIRPreservedData` сопутствующие данные GE не соответствуют отредактированному IR.

## Слои частиц

Частицы — обычные слои `type: 'particle'`; редактируются `options` (`maxCount`, `startLifetime`) и `emission`
(`rateOverTime`, `bursts`).

- Числа — подмножество GE `NumberExpression`: константа или случайный диапазон. Кривые IR проецируются с диагностикой; неизменённые поля сохраняют сопутствующие данные.
- `startLifetime`, времена и интервалы залповых выбросов заданы в секундах, `rateOverTime` — частиц в секунду. Адаптер учитывает частоту кадров IR-композиции частицы, включая прекомпозиции.
- Отсутствие `burst.cycles` или значение `0` означает повторение; для одного выброса явно задайте `cycles: 1`. При повторе `interval` (секунды) должен быть больше 0.
- `shape` — геометрия эмиттера только для чтения от адаптера источника; она помогает модели, не записывайте её вручную.
- Рендерер, текстуры и поля GE хранятся в сопутствующих данных GE; экспорт частиц требует доверенных сопутствующих данных исходной сцены либо каждого размещаемого источника ниже.

## Компоновка источников частиц

Через `particleSources` можно разместить существующие системы частиц и обычные слои в одном целевом DSL.
В примере `fullDSL` — валидный целевой документ с корневыми листьями частиц ID `target-particle`;
`particleGE` — доверенный источник GE 3.6; композиция частиц должна быть самодостаточной:

```ts
import { convertDSLToIR, convertIRToDSL } from '@galacean/dsl-ir';
import { convertGEToIR, convertIRToGE } from '@galacean/ge-ir';

const particle = convertGEToIR(particleGE, { frameRate: 30 });
const source = convertIRToDSL(particle.scene);
const sourceLayer = source.dsl.layers.find(layer => layer.type === 'particle' && layer.parent == null);

if (sourceLayer === undefined) {
  throw new Error('The source needs a root particle layer');
}
const converted = convertDSLToIR(fullDSL, {
  particleSources: [{
    preservedData: source.preservedData,
    layers: { 'target-particle': sourceLayer.id },
  }],
});
const exported = convertIRToGE(converted.scene, {
  sources: converted.sourceInstances?.map(({ idMap }) => ({ ...particle, idMap })),
});
```

- `layers` сопоставляет ID целевого и исходного DSL. Запись помещает систему либо целую группу источника в отдельный прекомпозицию IR;
  связанные системы держите вместе, повторные размещения оформляйте разными записями.
- Цель — корневой лист частиц, статическая позиция, поворот только по Z, равномерный XY-масштаб и `scale.z = 1`.
  Системы одной записи должны иметь одинаковые целевые размеры и преобразование размещения.
- Размеры и позиция цели пропорционально вписывают область источника без обрезки; `position.z` задаёт перекрытие с обычными слоями.
  Необязательный `authoringBounds` выбирает область; по умолчанию — весь исходный холст.
- Поворот и масштаб применяются к оболочке, а не исходному эмиттеру; клонируя слой для нового макета, сначала сбросьте эти поля.
  Имя, прозрачность, время и редактируемые параметры частиц обновляют исходный IR.
- Без `time_range` частицы и предки продлеваются до длительности хоста, явное время сохраняется; `meta.duration` задаёт окно воспроизведения хоста.
- Для нескольких источников сопоставьте возвращённые `sourceIndex` / `idMap` с исходным импортом GE по тому же индексу.
  Экспорт GE восстанавливает и согласует данные источника через `sources`; пакет DSL не читает сопутствующие данные GE.

Размещение источника GE адаптирует движение в мировом пространстве и по умолчанию компенсирует размер спрайта. Проверьте `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING`, `GE_PARTICLE_DEPTH_CLIPPED` и другую диагностику.
Для каждого источника `sizeCompensation` может быть `false` или постоянным положительным множителем; `particleTextureFills` по исходному ID компонента ParticleSystem
задаёт предварительно вычисленные средние значения прозрачности. См.
[Руководство по частицам GE](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配).

## Частые ошибки

| Симптом | Причина | Решение |
| --- | --- | --- |
| Порядок не изменился | DSL сортирует по `position.z`, не по массиву | Меняйте начальный `position.z` |
| Новый слой не появился | Восстановление не добавляет слои | Читайте `onWarning`, добавляйте в IR |
| Данные не соответствуют | `preservedData` от другой сцены | Храните парой с DSL |
| Ошибка размера шрифта | `size` и `line_height` должны быть больше 0 | Исправьте значения |

Далее: [Редактирование с сохранением](../fidelity-editing/) или [рекомендации](../best-practices/).
