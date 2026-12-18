# Шляхи перетворення

Design Bridge містить вісім незалежних пакетів для анімаційних моделей, дизайну й шейдерів. Обирайте шлях за входом і метою;
не кожен ресурс має проходити через Animation IR.

## Огляд можливостей

| Пакет | Напрямок | Призначення |
| --- | --- | --- |
| `@galacean/animation-ir` | Незалежна 2D-модель | Типи, ключові кадри й валідація; єдине джерело IR |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | Імпорт та експорт підтримуваних шарів і анімацій Lottie |
| `@galacean/svg2ir` | SVG → IR / GE / статичні шари | Імпорт векторів, сцени й шари зображень/тексту |
| `@galacean/ge-ir` | GE ↔ IR | Розбір і створення Galacean Effects JSONScene |
| `@galacean/dsl-ir` | DSL ↔ IR | Редаговане подання, валідація й відновлення |
| `@galacean/html2figma` | HTML / CSS → Figma | Figma Scene, буфер обміну й файли `.fig` |
| `@galacean/figma2ge` | Figma `.fig` → GE | Декодування дизайну в GE; у розробці |
| `@galacean/shader2ge` | Фрагментний шейдер GLSL → GE | Повноекранні матеріали, текстури й часова шкала |

Стрілки показують доступні напрямки, а не відсутність втрат. Результат залежить від діагностики, супровідних даних і цільового середовища.

## Вхід в IR

Для Lottie використовуйте [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/), SVG — [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/), GE — [convertGEToIR](../../api/ge-ir/current/convertGEToIR/). Діагностика описує нормалізовану, відкинуту або непідтримувану семантику.

## Двостороннє редагування GE, IR і DSL

Кожен етап `GE ↔ IR ↔ DSL` має незалежний API:

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

Конвертери GE і DSL незалежні; застосунок явно поєднує їх через IR. Під час редагування DSL та `IRToDSLPreservedData`
зберігаються парою; специфічними даними GE керує `GEToIRPreservedData`. Двосторонність не гарантує точне відновлення після довільних правок.

Для розміщення наявної системи частинок у новій композиції `convertDSLToIR` приймає `particleSources` і повертає `sourceInstances`;
передайте початковий імпорт GE та відображення ID через `sources` до `convertIRToGE`.
Вимоги розміщення й приклад: [Редагування DSL](../dsl-editing/).

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

Виведення GE — JSONScene для сумісного Galacean Effects-плеєра. Повний процес див. у [редагуванні зі збереженням](../fidelity-editing/).

[Приклад із подарунковою коробкою в KiwiBeat](../kiwi-beat/) показує, як експортувати той самий DSL у Lottie та GE.

## HTML / CSS у Figma

Для отримання дизайну з вебсторінки використовуйте `@galacean/html2figma`; Animation IR не потрібен.
Він витягує намальований макет, текст, зображення й підтримувані стилі у Figma Scene, буфер обміну або `.fig`.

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

Перевірте `result.validation` перед використанням `result.bytes`. Кореневий вхід призначений для Node.js і потребує Playwright Chromium;
браузер витягує через `@galacean/html2figma/browser` і формує результат через `/browser/file` або `/browser/clipboard`.
HTML-рядки, Document та віртуальні проєкти/ZIP з ресурсами мають різні входи; див.
[html2figma API](../../api/?package=html2figma).

Експорт `.fig` типово використовує знімок макета. Браузер кодує контури гліфів і вимагає повноту видимих гліфів;
надайте байти шрифтів або Local Font Access. Типові значення, шрифти й буфер обміну: [Файли дизайну й вебсторінки](../design-to-ge/).

Це знімок сторінки; JavaScript-інтерактивність, CSS-шкали й логіка застосунку не перетворюються на поведінку Figma.
Текст редагований, але результат залежить від шрифтів, ресурсів і CSS. Скриптами, мережею та файловими дозволами керує сторона виклику;
вимкнення скриптів або мережі не ізолює повністю локальні файли.

## Файл дизайну Figma у GE

Для імпорту `.fig` в анімаційне середовище використовуйте окремий `@galacean/figma2ge`:

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` — надані стороною виклику байти `.fig`. Перевірте `result.issues` і передайте `result.scene` сумісному плеєру.
Пакет розробляється; частина макета, ефектів, тексту й компонентів наближається або пропускається. Завантаження за Figma URL / API немає.
Використовується внутрішній Figma IR пакета, а не Animation IR.

`HTML / CSS → Figma → GE` потребує явного поєднання двох пакетів застосунком; це не шлях без втрат від сайту до плеєра однією кнопкою.
Див. [figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md).

## GLSL-шейдер у GE

Для процедурних ефектів створюйте GE JSONScene безпосередньо через `@galacean/shader2ge`, без проміжного IR.
Приймаються GE-шейдери `main()` та `mainImage`; створюються повноекранний Quad, шейдер, матеріали й часова шкала.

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

Перед використанням `result.scene` перевірте `result.diagnostics`. Для перетворення плеєр не потрібен; відтворення потребує сумісної GE Runtime
та WebGL 1.0. Підтримувані текстури й частина uniform налаштовуються; інші значення викликають попередження або підстановку.

Перетворення розраховане на однопрохідний фрагментний шейдер із фіксованою повноекранною геометрією; немає GLSL ES 3.0, власних вершинних шейдерів,
буферів зворотного зв'язку й організації кількох проходів. Він не замінює GPU-компіляцію та перевірку під час виконання.
Див. [shader2ge API](../../api/?package=shader2ge).

## Поєднання й перевірка

Оберіть вхід і мету, встановіть потрібні пакети. Зберігайте діагностику й парні супровідні дані, перевіряйте шрифти, ресурси та
цільове середовище. Валідна структура не гарантує збігу пікселів. Див. [Середовища й обмеження](../runtime-and-limits/).
