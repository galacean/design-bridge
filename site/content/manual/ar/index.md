## ما المشكلة التي يحلها Design Bridge

تتوزع أصول التحريك والتصميم بين Lottie وSVG وFigma وHTML وShader وGalacean Effects ‏(GE)،
ولكل صيغة نموذجها وغالباً تتطلب التحويلات محولات يدوية لكل زوج. يقدم Design Bridge
صيغة وسيطة مستقلة عن المصدر هي **Animation IR** مع **DSL** يسهل على البشر والذكاء الاصطناعي تحريره:

![يدخل Lottie وSVG إلى Animation IR، ويجري التحويل ثنائي الاتجاه بين IR وكل من GE وDSL؛ تستخدم طبقات SVG الثابتة وGLSL وHTML/Figma مساراتها المباشرة.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/ZLv2R6sHrZUAAAAAQIAAAAgADuimAQFr/original)

تتولى كل حزمة مرحلة واحدة ويركبها التطبيق حسب الحاجة؛ تعيد محولات التحريك الجديدة استخدام IR، وللمظللات وملفات التصميم مسارات مباشرة خاصة.

## السيناريوهات المناسبة

| الهدف | المسار المقترح | القراءة |
| --- | --- | --- |
| إدخال تحريك Lottie إلى Galacean Effects | `lottie-ir` → `ge-ir` | [Lottie وSVG](./import-animation/) |
| تحويل SVG لمشهد أو طبقات ثابتة | `svg2ir` | [Lottie وSVG](./import-animation/) |
| إنشاء التحريك أو تحريره برمجياً | `animation-ir` | [إنشاء Animation IR](./author-animation-ir/) |
| إنشاء رسوم متحركة من نص أو صورة | KiwiBeat → DSL → IR | [إنشاء رسوم متحركة باستخدام KiwiBeat](./kiwi-beat/) |
| تعديل GE موجود عبر DSL بواسطة المستخدم أو الذكاء الاصطناعي | `ge-ir` + `dsl-ir` | [تحرير DSL](./dsl-editing/)، [التحرير المحافظ](./fidelity-editing/) |
| تأثير GLSL كمادة GE | `shader2ge` | [المظلل إلى GE](./shader-to-ge/) |
| استعادة صفحة ويب كتصميم قابل للتحرير | `html2figma` | [ملفات التصميم والويب](./design-to-ge/) |
| إدخال تصميم Figma لبيئة التحريك | `figma2ge` | [ملفات التصميم والويب](./design-to-ge/) |
| النتيجة مختلفة عن المتوقع | — | [استكشاف الأخطاء](./troubleshooting/) |

## ابدأ خلال خمس دقائق

بعد التثبيت يكفي استدعاءان للتحويل من Lottie إلى GE:

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR` دالة متزامنة؛ تتضمن النتيجتان `diagnostics` لتوضيح الدلالات المحفوظة
أو الموحدة أو المحذوفة أو غير المدعومة. **افحص التشخيصات قبل الحفظ أو التشغيل**، وهي ممارسة أساسية لكل المحولات.
للتثبيت واختيار الحزم راجع [البدء](./getting-started/).

## مبادئ قبل الاستخدام

- **لا يضمن التحويل غياب الفقد**: تحدد الأسهم الاتجاهات المتاحة لا الاستعادة الكاملة لكل أصل. تحدد المدخلات والتشخيصات وبيئة الهدف النتيجة.
- **IR محور وليس محطة إلزامية**: لا تمر HTML → Figma وFigma → GE وShader → GE عبر Animation IR. اختر أقصر مسار يناسب المدخل والهدف.
- **حرر عبر مسار الحفظ**: احفظ DSL مع مرافقه واحتفظ بمرافق GE مستقلاً؛ وفق بيانات GE بعد تعديل IR وقبل تصديره.
- **تختلف قدرات المتصفح وNode.js**: تعمل المحولات الأساسية بالمتصفح، بينما يتطلب جذر `html2figma` ونحوه Node.js وPlaywright. راجع [البيئات والقيود](./runtime-and-limits/).

## اختر مسار تعلم

1. **استيراد سريع**: [البدء](./getting-started/) → [Lottie وSVG](./import-animation/) → [أفضل الممارسات](./best-practices/). لتحويل أصول موجودة إلى GE سريعاً.
2. **فهم النموذج**: [المسارات](./conversion/) → [نموذج Animation IR](./animation-ir/) → [إنشاء Animation IR](./author-animation-ir/). للتوسعة والإنشاء البرمجي.
3. **التحرير وإعادة الكتابة**: [DSL](./dsl-editing/) → [الحفظ](./fidelity-editing/) → [الممارسات](./best-practices/). لبناء محررات أو إعادة كتابة بالذكاء الاصطناعي.
4. **التصميم والمظلل**: [ملفات التصميم والويب](./design-to-ge/)، [المظلل إلى GE](./shader-to-ge/).

يسرد الشريط الجانبي كل الصفحات بترتيب التعلم؛ لتوقيعات الدوال الدقيقة استخدم [مرجع API](../api/).

## تجربة مباشرة محلياً

أمثلة الدليل ثابتة. لتحميل أصول حقيقية وفحص النتيجة وتصحيحها، استنسخ مستودع المصدر،
وشغل `pnpm install && pnpm dev` لبدء مساحة `web-packages` (افتراضياً `http://localhost:8080`).
للمداخل وقوائم المدخلات ونصائح التصحيح راجع [مساحة العمل المحلية](./playground/).
