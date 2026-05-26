# AhmoFly — Node Edition

Python (Tkinter + Selenium + instagrapi) sürümünün **Node.js + Electron + Playwright + `instagram-private-api`** üzerine taşınmış hali.

Bu paket Python sürümünün **kardeş klasörü** olarak çalışır: kategori dosyaları, profil index'leri, Chrome profilleri ve sorunlu hesap dosyaları `D:\AhmoFly\` altındaki **aynı** dosyalardır. İki sürümü yan yana çalıştırırken aynı verileri kullanırsınız (ama aynı anda iki taraftan da AYNI Chrome profilini açmayın).

## Kurulum

```bash
cd node-app
npm install           # postinstall otomatik olarak Playwright Chromium indirir
```

## Çalıştırma

```bash
npm start             # uygulamayı aç
npm test              # unit + smoke + boot testleri (Electron'suz)
```

## Paketleme (.exe / installer)

```bash
npm run build:dir     # sadece klasör (dist/win-unpacked) — hızlı sanity test
npm run build:win     # NSIS installer (.exe setup) + portable .exe
```

> **Windows notu:** `electron-builder` `winCodeSign` paketini indirip extract ederken **sembolik link** oluşturma yetkisi ister. Hata alırsanız:
> 1. **Yönetici PowerShell**'de çalıştırın, **veya**
> 2. *Settings → Privacy & security → For developers → Developer Mode*'u açın (symlinks unprivileged user'a izin verir).
>
> Bu, kodla ilgili değil; standart bir Windows `electron-builder` durumudur.
>
> İkon: `node-app/build/icon.ico` koyarsanız uygulama ikonunuz olur. Yoksa Electron varsayılan ikonu kullanılır.

Çıktılar `node-app/dist/` altında:
- `AhmoFly Setup <ver>.exe` — kurulum sihirbazı (NSIS)
- `AhmoFly <ver>.exe` — portable tek dosya

## Migrasyon (Python sürümünden gelen profiller)

Eski Python sürümünden gelen profillerde `_account_meta.json` yoktur. Bulk işlemler ve scheduler bu meta'ya ihtiyaç duyar.

UI'dan: **🔧 Migrasyon** kartı → opsiyonel hesap dosyası seç → Çalıştır.
Önce her profilin `hesapbilgisi.txt`'si denenir, yoksa verilen hesap dosyasından eşleştirilir.

## Özellikler

### Hesap & profil yönetimi
- Kategori CRUD (`categories.json`)
- Profil index'i (`profiles_index_<kategori>.json`) + disk taraması
- Hesap dosyası parse: `username:password:totp[:ip:port:user:pass]`
- TOTP (yerel `otplib` + `2fa.live` fallback)

### Tarayıcı (Playwright)
- Kalıcı Chrome profili (proxy auth dahil, eski user-agent set)
- Login akışı + 2FA + post-login dialog'larını geçme
- Suspended / logged_out / logged_in algılama
- Cookie ile login (`user:pass:email:pass:cookies` Python uyumlu format)
- Video upload (Reels) — 9:16 format, açıklama, share button
- Profil resmi değiştirme
- Story like botu
- Reels uyarı kontrolü

### `instagram-private-api`
- Session restore + password + 2FA + proxy
- Bio / external_url düzenleme + bio link temizleme (raw API fallback)
- Toplu bio / tam ad / **username değişimi** (profil klasörü rename)
- Public/private set

### Scheduler
- Günlük plan (`scheduled_posts.json`)
- 30s tick döngüsü, başlangıçta otomatik resume
- Plan kartı: tarih + saat(ler) + video + caption

### Sorun günlüğü
- `Sorunlar_<kategori>/sorunlu_<kategori>.txt`

### Çoklu pencere log
- Her operasyon (video, scheduler, story, cookie, …) için bağımsız BrowserWindow
- Konum/boyut `log_window_settings_<op>.json` ile persist
- Auto-scroll, duraklat, temizle, renkli seviyeler

## Mimari

```
node-app/
  src/
    core/        # framework-agnostic mantık (paths, jsonLock, categories, totp, migrate, ...)
    browser/     # Playwright tabanlı IG operasyonları (login, upload, story, cookie, …)
    instagrapi/  # instagram-private-api wrapper + profileEdit + bulk
    scheduler/   # store + engine
    concurrency/ # p-limit wrapper
    main/        # Electron main process + IPC (ipc/*) + logWindowManager
    renderer/    # UI (HTML/CSS/JS)
  scripts/
    smoke.js     # tüm modülleri require + temel veri smoke test
    unit-tests.js# parser & util birim testleri
    boot-test.js # Electron stub ile main.js boot
    inspect-ig.js# instagram-private-api API surface inceleme
  build/         # electron-builder kaynakları (icon.ico vs.)
```

## Test

```bash
npm test           # 16 unit + 30 modül smoke + boot test (~3-5 sn)
npm run unit       # sadece unit
npm run smoke      # sadece modül-require + veri smoke
npm run boot-test  # sadece main.js boot
```

## Notlar
- Python ile Node sürümünü aynı anda **aynı profil üzerinde** çalıştırmayın (Chrome user-data-dir kilitli olur).
- Eski profiller için önce **🔧 Migrasyon** çalıştırın — yoksa bulk işlemleri "meta yok" der.
- `instagram-private-api` IG değişikliklerine duyarlıdır; Playwright fallback'leri (browser/*) çoğu UI işlemini tarayıcı üzerinden de yapar.
