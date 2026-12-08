# نشر KurdOverlay على Oracle Cloud (Always Free)

هذا المجلد يشغّل المشروع كاملًا على سيرفر دائم 24/7 بدون GitHub وبدون فتح أي بورت
على الإنترنت: كل الدخول يمر عبر **Cloudflare Tunnel**.

```
الإنترنت
   │  https://kurdoverlay.live   (Cloudflare DNS + TLS + Access)
   ▼
cloudflared  (نفق صادر فقط، لا بورتات مفتوحة)
   │  http://127.0.0.1:8080
   ▼
gateway.py ──► /ws        ──► 127.0.0.1:8091  kurdoverlay-node   (API + WS + TikTok)
           └─► كل الباقي  ──► 127.0.0.1:3000  kurdoverlay-web    (لوحة + ستاتيك)
```

| الوحدة | المنفذ | الملف |
| --- | --- | --- |
| `kurdoverlay-node` | 8091 | `tiktok-service/server.js` |
| `kurdoverlay-web` | 3000 | `server.py` |
| `kurdoverlay-gateway` | 8080 | `deploy/gateway.py` |
| `cloudflared` | — | نفق Cloudflare |

الثلاثة كلها على `127.0.0.1` فقط. لا يوجد منفذ عام غير SSH.

---

## 1) ما تحتاجه قبل البدء

1. حساب Oracle Cloud (قد تُطلب بطاقة للتحقق؛ قد يظهر حجز مؤقت من البنك).
2. دومين مضاف إلى Cloudflare إذا أردت إعداد Cloudflare Named Tunnel كما في هذا الدليل.
3. مفتاح SSH (`.key` / `.pem`) لجهاز الـVM.

---

## 2) إنشاء الـVM

في Oracle Console → **Compute → Instances → Create instance**:

| الحقل | القيمة |
| --- | --- |
| Image | Ubuntu 24.04 (aarch64) |
| Shape | `VM.Standard.A1.Flex` — حتى 2 OCPU / 12 GB إجمالًا ضمن Always Free |
| Boot volume | ضمن حد 200 GB الإجمالي للتخزين المجاني |
| Networking | VCN الافتراضي، **Public IPv4** مفعّل |
| SSH keys | ارفع مفتاحك العام |

بعد الإنشاء، افتح **Security List → Ingress** واحتفظ فقط بـ:

- `22/tcp` من عنوانك (أو من `0.0.0.0/0` مع مفتاح فقط).
- احذف/لا تضف أي بورت آخر. 80 و 443 **غير مطلوبين**.

> الاتصال بـTikTok يحتاج **خروج** فقط (HTTPS/WSS) — وهو مسموح افتراضيًا.
>
> لا ترفع موارد A1 إلى أكثر من 2 OCPU أو 12 GB RAM إذا أردت البقاء ضمن Always Free.
> التوفر يعتمد على سعة المنطقة. Oracle قد يسترد موارد Always Free الخاملة؛ لا يوجد
> ضمان تشغيل أو SLA دائم، لذا افحص سياسة الخمول الحالية في وثائق Oracle.

---

## 3) بناء الحزمة ورفعها

من جهازك (PowerShell) داخل مجلد المشروع:

```powershell
cd "C:\Users\tiklinux\Desktop\Neuer Ordner (3)\tikoverlay.live (2)\deploy\oracle"

# بناء الحزمة فقط (بدون رفع) لمعاينة الحجم
.\publish.ps1 -LocalOnly

# بناء + رفع + فك الضغط على السيرفر
.\publish.ps1 -Target ubuntu@<IP> -Key C:\Users\tiklinux\.ssh\kurd.key
```

النتيجة: `/opt/kurdoverlay/app` على السيرفر.

**ما يدخل الحزمة:** `server.py`، `tiktok-service/` (كود فقط)، `tikoverlay.live/`،
`deploy/`، `data/tikflux.db` (نسخة متسقة عبر SQLite backup API)، وملفات JSON.

**ما لا يدخل أبدًا:** `.env`، أي مفتاح، `node_modules`، `logs/`،
`backup_*`، `data/events.log` (399 MB).

---

## 4) التثبيت على السيرفر

```bash
ssh -i kurd.key ubuntu@<IP>

# 1) المفتاح السري (لا يُرفع تلقائيًا)
sudo cp /opt/kurdoverlay/app/tiktok-service/.env.example \
        /opt/kurdoverlay/app/tiktok-service/.env
sudo nano /opt/kurdoverlay/app/tiktok-service/.env   # املأ TIKTOK_API_KEY إن لزم

# 2) التثبيت (Node 24 + Python + cloudflared + الوحدات)
sudo bash /opt/kurdoverlay/app/deploy/oracle/install.sh

# 3) التحقق محليًا
curl -s http://127.0.0.1:8080/api/status
systemctl status kurdoverlay-node kurdoverlay-web kurdoverlay-gateway
```

> `install.sh` يشغّل `npm ci` وينشئ المستخدم `kurd` ويمنحه ملكية `/opt/kurdoverlay`.

---

## 5) ربط الدومين بـCloudflare Tunnel

```bash
cloudflared tunnel login                       # يفتح رابطًا في المتصفح، اختر kurdoverlay.live
cloudflared tunnel create kurdoverlay          # يطبع TUNNEL_ID ويحفظ ملف الاعتماد
cloudflared tunnel route dns kurdoverlay kurdoverlay.live
cloudflared tunnel route dns kurdoverlay www.kurdoverlay.live

sudo mkdir -p /etc/cloudflared
sudo cp /opt/kurdoverlay/app/deploy/oracle/cloudflared/config.yml.example /etc/cloudflared/config.yml
sudo nano /etc/cloudflared/config.yml          # استبدل <TUNNEL_ID> بالمعرّف المطبوع
sudo cp ~/.cloudflared/<TUNNEL_ID>.json /etc/cloudflared/

sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

الآن `https://kurdoverlay.live` يفتح اللوحة.

