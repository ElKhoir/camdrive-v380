---
title: CamDrive V380 Pro 24/7 NVR
emoji: 📹
colorFrom: green
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---

# CamDrive — V380 Pro 24/7 Cloud NVR + TeleDrive Cloud

Aplikasi web NVR 24 jam untuk kamera V380 / V380 Pro berbasis protokol native `PyanSofyan/V380Decoder` (Node.js + FFmpeg) dengan auto-upload rekaman & snapshot langsung ke Telegram / TeleDrive Cloud tanpa perlu menyalakan laptop.

## Environment Variables (Hugging Face Spaces / Docker Cloud)
- `TELEGRAM_BOT_TOKEN`: Token bot Telegram dari `@BotFather` (untuk auto-upload rekaman MP4 & snapshot ke channel TeleDrive Anda 24/7).
- `TELEGRAM_CHAT_ID`: ID Channel/Grup Telegram tujuan (contoh: `-100xxxxxxxxxx`).
- `CAMDRIVE_PIN`: (Opsional) PIN keamanan untuk mengunci dashboard saat diakses publik.
- `CLOUD_AUTO_PRUNE`: `true` (otomatis hapus cache lokal setelah sukses terunggah ke Telegram Cloud).
