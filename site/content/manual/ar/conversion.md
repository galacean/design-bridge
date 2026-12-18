# مسارات التحويل

يوفر Design Bridge ثماني حزم مستقلة لنماذج التحريك وملفات التصميم والمظللات. اختر المسار حسب المدخل والهدف؛
فليس كل أصل بحاجة للمرور أولاً عبر Animation IR.

## خريطة الإمكانات

| الحزمة | الاتجاه | الغرض |
| --- | --- | --- |
| `@galacean/animation-ir` | نموذج تحريك ثنائي الأبعاد مستقل عن المصدر | الأنواع والإطارات المفتاحية والتحقق؛ مرجع IR الوحيد |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | استيراد طبقات Lottie وحركاتها المدعومة وتصديرها |
| `@galacean/svg2ir` | SVG → IR / GE / طبقات ثابتة | استيراد متجهات ومشاهد وطبقات نصوص وصور |
| `@galacean/ge-ir` | GE ↔ IR | تحليل وإنشاء Galacean Effects JSONScene |
| `@galacean/dsl-ir` | DSL ↔ IR | تمثيل قابل للتحرير وتحقق وإعادة تركيب محافظة |
| `@galacean/html2figma` | HTML / CSS → Figma | إنشاء Figma Scene وحافظة وملفات `.fig` |
| `@galacean/figma2ge` | Figma `.fig` → GE | فك ملفات التصميم وإنشاء مشهد GE؛ قيد التطوير |
| `@galacean/shader2ge` | مظلل أجزاء GLSL → GE | تغليف مواد وخامات وخط زمني بملء الشاشة |

تدل الأسهم على الاتجاهات المتاحة ولا تضمن حفظ كل الميزات. تحدد التشخيصات وبيانات الحفظ وبيئة الهدف النتيجة الفعلية.

## المدخل إلى IR

يستخدم Lottie الدالة [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/)، وSVG الدالة [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/)، وGE الدالة [convertGEToIR](../../api/ge-ir/current/convertGEToIR/). تصف تشخيصات كل نتيجة الدلالات الموحدة أو المحذوفة أو غير المدعومة.

## تحرير ثنائي الاتجاه بين GE وIR وDSL

لكل مرحلة في `GE ↔ IR ↔ DSL` واجهة مستقلة:

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

محولا GE وDSL مستقلان، ويربطهما التطبيق صراحةً عبر IR. عند التحرير، احفظ DSL و`IRToDSLPreservedData`
كزوج؛ تدير `GEToIRPreservedData` دلالات GE الخاصة. لا يضمن التحويل ثنائي الاتجاه الاستعادة الكاملة بعد كل تحرير.

عند وضع نظام جسيمات موجود في تركيبة جديدة، يقبل `convertDSLToIR` قيمة `particleSources` ويعيد `sourceInstances`؛
مرر نتيجة استيراد GE الأصلية وخريطة المعرّفات عبر `sources` إلى `convertIRToGE`.
لمتطلبات الوضع والمثال الكامل راجع [تحرير DSL](../dsl-editing/).

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

خرج GE هو JSONScene يمكن تمريره لمشغل Galacean Effects متوافق. للمسار الكامل راجع [التحرير المحافظ](../fidelity-editing/).

يوضح [مثال علبة الهدايا في KiwiBeat](../kiwi-beat/) كيفية تصدير ملف DSL نفسه إلى Lottie وGE.

## HTML / CSS إلى Figma

لاستخراج بيانات تصميم من صفحة ويب استخدم `@galacean/html2figma`، دون المرور عبر Animation IR.
يستخرج التخطيط المرسوم والنصوص والصور والأنماط المدعومة، وينتج Figma Scene أو محتوى الحافظة أو ملفات `.fig`.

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

افحص `result.validation` قبل استخدام `result.bytes`. المدخل الجذري مخصص لـNode.js ويعتمد على Playwright Chromium؛
يستخرج المتصفح عبر `@galacean/html2figma/browser` وينشئ البيانات المطلوبة عبر `/browser/file` أو `/browser/clipboard`.
تستخدم سلاسل HTML وDocument والمشاريع الافتراضية أو ZIP ذات الموارد مداخل مختلفة؛ راجع
[html2figma API](../../api/?package=html2figma).

يستخدم تصدير `.fig` تخطيط اللقطة افتراضياً. يدعم المتصفح ترميز مسارات المحارف ويشترط افتراضياً اكتمال محارف النص المرئي؛
وفر بايتات الخطوط أو إذن Local Font Access. للافتراضيات والخطوط والحافظة في البيئتين راجع [ملفات التصميم وصفحات الويب](../design-to-ge/).

هذه لقطة صفحة؛ لا تحول تفاعلات JavaScript أو الخط الزمني لـCSS أو منطق التطبيق إلى سلوك Figma.
يمكن تحرير النص، لكن الخطوط والموارد ودعم CSS تؤثر على النتيجة. يتحكم المستدعي في برامج المدخل وأذونات الشبكة والملفات؛
ولا يعني تعطيل البرامج أو الشبكة عزل الملفات المحلية كلياً.

## ملفات تصميم Figma إلى GE

لاستيراد `.fig` إلى بيئة التحريك استخدم الحزمة المستقلة `@galacean/figma2ge`:

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` هي بايتات ملف `.fig` المقدمة من المستدعي. افحص `result.issues` ثم مرر `result.scene` لمشغل متوافق.
الحزمة قيد التطوير؛ تقرب أو تحذف بعض التخطيطات والتأثيرات والنصوص والمكونات، ولا تجلب ملفات عبر Figma URL / API.
تستخدم Figma IR الداخلي للحزمة وليس Animation IR.

يتطلب `HTML / CSS → Figma → GE` ربط الحزمتين صراحةً في التطبيق؛ ليس تحويلاً بضغطة واحدة وبلا فقد من الموقع إلى التشغيل.
راجع [figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md).

## مظلل GLSL إلى GE

للتأثيرات الإجرائية استخدم `@galacean/shader2ge` لإنشاء GE JSONScene مباشرةً دون تحويل مسبق إلى IR.
يقبل مظللات أجزاء بصيغة GE من نوع `main()` و`mainImage`، وينشئ Quad بملء الشاشة ومظللاً ومواد وخطاً زمنياً.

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

قبل استخدام `result.scene` افحص `result.diagnostics`. لا يحتاج التحويل إلى مشغل، بينما يتطلب التشغيل GE Runtime متوافقاً
وWebGL 1.0. يمكن ضبط خامات الصور المدعومة وبعض uniform، وقد تسبب القيم غير المدعومة تحذيرات أو بدائل.

يستهدف التحويل مظلل أجزاء بتمرير واحد وهندسة ثابتة بملء الشاشة؛ لا يدعم GLSL ES 3.0 أو مظللات رؤوس مخصصة،
أو مخازن التغذية الراجعة أو تنظيم تمريرات متعددة، ولا يحل محل التجميع على GPU والتحقق وقت التشغيل.
راجع [shader2ge API](../../api/?package=shader2ge).

## التركيب والتحقق

اختر المدخل والهدف ثم ثبت الحزم اللازمة. احتفظ بالتشخيصات والبيانات المرافقة المطابقة، وافحص خطوط الهدف وموارده
وبيئة تشغيله؛ لا يعني التحقق البنيوي تطابق البكسلات. راجع [بيئات التشغيل والقيود](../runtime-and-limits/).
