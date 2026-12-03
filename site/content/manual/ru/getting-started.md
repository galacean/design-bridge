# Начало работы

Design Bridge предоставляет компонуемые TypeScript-библиотеки преобразования. Выбирайте пакет по входному формату, используя Animation IR как общий промежуточный формат.

## Установка

Требуется Node.js 24+. Приложения могут устанавливать только нужные пакеты; для разработки репозитория используется pnpm 10.

```bash
pnpm add @galacean/lottie-ir @galacean/ge-ir
```

## Первое преобразование

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` — ваш объект анимации Lottie. Проверьте diagnostics до сохранения или воспроизведения.

## Какой пакет выбрать

| Вход | Цель | Пакет |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie-ir` + `@galacean/ge-ir` |
| SVG | GE, IR или статические слои | `@galacean/svg2ir` |
| Существующий GE | Редактируемый DSL / IR | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| Фрагментный шейдер GLSL | GE | `@galacean/shader2ge` |

## Рекомендуемый порядок чтения

1. [Пути преобразования](../conversion/): изучите восемь пакетов и выберите нужную цепочку.
2. [Модель Animation IR](../animation-ir/), [Создание Animation IR](../author-animation-ir/): изучите общую модель.
3. [Lottie и SVG](../import-animation/), [Шейдеры в GE](../shader-to-ge/), [Дизайн и веб](../design-to-ge/): выберите путь по входу.
4. [Редактирование DSL](../dsl-editing/), [Сохранение](../fidelity-editing/): освоите цикл GE ↔ IR ↔ DSL.
5. [Рекомендации](../best-practices/), [Неполадки](../troubleshooting/): применяйте подходы и ищите причины по симптомам.
6. [Локальный стенд](../playground/), [Среды и ограничения](../runtime-and-limits/): живая отладка и границы выполнения.

Можно сразу посмотреть контракт входа [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/).
