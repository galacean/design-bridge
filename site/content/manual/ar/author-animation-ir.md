# إنشاء Animation IR

تنشئ المحولات معظم مشاهد IR، لكن إنشاؤها يدوياً يساعد على فهم النموذج ويفيد في بيانات الاختبار ومحولات المصادر المخصصة.
يبدأ هذا الفصل بمشهد أدنى ثم يضيف الطبقات والإطارات المفتاحية والأصول. تعتمد تعريفات الحقول على [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
و[مرجع API](../../api/?package=animation-ir).

## مشهد أدنى

يتكون `IRScene` من تركيبة البداية وقائمة التركيبات وسجل الأصول. قيمتا `format` و`schemaVersion` ثابتتان.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.1.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## الزمن والإحداثيات

- يقاس الزمن **بالإطارات**، ولكل تركيبة `frameRate` خاص بها. تعادل `60` إطاراً بمعدل 30 fps ثانيتين.
- تنشط الطبقة ضمن المجال نصف المفتوح `[inFrame, outFrame)`.
- الأصل أعلى اليسار، ويزداد X يميناً وY أسفل بالبكسل؛ الدوران بالدرجات، والمقياس معامل، والألوان RGBA في `0..1`.
- `position` موضع نقطة الارتكاز في إحداثيات الأب؛ و`anchor` مركز الدوران والتحجيم في إحداثيات الطبقة المحلية.
- يسرد مصفوف `layers` ترتيب الرسم من الأسفل للأعلى؛ يرث `parentId` التحويلات فقط ولا يغير ترتيب الرسم.

![الأصل أعلى اليسار، وX نحو اليمين وY نحو الأسفل. مجال نشاط الطبقة مغلق عند البداية ومفتوح عند النهاية؛ عند 30fps تعادل 60 إطاراً ثانيتين. position هو موضع anchor في إحداثيات الأب.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/UeKTQoLXhlwAAAAAQHAAAAgADuimAQFr/original)

## إضافة الطبقات

يحدد نوع الطبقة المحتوى المطلوب:

| النوع | المحتوى المطلوب |
| --- | --- |
| `solid` | `content.color`، `localBounds` |
| `image` | `content.assetId`، `localBounds` |
| `text` | `content` (بما فيه `fontAssetId`) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`، `content.clipToBounds` |
| `particle` | `content.maxParticles` و`content.startLifetime` (بإطارات التركيبة) و`content.emission` و`localBounds` |
| `null` | لا شيء؛ غالباً أب للتحويلات |

يضيف المثال خلفية بلون موحد ونصاً يتحرك لأسفل، ويسجل أصل خط نظام للنص:

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## الخصائص المتحركة

تتميز الخصائص المتحركة (`position` و`scale` و`rotation` و`opacity`) بواسطة `type`:

- `{ type: 'static', value }`: قيمة ثابتة.
- `{ type: 'keyframed', keyframes }`: تسلسل إطارات مفتاحية. ينتمي `frame` إلى **مجال إطارات التركيبة**، وليس إزاحة عن بداية الطبقة.
  يحدد `outTangent` للبداية و`inTangent` للنهاية التسهيل بين إطارين؛ ويحافظ `hold` على القيمة حتى الإطار التالي.

`anchor` ثابت، وكذلك النص وهندسة الأشكال والتعبئة والحدود؛ حركها عبر تحويل الطبقة المالكة.

## الأصول

تسجل الصور والخطوط في `scene.assets`، وتشير إليها الطبقات عبر `assetId` / `fontAssetId`. المصادر:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// تحفظ المصادر المضمنة mimeType وبيانات Base64 دون بادئة data:.
```

يجب أن يحل المحول العناوين النسبية وفق عنوان المصدر قبل كتابتها. تعتمد خطوط النظام على البيئة، لذا يصدر التحقق تحذير قابلية نقل.

## التحقق ومعالجة الأخطاء

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // يرمي IRValidationError عند الفشل ويضيق نوع input إلى IRScene عند النجاح
```

المشكلات الشائعة: معرّفات مكررة، ومراجع أصول أو تركيبات فرعية معلقة، ودورات آباء، وغياب `localBounds`، ومجالات زمنية غير صالحة.
يعيد `validateIRScene` جميع المشكلات دفعة واحدة وهو مناسب للمحررات؛ يناسب `assertIRScene` الإخفاق المبكر عند حدود الخدمة.
يؤكد نجاح التحقق سلامة البنية فقط، ولا يضمن تحميل الأصول أو تطابق البكسلات.

## الإخراج

يمكن تمرير IR صالح مباشرة إلى المحولات:

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

تابع [استيراد Lottie وSVG](../import-animation/) لتتعلم إنشاء IR بالمحولات.
