# Руководство: шейдер в GE

`@galacean/shader2ge` оборачивает GLSL-фрагментный шейдер в GE-сцену: фиксированный полноэкранный Quad, один проход и таймлайн.
Глава описывает два входа, uniform и текстуры, диагностику и воспроизведение.

## Два входных формата

### Родной GE: `main()`

Фиксированный вершинный шейдер выдаёт `vUV` (UV 0..1) и `vTime` (время). Объявите соответствующие `varying`:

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

`uResolution` задаётся лишь при объявлении; значение берётся из `previewSize` в виде `{ x: width, y: height, z: 1, w: 0 }`.
Объявленный `uniform float uTime` заменяется varying `vTime`. Размер задавайте через `previewSize`;
переопределение разрешения заменяется с диагностикой `UNIFORM_OVERRIDE_IGNORED`.

### `mainImage`: стиль ShaderToy

Вход `mainImage` автоматически получает `iTime`, `iResolution` и используемые `iChannel0`–`iChannel3`; конвертер создаёт `main()`:

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

Оба формата требуют **WebGL 1.0 / GLSL ES 1.0**: `varying`, `gl_FragColor`, `texture2D()`;
`#version 300 es`, входы/выходы фрагментов ES 3.0 и `texture()` не поддерживаются;
в функции `mainImage` параметры `in`/`out` допустимы в ES 1.0.

## Параметры преобразования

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

| Опция | Описание | Умолчание |
| --- | --- | --- |
| `sceneName` | Имя сцены | `ShaderScene` |
| `duration` | Длительность (секунды) | 5 |
| `endBehavior` | Поведение завершения | restart |
| `previewSize` | Размер просмотра `[width, height]` | `[512, 512]` |
| `uniformOverrides` | Внешние значения uniform | нет |
| `channelTextures` | Текстуры изображений `iChannel*` | нет |

Результат содержит `scene` (GE JSONScene), `uniforms` (объявления для панели параметров) и `diagnostics`.

## Отображение uniform

| Тип GLSL | Внешнее значение | Примечание |
| --- | --- | --- |
| `float` | `number` | Запись в `materials[].floats` |
| `int` | Конечное целое | Запись в `ints` |
| `vec4` | `{x,y,z,w}` или `{r,g,b,a}` | Первое — вектор, второе — цвет |
| `sampler2D` | `{ url, ... }` | Создаёт ссылки изображений, текстур и материалов |
| `vec2` / `vec3` | — | Только объявление; сообщает `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

Для 2D/3D-вектора используйте `vec4` и читайте `.xy` / `.xyz` в шейдере.
Если канал задан через `uniformOverrides` и `channelTextures`, приоритет у `uniformOverrides`.
Текстуры принимают только URL изображений; неверные или отсутствующие заменяются белым с предупреждением.

## Обработка диагностики

`ShaderDiagnostic` содержит стабильный `code`, `severity` (`warning` или `error`), сообщение и необязательный путь.
Конвертер старается вернуть сцену вместо исключения; **проверяйте error до воспроизведения**:

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

Частые коды: `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING` (нет входа), `SHADER_VERSION_UNSUPPORTED` (ES 3.0),
`UNIFORM_OVERRIDE_UNKNOWN` (имя не соответствует объявлению), `TEXTURE_FALLBACK_USED` (подстановка текстуры), `OPTION_*_INVALID` (опция заменена умолчанием).

## Воспроизведение

Само преобразование не требует плеера. Для воспроизведения используйте GE Player:

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// При выгрузке страницы или замене сцены: player.dispose();
```

Конвертер проверяет вход, uniform и ссылки JSONScene, но не компилирует GLSL полностью. Синтаксис и ограничения устройства проявляются лишь
при выполнении; тестируйте на целевых устройствах.

## Ограничения

- Один фрагментный проход на фиксированной полноэкранной геометрии; нет своих вершинных шейдеров, буферов обратной связи и нескольких проходов.
- Нет видео-, кубических и двоичных текстур.
- Нет массивов и матриц uniform.

Для живой настройки откройте `/shader2ge` на стенде; см. [локальный стенд](../playground/).
