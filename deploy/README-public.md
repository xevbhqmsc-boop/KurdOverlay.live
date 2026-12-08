# النشر العام — KurdOverlay

هذا المجلد يشغّل الموقع على الإنترنت لمدة شهر من جهازك، بدون فتح بورتات في الراوتر.

## كيف يشتغل

```
الإنترنت
   │  https://<random>.trycloudflare.com
   ▼
cloudflared.exe  (quick tunnel)
   │  http://127.0.0.1:8080
   ▼
gateway.py  ──►  /ws           ──►  127.0.0.1:8091  (tiktok-service)
            └──►  كل الباقي     ──►  127.0.0.1:3000  (server.py / لوحة التحكم)
```

- `gateway.py` بوابة TCP صغيرة: توجّه `/ws` لخدمة TikTok وباقي الطلبات للوحة.
- `tunnel-service.ps1` يشغّل البوابة + النفق، يكتب الرابط في `public-url.txt`،
  ويفحص الرابط كل ٣٠ ثانية؛ إذا ما رد يعيد تشغيل النفق تلقائياً.
- `watchdog.ps1` (في المجلد الأعلى) يشغّل ويعيد تشغيل الخدمتين 3000 و 8091.

## المهام المجدولة (Task Scheduler)

| المهمة | الوظيفة |
| --- | --- |
| `KurdOverlayTunnel` | تشغيل `deploy\tunnel-service.ps1` عند تسجيل الدخول + كل ٥ دقائق كنسخة احتياطية |
| `KurdOverlayWatchdog` | تشغيل `watchdog.ps1` عند تسجيل الدخول + كل ٥ دقائق كنسخة احتياطية |

كل مهمة تمنع تشغيل نسختين (mutex)، فالتكرار الآمن ما يسبب تعارض.

## الرابط الحالي

```powershell
Get-Content "C:\Users\tiklinux\Desktop\Neuer Ordner (3)\tikoverlay.live (2)\deploy\public-url.txt"
```

## تشغيل / إيقاف يدوي

```powershell
# تشغيل
Start-ScheduledTask -TaskName KurdOverlayTunnel
Start-ScheduledTask -TaskName KurdOverlayWatchdog

# إيقاف
Stop-ScheduledTask -TaskName KurdOverlayTunnel
Stop-ScheduledTask -TaskName KurdOverlayWatchdog
```

## السجلات

| الملف | المحتوى |
| --- | --- |
| `deploy\logs\tunnel-service.log` | تشغيل/إعادة تشغيل النفق وفحص الصحة |
| `deploy\logs\cloudflared.log` | سجل cloudflared (فيه الرابط عند كل تشغيل) |
| `deploy\logs\gateway.out.log` | سجل البوابة |
| `logs\watchdog.log` و `logs\health.log` | حالة الخدمتين 3000 و 8091 |

## تحذيرات

1. **الرابط يتغير** كل مرة يُعاد تشغيل النفق (انقطاع نت، إعادة تشغيل الجهاز، إلخ).
   للرابط الثابت لازم Named Tunnel + دومين على Cloudflare.
2. **لا يوجد تسجيل دخول** على اللوحة — أي شخص يملك الرابط يقدر يتحكم بالإعدادات
   واتصال TikTok. لا تشاركه إلا مع من تثق به.
3. الجهاز لازم يبقى **شغال ومتصل بالنت**، وبدون Sleep/Hibernate، وإلا ينقطع الرابط.
4. اتصال TikTok نفسه يبقى من جهازك (نفس سلوك التشغيل المحلي).
