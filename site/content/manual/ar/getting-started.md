# البدء

يوفر Design Bridge مكتبات تحويل TypeScript قابلة للتركيب. اختر الحزمة حسب صيغة المدخل، واستخدم Animation IR كصيغة وسيطة مشتركة.

## التثبيت

يلزم Node.js 24 أو أحدث. يمكن تثبيت الحزم المطلوبة منفردة؛ يستخدم تطوير المستودع pnpm 10.

```bash
pnpm add @galacean/lottie-ir @galacean/ge-ir
```

## التحويل الأول

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` كائن تحريك Lottie الخاص بك. افحص diagnostics قبل حفظ النتيجة أو تشغيلها.

## أي حزمة أستخدم

| المدخل | الهدف | الحزمة |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie-ir` + `@galacean/ge-ir` |
| SVG | GE أو IR أو طبقات ثابتة | `@galacean/svg2ir` |
| GE موجود | DSL / IR قابل للتحرير | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| مظلل أجزاء GLSL | GE | `@galacean/shader2ge` |

## ترتيب القراءة المقترح

1. [مسارات التحويل](../conversion/): تعرف على الحزم الثماني والمسارات المتاحة واختر ما تحتاجه.
2. [نموذج Animation IR](../animation-ir/)، [إنشاء Animation IR](../author-animation-ir/): افهم نموذج البيانات المشترك.
3. [Lottie وSVG](../import-animation/)، [المظلل إلى GE](../shader-to-ge/)، [ملفات التصميم والويب](../design-to-ge/): اختر المسار حسب المدخل.
4. [تحرير DSL](../dsl-editing/)، [التحرير المحافظ](../fidelity-editing/): تعلم التحرير ذهاباً وإياباً بين GE ↔ IR ↔ DSL.
5. [أفضل الممارسات](../best-practices/)، [استكشاف الأخطاء](../troubleshooting/): طبق التوصيات وحدد المشكلات حسب أعراضها.
6. [مساحة العمل المحلية](../playground/)، [البيئات والقيود](../runtime-and-limits/): جرب التصحيح المباشر وافهم حدود التشغيل.

يمكنك أيضاً مراجعة عقد مدخل [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/) مباشرةً.
