# Başlarken

Design Bridge birleştirilebilir TypeScript dönüşüm kütüphaneleri sunar. Girdiye göre paket seçin; Animation IR ortak ara biçimdir.

## Kurulum

Node.js 24+ gerekir. Uygulamalar yalnız gerekli paketleri kurabilir; depo geliştirmesi pnpm 10 kullanır.

```bash
pnpm add @galacean/lottie2ir @galacean/ge-ir
```

## İlk dönüşüm

```ts
import { convertLottieToIR } from '@galacean/lottie2ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` Lottie animasyon nesnenizdir. Kaydetmeden veya oynatmadan önce diagnostics kontrol edin.

## Hangi paket gerekli

| Girdi | Hedef | Paket |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie2ir` + `@galacean/ge-ir` |
| SVG | GE, IR veya statik katmanlar | `@galacean/svg2ir` |
| Mevcut GE | Düzenlenebilir DSL / IR | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| GLSL parça gölgelendiricisi | GE | `@galacean/shader2ge` |

## Önerilen okuma sırası

1. [Dönüşüm yolları](../conversion/): sekiz paketi ve yolları tanıyıp gerekenleri seçin.
2. [Animation IR modeli](../animation-ir/), [Animation IR yazımı](../author-animation-ir/): ortak modeli anlayın.
3. [Lottie ve SVG](../import-animation/), [Gölgelendiriciden GE'ye](../shader-to-ge/), [Tasarım ve web](../design-to-ge/): girdiye göre yolu seçin.
4. [DSL düzenleme](../dsl-editing/), [Koruyarak düzenleme](../fidelity-editing/): GE ↔ IR ↔ DSL gidiş dönüşünü öğrenin.
5. [En iyi uygulamalar](../best-practices/), [Sorun giderme](../troubleshooting/): önerileri uygulayıp belirtileri inceleyin.
6. [Yerel çalışma tezgâhı](../playground/), [Ortamlar ve sınırlar](../runtime-and-limits/): canlı hata ayıklama ve çalışma sınırları.

Doğrudan [convertLottieToIR](../../api/lottie2ir/current/convertLottieToIR/) girdi sözleşmesine de bakabilirsiniz.
