# Animation IR modeli

Animation IR, kaynaktan bağımsız bir 2B animasyon modelidir. `@galacean/animation-ir`, türler ve doğrulama için tek yetkili kaynaktır.

## Sahneler ve kompozisyonlar

[IRScene](../../api/animation-ir/current/IRScene/), kompozisyon listesini, giriş kompozisyonu kimliğini ve varlık kayıt defterini tutar. Kompozisyonlar katmanlara, katmanlar paylaşılan ön kompozisyonlara başvurabilir. Kimlikler kalıcıdır; çizim sırasını belirtmez.

## Zaman, koordinatlar ve animasyon

Katmanların zaman ve dönüşüm alanları ayrıdır. Özellikler sabit veya anahtar kareli olabilir. Dönüştürücüler, kaynak biçimin zaman ve koordinat anlamlarını IR'ye eşler; ham alanları doğrudan kopyalamayın.

## Doğrulama

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const report = validateIRScene(scene);
if (!report.valid) {
  console.error(report.errors);
}
```

Rapor, hataları uyarılardan ayırır. Taşınabilirlik veya boş içerik uyarıları modelin geçersiz olduğunu göstermez. Sahne oluşturmak için [Animation IR yazımı](../author-animation-ir/); diğer durumlarda [dönüşüm yolları](../conversion/) ile devam edin.
