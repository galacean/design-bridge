# Посібник із редагування DSL

DSL — JSON для редагування людиною й моделлю. Час у **секундах**, кольори — рядки, анімація — сегменти кривих; читати й писати простіше, ніж Animation IR.
`@galacean/dsl-ir` надає валідацію та двостороннє перетворення IR. Поля описано в [Composition](../../api/dsl-ir/current/Composition/) та інших типах;
авторитетне визначення — [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts).

## Структура документа

Документ DSL складається з `meta` та `layers`:

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // Секунди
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
        t: [0, 1], // Час початку й кінця сегмента (секунди)
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // Кубічна крива Безьє
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- Типи шарів: `null` (перетворення), `layer` (зображення, потрібен `asset`), `text` (потрібен `text`), `particle` (потрібен `particle`).
- `{ a: false, value }` задає статичне значення, `{ a: true, animation: [...] }` — сегментну анімацію. Кінець і початок сусідніх сегментів можуть різнитися,
  виражаючи миттєве скидання.
- **Початкове значення** `position.z` визначає перекриття сусідніх шарів: більше — вище; порядок масиву не визначає перекриття.
- `time_range`, `rotation`, `scale`, `anchor`, `opacity` можна пропустити. За відновлення беруться початкові значення, за нового перетворення — типові.
- Локальний початок тексту — перетин точки горизонтального вирівнювання й базової лінії першого рядка; розміри не додають зсуву. Використовується зсув меж IR-тексту, перетворення батька незмінне,
  опора тексту застосовується лише один раз.

## Спершу валідація, потім перетворення

`validateDSL` приймає будь-який вхід, ніколи не кидає винятків і повертає `result` (`'pass'` або `'fail'`), `errors` та `warnings`:

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

Проблема містить стабільний `code`, JSON `path` і необов'язковий `layerId`. Спершу перевіряйте так ручні правки й виведення моделі;
поверніть `errors` моделі без змін для самокорекції.

## Створення з нуля

Новому DSL супровідні дані не потрібні:

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

Отриманий `scene` відповідає Animation IR; далі використовуйте `convertIRToGE`.

Щоб створити чернетку DSL за текстом або зображенням, перегляньте [приклад KiwiBeat](../kiwi-beat/).

## Редагування наявної сцени

Експортуйте IR у DSL і збережіть `preservedData` разом із DSL:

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

- `onChange` повідомляє застосовані правки, `onWarning` — безпечно пропущені (нові шари, зміна типу). Попередження не переривають перетворення.
- `preservedData` можна зберігати через `JSON.stringify`, але не змінювати й не використовувати внутрішню структуру як контракт.
- Відновлення підтримує правки полів наявних шарів, видалення й перестановку в межах одного батька.
- Прекомпозиції розгортаються в DSL; спільні екземпляри редагують один початковий шар. За конфлікту одного поля зберігається початкове значення й видається warning.
- Невалідний DSL, чужі супровідні дані або правка позиції без збереження глибини викликають виняток. За помилки зберігайте останню робочу сцену, замінюйте лише за успіху.

## Поєднання з GE

Під час редагування GE супровідні дані GE й DSL **незалежні**. Отримавши новий IR із DSL, узгодьте дані GE до експорту:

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

Без `updateGEToIRPreservedData` супровідні дані GE не відповідають відредагованому IR.

## Шари частинок

Частинки — звичайні шари `type: 'particle'`; редагуються `options` (`maxCount`, `startLifetime`) та `emission`
(`rateOverTime`, `bursts`).

- Числа — підмножина GE `NumberExpression`: константа або випадковий діапазон. Криві IR проєктуються з діагностикою; незмінені поля зберігають супровідні дані.
- `startLifetime`, час та інтервали залпових викидів задані в секундах, `rateOverTime` — частинок за секунду. Адаптер враховує частоту кадрів IR-композиції частинки, включно з прекомпозиціями.
- Відсутність `burst.cycles` або значення `0` означає повторення; для одного викиду явно задайте `cycles: 1`. За повтору `interval` (секунди) має бути більше 0.
- `shape` — геометрія емітера лише для читання від адаптера джерела; вона допомагає моделі, не записуйте її вручну.
- Рендерер, текстури й поля GE зберігаються в супровідних даних GE; експорт частинок потребує довірених супровідних даних початкової сцени або кожного розміщуваного джерела нижче.

## Поєднання джерел частинок

Через `particleSources` можна розмістити наявні системи частинок і звичайні шари в одному цільовому DSL.
У прикладі `fullDSL` — валідний цільовий документ із кореневими листками частинок ID `target-particle`;
`particleGE` — довірене джерело GE 3.6; композиція частинок має бути самодостатньою:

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

- `layers` зіставляє ID цільового й початкового DSL. Запис поміщає систему або цілу групу джерела в окремий прекомпозицію IR;
  пов'язані системи тримайте разом, повторні розміщення оформлюйте різними записами.
- Мета — кореневий листок частинок, статична позиція, поворот лише за Z, рівномірний XY-масштаб і `scale.z = 1`.
  Системи одного запису мають мати однакові цільові розміри й перетворення розміщення.
- Розміри й позиція мети пропорційно вписують область джерела без обрізання; `position.z` задає перекриття зі звичайними шарами.
  Необов'язковий `authoringBounds` обирає область; типово — все початкове полотно.
- Поворот і масштаб застосовуються до обгортки, а не початкового емітера; клонуючи шар для нового макета, спершу скиньте ці поля.
  Назва, прозорість, час і редаговані параметри частинок оновлюють початковий IR.
- Без `time_range` частинки й предки подовжуються до тривалості хоста, явний час зберігається; `meta.duration` задає вікно відтворення хоста.
- Для кількох джерел зіставте повернуті `sourceIndex` / `idMap` з початковим імпортом GE за тим самим індексом.
  Експорт GE відновлює й узгоджує дані джерела через `sources`; пакет DSL не читає супровідні дані GE.

Розміщення джерела GE адаптує рух у світовому просторі й типово компенсує розмір спрайта. Перевірте `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING`, `GE_PARTICLE_DEPTH_CLIPPED` та іншу діагностику.
Для кожного джерела `sizeCompensation` може бути `false` або сталим додатним множником; `particleTextureFills` за початковим ID компонента ParticleSystem
задає попередньо обчислені середні значення прозорості. Див.
[Посібник із частинок GE](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配).

## Типові помилки

| Симптом | Причина | Рішення |
| --- | --- | --- |
| Порядок не змінився | DSL сортує за `position.z`, не за масивом | Змінюйте початковий `position.z` |
| Новий шар не з'явився | Відновлення не додає шари | Читайте `onWarning`, додавайте в IR |
| Дані не відповідають | `preservedData` від іншої сцени | Зберігайте парою з DSL |
| Помилка розміру шрифту | `size` та `line_height` мають бути більше 0 | Виправте значення |

Далі: [Редагування зі збереженням](../fidelity-editing/) або [рекомендації](../best-practices/).
