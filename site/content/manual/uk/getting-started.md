# Початок роботи

Design Bridge надає компоновані TypeScript-бібліотеки перетворення. Обирайте пакет за вхідним форматом, використовуючи Animation IR як спільний проміжний формат.

## Встановлення

Потрібен Node.js 24+. Застосунки можуть встановлювати лише потрібні пакети; для розробки репозиторію використовується pnpm 10.

```bash
pnpm add @galacean/lottie-ir @galacean/ge-ir
```

## Перше перетворення

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` — ваш об'єкт анімації Lottie. Перевірте diagnostics до збереження чи відтворення.

## Який пакет обрати

| Вхід | Мета | Пакет |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie-ir` + `@galacean/ge-ir` |
| SVG | GE, IR або статичні шари | `@galacean/svg2ir` |
| Наявний GE | Редагований DSL / IR | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| Фрагментний шейдер GLSL | GE | `@galacean/shader2ge` |

## Рекомендований порядок читання

1. [Шляхи перетворення](../conversion/): вивчіть вісім пакетів та оберіть потрібний ланцюжок.
2. [Модель Animation IR](../animation-ir/), [Створення Animation IR](../author-animation-ir/): вивчіть спільну модель.
3. [Lottie та SVG](../import-animation/), [Шейдери в GE](../shader-to-ge/), [Дизайн і веб](../design-to-ge/): оберіть шлях за входом.
4. [Редагування DSL](../dsl-editing/), [Збереження](../fidelity-editing/): опануйте цикл GE ↔ IR ↔ DSL.
5. [Рекомендації](../best-practices/), [Несправності](../troubleshooting/): застосовуйте підходи й шукайте причини за симптомами.
6. [Локальний стенд](../playground/), [Середовища й обмеження](../runtime-and-limits/): живе налагодження й межі виконання.

Можна одразу переглянути контракт входу [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/).
