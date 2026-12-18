# إنشاء رسوم متحركة باستخدام KiwiBeat

[KiwiBeat](https://galacean.github.io/kiwi-beat) وكيل ذكاء اصطناعي يحوّل النصوص والصور والطبقات المنفصلة إلى وصف DSL
قابل للتعديل. يستخدم Design Bridge للتحقق من صحة الوصف ثم يصدّر ملفات Lottie JSON ومشاهد Galacean Effects ‏(GE) عبر
Animation IR.

## تحريك علبة هدايا في أربع ثوانٍ

ترتد العلبة قليلًا عند هبوطها وتتساقط قصاصات الورق خلفها وتلمع النجوم أمامها، ثم يظهر زر. اتبع تعليمات التثبيت في
[مستودع KiwiBeat](https://github.com/galacean/kiwi-beat) وشغّل من
[أمثلة الجسيمات](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md) المثال
`celebration-gift`.

يقرأ الأمر `prepare` أربع طبقات من الصور، وينشئ الملف `make_raw.py` مسودة دون الحاجة إلى مفتاح للنموذج. بعد التحقق،
يكتب الأمر `check` النتيجة في `final.json`. وإذا استخدمت `generate` فيمكنك أيضًا تمرير ملف `dsl.json` إلى `convert`.

## تخفيف الانضغاط عند الهبوط

انسخ ملف DSL بعد التحقق منه. في طبقة `gift` ابحث ضمن `scale.animation` عن المقطعين اللذين يلتقيان عند الثانية 0.53.
غيّر قيمة `end` للمقطع الأول وقيمة `start` للمقطع التالي معًا من `[1.08, 0.92, 1]` إلى `[1.04, 0.96, 1]`. أعد التحقق
والتصدير باستخدام السياق الأصلي ولاحظ مقدار انضغاط العلبة عند الهبوط.

## مقارنة نتيجتي التصدير

افتح `preview/index.html` وبدّل بين المشغّلين. تظهر العلبة والزر في كل من `lottie.json` و`ge.json`، لكن جسيمات الورق
والنجوم تظهر في GE فقط. إذا لم تجد ملف GE، فتحقق من `skipped.ge` و`particles.unbound` لمعرفة طبقات الجسيمات التي لم
تُربط بمصدر.

استخدم [validateDSL](../../api/dsl-ir/current/validateDSL/) للتحقق من البنية في تطبيقك، ثم
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/) لإنشاء التمثيل الوسيط. صدّر الطبقات العادية باستخدام
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) أو
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/). تحتاج جسيمات GE أيضًا إلى المشاهد الأصلية وتعيينات الطبقات.
راجع [دليل تحرير DSL](../dsl-editing/).

أبلغ [KiwiBeat](https://github.com/galacean/kiwi-beat/issues) عن مشكلات التوليد أو المعاينة. إذا أمكنك إعادة إنتاج
مشكلة تحويل باستخدام الواجهة العامة، فأرسل إلى [Design Bridge](https://github.com/galacean/design-bridge/issues) أصغر
مثال DSL يوضح المشكلة مع إصدارات الحزم وبيانات التشخيص.
