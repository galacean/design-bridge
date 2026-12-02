# استكشاف الأخطاء وإصلاحها

ابحث حسب العارض. اقرأ التشخيصات أولاً؛ إنها شرح المحول المباشر لما تغير ولماذا.

## مرجع التشخيص السريع

| المصدر | المكان | ما يفحص |
| --- | --- | --- |
| `lottie2ir`، `ge-ir`، `dsl-ir` | `diagnostics[]` | `severity`، `action`(`normalized` / `approximated` / `dropped` / `unsupported`)، `path` |
| `svg2ir` | `warnings[]` | ميزات SVG المخفضة أو المحذوفة |
| `shader2ge` | `diagnostics[]` | `code` و`severity`؛ **عالج error أولاً** |
| `figma2ge` | `issues[]` | تحذيرات وأخطاء و`debugMap` لتحديد العقد |
| `html2figma` | `diagnostics`، `validation` | موارد مفقودة والتحقق من بنية الملف |
| `animation-ir` | `validateIRScene`: `errors` / `warnings` | رموز ثابتة `code` و`path` و`layerId` |
| `dsl-ir` | `validateDSL`: `errors` / `warnings` | `code` و`path` و`layerId` |

## فشل التحويل (استثناء)

| العارض | السبب المحتمل | المعالجة |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON` و`ZIP_PARSE_FAILED` و`ZIP_JSON_NOT_FOUND` و`IR_VALIDATION_FAILED` و`CONVERT_PIPELINE_FAILED` | ميز عبر `error.code` واقرأ `details`؛ يجب أن يتضمن ZIP ملف Lottie JSON |
| استثناء DSL → IR | DSL غير صالح أو حفظ غير مطابق | نفذ `validateDSL` وتأكد أن `preservedData` من المشهد نفسه |
| استثناء IR → GE للجسيمات | غياب بيانات GE موثوقة | أعد `preservedData` المطابق أو وفر الاستيراد الأصلي وخريطة معرّفات النسخ عبر `sources` |
| استثناء وضع `particleSources` | هندسة هدف أو ربط مصدر غير صالح | عقدة جسيمات ورقية جذرية ووضع ثابت وتحجيم XY متناسب، وربط نظام واحد أو مجموعة مترابطة كاملة |
| استثناء GE → IR | غياب تركيبة البداية أو بيانات لازمة غير صالحة | افحص `compositions` في JSONScene |
| فشل فك `.fig` | ليس Figma ZIP أو ضغط تالف | تأكد من `canvas.fig` وافحص بـ`make verify-fig` |

## ينجح التحويل لكن النتيجة خاطئة

| العارض | السبب | المعالجة |
| --- | --- | --- |
| صور أو خطوط IR/GE لا تظهر | مسارات نسبية غير محلولة؛ لا يقرأ التحويل الموارد | وفر `resourceBaseUrl` مطلقاً أو ZIP / Data URL ورتب التحميل وقت التشغيل |
| الخط مختلف عن التصميم | يعتمد خط النظام على البيئة | وفر الخط؛ يظهر تحذير `IR_ASSET_FONT_SYSTEM_PORTABILITY` |
| تأثير مفقود أو مشوه | تشخيص `dropped` / `approximated` / `unsupported` | حدد عبر `path` وعدل التصميم أو اقبل التقريب |
| فقد خصائص بعد ذهاب وإياب GE | غياب بيانات GE أو عدم توفيقها بعد تحرير IR | مرر `preservedData` وإن عدل IR فنفذ `updateGEToIRPreservedData` أولاً |
| تعديل DSL بلا أثر | تحرير لا يدعمه الرجوع (إضافة طبقات أو تغيير نوع) | راجع `onWarning` وعالجه في IR |
| ترتيب طبقات خاطئ | اعتبار المصفوفة ترتيب الحجب | يستخدم IR ترتيب المصفوفة، وDSL قيمة `position.z` الأولية |
| زمن خاطئ | خلط الثواني والإطارات | IR بالإطارات ومعدل مستقل لكل تركيبة؛ DSL وGE بالثواني |
| مدة مختلفة | اختلاف `endBehavior` بين التركيبة والطبقة | اضبط `loop` / `freeze` / `destroy` صراحةً |
| الرسم مختلف رغم نجاح التحقق | سلامة البنية لا تعني تطابق البكسلات | افحص الخطوط والموارد والإصدارات في المشغل المستهدف |
| أشكال SVG الثابتة مفقودة في Node | التنقيط يحتاج SVG وCanvas بالمتصفح | صدر في المتصفح وافحص التحذيرات وحد أبعاد عمل `rasterScale` |
| نص Lottie غير قابل للتحرير | تحولت المحارف المضمنة المدعومة إلى أشكال | احتفظ بمصدر نص بخط وافحص تشخيصات رجوع المحارف |

## المظلل

| العارض | المعالجة |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | استخدم GLSL ES 1.0: ‏`varying` و`gl_FragColor` و`texture2D` |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | وفر `main()` يكتب `gl_FragColor`، أو وفر `mainImage` |
| خطأ تجميع المظلل عند التشغيل | لا يجمع المحول GLSL بالكامل؛ صحح الصياغة والدقة بالجهاز المستهدف |
| التجاوز الخارجي بلا أثر | افحص `UNIFORM_OVERRIDE_*`؛ استبدل `vec2`/`vec3` بـ`vec4` |
| الخامة بيضاء | `TEXTURE_FALLBACK_USED`: افحص العنوان وCORS وشكل المدخل |

## HTML → Figma

| العارض | المعالجة |
| --- | --- |
| فشل استخراج Node | تأكد من تثبيت Playwright Chromium وافحص `timeoutMs` و`maxInputBytes` |
| مورد مفقود | راجع `RESOURCE_NOT_FOUND` ووفر الموارد المحلية عبر ZIP / VirtualProject |
| نقص محارف عند تصدير `.fig` بالمتصفح | وفر بايتات `fonts` المطابقة أو إذن Local Font Access؛ يفحص المتصفح التغطية افتراضياً |
| اختلاف قياس النص بين البيئتين | كلتاهما تدعم مسارات المحارف؛ طابق العائلة والوزن والنمط والبايتات والتشكيل وافحص التحذيرات |
| أصبح النص صورة | راجع `TEXT_RASTERIZED`؛ يفقد emoji الملون والأنماط الاصطناعية المفعلة قابلية تحرير النص |
| تغير التخطيط بعد الاستيراد | افتراضي `.fig` هو `snapshot`؛ فعل `auto-layout` فقط لاستنتاج تخطيط متدفق |
| لا يظهر التحريك | تلتقط الحزمة الصفحة فقط ولا تستعيد التحريك أو التفاعل |

## البيئة والبناء

| العارض | المعالجة |
| --- | --- |
| رفض التثبيت | يفرض المستودع pnpm؛ يلزم Node 24+ وpnpm 10+ |
| لا تظهر أصول GE/DSL/Lottie | اكتب عناوين HTTP(S) JSON في `web-packages/tests/fixtures/<format>/urls.txt` وافحص CORS وأخطاء القائمة |
| واجهات Node في المتصفح | استخدم المداخل الفرعية browser وتجنب مسار Playwright |

إن تعذر تحديد السبب، احفظ أصغر مدخل والتشخيصات وإصدارات الحزم، وأعد إنتاجه في مساحة العمل ثم [قدم بلاغاً](https://github.com/galacean/design-bridge/issues).
يمكنك أيضاً مراجعة [البيئات والقيود](../runtime-and-limits/).
