# أفضل الممارسات

توصيات حسب السيناريو. الأمثلة ثابتة ولا تعمل مباشرة في الصفحة؛ لنتائج مباشرة راجع [مساحة العمل المحلية](../playground/).

## السيناريو 1: نشر أصول Lottie باستخدام GE

1. تحقق عبر `validateIRScene` فور التحويل، ثم أنشئ GE.
2. افحص `diagnostics`؛ سجل `dropped` و`unsupported` في سجل البناء، وأرسل `approximated` للمصمم لفحص عينات.
3. حل المسارات النسبية عبر `resourceBaseUrl` مطلق؛ يحول `extractLottieFromZip` أصول الأرشيف المدعومة إلى Data URL؛
   ويجب إتاحة الموارد الخارجية غير الموجودة في ZIP وقت التشغيل.
4. تحقق من إطارات ممثلة في صفحة المقارنة، ثم نفذ اختبارات انحدار جماعية.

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

## السيناريو 2: تحرير GE موجود بشكل مضبوط (بما فيه الذكاء الاصطناعي)

المسار هو `GE → IR → DSL → تحرير → IR → GE`. احفظ مجموعتي البيانات المرافقة المتطابقتين وقلل تعديلات DSL.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // تعديل يدوي أو بواسطة النموذج

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- احفظ `imported.preservedData` (ملف GE المرافق) و`editable.preservedData` (ملف DSL المرافق) مع المشهد الذي أنشأهما؛
  ولا تعِد استخدامها بين المشاهد.
- بعد إنتاج IR جديد من DSL، وفق بيانات GE المرافقة عبر `updateGEToIRPreservedData` قبل تصدير GE.
- نفذ `validateDSL` على خرج النموذج أولاً ثم حوله بعد النجاح. أعد قائمة المشكلات للنموذج لتصحيحها بدلاً من الرجوع الصامت.
- عدل الحقول اللازمة فقط؛ استعادة الطبقات غير المعدلة من الملف المرافق تحفظ دلالات GE الأصلية قدر الإمكان.
- تتيح استدعاءات `convertDSLToIR` من نوع `onChange` / `onWarning` تدقيق ما طبقه التحرير فعلياً.
- حزمتا GE وDSL مستقلتان ويربطهما التطبيق. احفظ الملفين المرافقين في حقلين منفصلين ومرر كلاً منهما إلى محوله فقط.

## السيناريو 3: تحريك SVG المتجهي وتصدير الطبقات

- للتشغيل: ينتج `convertSVGToGE` مشهد GE؛ افحص `warnings` ثم مرره إلى المشغل.
- لمتابعة التحرير: استخدم `convertSVGToIR` ثم مسار تحرير DSL.
- لتسليم الطبقات: استخدم `convertSVGToLayers`، واقرأ الصور عبر `loadImage` لتوحيد المصادقة والتخزين المؤقت.
- يمكن للتصدير الثابت في المتصفح تحويل الرسوم المدعومة إلى PNG؛ حافظ على ترتيب المصفوفة، وافحص التحذيرات، واختر الدقة عبر `rasterScale`.
  لا يوفر Node مسار التنقيط الخاص بالمتصفح هذا.
- تأتي مدة SVG المتحرك من مجال نشاط SMIL؛ مرر `durationSeconds` صراحةً للثابت ولا تعتمد على الافتراضي.
- يجب إتاحة خطوط مشهد GE في بيئة التشغيل؛ أضفها بخيار `fonts`.

## السيناريو 4: تحويل صفحة ويب إلى Figma

- ثبت `viewport`، وعطل البرامج غير الضرورية، وضع الموارد في ZIP أو مشروع افتراضي؛ يدعم استخراج Node أيضاً `networkPolicy: 'offline'`؛
  ولا يوجد مفتاح مماثل للوضع دون اتصال في واجهة المتصفح.
- وفر بايتات الخطوط أو إذن Local Font Access للتصدير من المتصفح؛ يرفض إنشاء `.fig` افتراضياً نقص محارف النص المرئي.
  استخدم تخطيط اللقطة لحفظ المواضع المقاسة، وفعل Auto Layout حين تحتاج عمداً إلى إعادة تدفق التخطيط.
- بعد إنشاء الملف افحص `result.validation` قبل كتابة `result.bytes`.
- لا تستعاد التفاعلات أو حركات CSS؛ تعامل مع الناتج كلقطة تصميم.
- استخدم المدخل الجذري في Node.js و`@galacean/html2figma/browser` في المتصفح؛ لا تستورد مسار Playwright إلى المتصفح.

## السيناريو 5: تصميم Figma إلى GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

الحزمة قيد التطوير. أعد اختبار ملفات `.fig` الممثلة نفسها بعد كل ترقية، وراقب تقريب التخطيط والنص والتأثيرات؛
ولمسار كامل من الويب إلى التشغيل، اربط `html2figma` و`figma2ge` صراحةً في التطبيق؛ لا تتوقع خطوة واحدة بلا فقد.

## السيناريو 6: مظلل كخلفية إجرائية

- احتفظ بمظلل أجزاء بتمرير واحد وصياغة WebGL 1.0؛ تأكد أولاً من تجميعه في GE Runtime المستهدف.
- اعرض الإعدادات عبر `uniformOverrides`، واربط خامات الصور عبر `channelTextures`، واستخدم `result.uniforms` لبناء لوحة المعاملات.
- اضبط `duration` و`previewSize` و`endBehavior` صراحةً ولا تعتمد على افتراضي 5 ثوان و512×512.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## ممارسات هندسية عامة

| الممارسة | السبب |
| --- | --- |
| اقرأ التشخيصات والتحذيرات دوماً | نجاح التحويل لا يعني غياب الفقد الدلالي |
| احفظ أساس التحرير منفصلاً | تحافظ محولات GE/IR/DSL على المدخل؛ يحدث تصدير HTML في Node مصادر خطوط عقد المشهد الممررة |
| احفظ البيانات المرافقة مع ناتجها | تتطابق بيانات الحفظ مع مشهد واحد |
| اختبر عينات صغيرة وثابتة | تكشف الاختبارات الجماعية انحراف الترقيات |
| استورد المداخل العامة فقط | المسارات الداخلية ليست عقداً ثابتاً |
| تحقق من البكسلات بالمشغل المستهدف | نجاح التحقق لا يعني تطابق الرسم |

للتفصيل: [تحرير DSL](../dsl-editing/)، [المظلل إلى GE](../shader-to-ge/)، [ملفات التصميم وصفحات الويب](../design-to-ge/).

التالي: [استكشاف الأخطاء](../troubleshooting/)، ثم [مساحة العمل المحلية](../playground/).
