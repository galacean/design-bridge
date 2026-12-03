# Рекомендации

Рекомендации по сценариям. Примеры статичны и не выполняются на странице; живые результаты см. в [локальном стенде](../playground/).

## Сценарий 1: публикация Lottie в GE

1. Сразу после преобразования выполните `validateIRScene`, затем создайте GE.
2. Обойдите `diagnostics`; запишите `dropped` и `unsupported` в журнал сборки, а `approximated` передайте дизайнерам для выборочной проверки.
3. Разрешайте относительные ресурсы через абсолютный `resourceBaseUrl`; `extractLottieFromZip` превращает поддерживаемые ресурсы архива в Data URL;
   внешние ресурсы, отсутствующие в ZIP, должны оставаться доступны при выполнении.
4. Проверьте характерные кадры на стенде сравнения, затем выполните пакетную регрессию.

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie-ir';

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

## Сценарий 2: управляемое редактирование GE (включая ИИ)

Цепочка: `GE → IR → DSL → редактирование → IR → GE`. Сохраняйте обе пары сопутствующих данных и минимизируйте изменения DSL.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // Ручная правка или правка моделью

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData` (сопутствующие данные GE) и `editable.preservedData` (сопутствующие данные DSL) храните вместе с породившей их сценой;
  не используйте их для других сцен.
- После получения нового IR из DSL согласуйте сопутствующие данные GE через `updateGEToIRPreservedData` до экспорта GE.
- Сначала выполните `validateDSL` для вывода модели; конвертируйте лишь после успеха. Ошибки верните модели на исправление, не подменяйте результат молча.
- Меняйте только нужные поля; восстановление нетронутых слоёв из сопутствующих данных лучше сохраняет исходную семантику GE.
- В `convertDSLToIR` обратные вызовы `onChange` / `onWarning` позволяют проверить реально применённые правки.
- Пакеты GE и DSL независимы; их связывает приложение. Храните сопутствующие данные в отдельных полях и передавайте только своему адаптеру.

## Сценарий 3: векторная SVG-анимация и слои

- Воспроизведение: `convertSVGToGE` создаёт GE; проверьте `warnings` и передайте плееру.
- Редактирование: `convertSVGToIR`, затем цепочка редактирования DSL.
- Передача слоёв: `convertSVGToLayers`; читайте изображения через `loadImage` для общей авторизации и кеша.
- Статический экспорт в браузере запекает поддерживаемую графику в PNG; сохраняйте порядок массива, читайте предупреждения и задавайте разрешение через `rasterScale`.
  В Node этого браузерного пути растеризации нет.
- Длительность динамического SVG берётся из активного интервала SMIL; для статического явно задайте `durationSeconds`, не полагайтесь на умолчание.
- Шрифты сцены GE должны быть доступны при выполнении; передайте их через `fonts`.

## Сценарий 4: веб-страница в Figma

- Зафиксируйте `viewport`, отключите лишние скрипты, поместите ресурсы в ZIP или виртуальный проект; Node также поддерживает `networkPolicy: 'offline'`;
  в браузерном API такого переключателя офлайн-режима нет.
- Для экспорта в браузере предоставьте байты шрифтов или разрешение Local Font Access; генерация `.fig` по умолчанию отклоняет отсутствие видимых глифов.
  Для измеренных позиций используйте снимок макета; Auto Layout включайте осознанно, когда нужна перестройка.
- После генерации проверьте `result.validation`, затем записывайте `result.bytes`.
- Интерактивность и CSS-анимации не восстанавливаются; считайте результат снимком дизайна.
- В Node.js используйте корневой вход, в браузере — `@galacean/html2figma/browser`; не подключайте браузеру цепочку Playwright.

## Сценарий 5: дизайн Figma в GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

Пакет ещё разрабатывается. После обновлений проверяйте те же характерные `.fig`, особенно приближения макета, текста и эффектов;
Для полной цепочки от веба до плеера явно объедините `html2figma` и `figma2ge` в приложении; не ждите одного шага без потерь.

## Сценарий 6: шейдер как процедурный фон

- Используйте однопроходный фрагментный шейдер WebGL 1.0; сначала проверьте компиляцию в целевой GE Runtime.
- Настройки задавайте через `uniformOverrides`, текстуры — через `channelTextures`; `result.uniforms` используйте для панели параметров.
- Явно задайте `duration`, `previewSize` и `endBehavior`, не полагайтесь на 5 секунд и 512×512 по умолчанию.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## Общие инженерные приёмы

| Приём | Причина |
| --- | --- |
| Всегда читать диагностику и предупреждения | Успех не означает отсутствие семантических потерь |
| Хранить исходные данные отдельно | GE/IR/DSL сохраняют вход; Node HTML-экспорт обновляет источники шрифтов переданных узлов |
| Хранить сопутствующие данные с результатом | Сопутствующие данные соответствуют одной сцене |
| Проверять малые стабильные примеры | Пакетная регрессия выявляет изменения обновлений |
| Импортировать только публичные входы | Внутренние пути не являются стабильным контрактом |
| Проверять пиксели в целевом плеере | Валидность не означает одинаковую отрисовку |

Подробно: [Редактирование DSL](../dsl-editing/), [Шейдеры в GE](../shader-to-ge/), [Дизайн-файлы и веб-страницы](../design-to-ge/).

Далее: [Устранение неполадок](../troubleshooting/), затем [локальный стенд](../playground/).
