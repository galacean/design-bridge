# جرب مساحة العمل المحلية

يوفر الموقع وثائق وأمثلة شيفرة ثابتة. للتحويل المباشر وضبط المعاملات ورؤية الرسم، استخدم مساحة
`web-packages` في المستودع. هي تطبيق تصحيح محلي بـVite + React ولا تنشر كمكتبة npm.

## التشغيل

يلزم Node.js 24+ وpnpm 10+.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

افتح `http://localhost:8080`. لا توجد مساحة بناء إنتاجية؛ يعمل التطبيق عبر خادم التطوير فقط.

لاستخراج HTML بـNode/Playwright ثبت Chromium مرة واحدة:

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## اختر صفحة حسب الهدف

| أريد… | افتح | ملاحظات |
| --- | --- | --- |
| تحويل Lottie إلى GE ومعاينته وتصدير فيديو | `/lottie2ge` | البداية المقترحة |
| تحرير DSL ومعاينة GE | `/dsl2ge` | معاينة مباشرة وتصدير JSON |
| تصحيح مظلل GLSL | `/shader2ge` | تحرير وضبط ومعاينة GE |
| تحويل صفحة لبيانات Figma | `/html2figma` | ZIP / HTML → Figma Scene وحافظة و`.fig` |
| استيراد ملفات `.fig` | `/figma2ge` | فك وتحويل ومعاينة المشهد |
| تحرير GE كـDSL أو IR | `/ge2dsl-bundle`، `/ir-editing` | تفكيك وتحرير وإعادة تركيب محافظة |
| التحقق من حفظ الذهاب والإياب | `/ge2ir`، `/ge2dsl` | مقارنة ذهاب وإياب GE |
| مقارنة فروق الرسم | `/frame-test` | Lottie وGE إطاراً بإطار |
| مقارنة رسم SVG | `/svg-frame-test` | مقارنة SVG وGE ومعاينة وتصدير |
| اختبارات إطارات جماعية | `/auto-frame-test`، `/ge-auto-frame-test`، `/svg-auto-frame-test` | Lottie أو ذهاب وإياب GE أو SVG |
| التحقق من DSL | `/dsl-validator` | فحص الصيغة والدلالات |

## ترتيب التعلم المقترح

1. `/lottie2ge`: حمل Lottie وافحص النتيجة والتشخيصات وقارن مع [Lottie وSVG](../import-animation/).
2. `/ir-editing` أو `/ge2dsl-bundle`: فكك GE إلى بيانات قابلة للتحرير وأعد تركيبها لفهم [التحرير المحافظ](../fidelity-editing/).
3. `/frame-test`: قارن مصدر الأصل نفسه وخرج GE لتتعلم تقييم التقريب والحذف.
4. `/shader2ge` و`/html2figma` و`/figma2ge`: جرب بقية المسارات حسب الحاجة.

## المدخلات والمخرجات المحلية

المسارات نسبة إلى `web-packages/`. تقرأ محددات GE وDSL وLottie عناوين HTTP(S) JSON من قوائم ولا تفحص مجلدات محلية:

| المسار | الغرض |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | تحويل Lottie ومقارنة الإطارات واختبارات جماعية |
| `tests/fixtures/ge/urls.txt` | ذهاب وإياب GE وتحرير DSL / IR |
| `tests/fixtures/dsl/urls.txt` | DSL إلى GE والتحقق من الصيغة |
| `tmp/dsl-input` | خرج GE → DSL الجماعي؛ لا يضاف لمحدد DSL |
| `tmp/output` | المشاهد والصور المحفوظة بعد التحويل |
| `tmp/html-input` | تحميلات HTML/ZIP مؤقتة تنظفها الواجهة |

ضع عنواناً في كل سطر؛ تتجاهل الفراغات والتكرار. لا تختار القائمة الفارغة مدخلاً؛ يؤدي غيابها أو العنوان غير الصالح لخطأ.
تخضع قراءة المتصفح لـCORS؛ يمكن للاستيراد المحلي المدعوم لمرة واحدة استخدام منتقي الملفات.
تستخدم مقارنة SVG عينات محلية من `tmp/svg_input` و`tmp/svg_dynamic_tests/`؛ يتجاهل Git خرج `tmp/`.

يجهز التثبيت أعلاه Chromium لاستخراج HTML في Node؛ تستخدم واجهة اختبارات الإطارات Chrome أو Chromium أو Edge المحلي،
واضبط `CHROME_EXECUTABLE` إن فشل الاكتشاف التلقائي. استخدم مساحة العمل وواجهات الملفات المحلية على جهاز التطوير فقط.

## تصحيح تحويلك الخاص

- بعد تعديل `packages/*/src` يستخدم خادم التطوير مصادر workspace دون بناء مسبق.
- أعد إنتاج المشكلة بالصفحة واحفظ أصغر مدخل كبيانات اختبار للحزمة المعنية.
- شغل اختبارات حزمة واحدة: `pnpm --filter @galacean/lottie-ir test`.
- لتفاصيل الصفحات وواجهات الدفعات والمجلدات راجع في المستودع
  [web-packages README](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md).

عند وجود فرق راجع [البيئات والقيود](../runtime-and-limits/) أولاً ثم طابق العقد في [مرجع API](../../api/).