---

## 6) حماية اللوحة (مهم)

اللوحة **بلا تسجيل دخول** — أي شخص يملك الرابط يتحكم بالاتصال والإعدادات.

Cloudflare Dashboard → **Zero Trust → Access → Applications → Add**:

- Application: `kurdoverlay.live` (و `www`).
- Policy: `Allow` → `Emails` → بريدك فقط.
- Session: 24h.

> استثنِ مسارات الويدجات إن أردت عرضها في OBS بدون تسجيل دخول:
> `kurdoverlay.live/widgets/*` و`/overlay/*` كتطبيق `Bypass`.

---

## 7) النسخ الاحتياطي

```bash
sudo bash /opt/kurdoverlay/app/deploy/oracle/backup.sh
```

ينشئ `/opt/kurdoverlay/backups/<timestamp>/` فيه:
`tikflux.db` (نسخة متسقة)، `supporters_data.json`، `alert_catalog.json`،
`gift-gallery.json`، و`uploads.tar.gz` (إن أردت أوقفها بـ`BACKUP_UPLOADS=0`).
يحتفظ بآخر 7 أيام.

جدولتها: `install.sh` يثبّت `kurdoverlay-backup.timer` تلقائيًا (كل يوم 04:15).

```bash
systemctl list-timers kurdoverlay-backup.timer
systemctl start kurdoverlay-backup.service   # تشغيل يدوي الآن
```

أو بـcron إن فضّلت:

```bash
sudo crontab -e
# 15 4 * * * /opt/kurdoverlay/app/deploy/oracle/backup.sh >> /var/log/kurdoverlay-backup.log 2>&1
```

انسخها خارج السيرفر (جهازك أو R2) — النسخة على نفس القرص لا تحمي من فقدان الـVM.

---

## 9) التحديث لاحقًا

```powershell
.\publish.ps1 -Target ubuntu@<IP> -Key kurd.key
```

```bash
sudo bash /opt/kurdoverlay/app/deploy/oracle/install.sh   # يعيد npm ci + restart
```

قاعدة البيانات و`uploads/` و`.env` **لا تُمسح** لأن الحزمة لا تحتوي عليها.
إن أردت تحديث قاعدة البيانات فقط، استخدم `backup.sh` بدل الحزمة.

---

## 10) قائمة تحقق بعد النشر

- [ ] `https://kurdoverlay.live` يفتح اللوحة.
- [ ] Cloudflare Access يطلب بريدك.
- [ ] `/api/status` يرجّع 200.
- [ ] اتصال TikTok حقيقي على حسابك → **هذا أهم اختبار** (انظر أدناه).
- [ ] الهدايا / اللايكات / المتابعات / المشاركات / التعليقات تظهر.
- [ ] التصنيفات (top likes/gifters) وآخر الأحداث والإحصائيات.
- [ ] الويدجات تُفتح في OBS وتتحدث.
- [ ] الثيمات (16) تتحول بدون أخطاء.
- [ ] مكتبة الأليرتات تعرض الفيديوهات وتشتغل.
- [ ] صفحة التنزيل تُرجع المثبّت.
- [ ] `systemctl status` للوحدات الأربع = active.

---

## 11) أهم خطر: IP الـdatacenter

الاتصال حاليًا يخرج من IP منزلي. على Oracle سيكون IP مركز بيانات، وقد يرفض
TikTok الاتصال أو يحدّ المحاولات.

**اختبر أولًا:** افتح اللوحة → اكتب يوزرنيمك → «اتصال» أثناء بث حقيقي.

- نجح ✅ → انتهى، أوقف المهام المحلية إن أردت.
- فشل ❌ → الخيارات:
  1. أبقِ `kurdoverlay-node` محليًا ووجّه `kurdoverlay.live/ws` إلى جهازك عبر
     Named Tunnel ثابت (يحتاج الجهاز شغّالًا).
  2. بروكسي سكني للخروج فقط (~$/شهر).
  3. جهاز صغير دائم في المنزل (Raspberry Pi / mini PC) للـnode فقط.

---

## 12) استكشاف الأخطاء

| العرض | السبب المرجّح | الحل |
| --- | --- | --- |
| 502 من Cloudflare | gateway/web متوقف | `systemctl status kurdoverlay-gateway` |
| الويدجت تتصل ثم تنقطع | `/ws` ما يوصل 8091 | اختبر المصافحة: `curl -si -N -H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: x3JJHMbDL1EzLkh9GBhXDw==" http://127.0.0.1:8080/ws \| head -1` — لازم `101` |
| `node:sqlite` غير موجود | Node أقدم من 24 | `node --version` ثم أعد `install.sh` |
| `npm ci` يفشل | lockfile/إصدار | `cd /opt/kurdoverlay/app/tiktok-service && npm ci` وشوف الخطأ |
| القرص يمتلئ | `events.log` | الدوران التلقائي 50 MB + `logrotate`؛ راجع `df -h` |
| الصفحة تروح لموقع قديم | طلب مباشر على 8091 | استخدم 8080 فقط (الـ`ENV_CONFIG` يُحقن من `server.py`) |

السجلات:

```bash
journalctl -u kurdoverlay-node -f
journalctl -u kurdoverlay-web -f
journalctl -u kurdoverlay-gateway -f
journalctl -u cloudflared -f
```
