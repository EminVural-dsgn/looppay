# LoopPay

[Demo](https://looppay-iota.vercel.app/) · [Akıllı sözleşme](./contracts/LoopPay.sol) · [Monad Testnet üzerinde incele](https://testnet.monadscan.com/address/0xf51ca4995b5c066943a4f561b58d5d4913b1daa7)

Kahve alırken kazandığımız puanı neden hemen yanımızdaki sinemada kullanamıyoruz?

Monad Blitz Kayseri'de bu sorudan yola çıktık. LoopPay, farklı yerel işletmelerin ortak bir sadakat programı yürütmesini sağlıyor. Müşteri bir sonraki alışverişinde indirim kazanıyor. İşletmeler de birbirlerinin müşterilerine ulaşabiliyor.

## Bir kahveden üç duraklı tura

Demoda Kayseri Kahve Evi, Erciyes Sinema ve Meydan Gurme Restoran adlı üç örnek işletme var. Her birinde etiket fiyatı 0,20 MON. Standart havuz katkısı %25 olduğunda kahve için yapılan ödeme şöyle dağılıyor.

| Pay | Tutar | Ne için kullanılıyor? |
| --- | ---: | --- |
| Kahveci | 0,150 MON | İşletmenin doğrudan aldığı tutar |
| LoopKredi | 0,035 MON | Müşterinin başka bir işletmede kullanabileceği kredi |
| Tur ödülü | 0,015 MON | Üç farklı işletme tamamlandığında dağıtılacak pay |
| **Toplam** | **0,200 MON** | |

Sıfır krediyle başlayan bir müşteri kahveden sonra sinemaya giderse bilet için 0,165 MON öder. **Videodaki bilet neden 0,13 MON?** Kayıtta cüzdanın önceki alışverişten kalan kredisi de var. Kahvenin ardından toplam 0,07 MON kredi bilet fiyatından düşüyor. Tutarlar ağ ücretlerini içermiyor.

Müşteri üç farklı işletmede ödeme yaptığında sözleşme o tur için biriken ödülün yaklaşık üçte ikisini müşteriye iade ediyor. Kalanı üç işletme arasında eşit paylaştırıyor. Aynı işletmeye tekrar gitmek yeni bir durak sayılmıyor.

## Neden Monad?

İşletmelerin aynı bakiyeyi ve aynı indirim kurallarını kullanması gerekiyor. LoopPay'de bu kayıtları Monad Testnet üzerindeki bir Solidity sözleşmesinde tutuyoruz. POS, ödenecek tutarı sözleşmeden okuyor. Ödeme sırasında sözleşme tutarı tekrar hesaplıyor, kredi kullanımını kontrol ediyor ve tur tamamlanmışsa payları aynı işlemde dağıtıyor.

Örneğin kahveden hemen sonra krediyi yine kahvecide kullanmayı denediğimizde işlem sözleşme tarafından reddediliyor. Kredi, son kazanıldığı işletmede kullanılamıyor ve tek alışverişte etiket fiyatının en fazla yarısını karşılayabiliyor.

## Diğer özellikler

- **Happy Hour.** İşletme sahibi veya ağ yöneticisi havuz katkısını elle artırabiliyor. 0,20 MON tutarındaki alışverişte oran %25'ten %40'a çıktığında yeni kredi 0,035 MON'dan 0,056 MON'a yükseliyor. İşletmenin doğrudan aldığı tutar ise 0,15 MON'dan 0,12 MON'a düşüyor.
- **LoopAI.** Kural tabanlı rota asistanı, yazılan istekteki anahtar kelimeleri işletmelerle eşleştiriyor. Önerilerde kredi bakiyesini, ziyaret edilen durakları ve işletmelerin katkı oranlarını kullanıyor.
- **Kredi transferi.** Müşteri kullanılmamış kredisini başka bir cüzdana gönderebiliyor.
- **Esnaf paneli.** İşletme bazında satışları, bonusları ve son işlemleri gösteriyor.

## Demo kapsamı

Bu bir test ağı prototipi. İşletmeler ve ürünler örnek senaryoya ait. Kredi, satış ve tur bilgileri bağlı sözleşmeden okunuyor. Demo kurulumunda üç işletme aynı tahsilat adresini paylaşabiliyor. İşletme bazındaki kayıtlar ayrı tutuluyor.

Proje gerçek ödemeler için tasarlanmadı. Yalnızca test ağı kullanın. Cüzdanınız güvenlik uyarısı verirse işlemi imzalamayın.

## Yerel kurulum

Node.js 20 veya üzeri ve npm ile proje dizininde çalıştırın.

```bash
npm ci
npm run dev
```

Tarayıcıda [localhost:3000](http://localhost:3000) adresini açın. Varsayılan ağ Monad Testnet (`10143`). Sözleşme adresi ve RPC ayarları [monadChain.ts](./src/lib/monadChain.ts) dosyasında yer alıyor.

Farklı bir kurulum için `.env.local` içinde `NEXT_PUBLIC_CONTRACT_ADDRESS` ve `NEXT_PUBLIC_RPC_URL` değişkenlerini tanımlayabilirsiniz. Tarayıcıda daha önce bir sözleşme seçtiyseniz üst menüdeki **Değiştir** seçeneğinden aktif adresi kontrol edin.

## Kod yapısı

| Dosya | İçerik |
| --- | --- |
| [LoopPay.sol](./contracts/LoopPay.sol) | Ödeme, kredi, işletme kaydı ve tur ödülü kuralları |
| [page.tsx](./src/app/page.tsx) | Next.js arayüzü, POS, rota asistanı ve esnaf paneli |
| [monadChain.ts](./src/lib/monadChain.ts) | Monad Testnet bağlantısı ve viem istemcisi |
| [loopPayArtifact.ts](./src/lib/loopPayArtifact.ts) | Sözleşmenin ABI ve bytecode bilgileri |
