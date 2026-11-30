# Посібник: шейдер у GE

`@galacean/shader2ge` обгортає GLSL-фрагментний шейдер у GE-сцену: фіксований повноекранний Quad, один прохід і часова шкала.
Розділ описує два входи, uniform і текстури, діагностику й відтворення.

## Два вхідні формати

### Рідний GE: `main()`

Фіксований вершинний шейдер видає `vUV` (UV 0..1) і `vTime` (час). Оголосіть відповідні `varying`:

```glsl
precision highp float;
varying vec2 vUV;
varying float vTime;
uniform vec4 uResolution;

void main() {
  vec2 uv = vUV;
  uv.x *= uResolution.x / uResolution.y;
  gl_FragColor = vec4(uv, abs(sin(vTime)), 1.0);
}
```

`uResolution` задається лише за оголошення; значення береться з `previewSize` у вигляді `{ x: width, y: height, z: 1, w: 0 }`.
Оголошений `uniform float uTime` замінюється varying `vTime`. Розмір задавайте через `previewSize`;
перевизначення роздільності замінюється з діагностикою `UNIFORM_OVERRIDE_IGNORED`.

### `mainImage`: стиль ShaderToy

Вхід `mainImage` автоматично отримує `iTime`, `iResolution` та використані `iChannel0`–`iChannel3`; конвертер створює `main()`:

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

Обидва формати потребують **WebGL 1.0 / GLSL ES 1.0**: `varying`, `gl_FragColor`, `texture2D()`;
`#version 300 es`, входи/виходи фрагментів ES 3.0 та `texture()` не підтримуються;
у функції `mainImage` параметри `in`/`out` допустимі в ES 1.0.

## Параметри перетворення

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(fragmentSource, {
  sceneName: 'Aurora',
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5, uTint: { r: 0.2, g: 0.6, b: 1, a: 1 } },
  channelTextures: { iChannel0: { url: 'https://cdn.example.com/noise.png' } },
});
```

| Опція | Опис | Типово |
| --- | --- | --- |
| `sceneName` | Назва сцени | `ShaderScene` |
| `duration` | Тривалість (секунди) | 5 |
| `endBehavior` | Поведінка завершення | restart |
| `previewSize` | Розмір перегляду `[width, height]` | `[512, 512]` |
| `uniformOverrides` | Зовнішні значення uniform | немає |
| `channelTextures` | Текстури зображень `iChannel*` | немає |

Результат містить `scene` (GE JSONScene), `uniforms` (оголошення для панелі параметрів) та `diagnostics`.

## Відображення uniform

| Тип GLSL | Зовнішнє значення | Примітка |
| --- | --- | --- |
| `float` | `number` | Запис у `materials[].floats` |
| `int` | Скінченне ціле | Запис у `ints` |
| `vec4` | `{x,y,z,w}` або `{r,g,b,a}` | Перше — вектор, друге — колір |
| `sampler2D` | `{ url, ... }` | Створює посилання зображень, текстур і матеріалів |
| `vec2` / `vec3` | — | Лише оголошення; повідомляє `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

Для 2D/3D-вектора використовуйте `vec4` і читайте `.xy` / `.xyz` у шейдері.
Якщо канал задано через `uniformOverrides` і `channelTextures`, пріоритет у `uniformOverrides`.
Текстури приймають лише URL зображень; неправильні чи відсутні замінюються білим із попередженням.

## Обробка діагностики

`ShaderDiagnostic` містить стабільний `code`, `severity` (`warning` або `error`), повідомлення й необов'язковий шлях.
Конвертер намагається повернути сцену замість винятку; **перевіряйте error до відтворення**:

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

Типові коди: `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING` (немає входу), `SHADER_VERSION_UNSUPPORTED` (ES 3.0),
`UNIFORM_OVERRIDE_UNKNOWN` (назва не відповідає оголошенню), `TEXTURE_FALLBACK_USED` (підстановка текстури), `OPTION_*_INVALID` (опцію замінено типовою).

## Відтворення

Саме перетворення не потребує плеєра. Для відтворення використовуйте GE Player:

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// Під час вивантаження сторінки чи заміни сцени: player.dispose();
```

Конвертер перевіряє вхід, uniform і посилання JSONScene, але не компілює GLSL повністю. Синтаксис і обмеження пристрою проявляються лише
під час виконання; тестуйте на цільових пристроях.

## Обмеження

- Один фрагментний прохід на фіксованій повноекранній геометрії; немає власних вершинних шейдерів, буферів зворотного зв'язку і кількох проходів.
- Немає відео-, кубічних і двійкових текстур.
- Немає масивів і матриць uniform.

Для живого налаштування відкрийте `/shader2ge` на стенді; див. [локальний стенд](../playground/).
