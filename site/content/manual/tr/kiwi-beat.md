# KiwiBeat ile animasyon oluşturma

[KiwiBeat](https://galacean.github.io/kiwi-beat), metin, görsel veya ayrı katmanlardan düzenlenebilir DSL üreten bir
yapay zekâ aracıdır. Design Bridge ile DSL’yi doğrular ve Animation IR üzerinden Lottie JSON dosyaları ile Galacean
Effects (GE) sahnelerini dışa aktarır.

## Dört saniyelik bir hediye kutusu animasyonu oluşturun

Kutu yere inince hafifçe seker. Arkasında konfetiler düşer, önünde yıldızlar parlar ve son olarak bir düğme belirir.
[KiwiBeat deposundaki](https://github.com/galacean/kiwi-beat) kurulum adımlarını izleyin ve
[parçacık örnekleri](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md) arasından
`celebration-gift` örneğini çalıştırın.

Örnekte `prepare` dört görsel katmanını okur. Model yerine `make_raw.py` taslağı oluşturduğu için model anahtarı
gerekmez. Doğrulamadan sonra `check` sonucu `final.json` dosyasına yazar. Bunun yerine `generate` kullanırsanız elde
ettiğiniz `dsl.json` dosyasını da `convert` komutuna verebilirsiniz.

## İnişi yumuşatın

Doğrulanmış DSL’yi kopyalayın. `gift` katmanında `scale.animation` altında 0,53 saniyede birleşen iki bölümü bulun.
İlk bölümün `end` ve sonraki bölümün `start` değerlerini `[1.08, 0.92, 1]` yerine `[1.04, 0.96, 1]` olarak ayarlayın.
İlk bağlamı kullanarak yeniden doğrulayın ve dışa aktarın. Kutunun yere değdiğinde ne kadar sıkıştığına bakın.

## Çıktıları karşılaştırın

`preview/index.html` dosyasını açıp oynatıcılar arasında geçiş yapın. Hem `lottie.json` hem de `ge.json` kutuyu ve
düğmeyi gösterir. Konfeti ve parıltı parçacıkları yalnızca GE’de görünür. GE dosyası yoksa kaynağı bağlanmamış
parçacık katmanları için `skipped.ge` ve `particles.unbound` alanlarını kontrol edin.

Uygulamanızda [validateDSL](../../api/dsl-ir/current/validateDSL/) ile yapıyı denetleyin, ardından
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/) ile IR oluşturun. Normal katmanları
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) veya
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/) ile dışa aktarın. GE parçacıkları için kaynak sahneler ve
katman eşlemeleri de gerekir. [DSL düzenleme kılavuzuna](../dsl-editing/) bakın.

Üretim veya önizleme sorunlarını [KiwiBeat](https://github.com/galacean/kiwi-beat/issues) ekibine bildirin. Genel API
ile tekrarlayabildiğiniz dönüştürme hataları için [Design Bridge](https://github.com/galacean/design-bridge/issues)
ekibine en küçük DSL örneğini, paket sürümlerini ve tanılama bilgilerini gönderin.
