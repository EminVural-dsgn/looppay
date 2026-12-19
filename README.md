# LoopPay

**Live Demo:** [https://looppay-iota.vercel.app](https://looppay-iota.vercel.app)  
**Monad Testnet Contract (`10143`):** [`0xc8b159c1415b7424a30bc3ccca05215e02132b3b`](https://testnet.monadscan.com/address/0xc8b159c1415b7424a30bc3ccca05215e02132b3b)

## Nedir?

**LoopPay**, birbirinin rakibi olmayan yerel işletmeleri (ör. **☕ Kahveci → 🎬 Sinema → 🍔 Restoran**) tek bir güven gerektirmeyen (trustless) akıllı kontrat likidite havuzunda birleştiren bumerang ödeme ve çapraz müşteri kazanım protokolüdür.

## Nasıl Çalışır? (On-Chain Kural Motoru)

1. **Ortak Esnaf Havuzu & 1:1 Karşılıklı `LoopKredi`:** Müşteri bir işletmede (örn. Kahveci — `0.20 MON`) ödeme yaptığında tutarın `%75`'i anında esnafın kasasına aktarılır; `%25`'i ortak koalisyon havuzuna kilitlenir. Bu havuz payının `%70`'i müşteriye **1:1 `MON` karşılıklı `LoopKredi`** olarak basılır, `%30`'u ise **3/3 Tam Tur Ödül Havuzunu** besler.
2. **Aynı Dükkânda Kullanım Kilidi (Çapraz Trafik Garantisi):** Müşteri kazandığı `LoopKredi`'yi aynı işletmede tekrar harcayamaz (`c.lastCreditMerchantId != merchantId` kuralı kontrat seviyesinde zorlanır ve ihlal denemeleri `revert` eder). Müşteri ağdaki farklı bir işletmeye (Sinema veya Restoran) gittiğinde kredisi otomatik düşer, kasada daha az `MON` öder ve işletme sıfır reklam/aracı komisyonuyla yeni müşteri kazanır.
3. **3/3 Tam Tur Jackpot & Esnaf Hız Bonusu:** Müşteri 3 farklı işletmeyi tamamladığı anda (`Kahveci → Sinema → Restoran`), akıllı kontrat biriken ödül havuzundan müşterinin cüzdanına anında **`MON` Nakit Ödülü (Cashback)** ve döngüdeki 3 esnafın her birine **Hız Bonusu** gönderir.
4. **Boş Saat (Happy-Hour) Kredi Mıknatısı (`updateMerchantPoolRate`):** Dükkânı sakin olan işletme sahibi, havuz katkı oranını zincir üzerinde `%25`'ten `%40`'a çıkarabilir. Böylece o dükkândan alışveriş yapan müşteri daha yüksek `LoopKredi` kazanır ve LoopAI rota asistanı müşterileri öncelikle bu dükkâna yönlendirir. Oranı yalnızca işletmenin kendi cüzdanı veya koalisyon yöneticisi değiştirebilir.
5. **Arkadaşına Kredi Pasla (`giftCredit`) & İzinsiz Esnaf Kaydı (`registerMerchant`):** Kullanılmayan aktif kredi kaynak kilidi korunarak başka bir cüzdana devredilebilir; yeni yerel işletmeler izinsiz olarak koalisyona katılabilir.

## Yerel Kurulum

```bash
npm install
npm run dev
```

## Akıllı Kontrat

Solidity kaynak kodu: [`contracts/LoopPay.sol`](./contracts/LoopPay.sol) (`pragma solidity ^0.8.24`, `nonReentrant` + CEI uyumlu).
