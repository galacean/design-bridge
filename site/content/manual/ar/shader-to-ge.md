# دليل المظلل إلى GE

يغلف `@galacean/shader2ge` مظلل أجزاء GLSL في مشهد GE قابل للتشغيل: ‏Quad ثابت بملء الشاشة وتمرير واحد وخط زمني.
يغطي الفصل صيغتي المدخل وuniform والخامات والتشخيصات والتشغيل.

## صيغتا المدخل

### GE الأصلي: `main()`

ينتج مظلل الرؤوس الثابت `vUV` (UV بين 0..1) و`vTime` (الزمن). أعلن `varying` المقابل لاستخدامهما:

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

تعين `uResolution` عند إعلانها فقط؛ تأتي قيمتها من `previewSize` بشكل `{ x: width, y: height, z: 1, w: 0 }`.
تعاد كتابة `uniform float uTime` المعلنة إلى varying ‏`vTime`. اضبط الأبعاد عبر `previewSize`؛
تستبدل التجاوزات الخارجية للدقة ويبلغ عن `UNIFORM_OVERRIDE_IGNORED`.

### `mainImage`: أسلوب ShaderToy

يحصل مدخل `mainImage` تلقائياً على `iTime` و`iResolution` وقنوات `iChannel0`–`iChannel3` المستخدمة، وينشئ المحول `main()`:

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

يجب أن تستخدم الصيغتان صياغة **WebGL 1.0 / GLSL ES 1.0**: ‏`varying` و`gl_FragColor` و`texture2D()`؛
لا تدعم `#version 300 es` أو إعلانات مدخلات ومخرجات أجزاء ES 3.0 أو `texture()`؛
في `mainImage` معاملات الدالة `in`/`out` صياغة ES 1.0 صحيحة.

## خيارات التحويل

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

| الخيار | الوصف | الافتراضي |
| --- | --- | --- |
| `sceneName` | اسم المشهد | `ShaderScene` |
| `duration` | المدة بالثواني | 5 |
| `endBehavior` | سلوك النهاية | restart |
| `previewSize` | أبعاد المعاينة `[width, height]` | `[512, 512]` |
| `uniformOverrides` | قيم خارجية | لا شيء |
| `channelTextures` | خامات صور `iChannel*` | لا شيء |

تتضمن النتيجة `scene` (GE JSONScene) و`uniforms` (الإعلانات المكتشفة لبناء لوحة معاملات) و`diagnostics`.

## مطابقة Uniform

| نوع GLSL | القيمة الخارجية | الوصف |
| --- | --- | --- |
| `float` | `number` | تكتب في `materials[].floats` |
| `int` | عدد صحيح محدود | يكتب في `ints` |
| `vec4` | `{x,y,z,w}` أو `{r,g,b,a}` | الأولى متجه والثانية لون |
| `sampler2D` | `{ url, ... }` | ينشئ مراجع الصورة والخامة والمادة |
| `vec2` / `vec3` | — | يكتشف الإعلان فقط ويبلغ عن `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

لتمرير متجه ثنائي أو ثلاثي الأبعاد استخدم `vec4` واقرأ `.xy` / `.xyz` في المظلل.
عند ضبط القناة نفسها عبر `uniformOverrides` و`channelTextures` تتقدم `uniformOverrides`.
تقبل الخامات عناوين صور فقط؛ المفقودة أو غير الصالحة ترجع للأبيض مع تحذير.

## معالجة التشخيصات

يتضمن `ShaderDiagnostic` رمز `code` ثابتاً و`severity` (`warning` أو `error`) ورسالة ومساراً اختيارياً.
يحاول المحول إعادة مشهد بدلاً من رمي استثناء؛ لذلك **افحص error قبل التشغيل**:

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

رموز شائعة: `SHADER_MAIN_MISSING` و`SHADER_OUTPUT_MISSING` (غياب المدخل)، و`SHADER_VERSION_UNSUPPORTED` (استخدام ES 3.0)،
و`UNIFORM_OVERRIDE_UNKNOWN` (اسم التجاوز لا يطابق إعلاناً)، و`TEXTURE_FALLBACK_USED` (خامة بديلة)، و`OPTION_*_INVALID` (استبدال الخيار بافتراضيه).

## التشغيل

لا يحتاج التحويل نفسه لمشغل. للتشغيل استخدم GE Player:

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// عند مغادرة الصفحة أو استبدال المشهد: player.dispose();
```

يفحص المحول المدخل وuniform ومراجع JSONScene فقط ولا يجمع GLSL بالكامل. تظهر أخطاء الصياغة وقيود WebGL الخاصة بالجهاز عند
التشغيل الفعلي فقط، لذا جرب على الأجهزة المستهدفة.

## القيود

- مظلل أجزاء بتمرير واحد وهندسة ثابتة بملء الشاشة؛ لا يدعم مظللات رؤوس مخصصة أو مخازن تغذية راجعة أو تمريرات متعددة.
- لا يدعم خامات الفيديو أو المكعب أو الخامات الثنائية.
- لا يدعم مصفوفات uniform أو المصفوفةات الرياضية.

للضبط والمعاينة المباشرة افتح صفحة `/shader2ge` في مساحة العمل؛ راجع [مساحة العمل المحلية](../playground/).
