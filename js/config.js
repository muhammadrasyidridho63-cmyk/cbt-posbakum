// Konfigurasi tunggal Frontend (Aturan R11: Nol Rahasia di Frontend)
// Tempelkan URL Web App Google Apps Script Anda (berakhiran /exec) di bawah ini sebelum git push:
const GAS_URL = 'https://script.google.com/macros/s/AKfycbyoEZxORTtGU2P2InOB9tLhG-5k5fX1jf4QIYzKM1Uz_mXaec3WwXUGtcZ0N9ZUMgQ/exec';

// OAuth Client ID khusus CAT-POSBAKUM untuk tombol "Masuk dengan Google" (Panitia).
// Isi dengan Client ID dari Google Cloud Console (berakhiran .apps.googleusercontent.com).
// ID yang SAMA wajib diisi juga di Script Properties GOOGLE_CLIENT_ID lewat menu
// Audit, Keamanan & Migrasi -> Pengaturan & Rahasia Script Properties.
// Authorized JavaScript origins pada OAuth client harus memuat: https://cbt-posbakum.vercel.app
const GOOGLE_CLIENT_ID = '402424543649-bqrq4oeoadcsl7llmkeva08btdpgsjm2.apps.googleusercontent.com';
