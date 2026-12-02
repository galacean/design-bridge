# ملفات التصميم وصفحات الويب

يغطي الفصل اتجاهين مستقلين عن Animation IR: ‏HTML/CSS → Figma ‏(`@galacean/html2figma`)، وFigma `.fig` → GE ‏(`@galacean/figma2ge`).
يجب ربطهما صراحةً؛ ليس هناك مسار تلقائي بلا فقد.

## HTML / CSS → Figma

### اختيار المدخل

| البيئة | مسار الاستيراد | الوصف |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` أو `/node` | يعتمد على Playwright Chromium ويمكنه قراءة ملفات محلية |
| المتصفح | `@galacean/html2figma/browser` | يعتمد على iframe و`Document` دون Node.js |
| ZIP في المتصفح | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| إخراج المتصفح | `@galacean/html2figma/browser/clipboard`، `/browser/file` | الحافظة وتنزيل `.fig` |

### Node.js: ملف HTML → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

نفذ `pnpm exec playwright install chromium` أولاً في المشروع المستخدم. يحفظ `extractSceneDocument` تشخيصات الاستخراج،
ويعيد `extractScene` جذر المشهد فقط؛ يقبل كلاهما سلسلة HTML حين تكون الوسيطة الثانية `true`.
يؤدي فشل التحقق البنيوي إلى استثناء عند إنشاء الملف؛ افحص التحذيرات حتى بعد النجاح.

### المتصفح: سلسلة HTML أو ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

لا يحتاج مثال الأشكال هذا إعداد خطوط. يمكن لملف ZIP ‏`file` من منتقي الملفات توفير CSS وصور وخطوط محلية:

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

تبلغ `diagnostics` عن موارد المشروع المفقودة برمز `RESOURCE_NOT_FOUND`؛ واصل باستخدام `createFigmaFileFromSceneDocuments` نفسه
لتصدير `projectDocument`. يوفر مدخل Node الجذري دالة `extractSceneDocumentFromProject` الخاصة به.

### التخطيط والخطوط والحافظة

يستخدم `.fig` افتراضياً `layoutMode: 'snapshot'` لحفظ المواضع والأبعاد المقاسة؛ يستنتج `layoutMode: 'auto-layout'` تخطيطاً قابلاً لإعادة التدفق،
وقد يغير المظهر. يستنتج إنشاء الحافظة Auto Layout.

يدعم المتصفح ترميز مسارات المحارف الفعلية. وفر بايتات الخط المطابقة لـCSS الصفحة، أو في Chromium المدعوم
استخدم Local Font Access بإذن المستخدم وعبر HTTPS / localhost. يدعم `localFontAccess` القيم `auto` (افتراضي) و`disabled` و`required`.
إذا قرأت الخط إلى `fontBytes`:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

يجب أن تستخدم الوثيقة عائلة الخط ووزنه ونمطه نفسها، وأن تحمل خطوط CSS قبل الاستخراج.

| جهة تصدير `.fig` | الافتراضي عند نقص محارف مرئية | الخيار |
| --- | --- | --- |
| Node.js | تحذير وقد تستخدم محارف بديلة | يرفض `requireTextGlyphs: true` نقص المحارف |
| المتصفح | يرفض نقص المحارف المطلوبة | يسمح `requireTextGlyphs: false` برجوع النص القابل للتحرير |

السماح بالبديل لا يضمن الظهور أو تطابق التخطيط في Figma. يمكن التقاط emoji الملون في نص أفقي من اليسار لليمين كصورة؛
كما يحول إعداد `rasterizeSyntheticText: true` أثناء الاستخراج أنماط الخطوط الاصطناعية المدعومة إلى صور ويبلغ عن `TEXT_RASTERIZED`؛
ولا تعود هذه المقاطع قابلة للتحرير كنص.

جهز بيانات الحافظة أولاً، ثم اكتبها في استدعاء النقر على الزر:

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` زر يوفره التطبيق؛ تظل الكتابة خاضعة لأذونات الحافظة والسياق الآمن.
يجهز `createCurrentFigmaClipboard` في Node البيانات بشكل غير متزامن؛ ينفذ التطبيق المضيف الكتابة الفعلية للحافظة.

### سياسات الأمان

يشغل استخراج HTML محتوى غير موثوق أو موثوقاً جزئياً:

