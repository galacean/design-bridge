# دليل تحرير DSL

DSL هو JSON لتحرير البشر والنماذج، بزمن **بالثواني** وألوان كسلاسل وتحريك بمنحنيات مقطعية؛ أسهل قراءة وكتابة من Animation IR.
يوفر `@galacean/dsl-ir` التحقق والتحويل ثنائي الاتجاه مع IR. راجع أنواعاً مثل [Composition](../../api/dsl-ir/current/Composition/)،
والتعريف المرجعي هو [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts).

## بنية الوثيقة

تتكون وثيقة DSL من `meta` و`layers`:

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // ثوانٍ
    fps: 30,
    width: 750,
    height: 400,
    loop: true,
    background_color: '#101020',
  },
  layers: [{
    id: 'title',
    name: 'title',
    type: 'text',
    width: 400,
    height: 60,
    description: { self: 'Title text', composite: 'Title text' },
    position: {
      a: true,
      animation: [{
        t: [0, 1], // بداية المقطع ونهايته بالثواني
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // منحنى بيزيه تكعيبي
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- أنواع الطبقات: `null` (عقدة تحويل)، `layer` (صورة تحتاج `asset`)، `text` (تحتاج `text`)، `particle` (تحتاج `particle`).
- يمثل `{ a: false, value }` قيمة ثابتة و`{ a: true, animation: [...] }` تحريكاً مقطعياً. قد تختلف نهاية مقطع عن بداية التالي،
  لتمثيل إعادة ضبط فورية.
- تحدد **القيمة الأولية** لـ`position.z` ترتيب الطبقات الشقيقة؛ الأكبر أعلى. لا يحدد ترتيب المصفوفة الحجب.
- يمكن حذف `time_range` و`rotation` و`scale` و`anchor` و`opacity`. يستخدم الرجوع المحافظ قيم المصدر والتحويل الجديد القيم الافتراضية.
- أصل النص المحلي هو تقاطع نقطة المحاذاة الأفقية وخط أساس السطر الأول؛ لا تضيف الأبعاد إزاحة. يجري التحويل بإزاحة حدود نص IR مع حفظ تحويل الأب،
  وتطبق نقطة ارتكاز النص مرة واحدة فقط.

## تحقق أولاً ثم حول

يقبل `validateDSL` أي مدخل ولا يرمي استثناء، ويعيد `result` (`'pass'` أو `'fail'`) و`errors` و`warnings`:

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

لكل مشكلة `code` ثابت ومسار JSON ‏`path` و`layerId` اختياري. يجب أن يمر التحرير اليدوي وخرج النموذج بهذه الخطوة أولاً؛
أعد `errors` كما هي للنموذج ليتولى التصحيح الذاتي.

## الإنشاء من الصفر

لا يحتاج DSL الجديد إلى بيانات حفظ:

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

يلبي `scene` الناتج عقد Animation IR؛ يمكن المتابعة عبر `convertIRToGE`.

لإنشاء مسودة DSL من نص أو صورة، راجع [مثال KiwiBeat](../kiwi-beat/).

## تحرير مشهد موجود

صدر DSL من IR واحفظ `preservedData` مع DSL:

```ts
import { convertIRToDSL } from '@galacean/dsl-ir';

const { dsl, preservedData } = convertIRToDSL(scene);
const edited = structuredClone(dsl);

edited.layers[0].opacity = { a: false, value: 0.5 };

const result = convertDSLToIR(edited, {
  preservedData,
  onChange: change => console.info(change.kind, change.op, change.field),
  onWarning: warning => console.warn(warning.code, warning.message),
});
```

- يبلغ `onChange` عن التعديلات المطبقة و`onWarning` عن المتجاهلة بأمان (إضافة طبقات أو تغيير النوع). لا توقف التحذيرات التحويل.
- يمكن حفظ `preservedData` بواسطة `JSON.stringify`، لكن لا تعدل بنيته الداخلية أو تعتمد عليها.
- يدعم الرجوع المحافظ تحرير حقول الطبقات الموجودة وحذفها وإعادة ترتيبها تحت الأب نفسه.
- توسع التركيبات الفرعية في DSL؛ تحرر النسخ المشتركة طبقة المصدر نفسها. تحفظ القيمة الأصلية عند تعارض تعديلات الحقل ويصدر تحذير.
- يرمي DSL غير الصالح أو بيانات الحفظ غير المطابقة أو تعديل الموضع الذي يفقد عمق المصدر استثناء. احتفظ بآخر مشهد صالح عند الخطأ واستبدله بعد النجاح فقط.

## التركيب مع GE

عند تحرير GE تكون بيانات حفظ GE وDSL **مستقلة**. بعد إنتاج IR جديد من DSL وفق بيانات GE قبل التصدير:

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);
const edited = structuredClone(editable.dsl);

edited.meta.duration = 4;

const updated = convertDSLToIR(edited, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, updated.scene, imported.preservedData);
const output = convertIRToGE(updated.scene, { preservedData: gePreserved });
```

يؤدي إغفال `updateGEToIRPreservedData` إلى عدم اتساق بيانات GE المرافقة مع IR المعدل.

## طبقات الجسيمات

الجسيمات طبقات عادية من `type: 'particle'`، ويمكن تحرير `options` (`maxCount` و`startLifetime`) و`emission`
(`rateOverTime`، `bursts`).

- تستخدم الأرقام جزءاً من GE ‏`NumberExpression`: قيمة ثابتة أو مجال عشوائي. تسقط منحنيات IR مع تشخيص، وتحفظ البيانات المرافقة الحقول غير المعدلة.
- تقاس `startLifetime` وأوقات الدفقات وفواصلها بالثواني، و`rateOverTime` بالجسيمات في الثانية؛ يحول المحول وفق معدل إطارات تركيبة IR الحاوية، بما فيها الفرعية.
- حذف `burst.cycles` أو جعله `0` يعني تكراراً مستمراً؛ اضبط `cycles: 1` للإطلاق مرة واحدة. عند التكرار يجب أن تكون `interval` (بالثواني) أكبر من 0.
- `shape` هندسة باعث للقراءة فقط يوفرها محول المصدر لفهم النموذج؛ لا تكتبها يدوياً.
- تُحفظ إعدادات العارض والخامات وحقول GE الخاصة في بيانات حفظ GE؛ يتطلب تصدير الجسيمات ملف GE مرافقاً موثوقاً للمشهد الأصلي أو لكل مصدر وضع أدناه.

## تركيب مصادر الجسيمات

يمكن بواسطة `particleSources` وضع أنظمة جسيمات موجودة وطبقات عادية في DSL هدف كامل.
في المثال `fullDSL` وثيقة هدف تم التحقق منها، تضم عقد جسيمات ورقية جذرية بمعرّفات `target-particle`؛
و`particleGE` مصدر GE 3.6 موثوق؛ يجب أن تكون تركيبة الجسيمات مكتفية ذاتياً:

```ts
import { convertDSLToIR, convertIRToDSL } from '@galacean/dsl-ir';
import { convertGEToIR, convertIRToGE } from '@galacean/ge-ir';

const particle = convertGEToIR(particleGE, { frameRate: 30 });
const source = convertIRToDSL(particle.scene);
const sourceLayer = source.dsl.layers.find(layer => layer.type === 'particle' && layer.parent == null);

if (sourceLayer === undefined) {
  throw new Error('The source needs a root particle layer');
}
const converted = convertDSLToIR(fullDSL, {
  particleSources: [{
    preservedData: source.preservedData,
    layers: { 'target-particle': sourceLayer.id },
  }],
});
const exported = convertIRToGE(converted.scene, {
  sources: converted.sourceInstances?.map(({ idMap }) => ({ ...particle, idMap })),
});
```

- يطابق `layers` معرّفات DSL الهدف مع المصدر. يضع كل مدخل نظاماً أو مجموعة مصدر كاملة في تركيبة فرعية IR مستقلة؛
  أبق الأنظمة المترابطة معاً واستخدم مدخلات مختلفة للوضع المتكرر.
- يجب أن يكون الهدف عقدة جسيمات ورقية جذرية بموضع ثابت ودوران حول Z فقط وتحجيم XY متناسب و`scale.z = 1`.
  يجب أن تتشارك أنظمة المدخل الواحد أبعاد الهدف وتحويل الوضع نفسه.
- تلائم أبعاد الهدف وموضعه منطقة المصدر بتناسب ودون قص؛ يحدد `position.z` التراكب مع الطبقات العادية.
  يختار `authoringBounds` الاختياري منطقة المصدر؛ الافتراضي كامل لوحة المصدر.
- يطبق الدوران والتحجيم على الغلاف ولا يعدلان باعث المصدر؛ صفّر هذين الحقلين قبل استنساخ طبقة المصدر لتخطيط جديد.
  تستمر تعديلات الاسم والعتامة والزمن ومعاملات الجسيمات القابلة للتحرير في تحديث IR المصدر.
- يمدد حذف `time_range` الجسيمات وأسلافها لمدة المضيف مع إبقاء الأوقات الصريحة؛ يتحكم `meta.duration` بنافذة تشغيل المضيف.
- للمصادر المتعددة، أقرن `sourceIndex` / `idMap` المعادة بنتيجة استيراد GE الأصلية ذات الفهرس المقابل.
  يستعيد تصدير GE حمولة المصدر ويوفقها عبر `sources`؛ لا تقرأ حزمة DSL بيانات GE المرافقة.

يكيف وضع مصادر GE الحركة في الفضاء العالمي ويفعل تعويض حجم الصور المتحركة افتراضياً. افحص `GE_PARTICLE_SIZE_COMPENSATION`،
و`GE_PARTICLE_TEXTURE_FILL_MISSING` و`GE_PARTICLE_DEPTH_CLIPPED` والتشخيصات الأخرى.
يمكن ضبط `sizeCompensation` لكل مصدر على `false` أو معامل موجب ثابت؛ يوفر `particleTextureFills` وفق معرّف مكون ParticleSystem الأصلي
قيماً مسبقة الحساب لتجاوز متوسط العتامة. راجع
[دليل جسيمات GE](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配).

## أخطاء شائعة

| العارض | السبب | المعالجة |
| --- | --- | --- |
| لم يتغير ترتيب الطبقات | يرتب DSL عبر `position.z` وليس المصفوفة | عدل `position.z` الأولي |
| لم تظهر طبقة جديدة | الرجوع المحافظ لا يدعم إضافة طبقات | راجع `onWarning` وأضفها من IR |
| استثناء عدم تطابق الحفظ | `preservedData` من مشهد آخر | احفظه مع DSL المطابق |
| فشل تحقق حجم الخط | يجب أن يزيد `size` و`line_height` عن 0 | صحح القيم |

تابع [التحرير المحافظ](../fidelity-editing/) أو عد إلى [أفضل الممارسات](../best-practices/).
