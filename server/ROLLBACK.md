# ⏪ دليل ومسار التراجع السريع في بيئة الإنتاج (Production Rollback Runbook)

## 1. الهيكل المعماري لإصدارات الخادم على Hostinger (hbuilds Layout)
يعتمد نظام `404 Coffee ERP` على نموذج الرفع الذري ذو التوجيه الرمزي (Atomic Symlink Deployment) تحت مسار الـ Hostinger:

```text
/home/u925995904/domains/<domain>/
├── hbuilds/
│   ├── current -> versions/20261108_203000   <-- الرابط الرمزي الفعّال حالياً
│   ├── versions/
│   │   ├── 20261108_203000/nodejs/           <-- الإصدار الحالي المستقر
│   │   ├── 20261108_180000/nodejs/           <-- الإصدار السابق
│   │   └── 20261108_120000/nodejs/           <-- إصدار أقدم
│   ├── config/
│   │   ├── .env                              <-- ملف متغيرات البيئة المشترك
│   │   └── preload-timestamp.js
│   └── shared/
│       └── uploads/                          <-- مجلد المرفقات والوسائط المشترك
└── public_html/                              <-- ملفات الواجهة الأمامية و .htaccess
```

---

## 2. خطوات التراجع الفوري عند الطوارئ (Emergency 1-Second Rollback)

عند حدوث أي خلل جسيم بعد رفع إصدار جديد (مثل ارتفاع معدل أخطاء 500 أو فشل فحص الجاهزية):

### الطريقة الآلية (الموصى بها):
نفذ أمر التراجع المباشر عبر السكريبت المعتمد:
```bash
bash server/scripts/deploy-rollback.sh rollback
```

### الطريقة اليدوية (Manual Fallback):
1. **التعرف على مسار الإصدار السابق المستقر**:
   ```bash
   ls -ld /home/u925995904/domains/<domain>/hbuilds/versions/*
   ```
2. **تحويل الرابط الرمزي `current` إلى الإصدار السابق**:
   ```bash
   ln -sfn /home/u925995904/domains/<domain>/hbuilds/versions/<PREVIOUS_VERSION> /home/u925995904/domains/<domain>/hbuilds/current
   ```
3. **إعادة تشغيل محرك التشغيل دون انقطاع**:
   - **في بيئة Passenger**:
     ```bash
     touch /home/u925995904/domains/<domain>/hbuilds/current/nodejs/tmp/restart.txt
     ```
   - **في بيئة PM2**:
     ```bash
     pm2 reload 404-coffee-api --update-env
     ```
4. **فحص تعافي الخادم فورياً**:
   ```bash
   curl -I https://<domain>/health/liveness
   curl -I https://<domain>/api/v1/health
   ```

---

## 3. بوابات ما بعد التراجع (Post-Rollback Health Gates)
- التأكد من قراءة كود `HTTP 200 OK` على مسار `/health/liveness`.
- التأكد من عدم تراكم أخطاء في السجلات:
  ```bash
  tail -n 50 /home/u925995904/domains/<domain>/hbuilds/current/nodejs/console.log
  ```
