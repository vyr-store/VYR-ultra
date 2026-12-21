# VYR QUALITY

محوّل 60 إطار: أداة تعمل داخل المتصفح تعيد كتابة توقيت مقطع 60 إطاراً ليظهر كـ 30 إطاراً بضعف المدة، بدون إعادة ضغط. النتيجة نفس أمر `ffmpeg -itsscale 2 -i IN -c copy OUT.mp4`. المقطع لا يغادر جهاز المستخدم.

الموقع: https://balereoncodm.github.io/balereon/

## المكونات

- `index.html` و `app.js`: الواجهة.
- `conv/worker.js`: يشغّل التحويل في الخلفية ويبني الملف الناتج من أجزاء الملف الأصلي.
- `conv/remux.c`: كود التحويل بلغة C، مبني على مكتبات FFmpeg 7.1.6.
- `conv/remux.js` و `conv/remux.wasm`: نسخة WebAssembly من `remux.c` مع FFmpeg.
- `conv/build.sh`: يعيد بناء `remux.js` و `remux.wasm` (يحتاج Emscripten).
- `fonts/`: خطوط IBM Plex Sans Arabic و Sora.

## التراخيص

- FFmpeg مرخّص بـ LGPL 2.1 أو أحدث: https://ffmpeg.org/legal.html — المصدر: https://github.com/FFmpeg/FFmpeg/tree/n7.1.6
- خطوط IBM Plex Sans Arabic و Sora مرخّصة بـ SIL Open Font License 1.1: https://openfontlicense.org
