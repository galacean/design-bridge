# استيراد Lottie وSVG

يعرض هذا الفصل أكثر مدخلي تحريك شيوعاً بترتيب «المدخل → IR → التحقق → الإخراج». ستتمكن من تحويل Lottie أو SVG إلى
مشاهد Galacean Effects ‏(GE) وفهم تشخيصاتها.

## Lottie → IR → GE

يقبل `@galacean/lottie2ir` كائن Lottie JSON أو سلسلة مسلسلة. التحويل متزامن ويرمي `LottieConverterError` عند الفشل.

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie2ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- يجب أن يكون `resourceBaseUrl` عنواناً مطلقاً لحل مسارات الصور والخطوط النسبية؛ لا ينزل التحويل الموارد الخارجية.
- يحتوي كل عنصر من `diagnostics` على `action` (`normalized` و`approximated` و`dropped` و`unsupported`) ومسار JSON،
  لتحديد الميزات المقربة أو المحذوفة.
- يعيد `convertIRToGE` القيم `scene` (GE JSONScene) و`diagnostics` و`itemLayerIds` (خريطة عناصر GE إلى طبقات IR).

### ZIP مع الموارد

تسلم الأصول غالباً في ZIP. استخرج JSON والموارد أولاً ثم مررها للمحول؛ تصبح موارد الأرشيف Data URL.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie2ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

يمكن تحويل النص النقطي الثابت المعبأ مع `chars` مضمن إلى طبقات Shape متجهية تحفظ حدود المحارف وتفقد قابلية تحرير النص.
ترجع المحارف المفقودة أو غير المدعومة إلى نص بخط مع الإبلاغ عن `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`.
تدعم أقنعة المصدر جزءاً من مسارات add/subtract/intersect المرتبة والمغلقة والثابتة وكاملة العتامة؛ يؤدي عنصر غير مدعوم إلى إسقاط المجموعة كاملة،
والإبلاغ عن `LOTTIE_UNSUPPORTED_MASK`. يمكن لـIR حفظ أقنعة سطوع لا يصدرها GE؛ اقرأ تشخيصات الاستيراد وتصدير GE معاً.

## SVG → GE

في `@galacean/svg2ir` تحول [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) سلسلة SVG إلى مشهد GE.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` هو GE JSONScene، ويسرد `warnings` ميزات SVG المحذوفة أو المخفضة. يحدد `durationSeconds` مدة عرض SVG الثابت؛
أما SVG ذي SMIL فيستخدم مجال نشاطه. يحفظ سياق `splitSVG` بيانات SVG الخاصة ويعيد استخدام IR المحلل لتجنب تحليل المصدر مجدداً.

### IR فقط

لمتابعة التحرير بـIR استدع [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/)، والنتيجة هي
`{ ir, warnings }`. ثم تابع باستخدام `convertIRToGE` أو `convertIRToDSL`.

### تصدير الطبقات الثابتة

للتصميم وتقسيم الصور والنصوص استخدم `convertSVGToLayers` الذي يعيد Promise:

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` أبعاد اللوحة، و`data` قائمة طبقات الصور والنصوص. يعيد `loadImage` بايتات خام ونوع MIME لا Base64، ويلائم الصور ذات المصادقة؛ عند حذفه يستخدم `fetch`، ولا تحتاج موارد Data URL المضمنة إلى جلب.
لتوقيع الاستدعاء راجع [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/).

- أنشئ الطبقات بترتيب `data` لحفظ ترتيب الرسم. يظل نص SVG قابلاً للتحرير ولا يتعرف النص داخل الصور؛ الحدود ببكسلات اللوحة.
- يمكن للمتصفح تحويل الرسوم الثابتة المكتفية ذاتياً إلى PNG شفاف مع التدرجات والفلاتر والأنماط المتكررة والقص والأقنعة المدعومة.
  قد تدمج تأثيرات المجموعة الرسوم الفرعية، وتبقى النصوص والصور الأصلية مستقلة.
- يتطلب التحويل دعم SVG وCanvas والصور؛ يبلغ Node عن الرسوم التي لا يمكن تنقيطها. قد لا تنجح المجموعات المختلطة ذات النصوص والصور الأصلية أو موارد الرسم الخارجية.
- افتراضي `rasterScale` هو `2`؛ يغير دقة التنقيط فقط دون أبعاد العرض، وبحد أقصى 16 مليون بكسل لمساحة العمل.
  لا يمكن تحرير الهندسة المتجهية بعد التنقيط؛ تخفض أوضاع المزج غير normal مع تحذير.
- يزيل التصدير الثابت عناصر SMIL دون أخذ عينات إطارات؛ يرفض `strict: true` الميزات غير المدعومة وتخفيض الأنماط، بينما يصدر التنقيط الناجح إشعاراً فقط.

تخص إمكانات التنقيط هذه خرج الطبقات الثابتة ولا تضيف دعماً للفلاتر أو الأنماط المتكررة إلى SVG → IR → GE.

## قراءة التشخيصات

| الحقل | المعنى | التوصية |
| --- | --- | --- |
| `info` + `normalized` | وحدت دلالات المصدر | غالباً لا يلزم إجراء |
| `warning` + `approximated` | تأثير مقرب | افحصه بصرياً في المشغل المستهدف |
| `warning` + `dropped` | حذفت الميزة | قيّم الأثر البصري وعدل الأصل عند الحاجة |
| `warning` + `unsupported` | ميزة المصدر غير مدعومة | عدلها في التصميم أو اختر مساراً آخر |

التشخيصات دليل مباشر على فروق الصيغ. سجلها وافحص إطارات ممثلة قبل الحفظ أو النشر.
تابع [مسارات التحويل](../conversion/) لمعرفة الحزم الست الأخرى أو [أفضل الممارسات](../best-practices/).
