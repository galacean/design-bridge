# التحرير المحافظ

احفظ DSL القابل للتحرير مع ملف الحفظ المرافق المطابق. يسجل المرافق بيانات المصدر والخرائط التي لا يمكن تمثيلها مباشرة في DSL.

![يُحوّل GE إلى IR وDSL؛ يُحفظ DSL مع بيانات حفظ DSL المطابقة. بعد التحرير يُعاد إنشاء IR، وتُوفّق بيانات حفظ GE أولاً ثم يُصدّر GE.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/XYBZRY_nkswAAAAAQIAAAAgADuimAQFr/original)

## الذهاب والإياب بين IR وDSL

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// حرر editable.dsl واحتفظ بـeditable.preservedData.
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

يجب أن يقترن [IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/) بملف DSL الذي أنتجه. لا تخلط المرافق بين المشاهد. لا تعدل المحولات المدخل.

## حفظ مصدر GE

يعيد GE → IR قيمة `GEToIRPreservedData` الخاصة به. يحفظ التطبيق مرافقي GE وDSL منفصلين ويعيد بيانات GE عند IR → GE؛ إن عدل IR فوفق أولاً عبر `updateGEToIRPreservedData`، راجع [دليل DSL](../dsl-editing/). لا تعالج حزمة DSL مرافق GE.

يمكن حفظ عناصر GE الخاصة وقت التشغيل ومسارات المكونات والمواد والوسائط وإعدادات رسم الجسيمات في هذا المرافق.
حفظ الحمولة لا يعني إمكانية تحرير هذه الحقول عبر IR أو DSL؛ يظل التشغيل بحاجة للإضافات المطابقة.
عند وضع مصدر جسيمات في تركيبة جديدة، مرر نتيجة الاستيراد الأصلية وخريطة المعرّفات في `convertIRToGE` عبر `sources`، ليوفق التصدير المصادر.

## حدود التحرير

تصدر التعديلات غير المدعومة القابلة للتعافي تشخيصات؛ وقد يرمي DSL أو IR غير الصالح أو المرافق غير المطابق استثناء. اقرأ التشخيصات وافحص الرسم الفعلي؛ النجاح لا يعني تطابق البكسلات.