| السياسة | القيم | المعنى |
| --- | --- | --- |
| المتصفح `scriptPolicy` | `disabled` / `sandboxed` (افتراضي) / `trusted` | لا تشغيل / iframe معزول / صلاحيات المستدعي |
| Node `scriptPolicy` | `trusted` (افتراضي) / `disabled` | هل تشغل برامج المدخل |
| Node `networkPolicy` | `allow` (افتراضي) / `offline` | هل تحجب طلبات HTTP(S) |
| Node `maxInputBytes`، `timeoutMs` | افتراضياً 10 MiB و30 ثانية | حجم HTML المدخل ومهلة الاستخراج |
| المتصفح `timeoutMs`، `signal` | افتراضياً 60 ثانية و`AbortSignal` اختياري | المهلة والإلغاء؛ لا يوجد `maxInputBytes` |

وضع Node دون اتصال **لا** يعزل الوصول للملفات المحلية ولا يتحكم في إنشاء الملفات أو الحافظة لاحقاً.
يعطل `disabled` في المتصفح البرامج فقط ولا يحجب طلبات الصور والخطوط؛ وقد تطلب البرامج المعزولة موارد خارجية أيضاً.
عالج الصفحات غير الموثوقة في عملية معزولة بحدود موارد وقيود ملفات وشبكة على مستوى النظام؛ لا تضع أسراراً أو عناوين داخلية في الصفحة.

### التحقق والنتائج المتوقعة

- يتحقق الإنشاء من مدخلات ZIP ومراجع العقد وفهارس blob وبصمات الصور؛ افحص `validation` دائماً.
- افحص بنية ملفات `.fig` الموجودة من جذر المستودع بواسطة `make verify-fig FILE="/absolute/path/design.fig"`.
- الناتج **لقطة صفحة**: النص المدعوم قابل للتحرير، لكن تفاعلات JS وحركات CSS ومنطق التطبيق لا تستعاد؛ يدعم جزءاً من Flex/Grid والتدرجات والظلال والتمويه وحدود الجداول.
- يمكن التقاط SVG المضمن وبكسلات Canvas القابلة للقراءة وصور الفيديو الثابتة؛ لا تلتقط إطارات الفيديو الجاري.
  يحدد `IMAGE_CAPTURE_MISSING` و`BACKGROUND_IMAGE_CAPTURE_MISSING` البكسلات المفقودة.
- يدعم المتصفح وNode إنشاء المحارف، لكن تحليل الخطوط وتشكيلها وبدائلها والأذونات قد تختلف؛ وقد لا يطابق النص المعقد أو المختلط أو الرأسي أو من اليمين لليسار المصدر.
- يحدث تصدير الملفات في Node مصادر خطوط عقد المشهد الممرر؛ انسخ المشهد أولاً للحفاظ على أساس ثابت.
- سلامة البنية لا تعني تطابق البكسلات؛ يوصى بفحص سريع في Figma الأصلي قبل النشر.

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- يدعم `decodeFigFile` مدخلات ZIP من نوع stored / deflate وبيانات deflate / zstd داخل `canvas.fig` ويعمل في المتصفح.
- يدعم `ConvertOptions` كلاً من `compositionName` و`compositionDuration` و`includeInvisibleNodes`.
- `result.scene` مشهد GE JSONScene مبسط؛ يحتفظ `result.debugMap` بخريطة عقد Figma إلى عناصر GE لتحديد المشكلات.
- يتضمن `result.issues` تحذيرات وأخطاء وقد يعيد المحول مشهداً مع المشكلات؛ فراغ issues **لا** يعني حفظاً كاملاً.
- لا يدعم تفاعلات النماذج الأولية أو قراءة الملفات عبر Figma URL / API؛ يجب أن يقدم المستدعي بايتات `.fig`.
- الحزمة قيد التطوير: تقرب أو تحذف Auto Layout والتأثيرات والنص والمكونات. تأكد من ترخيص أصول `.fig` قبل الاختبار العام.

## الربط: الويب → Figma → GE

لا يوجد مسار بخطوة واحدة: استخدم `html2figma` للحصول على بايتات `.fig`، ثم فكها وحولها كما سبق. لكل مرحلة تشخيصاتها وقيودها؛
وتتراكم الفروق. افحص `validation` و`issues` للصفحات المهمة وعاينها في GE Runtime. قبل الربط استخدم صفحات ممثلة
للتأكد من أن `.fig` يمكن قراءته بواسطة `decodeFigFile`.

للتجربة المباشرة استخدم صفحتي `/html2figma` و`/figma2ge` في مساحة العمل؛ راجع [مساحة العمل المحلية](../playground/).
