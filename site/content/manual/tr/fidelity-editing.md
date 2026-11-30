# Koruyarak düzenleme

Düzenlenebilir DSL'yi eşlik eden koruma verisiyle eşleşmiş saklayın. Eşlik eden koruma verisi, DSL'ye yansıtılırken doğrudan ifade edilemeyen kaynak verileri ve eşlemeleri kaydeder.

![GE, IR ve DSL’ye dönüştürülür; DSL ile DSL koruma verisi eşleşmiş olarak saklanır. Düzenlemeden sonra IR’ye geri yazılır; önce GE koruma verisi uzlaştırılır, sonra GE dışa aktarılır.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/r_7qSK7gm78AAAAAQIAAAAgADuimAQFr/original)

## IR ve DSL gidiş dönüşü

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// editable.dsl verisini düzenleyin, editable.preservedData verisini koruyun.
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/) onu üreten DSL ile eşleşmelidir. Farklı sahnelerin koruma verilerini karıştırmayın. Dönüştürücüler girdiyi değiştirmez.

## GE kaynak verisini koruma

GE → IR kendi `GEToIRPreservedData` verisini döndürür. Uygulama GE ve DSL koruma verilerini ayrı tutar; IR → GE'de GE verisini geri verir. IR düzenlendiyse önce `updateGEToIRPreservedData` ile uzlaştırın; bkz. [DSL kılavuzu](../dsl-editing/). DSL paketi GE koruma verisini işlemez.

GE'ye özgü çalışma öğeleri, bileşen izleri, materyaller, medya ve parçacık çizim ayarları bu koruma verisinde korunabilir.
Yükün korunması, bu alanların IR veya DSL üzerinden düzenlenebildiği anlamına gelmez; oynatma uyumlu eklentiler ister.
Yeni kompozisyona parçacık kaynağı yerleştirirken `convertIRToGE` içindeki `sources` ile özgün içe aktarımı ve kimlik eşlemesini verin; dışa aktarım kaynakları uzlaştırır.

## Düzenleme sınırları

Kurtarılabilir desteklenmeyen düzenlemeler tanı üretir; geçersiz DSL, IR veya eşleşmeyen koruma verisi hata fırlatabilir. Tanıları ve gerçek çizimi kontrol edin; başarılı dönüş aynı piksel demek değildir.
