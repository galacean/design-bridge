# Рекомендації

Рекомендації за сценаріями. Приклади статичні й не виконуються на сторінці; живі результати див. у [локальному стенді](../playground/).

## Сценарій 1: публікація Lottie у GE

1. Одразу після перетворення виконайте `validateIRScene`, потім створіть GE.
2. Обійдіть `diagnostics`; запишіть `dropped` та `unsupported` у журнал збірки, а `approximated` передайте дизайнерам для вибіркової перевірки.
3. Розв'язуйте відносні ресурси через абсолютний `resourceBaseUrl`; `extractLottieFromZip` перетворює підтримувані ресурси архіву на Data URL;
   зовнішні ресурси, відсутні в ZIP, мають лишатися доступними під час виконання.
4. Перевірте характерні кадри на стенді порівняння, потім виконайте пакетну регресію.

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie2ir';

const { scene, diagnostics } = convertLottieToIR(lottieJSON, { resourceBaseUrl });
const report = validateIRScene(scene);

if (!report.valid) {
  throw new Error('Invalid IR scene');
}
const blocking = diagnostics.filter(item => item.action === 'unsupported');

if (blocking.length > 0) {
  console.warn('Unsupported Lottie features', blocking);
}
```

## Сценарій 2: контрольоване редагування GE (включно з ШІ)

Ланцюжок: `GE → IR → DSL → редагування → IR → GE`. Зберігайте обидві пари супровідних даних і мінімізуйте зміни DSL.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // Ручна правка або правка моделлю

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData` (супровідні дані GE) та `editable.preservedData` (супровідні дані DSL) зберігайте разом зі сценою, що їх створила;
  не використовуйте їх для інших сцен.
- Після отримання нового IR із DSL узгодьте супровідні дані GE через `updateGEToIRPreservedData` до експорту GE.
- Спершу виконайте `validateDSL` для виведення моделі; конвертуйте лише після успіху. Помилки поверніть моделі для виправлення, не підмінюйте результат мовчки.
- Змінюйте лише потрібні поля; відновлення незмінених шарів із супровідних даних найкраще зберігає початкову семантику GE.
- У `convertDSLToIR` зворотні виклики `onChange` / `onWarning` дозволяють перевірити реально застосовані правки.
- Пакети GE і DSL незалежні; їх поєднує застосунок. Зберігайте супровідні дані в окремих полях і передавайте лише відповідному адаптеру.

## Сценарій 3: векторна SVG-анімація та шари

- Відтворення: `convertSVGToGE` створює GE; перевірте `warnings` і передайте плеєру.
- Редагування: `convertSVGToIR`, далі ланцюжок редагування DSL.
- Передавання шарів: `convertSVGToLayers`; читайте зображення через `loadImage` для спільної авторизації й кешу.
- Статичний експорт у браузері запікає підтримувану графіку в PNG; зберігайте порядок масиву, читайте попередження й задавайте роздільність через `rasterScale`.
  У Node цього браузерного шляху растеризації немає.
- Тривалість динамічного SVG береться з активного інтервалу SMIL; для статичного явно задайте `durationSeconds`, не покладайтеся на типове значення.
- Шрифти сцени GE мають бути доступні під час виконання; передайте їх через `fonts`.

## Сценарій 4: вебсторінка у Figma

- Зафіксуйте `viewport`, вимкніть зайві скрипти, помістіть ресурси в ZIP або віртуальний проєкт; Node також підтримує `networkPolicy: 'offline'`;
  у браузерному API такого перемикача офлайн-режиму немає.
- Для експорту в браузері надайте байти шрифтів або дозвіл Local Font Access; генерація `.fig` типово відхиляє відсутність видимих гліфів.
  Для виміряних позицій використовуйте знімок макета; Auto Layout вмикайте свідомо, коли потрібна перебудова.
- Після генерації перевірте `result.validation`, потім записуйте `result.bytes`.
- Інтерактивність і CSS-анімації не відновлюються; вважайте результат знімком дизайну.
- У Node.js використовуйте кореневий вхід, у браузері — `@galacean/html2figma/browser`; не підключайте браузеру ланцюжок Playwright.

## Сценарій 5: дизайн Figma у GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

Пакет ще розробляється. Після оновлень перевіряйте ті самі характерні `.fig`, особливо наближення макета, тексту й ефектів;
Для повного ланцюжка від вебу до плеєра явно поєднайте `html2figma` та `figma2ge` в застосунку; не очікуйте одного кроку без втрат.

## Сценарій 6: шейдер як процедурне тло

- Використовуйте однопрохідний фрагментний шейдер WebGL 1.0; спершу перевірте компіляцію в цільовій GE Runtime.
- Налаштування задавайте через `uniformOverrides`, текстури — через `channelTextures`; `result.uniforms` використовуйте для панелі параметрів.
- Явно задайте `duration`, `previewSize` та `endBehavior`, не покладайтеся на 5 секунд і 512×512 за замовчуванням.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## Загальні інженерні прийоми

| Прийом | Причина |
| --- | --- |
| Завжди читати діагностику й попередження | Успіх не означає відсутність семантичних втрат |
| Зберігати початкові дані окремо | GE/IR/DSL зберігають вхід; Node HTML-експорт оновлює джерела шрифтів переданих вузлів |
| Зберігати супровідні дані з результатом | Супровідні дані відповідають одній сцені |
| Перевіряти малі стабільні приклади | Пакетна регресія виявляє зміни оновлень |
| Імпортувати лише публічні входи | Внутрішні шляхи не є стабільним контрактом |
| Перевіряти пікселі в цільовому плеєрі | Валідність не означає однакове малювання |

Докладніше: [Редагування DSL](../dsl-editing/), [Шейдери в GE](../shader-to-ge/), [Файли дизайну й вебсторінки](../design-to-ge/).

Далі: [Усунення несправностей](../troubleshooting/), потім [локальний стенд](../playground/).
