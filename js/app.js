/**
 * ============================================================================
 * CAT-POSBAKUM PTUN — Frontend SPA Engine (Instant UX PRO + Scale Turbo)
 * ============================================================================
 * - 0ms Menu & Data Transitions (Living SPA Views + In-Memory & LocalStorage SWR)
 * - CORS-Safe Pure REST Fetch ('Content-Type': 'text/plain;charset=utf-8')
 * - Deduplikasi Request In-Flight (_inflight + _writeEpoch) & Idempotent reqId
 * - Adaptive Visibility-Aware Polling (aktif hanya saat tab terlihat)
 * - Client-Side RFC-4180 CSV Parser & Validator + UTF-8 BOM CSV Exporter
 * - Deterministic SVG QR Matrix & Official A4 Berita Acara Print/PDF Engine
 * ============================================================================
 */
(function () {
  'use strict';

  const STORAGE_NS = 'cat_ptun_v3_';
  const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 jam, sama dengan SESI_JAM backend
  const FRESH_TTL_MS = 60000;

  // ==========================================================================
  // 1. KONFIGURASI URL API & DETEKSI MODE (LIVE GAS vs SIMULASI LOKAL)
  // ==========================================================================
  function getGasUrl() {
    const runtimeOverride = localStorage.getItem(STORAGE_NS + 'gas_url_override') || '';
    if (runtimeOverride && /^https:\/\/script\.google\.com\/macros\/s\//i.test(runtimeOverride)) {
      return runtimeOverride.trim();
    }
    if (typeof GAS_URL === 'string' && /^https:\/\/script\.google\.com\/macros\/s\//i.test(GAS_URL.trim())) {
      return GAS_URL.trim();
    }
    return '';
  }

  function isLiveMode() {
    return !!getGasUrl();
  }

  // Mode demo eksplisit (?demo=1): hanya untuk latihan internal di mode simulasi.
  function isExplicitDemo() {
    if (isLiveMode()) return false;
    try {
      return new URLSearchParams(window.location.search).get('demo') === '1';
    } catch (_) { return false; }
  }

  // Kunci jawaban & kredensial TIDAK BOLEH tersimpan di perangkat (F-K1/F-K3).
  // Sanitasi ini dijalankan saat memuat data dan sebelum menulis localStorage.
  function stripSecretsFromData(data) {
    if (!data || typeof data !== 'object') return data;
    const clean = JSON.parse(JSON.stringify(data));
    (clean.bankSoal || []).forEach(q => { delete q.Kunci_Jawaban; });
    (clean.penggunaInternal || []).forEach(u => { delete u._demoPass; });
    delete clean.demoPins;
    return clean;
  }

  // Hapus salinan lama (sebelum perbaikan) yang masih berisi kunci/kredensial.
  function purgeLegacySecretKeys() {
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
      keys.forEach(k => {
        if (!k || k.indexOf(STORAGE_NS) !== 0) return;
        const v = localStorage.getItem(k) || '';
        if (v.indexOf('Kunci_Jawaban') !== -1 || v.indexOf('_demoPass') !== -1 || v.indexOf('demoPins') !== -1) {
          localStorage.removeItem(k);
        }
      });
    } catch (_) {}
  }

  // ==========================================================================
  // 2. TELEMETRI LATENSI (Prinsip 0: Ukur Dulu, Buktikan dengan Angka)
  // ==========================================================================
  const Perf = {
    lastTotalMs: 0,
    lastServerMs: 0,
    lastNetMs: 0,
    lastCached: true,
    lastTiming: null,
    lastAction: '',
    record(totalMs, serverMs, cached, timing, action) {
      this.lastTotalMs = Math.max(0, Math.round(totalMs || 0));
      this.lastServerMs = Math.max(0, Math.round(serverMs || 0));
      this.lastNetMs = Math.max(0, this.lastTotalMs - this.lastServerMs);
      this.lastCached = !!cached;
      this.lastTiming = timing || null;
      this.lastAction = action || '';
      // v2.7.6: rincian per tahap server ke console + tooltip label.
      if (timing) {
        try { console.info('[Perf]', this.lastAction, 'total', this.lastTotalMs + 'ms', 'srv', this.lastServerMs + 'ms', 'net', this.lastNetMs + 'ms', timing); } catch (_) {}
      }
      this.render();
    },
    recordInstant(label) {
      const el = document.getElementById('perf-label');
      if (el) el.textContent = label || '0ms • Instant Cache';
    },
    render() {
      const el = document.getElementById('perf-label');
      if (!el) return;
      if (!isLiveMode()) {
        el.textContent = '0ms • Lokal Simulasi';
        return;
      }
      el.textContent = `Total ${this.lastTotalMs}ms • Srv ${this.lastServerMs}ms • Net ${this.lastNetMs}ms • ${this.lastCached ? 'Cache HIT' : 'Live Sheets'}`;
      if (this.lastTiming) {
        el.title = (this.lastAction ? this.lastAction + ' — ' : '') +
          Object.keys(this.lastTiming).map(k => k + ' ' + this.lastTiming[k] + 'ms').join(' • ');
      }
    }
  };

  // ==========================================================================
  // 3. UTILITAS UMUM, UUID, ESCAPE HTML & HASH RINGAN
  // ==========================================================================
  function esc(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // v2.7.7: Master_Jenis_Soal.ID_Sesi boleh daftar ID sesi dipisah koma;
  // kosong = Global (semua sesi). Selaras dengan helper backend Kode.gs.
  function parseDaftarSesiJenis(nilai) {
    const mentah = Array.isArray(nilai) ? nilai : String(nilai === undefined || nilai === null ? '' : nilai).split(',');
    const hasil = [];
    mentah.forEach(x => {
      const id = String(x || '').trim().toUpperCase();
      if (id && hasil.indexOf(id) === -1) hasil.push(id);
    });
    return hasil;
  }

  function jenisBerlakuUntukSesi(jns, idSesi) {
    if (!jns) return true;
    const daftar = parseDaftarSesiJenis(jns.ID_Sesi);
    if (!daftar.length) return true;
    return daftar.indexOf(String(idSesi || '').trim().toUpperCase()) > -1;
  }

  function jenisAktifAutoPg(j) {
    return String((j && j.Status_Aktif) || 'TRUE').toUpperCase() !== 'FALSE' &&
      String((j && j.Tipe_Penilaian) || 'AUTO_PG').toUpperCase() !== 'RUBRIK_MANUAL';
  }

  function genReqId() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function simpleHash(obj) {
    const s = JSON.stringify(obj);
    let h = 5381;
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) + h) ^ s.charCodeAt(i);
    }
    return (h >>> 0).toString(36);
  }

  function formatDateTime(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) +
      ' ' + d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB';
  }

  function initials(name) {
    const parts = String(name || 'PT').replace(/[^A-Za-z\s]/g, '').trim().split(/\s+/);
    return ((parts[0] ? parts[0][0] : 'P') + (parts[1] ? parts[1][0] : 'T')).toUpperCase();
  }

  function toast(msg, type = 'success') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const icons = { success: 'check_circle', error: 'error', warning: 'warning', info: 'info' };
    const colors = {
      success: 'var(--success-solid)',
      error: 'var(--danger-solid)',
      warning: 'var(--warning-solid)',
      info: 'var(--info-solid)'
    };
    const item = document.createElement('div');
    item.className = 'toast-item ' + (type || 'success');
    item.innerHTML = `
      <span class="material-symbols-outlined" style="color:${colors[type] || colors.success}; font-size:20px;">${icons[type] || 'check_circle'}</span>
      <div style="flex:1; line-height:1.4;">${esc(msg)}</div>
    `;
    root.appendChild(item);
    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transition = 'opacity 0.2s';
      setTimeout(() => item.remove(), 220);
    }, 3600);
  }

  // ==========================================================================
  // 4. DATASET AWAL SIMULASI LOKAL (Aktif otomatis sebelum URL GAS dipasang)
  // ==========================================================================
  function buildDefaultSeedData() {
    const now = new Date().toISOString();
    return {
      pengaturan: {
        NAMA_INSTANSI: 'Pengadilan Tata Usaha Negara Palembang',
        ALAMAT_INSTANSI: '[ISI — Alamat PTUN Palembang]',
        KONTAK_PANITIA: '[ISI — Kontak panitia seleksi]',
        WEBSITE_RESMI: '[ISI — Situs resmi PTUN Palembang]',
        KETUA_PANITIA: 'Dr. Hendra Wijaya, S.H., M.H.',
        NIP_KETUA_PANITIA: '19780512 200312 1 002',
        NAMA_PPK: 'Irfan Syahputra, S.E., S.H., M.M.',
        NIP_PPK: '19820918 200904 1 005',
        NOMOR_BA_PREFIX: 'W2.TUN.01/BA-POSBAKUM/XI/2026',
        BOBOT_PG_PERSEN: '60',
        BOBOT_KASUS_PERSEN: '40',
        MAKS_PINDAH_TAB: '3',
        PENGUMUMAN_AKTIF: 'Seleksi Mitra Posbakum mengacu pada PERMA No. 1 Tahun 2014. Seluruh log integritas layar terekam otomatis.',
        NOTIF_EMAIL_AKTIF: 'TRUE',
        FOOTER_KIRI: '',
        FOOTER_KANAN: '© 2026 Pengadilan Tata Usaha Negara — Sistem CAT-Posbakum (PERMA No. 1 Tahun 2014)',
        FOOTER_AKTIF: 'TRUE',
        APP_LOGO_URL: '',
        APP_BRAND_TITLE: 'CAT-POSBAKUM',
        APP_BRAND_SUBTITLE: 'PTUN — Seleksi LPBH',
        DURASI_DEFAULT_MENIT: '90',
        MODE_WAKTU_UJIAN: 'FLEKSIBEL',
        CEK_JADWAL_LOGIN: 'FALSE',
        TOLERANSI_TELAT_MENIT: '0',
        PERINGATAN_WAKTU_MENIT: '10',
        MIN_WAKTU_SUBMIT_MENIT: '0',
        AUTO_SUBMIT_HABIS: 'TRUE',
        TAMPILKAN_TIMER_PESERTA: 'TRUE',
        ZONA_WAKTU_UJIAN: 'WIB'
      },
      masterJenis: [
        {
          ID_Jenis: 'JNS-PG',
          Kode_Soal: 'POSBAKUM26-PG',
          ID_Sesi: 'SESI-2026-01',
          Nama_Jenis_Soal: 'Pilihan Ganda Hukum Acara',
          Tipe_Penilaian: 'AUTO_PG',
          Bobot_Default: 20,
          Deskripsi_Rubrik_Default: 'Penilaian otomatis jawaban tunggal A–E berdasarkan kunci resmi.',
          Status_Aktif: 'TRUE'
        },
        {
          ID_Jenis: 'JNS-KASUS',
          Kode_Soal: 'POSBAKUM26-KASUS',
          ID_Sesi: 'SESI-2026-01',
          Nama_Jenis_Soal: 'Studi Kasus & Draf Gugatan',
          Tipe_Penilaian: 'RUBRIK_MANUAL',
          Bobot_Default: 50,
          Deskripsi_Rubrik_Default: 'Kriteria 1: Objek KTUN & Legal Standing (0-30), Kriteria 2: Tenggang Waktu & Upaya Adm (0-30), Kriteria 3: Anatomi Posita & Petitum (0-40).',
          Status_Aktif: 'TRUE'
        },
        {
          ID_Jenis: 'JNS-KTUN',
          Kode_Soal: 'POSBAKUM26-KTUN',
          ID_Sesi: '',
          Nama_Jenis_Soal: 'Analisis Unsur Objek KTUN',
          Tipe_Penilaian: 'AUTO_PG',
          Bobot_Default: 25,
          Deskripsi_Rubrik_Default: 'Pengujian unsur konkret, individual, dan final Pasal 1 angka 9 UU No. 51 Tahun 2009.',
          Status_Aktif: 'TRUE'
        }
      ],
      penggunaInternal: [
        {
          ID_User: 'USR-001',
          Nama_Lengkap: 'Dr. Hendra Wijaya, S.H., M.H.',
          NIP_Jabatan: '197805122003121002',
          Email: 'panitia@ptun.go.id',
          Role: 'ADMIN_PANITIA',
          Status_Aktif: 'TRUE',
        },
        {
          ID_User: 'USR-002',
          Nama_Lengkap: 'Hj. Ratna Kusuma, S.H., M.Hum.',
          NIP_Jabatan: '197511042001122001',
          Email: 'penguji@ptun.go.id',
          Role: 'PENGUJI',
          Status_Aktif: 'TRUE',
        },
        {
          ID_User: 'USR-003',
          Nama_Lengkap: 'Irfan Syahputra, S.E., S.H., M.M.',
          NIP_Jabatan: '198209182009041005',
          Email: 'ppk@ptun.go.id',
          Role: 'PPK_PIMPINAN',
          Status_Aktif: 'TRUE',
        }
      ],
      bankSoal: [
        {
          ID_Soal: 'SL-KTUN-001',
          ID_Jenis_Soal: 'JNS-KTUN',
          Kategori_Materi: 'Objek Sengketa KTUN',
          Pertanyaan: 'Bupati menerbitkan Keputusan pencabutan Izin Operasional Klinik Rawat Inap tertanggal 10 Januari 2026 tanpa surat peringatan tertulis ketiga. Agar memenuhi syarat Objek Sengketa PTUN menurut Pasal 1 angka 9 UU No. 51 Tahun 2009, keputusan tersebut harus bersifat...',
          Lampiran_Drive_URL: 'Salinan_SK_Bupati_412_2026.pdf',
          Opsi_A: 'Abstrak, umum, dan berlaku mengikat bagi seluruh fasilitas kesehatan daerah.',
          Opsi_B: 'Konkret, individual, dan final serta menimbulkan akibat hukum bagi seseorang atau badan hukum perdata.',
          Opsi_C: 'Konkret, individual, namun masih memerlukan persetujuan Gubernur selaku wakil pemerintah pusat.',
          Opsi_D: 'Perbuatan hukum perdata pemerintah dalam pemutusan kontrak pengadaan alat kesehatan.',
          Opsi_E: 'Keputusan yang diterbitkan atas dasar hasil penyidikan tindak pidana kesehatan.',
          Panduan_Rubrik: '',
          Bobot_Nilai: 25,
          Status_Aktif: 'TRUE',
          Dibuat_Oleh: 'Dr. Hendra Wijaya, S.H., M.H.',
          Updated_At: now
        },
        {
          ID_Soal: 'SL-TW90-002',
          ID_Jenis_Soal: 'JNS-PG',
          Kategori_Materi: 'Tenggang Waktu 90 Hari',
          Pertanyaan: 'Berdasarkan Pasal 55 UU PTUN juncto PERMA No. 6 Tahun 2018 tentang Pedoman Penyelesaian Sengketa Administrasi Pemerintahan Setelah Menempuh Upaya Administratif, penghitungan tenggang waktu 90 hari pengajuan gugatan dimulai sejak...',
          Lampiran_Drive_URL: '',
          Opsi_A: 'Tanggal penetapan dan penandatanganan KTUN awal oleh pejabat yang berwenang.',
          Opsi_B: 'Diterimanya atau diumumkannya keputusan atas upaya administratif terakhir oleh Penggugat.',
          Opsi_C: '14 hari kerja sejak Penggugat mengirimkan somasi pertama kepada Tergugat.',
          Opsi_D: '180 hari kalender terhitung sejak terjadinya kerugian faktual di lapangan.',
          Opsi_E: 'Tidak dibatasi tenggang waktu apabila keputusan melanggar AUPB.',
          Panduan_Rubrik: '',
          Bobot_Nilai: 25,
          Status_Aktif: 'TRUE',
          Dibuat_Oleh: 'Dr. Hendra Wijaya, S.H., M.H.',
          Updated_At: now
        },
        {
          ID_Soal: 'SL-KWN-003',
          ID_Jenis_Soal: 'JNS-PG',
          Kategori_Materi: 'Kewenangan Absolut & Relatif',
          Pertanyaan: 'Tindakan Faktual (Onrechtmatige Overheidsdaad / OOD) oleh Badan dan/atau Pejabat Pemerintahan yang merugikan warga masyarakat pasca berlakunya UU No. 30 Tahun 2014 dan PERMA No. 2 Tahun 2019 merupakan kewenangan absolut dari...',
          Lampiran_Drive_URL: '',
          Opsi_A: 'Pengadilan Negeri sesuai domisili Tergugat.',
          Opsi_B: 'Pengadilan Tata Usaha Negara (Peradilan TUN).',
          Opsi_C: 'Mahkamah Agung pada tingkat pertama.',
          Opsi_D: 'Komisi Informasi Pusat.',
          Opsi_E: 'Pengadilan Niaga setempat.',
          Panduan_Rubrik: '',
          Bobot_Nilai: 25,
          Status_Aktif: 'TRUE',
          Dibuat_Oleh: 'Hj. Ratna Kusuma, S.H., M.Hum.',
          Updated_At: now
        },
        {
          ID_Soal: 'SL-FRM-004',
          ID_Jenis_Soal: 'JNS-PG',
          Kategori_Materi: 'Syarat Formal Gugatan',
          Pertanyaan: 'Dalam tahap Pemeriksaan Persiapan (Pasal 63 UU PTUN), Majelis Hakim wajib memberi nasihat kepada Penggugat untuk melengkapi syarat formal gugatan (Pasal 56) dalam jangka waktu paling lama...',
          Lampiran_Drive_URL: '',
          Opsi_A: '7 (tujuh) hari kerja tanpa perpanjangan.',
          Opsi_B: '14 (empat belas) hari kalender sejak sidang pertama.',
          Opsi_C: '30 (tiga puluh) hari, dengan konsekuensi gugatan dinyatakan tidak dapat diterima apabila diabaikan.',
          Opsi_D: '45 (empat puluh lima) hari kerja sejak relaas panggilan.',
          Opsi_E: '90 (sembilan puluh) hari mengikuti masa daluarsa gugatan.',
          Panduan_Rubrik: '',
          Bobot_Nilai: 25,
          Status_Aktif: 'TRUE',
          Dibuat_Oleh: 'Hj. Ratna Kusuma, S.H., M.Hum.',
          Updated_At: now
        },
        {
          ID_Soal: 'SL-KASUS-005',
          ID_Jenis_Soal: 'JNS-KASUS',
          Kategori_Materi: 'Draf Gugatan',
          Pertanyaan: 'KASUS POSISI: Bupati Morowali menerbitkan SK No. 412/2025 tertanggal 10 Januari 2026 tentang Pencabutan IUP Operasi Produksi milik PT Mandiri Sentosa tanpa surat peringatan. Pemohon mengajukan Keberatan pada 20 Januari 2026 yang tidak dijawab, lalu mengajukan Banding Administratif kepada Gubernur pada 15 Februari 2026 yang ditolak melalui SK Gubernur tertanggal 28 Februari 2026. Susunlah Draf Gugatan TUN mencakup: (1) Objek Sengketa & Kewenangan PTUN, (2) Tenggang Waktu & Upaya Administratif, (3) Posita Pelanggaran Peraturan & AUPB, serta (4) Rumusan Petitum lengkap!',
          Lampiran_Drive_URL: 'Berkas_Kasus_SK_412_2025.pdf',
          Opsi_A: '', Opsi_B: '', Opsi_C: '', Opsi_D: '', Opsi_E: '',
          Kunci_Jawaban: '',
          Panduan_Rubrik: 'Kriteria 1 (0-30): Ketepatan Objek Sengketa Pasal 1 angka 9 UU 51/2009 & Legal Standing.\nKriteria 2 (0-30): Alur upaya administratif PERMA 6/2018 & perhitungan tenggang waktu 90 hari Pasal 55.\nKriteria 3 (0-40): Sistematika Posita AUPB (Asas Kecermatan & Kepastian Hukum) serta ketepatan Petitum batal/tidak sah & pencabutan SK.',
          Bobot_Nilai: 50,
          Status_Aktif: 'TRUE',
          Dibuat_Oleh: 'Dr. Hendra Wijaya, S.H., M.H.',
          Updated_At: now
        }
      ],
      sesiUjian: [
        {
          ID_Sesi: 'SESI-2026-01',
          Nama_Seleksi: 'Sesi 1: Tes Substantif & Draf Gugatan Posbakum PTUN',
          Tahun_Anggaran: '2026',
          Waktu_Mulai: now,
          Waktu_Selesai: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
          Durasi_Menit: 90,
          Token_Ujian: 'PTUN-7821-KT',
          Acak_Urutan_Soal: 'TRUE',
          Acak_Opsi_PG: 'TRUE',
          Passing_Grade: 75,
          Status_Sesi: 'Aktif',
          Tambahan_Menit: 0
        },
        {
          ID_Sesi: 'SESI-2026-02',
          Nama_Seleksi: 'Sesi 2: Gelombang Susulan Delegasi Paralegal LPBH',
          Tahun_Anggaran: '2026',
          Waktu_Mulai: new Date(Date.now() + 2 * 86400 * 1000).toISOString(),
          Waktu_Selesai: new Date(Date.now() + 9 * 86400 * 1000).toISOString(),
          Durasi_Menit: 90,
          Token_Ujian: 'PTUN-9043-GL',
          Acak_Urutan_Soal: 'TRUE',
          Acak_Opsi_PG: 'TRUE',
          Passing_Grade: 75,
          Status_Sesi: 'Draft',
          Tambahan_Menit: 0
        }
      ],
      peserta: [
        {
          ID_Peserta: 'PST-001',
          Nama_Lengkap: 'Fadhil Rahman, S.H., M.H.',
          Asal_LPBH: 'PBH PERADI Palembang',
          Jabatan_Peran: 'Advokat',
          Kode_Login: 'PSBK-2026-001',
          ID_Sesi: 'SESI-2026-01',
          Status_Ujian: 'Selesai',
          Waktu_Mulai: new Date(Date.now() - 5400 * 1000).toISOString(),
          Waktu_Selesai: new Date(Date.now() - 1200 * 1000).toISOString(),
          Jumlah_Pindah_Tab: 0
        },
        {
          ID_Peserta: 'PST-002',
          Nama_Lengkap: 'Annisa Rahmawati, S.H.',
          Asal_LPBH: 'LBH Keadilan Palembang',
          Jabatan_Peran: 'Advokat',
          Kode_Login: 'PSBK-2026-002',
          ID_Sesi: 'SESI-2026-01',
          Status_Ujian: 'Selesai',
          Waktu_Mulai: new Date(Date.now() - 5100 * 1000).toISOString(),
          Waktu_Selesai: new Date(Date.now() - 900 * 1000).toISOString(),
          Jumlah_Pindah_Tab: 0
        },
        {
          ID_Peserta: 'PST-003',
          Nama_Lengkap: 'Bambang Prakoso, S.H.',
          Asal_LPBH: 'Posbakumadin Pengadilan',
          Jabatan_Peran: 'Advokat',
          Kode_Login: 'PSBK-2026-003',
          ID_Sesi: 'SESI-2026-01',
          Status_Ujian: 'Selesai',
          Waktu_Mulai: new Date(Date.now() - 4800 * 1000).toISOString(),
          Waktu_Selesai: new Date(Date.now() - 600 * 1000).toISOString(),
          Jumlah_Pindah_Tab: 1
        },
        {
          ID_Peserta: 'PST-004',
          Nama_Lengkap: 'Dewi Kartika, S.H.',
          Asal_LPBH: 'LBH IKADIN',
          Jabatan_Peran: 'Paralegal',
          Kode_Login: 'PSBK-2026-004',
          ID_Sesi: 'SESI-2026-01',
          Status_Ujian: 'Selesai',
          Waktu_Mulai: new Date(Date.now() - 4600 * 1000).toISOString(),
          Waktu_Selesai: new Date(Date.now() - 400 * 1000).toISOString(),
          Jumlah_Pindah_Tab: 0
        },
        {
          ID_Peserta: 'PST-005',
          Nama_Lengkap: 'Retno Indrawati, S.H.',
          Asal_LPBH: 'PBH PERADI Palembang',
          Jabatan_Peran: 'Advokat',
          Kode_Login: 'PSBK-2026-005',
          ID_Sesi: 'SESI-2026-01',
          Status_Ujian: 'Mengerjakan',
          Waktu_Mulai: new Date(Date.now() - 2400 * 1000).toISOString(),
          Waktu_Selesai: '',
          Jumlah_Pindah_Tab: 1,
          Progres_Live: 4,
          Ragu_Live: 1
        },
        {
          ID_Peserta: 'PST-006',
          Nama_Lengkap: 'Rizky Darmawan, S.H.',
          Asal_LPBH: 'Posbakumadin Pengadilan',
          Jabatan_Peran: 'Delegasi',
          Kode_Login: 'PSBK-2026-006',
          ID_Sesi: 'SESI-2026-01',
          Status_Ujian: 'Mengerjakan',
          Waktu_Mulai: new Date(Date.now() - 2900 * 1000).toISOString(),
          Waktu_Selesai: '',
          Jumlah_Pindah_Tab: 3,
          Progres_Live: 3,
          Ragu_Live: 1
        },
        {
          ID_Peserta: 'PST-007',
          Nama_Lengkap: 'Ahmad Fauzi, S.H.',
          Asal_LPBH: 'YLBHI Bantuan Hukum',
          Jabatan_Peran: 'Advokat',
          Kode_Login: 'PSBK-2026-089',
          ID_Sesi: 'SESI-2026-01',
          Status_Ujian: 'Belum Mulai',
          Waktu_Mulai: '',
          Waktu_Selesai: '',
          Jumlah_Pindah_Tab: 0
        }
      ],
      jawabanHasil: [
        {
          ID_Hasil: 'HSL-88401',
          ID_Peserta: 'PST-001',
          ID_Sesi: 'SESI-2026-01',
          Snapshot_Urutan_Soal_JSON: '["SL-KTUN-001","SL-TW90-002","SL-KWN-003","SL-FRM-004","SL-KASUS-005"]',
          Jawaban_PG_JSON: '{"SL-KTUN-001":"B","SL-TW90-002":"B","SL-KWN-003":"B","SL-FRM-004":"C"}',
          Jawaban_Kasus_JSON: '{"SL-KASUS-005":"SURAT GUGATAN TATA USAHA NEGARA\\n\\nKepada Yth. Ketua PTUN...\\n\\nI. OBJEK SENGKETA & KEWENANGAN\\nObjek sengketa adalah SK Bupati Morowali No. 412/2025 yang bersifat konkret, individual, dan final sesuai Pasal 1 angka 9 UU 51/2009.\\n\\nII. UPAYA ADMINISTRATIF & TENGGANG WAKTU\\nPenggugat telah menempuh keberatan (20 Jan 2026) dan banding administratif ke Gubernur yang ditolak pada 28 Feb 2026 sesuai Pasal 75-76 UU 30/2014 jo. PERMA 6/2018, sehingga gugatan masih dalam tenggang waktu 90 hari Pasal 55 UU PTUN.\\n\\nIII. POSITA (ALASAN GUGATAN)\\nTergugat melanggar prosedur peringatan bertahap serta melanggar AUPB khususnya Asas Kecermatan dan Asas Kepastian Hukum.\\n\\nIV. PETITUM\\n1. Mengabulkan gugatan Penggugat seluruhnya;\\n2. Menyatakan batal atau tidak sah SK Bupati No. 412/2025;\\n3. Mewajibkan Tergugat mencabut SK Bupati No. 412/2025;\\n4. Menghukum Tergugat membayar biaya perkara."}',
          Skor_PG_Otomatis: 100,
          Skor_Kasus_Manual: 90,
          Detail_Rubrik_JSON: '{"kriteria1":28,"kriteria2":28,"kriteria3":34}',
          Nilai_Akhir: 96,
          Status_Kelulusan: 'LULUS',
          Catatan_Penguji: 'Sistematika gugatan sangat tajam, rujukan PERMA 6/2018 dan rumusan petitum lengkap dan presisi.',
          Korektor_ID: 'Hj. Ratna Kusuma, S.H., M.Hum.',
          Waktu_Submit: new Date(Date.now() - 1200 * 1000).toISOString()
        },
        {
          ID_Hasil: 'HSL-88402',
          ID_Peserta: 'PST-002',
          ID_Sesi: 'SESI-2026-01',
          Snapshot_Urutan_Soal_JSON: '["SL-KTUN-001","SL-TW90-002","SL-KWN-003","SL-FRM-004","SL-KASUS-005"]',
          Jawaban_PG_JSON: '{"SL-KTUN-001":"B","SL-TW90-002":"B","SL-KWN-003":"B","SL-FRM-004":"B"}',
          Jawaban_Kasus_JSON: '{"SL-KASUS-005":"SURAT GUGATAN TUN\\n\\nI. OBJEK SENGKETA: SK Bupati No. 412/2025 tentang Pencabutan IUP OP PT Mandiri Sentosa.\\nII. TENGGANG WAKTU: Dihitung sejak penolakan Banding Administratif oleh Gubernur tanggal 28 Februari 2026 sesuai PERMA No. 6 Tahun 2018, masih di bawah 90 hari.\\nIII. POSITA: Pencabutan izin tanpa peringatan tertulis melanggar peraturan perundang-undangan serta Asas Kecermatan dan Asas Larangan Sewenang-wenang.\\nIV. PETITUM: Mengabulkan gugatan seluruhnya, menyatakan batal/tidak sah SK 412/2025, mewajibkan Tergugat mencabut SK a quo, dan membebankan biaya perkara kepada Tergugat."}',
          Skor_PG_Otomatis: 75,
          Skor_Kasus_Manual: 84,
          Detail_Rubrik_JSON: '{"kriteria1":26,"kriteria2":26,"kriteria3":32}',
          Nilai_Akhir: 78.6,
          Status_Kelulusan: 'LULUS',
          Catatan_Penguji: 'Analisis upaya administratif dan petitum sudah sesuai standar Hukum Acara PTUN.',
          Korektor_ID: 'Hj. Ratna Kusuma, S.H., M.Hum.',
          Waktu_Submit: new Date(Date.now() - 900 * 1000).toISOString()
        },
        {
          ID_Hasil: 'HSL-88403',
          ID_Peserta: 'PST-003',
          ID_Sesi: 'SESI-2026-01',
          Snapshot_Urutan_Soal_JSON: '["SL-KTUN-001","SL-TW90-002","SL-KWN-003","SL-FRM-004","SL-KASUS-005"]',
          Jawaban_PG_JSON: '{"SL-KTUN-001":"B","SL-TW90-002":"B","SL-KWN-003":"A","SL-FRM-004":"C"}',
          Jawaban_Kasus_JSON: '{"SL-KASUS-005":"SURAT GUGATAN TATA USAHA NEGARA\\n\\nKepada Yth. Ketua Pengadilan Tata Usaha Negara\\n\\nPENGGUGAT: PT Mandiri Sentosa (Kuasa Hukum: Bambang Prakoso, S.H. - Posbakumadin)\\nTERGUGAT: Bupati Morowali\\n\\nI. DUDUK PERKARA & TENGGANG WAKTU (POSITA)\\n1. Bahwa Objek Sengketa adalah Keputusan Bupati Morowali No. 412/2025 tanggal 10 Januari 2026 tentang Pencabutan IUP OP PT Mandiri Sentosa yang bersifat konkret, individual, dan final.\\n2. Bahwa Penggugat telah menempuh upaya administratif Keberatan (20 Januari 2026) dan Banding Administratif ke Gubernur (15 Februari 2026) yang ditolak pada 28 Februari 2026 sesuai UU 30/2014 jo. PERMA 6/2018.\\n3. Bahwa pendaftaran gugatan masih jauh di bawah batas tenggang waktu 90 hari Pasal 55 UU PTUN.\\n4. Bahwa Tergugat melanggar Asas Kecermatan dan Asas Kepastian Hukum karena tidak memberikan peringatan tertulis terlebih dahulu.\\n\\nII. TUNTUTAN HUKUM (PETITUM)\\n1. Mengabulkan gugatan Penggugat seluruhnya;\\n2. Menyatakan batal atau tidak sah SK Bupati Morowali No. 412/2025;\\n3. Mewajibkan Tergugat mencabut SK Bupati Morowali No. 412/2025 dan memulihkan hak usaha Penggugat;\\n4. Menghukum Tergugat membayar biaya perkara."}',
          Skor_PG_Otomatis: 75,
          Skor_Kasus_Manual: '',
          Detail_Rubrik_JSON: '{}',
          Nilai_Akhir: 45,
          Status_Kelulusan: 'MENUNGGU_KOREKSI',
          Catatan_Penguji: '',
          Korektor_ID: '',
          Waktu_Submit: new Date(Date.now() - 600 * 1000).toISOString()
        },
        {
          ID_Hasil: 'HSL-88404',
          ID_Peserta: 'PST-004',
          ID_Sesi: 'SESI-2026-01',
          Snapshot_Urutan_Soal_JSON: '["SL-KTUN-001","SL-TW90-002","SL-KWN-003","SL-FRM-004","SL-KASUS-005"]',
          Jawaban_PG_JSON: '{"SL-KTUN-001":"B","SL-TW90-002":"B","SL-KWN-003":"B","SL-FRM-004":"C"}',
          Jawaban_Kasus_JSON: '{"SL-KASUS-005":"ANALISIS SENGKETA TUN & GUGATAN:\\n1. Objek sengketa memenuhi Pasal 1 angka 9 UU PTUN karena mencabut izin operasional badan hukum perdata secara final.\\n2. Tenggang waktu dihitung sejak diterimanya penolakan banding administratif Gubernur tanggal 28 Februari 2026 (masih memenuhi Pasal 55 UU PTUN).\\n3. Alasan gugatan: Cacat prosedur karena tanpa surat peringatan bertahap dan melanggar AUPB.\\n4. Petitum: Menyatakan batal/tidak sah SK Pencabutan IUP dan mewajibkan pencabutan keputusan objek sengketa."}',
          Skor_PG_Otomatis: 100,
          Skor_Kasus_Manual: '',
          Detail_Rubrik_JSON: '{}',
          Nilai_Akhir: 60,
          Status_Kelulusan: 'MENUNGGU_KOREKSI',
          Catatan_Penguji: '',
          Korektor_ID: '',
          Waktu_Submit: new Date(Date.now() - 400 * 1000).toISOString()
        }
      ],
      logAudit: [
        { Timestamp: now, ID_User: 'USR-001', Role: 'ADMIN_PANITIA', Aksi: 'Generate_Token', Detail_Perubahan: '{"ID_Sesi":"SESI-2026-01"}' },
        { Timestamp: new Date(Date.now() - 600000).toISOString(), ID_User: 'PST-003', Role: 'PESERTA', Aksi: 'SUBMIT_UJIAN', Detail_Perubahan: '{"ID_Hasil":"HSL-88403","Sesi":"SESI-2026-01"}' },
        { Timestamp: new Date(Date.now() - 1200000).toISOString(), ID_User: 'USR-002', Role: 'PENGUJI', Aksi: 'Koreksi_Nilai', Detail_Perubahan: '{"ID_Hasil":"HSL-88401","Skor_Kasus":90,"Nilai_Akhir":96}' }
      ],
      rahasiaMask: {
        FONNTE_TOKEN: { ada: true, tampil: 'FNT9••••••8kQ' },
        WEBHOOK_SECRET: { ada: false, tampil: '' },
        EMAIL_NOTIF_TUJUAN: { ada: true, tampil: 'ppk.••••••.id' },
        GOOGLE_CLIENT_ID: { ada: false, tampil: '' }
      },
      baSignatures: {
        'SESI-2026-01': { kode: 'BA-SESI-2026-01-2026', sig: 'PTUN9F4A2C8E11B7' },
        'SESI-2026-02': { kode: 'BA-SESI-2026-02-2026', sig: 'PTUN3D8B1E74C9A2' }
      },
    };
  }

  // ==========================================================================
  // 5. STORE STATE REAKTIF & SWR LOCALSTORAGE
  // ==========================================================================
  const Store = {
    session: null,
    token: '',
    currentRoute: 'dashboard',
    lastSyncAt: 0,
    lastDataHash: '',
    data: null,
    csvPreviewRows: [],
    koreksiIdx: 0,
    auditSubTab: 'audit', // 'audit' | 'rahasia' | 'migrasi'
    migrasiReport: null,
    cbtState: {
      activeIdx: 0,
      soal: [],
      sesi: null,
      peserta: null,
      jawabanPg: {},
      jawabanKasus: {},
      ragu: {},
      tabCount: 0,
      remainingSec: 5400,
      sudahSubmit: false,
      waktuSubmit: '',
      broadcast: '',
      timerId: null
    },

    init() {
      purgeLegacySecretKeys();
      // Sesi lama di localStorage tidak lagi dipercaya (F-K4) — hapus agar
      // pengguna login ulang dan mendapat sesi sessionStorage + expiresAt.
      localStorage.removeItem(STORAGE_NS + 'session');
      localStorage.removeItem(STORAGE_NS + 'token');
      localStorage.removeItem(STORAGE_NS + 'expiresAt');
      let savedSession = null;
      let savedToken = null;
      let savedExpiresAt = null;
      try {
        savedSession = sessionStorage.getItem(STORAGE_NS + 'session');
        savedToken = sessionStorage.getItem(STORAGE_NS + 'token');
        savedExpiresAt = sessionStorage.getItem(STORAGE_NS + 'expiresAt');
      } catch (_) {}
      const savedData = localStorage.getItem(STORAGE_NS + 'data');
      if (savedData) {
        try { this.data = stripSecretsFromData(JSON.parse(savedData)); } catch (_) { this.data = null; }
      }
      if (!this.data) {
        this.data = buildDefaultSeedData();
        this.persistData();
      }
      if (savedSession && savedToken) {
        const expMs = Number(savedExpiresAt) || 0;
        if (!expMs || Date.now() > expMs) {
          // Sesi kedaluwarsa (atau tanpa expiresAt = sesi lama): paksa login ulang.
          this.clearSession();
        } else {
          try {
            this.session = JSON.parse(savedSession);
            this.token = savedToken;
          } catch (_) {
            this.session = null;
            this.token = '';
          }
        }
      }
    },

    _persistTimer: null,
    persistDataSkrg() {
      try {
        // Jangan pernah menulis kunci jawaban / kredensial ke localStorage.
        localStorage.setItem(STORAGE_NS + 'data', JSON.stringify(stripSecretsFromData(this.data)));
      } catch (_) {}
    },
    // v2.7.5: penulisan cache localStorage ditunda ke waktu idle browser agar
    // tidak memblokir tampilan (kartu PIN, dashboard sesudah login). Data
    // server tetap sumber kebenaran; cache ditulis menyusul dan dipaksa
    // flush saat tab disembunyikan/ditutup (lihat pendengar di bawah).
    persistData() {
      if (this._persistTimer) return;
      const tulis = () => { this._persistTimer = null; this.persistDataSkrg(); };
      if (window.requestIdleCallback) {
        this._persistTimer = window.requestIdleCallback(tulis, { timeout: 800 });
      } else {
        this._persistTimer = setTimeout(tulis, 30);
      }
    },
    flushPersistData() {
      if (!this._persistTimer) return;
      if (window.cancelIdleCallback) { try { window.cancelIdleCallback(this._persistTimer); } catch (_) {} }
      clearTimeout(this._persistTimer);
      this._persistTimer = null;
      this.persistDataSkrg();
    },

    saveSession(user, token) {
      this.session = user;
      this.token = token;
      const expiresAt = Date.now() + SESSION_TTL_MS;
      try {
        sessionStorage.setItem(STORAGE_NS + 'session', JSON.stringify(user));
        sessionStorage.setItem(STORAGE_NS + 'token', token);
        sessionStorage.setItem(STORAGE_NS + 'expiresAt', String(expiresAt));
      } catch (_) {}
      localStorage.removeItem(STORAGE_NS + 'session');
      localStorage.removeItem(STORAGE_NS + 'token');
      localStorage.removeItem(STORAGE_NS + 'expiresAt');
    },

    clearSession() {
      this.session = null;
      this.token = '';
      if (this.cbtState.timerId) clearInterval(this.cbtState.timerId);
      try {
        sessionStorage.removeItem(STORAGE_NS + 'session');
        sessionStorage.removeItem(STORAGE_NS + 'token');
        sessionStorage.removeItem(STORAGE_NS + 'expiresAt');
      } catch (_) {}
      localStorage.removeItem(STORAGE_NS + 'session');
      localStorage.removeItem(STORAGE_NS + 'token');
      localStorage.removeItem(STORAGE_NS + 'expiresAt');
      // Bersihkan draf CBT dan salinan data tersimpan (F-K4). Data di memori
      // dibiarkan apa adanya untuk halaman saat ini; muat ulang membangun
      // ulang seed bersih tanpa rahasia.
      try {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
        keys.forEach(k => {
          if (k && k.indexOf(STORAGE_NS + 'cbt_') === 0) localStorage.removeItem(k);
        });
        localStorage.removeItem(STORAGE_NS + 'data');
      } catch (_) {}
    }
  };

  // ==========================================================================
  // 6. KLIEN API REST TEROPTIMASI (Deduplikasi, Retry, Idempotensi, Anti-CORS)
  // ==========================================================================
  const _inflight = {};
  let _writeEpoch = 0;

  async function api(action, payload = {}, opts = {}) {
    const isRead = /^(publicConfig|adminBootstrap|pesertaBootstrap|monitorPoll|verifikasiBeritaAcara|batch)$/i.test(action);
    if (!isRead) {
      _writeEpoch++;
      return apiExecute(action, payload, opts, false);
    }
    const key = _writeEpoch + '|' + action + '|' + JSON.stringify(payload || {});
    if (_inflight[key]) return _inflight[key];
    const p = apiExecute(action, payload, opts, true);
    _inflight[key] = p;
    p.finally(() => { delete _inflight[key]; });
    return p;
  }

  async function apiExecute(action, payload, opts, isRead) {
    // Jika belum ada URL GAS terpasang -> jalankan di Mesin Simulasi Lokal 0ms!
    if (!isLiveMode()) {
      return localSimulatedApi(action, payload);
    }

    const url = getGasUrl();
    const reqId = opts.reqId || (isRead ? '' : genReqId());
    const maxAttempts = isRead ? 3 : 2;
    const timeoutMs = isRead ? 25000 : 60000;

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const t0 = performance.now();
      try {
        const res = await fetch(url, {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // WAJIB text/plain agar bebas CORS preflight GAS
          body: JSON.stringify({
            action: action,
            data: payload,
            token: Store.token || '',
            reqId: reqId
          }),
          signal: ctrl.signal
        });
        clearTimeout(timer);
        const json = await res.json();
        Perf.record(performance.now() - t0, json.ms || 0, json.cached, json.timing, action);

        if (json && json.nq && isLiveMode()) {
          // Picu pengurasan antrean notifikasi secara asinkron tanpa memblokir UI
          setTimeout(() => {
            fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              body: JSON.stringify({ action: 'drainNotif', data: {} })
            }).catch(() => {});
          }, 300);
        }

        if (!json.success && /^UNAUTH:/i.test(json.message || '')) {
          Store.clearSession();
          showShell('login');
          toast('Sesi Anda telah berakhir. Silakan login kembali.', 'warning');
        }
        return json;
      } catch (err) {
        clearTimeout(timer);
        lastErr = err;
        if (attempt < maxAttempts) {
          await new Promise(r => setTimeout(r, 500 * attempt));
        }
      }
    }
    return {
      success: false,
      message: 'Gagal terhubung ke server GAS: ' + (lastErr ? lastErr.message : 'Timeout jaringan')
    };
  }

  // ==========================================================================
  // 7. MESIN SIMULASI LOKAL 0ms (100% Paritas Fitur dengan Backend Kode.gs)
  // ==========================================================================
  async function localSimulatedApi(action, data) {
    Perf.recordInstant('0ms • Lokal Simulasi');
    const db = Store.data;
    const now = new Date().toISOString();

    switch (action) {
      case 'loginInternal': {
        const id = String(data.identitas || '').trim().toLowerCase();
        // Mode simulasi: login internal HANYA dengan flag eksplisit ?demo=1
        // (F-K2/F-K3). Tidak ada kredensial hardcode di kode ini; sandi tidak
        // diverifikasi di simulator karena tidak ada penyimpanan sandi demo.
        // JANGAN pakai mode ini untuk ujian sesungguhnya.
        if (!isExplicitDemo()) {
          return { success: false, message: 'Mode Simulasi: login internal hanya tersedia dengan flag ?demo=1 di URL (latihan internal saja, bukan produksi).' };
        }
        const listUsers = db.penggunaInternal || [];
        const found = listUsers.find(u =>
          String(u.Email || '').toLowerCase() === id ||
          String(u.NIP_Jabatan || '').toLowerCase() === id ||
          String(u.ID_User || '').toLowerCase() === id
        );
        if (!found || String(found.Status_Aktif).toUpperCase() === 'FALSE') {
          return { success: false, message: 'Simulasi Lokal: Akun tidak ditemukan atau nonaktif.' };
        }
        // Sandi tidak diverifikasi di mode demo eksplisit (?demo=1).
        const userObj = {
          uid: found.ID_User,
          role: found.Role,
          nama: found.Nama_Lengkap,
          meta: { nip: found.NIP_Jabatan, email: found.Email }
        };
        return { success: true, token: 'sim-hmac-' + Date.now(), user: userObj, bootstrap: Object.assign({ user: userObj, serverTime: now }, db) };
      }

      case 'loginPeserta': {
        const kode = String(data.kodeLogin || '').trim().toUpperCase();
        const tok = String(data.tokenUjian || '').trim().toUpperCase();
        const p = db.peserta.find(x => String(x.Kode_Login).toUpperCase() === kode);
        if (!p) return { success: false, message: 'Kode Peserta tidak ditemukan.' };
        // Login peserta diblokir di Mode Simulasi (F-K2): PIN tidak disimpan
        // di perangkat, sehingga tidak ada PIN yang bisa diterima di sini.
        // Ujian sesungguhnya hanya lewat mode live (backend GAS).
        return { success: false, message: 'Mode Simulasi: login peserta diblokir. Gunakan backend GAS (mode live) untuk ujian sesungguhnya.' };
        if (p.Status_Ujian === 'Dibekukan') return { success: false, message: 'Sesi ujian Anda telah dibekukan oleh Pengawas.' };
        const sesi = db.sesiUjian.find(s => s.ID_Sesi === p.ID_Sesi);
        if (!sesi || sesi.Status_Sesi !== 'Aktif') return { success: false, message: 'Sesi ujian belum aktif atau sudah ditutup.' };
        if (String(sesi.Token_Ujian).toUpperCase() !== tok) return { success: false, message: 'Token Sesi Ujian tidak valid atau sudah kadaluarsa.' };

        const cfg = db.pengaturan || {};
        if (String(cfg.CEK_JADWAL_LOGIN || 'FALSE').toUpperCase() === 'TRUE' && p.Status_Ujian !== 'Selesai') {
          const nowMs = Date.now();
          const zona = cfg.ZONA_WAKTU_UJIAN || 'WIB';
          const extraMinTotal = (Number(sesi.Tambahan_Menit) || 0) + (Number(p.Tambahan_Menit) || 0);
          if (sesi.Waktu_Mulai) {
            const startMs = new Date(sesi.Waktu_Mulai).getTime();
            if (!isNaN(startMs) && nowMs < startMs) {
              const sisaMnt = Math.ceil((startMs - nowMs) / 60000);
              return { success: false, message: `Sesi ujian belum dimulai. Jadwal buka dalam ${sisaMnt} menit lagi (${zona}).` };
            }
            const toleransiMnt = Math.max(0, Number(cfg.TOLERANSI_TELAT_MENIT) || 0);
            if (toleransiMnt > 0 && !p.Waktu_Mulai && !isNaN(startMs) && nowMs > startMs + toleransiMnt * 60000) {
              return { success: false, message: `Batas toleransi keterlambatan masuk (${toleransiMnt} menit sejak ujian dibuka) telah terlewati.` };
            }
          }
          if (sesi.Waktu_Selesai) {
            const endMs = new Date(sesi.Waktu_Selesai).getTime();
            if (!isNaN(endMs) && nowMs > endMs + extraMinTotal * 60000) {
              return { success: false, message: `Waktu pelaksanaan sesi ujian "${sesi.Nama_Seleksi}" telah berakhir (${zona}).` };
            }
          }
        }

        if (!p.Waktu_Mulai && p.Status_Ujian !== 'Selesai') {
          p.Status_Ujian = 'Mengerjakan';
          p.Waktu_Mulai = now;
          Store.persistData();
        }
        const userObj = { uid: p.ID_Peserta, role: 'PESERTA', nama: p.Nama_Lengkap, meta: { kodeLogin: p.Kode_Login, lpbh: p.Asal_LPBH, jabatan: p.Jabatan_Peran, idSesi: p.ID_Sesi } };
        const boot = buildSimulatedPesertaBootstrap(p, sesi);
        return { success: true, token: 'sim-peserta-' + Date.now(), user: userObj, bootstrap: boot };
      }

      case 'adminBootstrap':
        return { success: true, cached: true, data: Object.assign({ serverTime: now, user: Store.session }, db) };

      case 'pesertaBootstrap': {
        const p = db.peserta.find(x => x.ID_Peserta === (Store.session && Store.session.uid)) || db.peserta[0];
        const s = db.sesiUjian.find(x => x.ID_Sesi === p.ID_Sesi) || db.sesiUjian[0];
        return { success: true, data: buildSimulatedPesertaBootstrap(p, s) };
      }

      case 'monitorPoll':
        return {
          success: true,
          cached: true,
          data: { serverTime: now, peserta: db.peserta, jawabanHasil: db.jawabanHasil, broadcast: Store.cbtState.broadcast || '' }
        };

      case 'verifikasiBeritaAcara': {
        const kode = String(data.kode || '').trim();
        const sig = String(data.sig || '').trim();
        const match = Object.values(db.baSignatures || {}).find(x => x.kode === kode && x.sig === sig);
        return {
          success: true,
          valid: !!match,
          kode: kode,
          instansi: db.pengaturan.NAMA_INSTANSI,
          message: match
            ? 'Dokumen Berita Acara TERVERIFIKASI ASLI melalui tanda tangan kriptografi HMAC PTUN.'
            : 'PERINGATAN: Kode atau tanda tangan HMAC dokumen tidak cocok.'
        };
      }

      case 'simpanJenisSoal': {
        // v2.7.7 simulator: normalisasi daftar sesi + tolak ID tak dikenal.
        const daftar = parseDaftarSesiJenis(data.ID_Sesi);
        const valid = new Set((db.sesiUjian || []).map(x => String(x.ID_Sesi).toUpperCase()));
        const takDikenal = daftar.filter(id => !valid.has(id));
        if (takDikenal.length) {
          return { success: false, message: 'ID Sesi tidak terdaftar: ' + takDikenal.join(', ') + '. Pilih sesi yang sudah ada di menu Sesi & Token Ujian, atau kosongkan untuk jenis soal Global.' };
        }
        const jns = (db.masterJenis || []).find(x => String(x.ID_Jenis).toUpperCase() === String(data.ID_Jenis || '').toUpperCase());
        if (jns) jns.ID_Sesi = daftar.join(',');
        Store.persistData();
        return { success: true, simulated: true, item: Object.assign({}, data, { ID_Sesi: daftar.join(',') }) };
      }

      case 'simpanSesiUjian': {
        // v2.7.7 simulator: sinkronisasi jenis<->sesi + tolak sesi 0 soal.
        const sesiId = String(data.ID_Sesi || '').trim().toUpperCase();
        const jenisList = db.masterJenis || [];
        const terpilih = new Set((Array.isArray(data.ID_Jenis_Terpilih) ? data.ID_Jenis_Terpilih : [])
          .map(x => String(x || '').trim().toUpperCase()).filter(Boolean));
        let adaGlobalAktif = false;
        let terpilihAktif = 0;
        jenisList.forEach(j => {
          const daftar = parseDaftarSesiJenis(j.ID_Sesi);
          if (!daftar.length) { if (jenisAktifAutoPg(j)) adaGlobalAktif = true; return; }
          if (terpilih.has(String(j.ID_Jenis).toUpperCase()) && jenisAktifAutoPg(j)) terpilihAktif++;
        });
        if (!adaGlobalAktif && !terpilihAktif) {
          return { success: false, message: 'Sesi "' + sesiId + '" tidak akan kebagian soal: belum ada jenis soal yang dipilih untuk sesi ini dan tidak ada jenis soal Global yang aktif. Centang minimal satu jenis soal pada form sesi, atau buat jenis soal Global di menu Master Jenis Soal, lalu simpan lagi.' };
        }
        jenisList.forEach(j => {
          const daftar = parseDaftarSesiJenis(j.ID_Sesi);
          if (!daftar.length) return;
          const dipilih = terpilih.has(String(j.ID_Jenis).toUpperCase());
          const terikat = daftar.indexOf(sesiId) > -1;
          if (dipilih && !terikat) j.ID_Sesi = daftar.concat([sesiId]).join(',');
          else if (!dipilih && terikat) j.ID_Sesi = daftar.filter(id => id !== sesiId).join(',');
        });
        Store.persistData();
        return { success: true, simulated: true, item: data };
      }

      case 'hapusJenisSoal':
      case 'simpanSoal':
      case 'importBankSoalCsv':
      case 'toggleStatusSoal':
      case 'hapusSoal':
      case 'putarTokenSesi':
      case 'hapusSesiUjian':
      case 'simpanPeserta':
      case 'resetPinPesertaApi':
      case 'resetStatusPesertaApi':
      case 'hapusPeserta':
      case 'simpanJawabanBerkala': {
        const uid = Store.session && Store.session.uid;
        const pst = (db.peserta || []).find(x => x.ID_Peserta === uid);
        const sesi = pst ? ((db.sesiUjian || []).find(s => s.ID_Sesi === pst.ID_Sesi) || {}) : {};
        const cfg = db.pengaturan || {};
        Store.persistData();
        return {
          success: true,
          simulated: true,
          savedAt: now,
          timeSync: pst ? {
            serverTime: now,
            durasiMenit: Number(sesi.Durasi_Menit) || 90,
            tambahanSesi: Number(sesi.Tambahan_Menit) || 0,
            tambahanPeserta: Number(pst.Tambahan_Menit) || 0,
            waktuMulaiPeserta: pst.Waktu_Mulai || '',
            waktuSelesaiSesi: sesi.Waktu_Selesai || '',
            statusPeserta: pst.Status_Ujian || '',
            modeWaktu: cfg.MODE_WAKTU_UJIAN || 'FLEKSIBEL',
            peringatanMenit: Number(cfg.PERINGATAN_WAKTU_MENIT) || 10,
            minSubmitMenit: Number(cfg.MIN_WAKTU_SUBMIT_MENIT) || 0,
            autoSubmitHabis: String(cfg.AUTO_SUBMIT_HABIS || 'TRUE').toUpperCase() !== 'FALSE',
            tampilkanTimer: String(cfg.TAMPILKAN_TIMER_PESERTA || 'TRUE').toUpperCase() !== 'FALSE',
            broadcast: Store.cbtState.broadcast || ''
          } : null
        };
      }

      case 'aturWaktuSesi': {
        const id = String(data.ID_Sesi || '');
        const s = (db.sesiUjian || []).find(x => x.ID_Sesi === id);
        if (!s) return { success: false, message: 'Sesi tidak ditemukan.' };
        if (data.Durasi_Menit !== undefined) s.Durasi_Menit = Math.min(720, Math.max(1, Number(data.Durasi_Menit) || 90));
        if (data.Waktu_Mulai !== undefined) s.Waktu_Mulai = String(data.Waktu_Mulai || '');
        if (data.Waktu_Selesai !== undefined) s.Waktu_Selesai = String(data.Waktu_Selesai || '');
        if (data.deltaMenit !== undefined) {
          s.Tambahan_Menit = Math.max(0, Math.min(300, (Number(s.Tambahan_Menit) || 0) + (Number(data.deltaMenit) || 0)));
        } else if (data.Tambahan_Menit !== undefined) {
          s.Tambahan_Menit = Math.max(0, Math.min(300, Number(data.Tambahan_Menit) || 0));
        }
        db.logAudit.unshift({
          Timestamp: now,
          ID_User: Store.session ? Store.session.uid : 'ADMIN',
          Role: 'ADMIN_PANITIA',
          Aksi: 'ATUR_WAKTU_SESI',
          Detail_Perubahan: JSON.stringify({ ID_Sesi: id, Durasi_Menit: s.Durasi_Menit, Tambahan_Menit: s.Tambahan_Menit })
        });
        Store.persistData();
        return { success: true, item: s, message: `Pengaturan waktu sesi ${id} diperbarui.` };
      }

      case 'tambahWaktuPeserta': {
        const id = String(data.ID_Peserta || '');
        const p = (db.peserta || []).find(x => x.ID_Peserta === id);
        if (!p) return { success: false, message: 'Peserta tidak ditemukan.' };
        if (data.deltaMenit !== undefined) {
          p.Tambahan_Menit = Math.max(0, Math.min(240, (Number(p.Tambahan_Menit) || 0) + (Number(data.deltaMenit) || 0)));
        } else if (data.Tambahan_Menit !== undefined) {
          p.Tambahan_Menit = Math.max(0, Math.min(240, Number(data.Tambahan_Menit) || 0));
        }
        db.logAudit.unshift({
          Timestamp: now,
          ID_User: Store.session ? Store.session.uid : 'ADMIN',
          Role: 'ADMIN_PANITIA',
          Aksi: 'TAMBAH_WAKTU_PESERTA',
          Detail_Perubahan: JSON.stringify({ ID_Peserta: id, Tambahan_Menit: p.Tambahan_Menit })
        });
        Store.persistData();
        return { success: true, ID_Peserta: id, Tambahan_Menit: p.Tambahan_Menit, message: `Tambahan waktu peserta diatur ke +${p.Tambahan_Menit} menit.` };
      }

      case 'laporPindahTab':
      case 'kumpulkanUjian':
      case 'bekukanPesertaUjian':
      case 'bukaBekuPesertaUjian': // v2.7.8: simulator — buka beku dianggap berhasil
      case 'siarkanPengumuman':
      case 'simpanKoreksiKasus':
      case 'arsipkanBeritaAcara':
      case 'simpanPengaturan':
      case 'simpanRahasiaAdmin': {
        Store.persistData();
        return { success: true, simulated: true };
      }

      case 'migrasiPindai':
        return {
          success: true,
          dryRun: true,
          sourceName: 'Database_Seleksi_Posbakum_2025_Lama (Simulasi)',
          report: [
            { sheet: 'Master_Jenis_Soal', foundInSource: true, sourceCount: 3, inserted: 1, updated: 0, skipped: 2 },
            { sheet: 'Bank_Soal', foundInSource: true, sourceCount: 45, inserted: 12, updated: 3, skipped: 30 },
            { sheet: 'Sesi_Ujian', foundInSource: true, sourceCount: 2, inserted: 0, updated: 0, skipped: 2 },
            { sheet: 'Peserta', foundInSource: true, sourceCount: 28, inserted: 6, updated: 1, skipped: 21 },
            { sheet: 'Jawaban_Hasil', foundInSource: true, sourceCount: 22, inserted: 4, updated: 0, skipped: 18 },
            { sheet: 'Log_Audit', foundInSource: true, sourceCount: 80, inserted: 15, updated: 0, skipped: 65 }
          ]
        };

      case 'migrasiEksekusi':
        db.logAudit.unshift({
          Timestamp: now,
          ID_User: Store.session ? Store.session.uid : 'ADMIN',
          Role: 'ADMIN_PANITIA',
          Aksi: 'MIGRASI_DATABASE',
          Detail_Perubahan: 'Delta-sync idempoten berhasil dijalankan (Simulasi)'
        });
        Store.persistData();
        return {
          success: true,
          dryRun: false,
          sourceName: 'Database_Seleksi_Posbakum_2025_Lama (Simulasi)',
          report: [
            { sheet: 'Master_Jenis_Soal', foundInSource: true, sourceCount: 3, inserted: 1, updated: 0, skipped: 2 },
            { sheet: 'Bank_Soal', foundInSource: true, sourceCount: 45, inserted: 12, updated: 3, skipped: 30 },
            { sheet: 'Peserta', foundInSource: true, sourceCount: 28, inserted: 6, updated: 1, skipped: 21 },
            { sheet: 'Jawaban_Hasil', foundInSource: true, sourceCount: 22, inserted: 4, updated: 0, skipped: 18 }
          ]
        };

      case 'simpanPenggunaInternal': {
        db.penggunaInternal = db.penggunaInternal || [];
        const id = String(data.ID_User || ('USR-' + Math.random().toString(36).slice(2, 6).toUpperCase())).trim().toUpperCase();
        const email = String(data.Email || '').trim().toLowerCase();
        const dup = db.penggunaInternal.find(u => String(u.Email || '').toLowerCase() === email && u.ID_User !== id);
        if (dup) return { success: false, message: `Email ${email} sudah digunakan oleh ${dup.ID_User}.` };
        const idx = db.penggunaInternal.findIndex(u => u.ID_User === id);
        const item = {
          ID_User: id,
          Nama_Lengkap: String(data.Nama_Lengkap || '').trim(),
          NIP_Jabatan: String(data.NIP_Jabatan || '').trim(),
          Email: email,
          Role: data.Role || 'PENGUJI',
          Status_Aktif: String(data.Status_Aktif).toUpperCase() === 'FALSE' ? 'FALSE' : 'TRUE',
        };
        if (idx > -1) db.penggunaInternal[idx] = item;
        else db.penggunaInternal.push(item);
        db.logAudit.unshift({
          Timestamp: now,
          ID_User: Store.session ? Store.session.uid : 'ADMIN',
          Role: 'ADMIN_PANITIA',
          Aksi: 'SIMPAN_PENGGUNA_INTERNAL',
          Detail_Perubahan: JSON.stringify({ ID_User: id, Email: email, Role: item.Role })
        });
        Store.persistData();
        return { success: true, message: 'Akun pengguna berhasil disimpan.', item };
      }

      case 'hapusPenggunaInternal': {
        db.penggunaInternal = db.penggunaInternal || [];
        const id = String(data.ID_User || '');
        if (Store.session && Store.session.uid === id) {
          return { success: false, message: 'Tidak dapat menghapus akun yang sedang aktif dipakai login.' };
        }
        db.penggunaInternal = db.penggunaInternal.filter(u => u.ID_User !== id);
        db.logAudit.unshift({
          Timestamp: now,
          ID_User: Store.session ? Store.session.uid : 'ADMIN',
          Role: 'ADMIN_PANITIA',
          Aksi: 'HAPUS_PENGGUNA_INTERNAL',
          Detail_Perubahan: JSON.stringify({ ID_User: id })
        });
        Store.persistData();
        return { success: true, message: 'Akun pengguna dihapus.' };
      }

      case 'ubahProfilMandiri': {
        db.penggunaInternal = db.penggunaInternal || [];
        const uid = Store.session ? Store.session.uid : '';
        const u = db.penggunaInternal.find(x => x.ID_User === uid);
        if (!u) return { success: false, message: 'Akun aktif tidak ditemukan di daftar pengguna.' };
        const nama = String(data.Nama_Lengkap || '').trim();
        const nip = String(data.NIP_Jabatan || '').trim();
        const email = String(data.Email || '').trim().toLowerCase();
        if (!nama || !email) return { success: false, message: 'Nama Lengkap dan Email wajib diisi.' };
        const dup = db.penggunaInternal.find(x => String(x.Email || '').toLowerCase() === email && x.ID_User !== uid);
        if (dup) return { success: false, message: `Email ${email} sudah digunakan akun lain.` };
        if (data.Password_Baru) {
          // Mode simulasi tidak menyimpan sandi, jadi tidak ada verifikasi
          // sandi lama di sini. Di mode live, verifikasi dilakukan server.
          if (String(data.Password_Lama || '').trim().length === 0) {
            return { success: false, message: 'Masukkan Kata Sandi Saat Ini.' };
          }
          if (String(data.Password_Baru).length < 6) {
            return { success: false, message: 'Kata sandi baru minimal 6 karakter.' };
          }
        }
        u.Nama_Lengkap = nama;
        u.NIP_Jabatan = nip;
        u.Email = email;
        Store.persistData();
        const newUser = { uid: u.ID_User, role: u.Role, nama: u.Nama_Lengkap, meta: { nip: u.NIP_Jabatan, email: u.Email } };
        return {
          success: true,
          message: data.Password_Baru ? 'Profil dan kata sandi berhasil diperbarui.' : 'Profil berhasil diperbarui.',
          user: newUser,
          token: Store.token
        };
      }

      case 'hapusSesiUjian': {
        const id = String(data.ID_Sesi || '');
        db.sesiUjian = (db.sesiUjian || []).filter(s => s.ID_Sesi !== id);
        Store.persistData();
        return { success: true, message: 'Sesi ujian berhasil dihapus.' };
      }

      case 'resetSesiUjian': {
        const id = String(data.ID_Sesi || '');
        const sesi = (db.sesiUjian || []).find(s => s.ID_Sesi === id);
        if (sesi) { sesi.Status_Sesi = 'Draft'; sesi.Waktu_Selesai = ''; sesi.Tambahan_Menit = 0; }
        (db.peserta || []).forEach(p => {
          if (p.ID_Sesi === id) {
            p.Status_Ujian = 'Belum Mulai';
            p.Waktu_Mulai = '';
            p.Waktu_Selesai = '';
            p.Jumlah_Pindah_Tab = 0;
            p.Tambahan_Menit = 0;
          }
        });
        db.jawabanHasil = (db.jawabanHasil || []).filter(h => h.ID_Sesi !== id);
        Store.persistData();
        return { success: true, message: 'Sesi ujian berhasil direset ke Draft (peserta & jawaban dibersihkan).' };
      }

      default:
        return { success: true };
    }
  }

  function buildSimulatedPesertaBootstrap(peserta, sesi) {
    const db = Store.data;
    const jenisMap = {};
    db.masterJenis.forEach(j => { jenisMap[j.ID_Jenis] = j; });
    const soal = db.bankSoal
      .filter(q => {
        if (String(q.Status_Aktif).toUpperCase() === 'FALSE') return false;
        const jns = jenisMap[q.ID_Jenis_Soal];
        if (jns && jns.Tipe_Penilaian === 'RUBRIK_MANUAL') return false;
        return jenisBerlakuUntukSesi(jns, sesi.ID_Sesi); // v2.7.7: daftar koma / global
      })
      .map((q, idx) => {
        const jns = jenisMap[q.ID_Jenis_Soal] || { Tipe_Penilaian: 'AUTO_PG', Nama_Jenis_Soal: 'Pilihan Ganda' };
        const opsi = ['A', 'B', 'C', 'D', 'E']
          .filter(k => String(q['Opsi_' + k] || '').trim() !== '')
          .map((k, i) => ({ label: ['A', 'B', 'C', 'D', 'E'][i], kodeAsli: k, teks: q['Opsi_' + k] }));
        return {
          no: idx + 1,
          ID_Soal: q.ID_Soal,
          ID_Jenis_Soal: q.ID_Jenis_Soal,
          Nama_Jenis_Soal: jns.Nama_Jenis_Soal,
          Tipe_Penilaian: jns.Tipe_Penilaian,
          Kategori_Materi: q.Kategori_Materi,
          Pertanyaan: q.Pertanyaan,
          Lampiran_Drive_URL: q.Lampiran_Drive_URL || '',
          Bobot_Nilai: Number(jns.Bobot_Default) || Number(q.Bobot_Nilai) || 20,
          opsi: opsi
        };
      });
    const existing = db.jawabanHasil.find(h => h.ID_Peserta === peserta.ID_Peserta && h.ID_Sesi === sesi.ID_Sesi);
    return {
      serverTime: new Date().toISOString(),
      peserta: Object.assign({}, peserta),
      sesi: Object.assign({}, sesi),
      pengaturan: db.pengaturan,
      soal: soal,
      draft: null,
      sudahSubmit: !!existing || peserta.Status_Ujian === 'Selesai',
      waktuSubmit: existing ? existing.Waktu_Submit : (peserta.Waktu_Selesai || ''),
      hasilRingkas: existing ? {
        ID_Hasil: existing.ID_Hasil,
        Skor_PG_Otomatis: Number(existing.Skor_PG_Otomatis) || 0,
        Skor_Kasus_Manual: existing.Skor_Kasus_Manual === '' ? '' : Number(existing.Skor_Kasus_Manual),
        Nilai_Akhir: Number(existing.Nilai_Akhir) || 0,
        Status_Kelulusan: existing.Status_Kelulusan || 'MENUNGGU_KOREKSI',
        Passing_Grade: Number(sesi.Passing_Grade) || 75,
        Ada_Soal_Kasus: soal.some(s => s.Tipe_Penilaian === 'RUBRIK_MANUAL')
      } : null,
      broadcast: Store.cbtState.broadcast || ''
    };
  }

  // ==========================================================================
  // 8. SHELL SWITCHER & ROUTER SPA INSTAN (0ms Menu Navigation)
  // ==========================================================================
  const ROUTE_TITLES = {
    'dashboard': 'Dashboard Utama',
    'bank-soal': 'Bank Soal & Import CSV',
    'master-jenis': 'Master Jenis Soal',
    'sesi-token': 'Sesi & Token Ujian',
    'waktu-ujian': 'Pengaturan Waktu Ujian',
    'peserta-lpbh': 'Data Peserta & LPBH',
    'monitor-live': 'Live Proctoring & Monitoring',
    'laporan-ba': 'Laporan Peringkat & Berita Acara',
    'log-audit': 'Log Audit, Keamanan & Migrasi Database',
    'pengaturan': 'Pengaturan Sistem & Pengguna'
  };

  function updateEnvBanner() {
    // Banner MODE SIMULASI tidak bisa ditutup (F-K2): tampil selama GAS_URL
    // kosong/tidak valid, di semua shell (login, dashboard, ruang ujian).
    const sim = !isLiveMode();
    const banner = document.getElementById('sim-banner');
    if (banner) banner.classList.toggle('hidden', !sim);
    document.body.classList.toggle('sim-mode', sim);
    Perf.render();
  }

  function showShell(which) {
    document.getElementById('login-shell').classList.toggle('hidden', which !== 'login');
    document.getElementById('app-shell').classList.toggle('hidden', which !== 'app');
    document.getElementById('cbt-shell').classList.toggle('hidden', which !== 'cbt');
    updateEnvBanner();
  }

  function applyRbacSidebar() {
    if (!Store.session) return;
    const role = Store.session.role || 'ADMIN_PANITIA';
    document.querySelectorAll('[data-roles]').forEach(el => {
      const allowed = el.getAttribute('data-roles').split(',');
      el.classList.toggle('hidden', !allowed.includes(role));
    });
    const inst = (Store.data && Store.data.pengaturan && Store.data.pengaturan.NAMA_INSTANSI) || 'Pengadilan Tata Usaha Negara';

    const hdrInst = document.getElementById('hdr-instansi');
    const hdrName = document.getElementById('hdr-user-name');
    const hdrRole = document.getElementById('hdr-user-role');
    const hdrAvatar = document.getElementById('hdr-user-avatar');
    const sbName = document.getElementById('sb-user-name');
    const sbRole = document.getElementById('sb-user-role');
    const sbAvatar = document.getElementById('sb-user-avatar');
    const roleLabel = role === 'ADMIN_PANITIA' ? 'Admin Panitia' : (role === 'PENGUJI' ? 'Tim Penguji' : 'PPK / Pimpinan');

    if (hdrInst) hdrInst.textContent = inst;
    if (hdrName) hdrName.textContent = Store.session.nama || 'Aparatur PTUN';
    if (hdrRole) hdrRole.textContent = role.replace('_', ' ');
    if (hdrAvatar) hdrAvatar.textContent = initials(Store.session.nama);
    if (sbName) sbName.textContent = Store.session.nama || 'Aparatur PTUN';
    if (sbRole) sbRole.textContent = roleLabel;
    if (sbAvatar) sbAvatar.textContent = initials(Store.session.nama);
    applyBrandingSettings();
    applyFooterSettings();
    updateNavBadges();
  }

  function getLocalBrandingFallback() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_NS + 'branding_local') || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function saveLocalBrandingFallback(patch) {
    try {
      const cur = getLocalBrandingFallback();
      localStorage.setItem(STORAGE_NS + 'branding_local', JSON.stringify(Object.assign(cur, patch)));
    } catch (_) {}
  }

  function applyBrandingSettings() {
    const p = (Store.data && Store.data.pengaturan) || {};
    const fb = getLocalBrandingFallback();
    const title = (p.APP_BRAND_TITLE !== undefined && String(p.APP_BRAND_TITLE).trim() !== '' ? String(p.APP_BRAND_TITLE).trim() : (fb.APP_BRAND_TITLE || 'CAT-POSBAKUM'));
    const sub = (p.APP_BRAND_SUBTITLE !== undefined && String(p.APP_BRAND_SUBTITLE).trim() !== '' ? String(p.APP_BRAND_SUBTITLE).trim() : (fb.APP_BRAND_SUBTITLE || 'PTUN — Seleksi LPBH'));
    const logoUrl = (p.APP_LOGO_URL !== undefined ? String(p.APP_LOGO_URL).trim() : (fb.APP_LOGO_URL || ''));

    const sbTitle = document.getElementById('sidebar-title');
    const sbSub = document.getElementById('sidebar-subtitle');
    const sbLogo = document.getElementById('sidebar-brand-logo');
    const loginTitleBrand = document.getElementById('login-app-title-brand');
    const loginLogo = document.getElementById('login-brand-logo');
    const loginMiniLogo = document.getElementById('login-mini-logo');
    const loginHeading = document.getElementById('login-brand-heading');
    const loginSubline = document.getElementById('login-brand-subline');

    if (sbTitle) sbTitle.textContent = title;
    if (sbSub) sbSub.textContent = sub;
    if (loginTitleBrand) loginTitleBrand.textContent = title;
    if (loginHeading) loginHeading.textContent = title;
    if (loginSubline) loginSubline.textContent = sub;
    document.title = `${title} — ${sub}`;

    if (sbLogo) {
      sbLogo.style.background = logoUrl ? 'transparent' : '';
      sbLogo.innerHTML = logoUrl
        ? `<img src="${esc(logoUrl)}" alt="Logo" style="width:100%; height:100%; object-fit:contain; border-radius:8px;" />`
        : `<span class="material-symbols-outlined" style="font-size:21px;">balance</span>`;
    }
    if (loginLogo) {
      loginLogo.innerHTML = logoUrl
        ? `<img src="${esc(logoUrl)}" alt="Logo" style="width:44px; height:44px; object-fit:contain; border-radius:10px;" />`
        : `<span class="material-symbols-outlined" style="font-size:32px; color:#F5B82E;">balance</span>`;
    }
    if (loginMiniLogo) {
      loginMiniLogo.style.background = logoUrl ? 'transparent' : '';
      loginMiniLogo.style.borderColor = logoUrl ? 'transparent' : '';
      loginMiniLogo.innerHTML = logoUrl
        ? `<img src="${esc(logoUrl)}" alt="Logo" style="width:28px; height:28px; object-fit:contain; border-radius:6px;" />`
        : `<span class="material-symbols-outlined" style="font-size:18px; color:#EFC04A;">balance</span>`;
    }
  }

  function applyFooterSettings() {
    const p = (Store.data && Store.data.pengaturan) || {};
    const ftrEl = document.getElementById('official-footer');
    const ftrLeft = document.getElementById('ftr-left');
    const ftrRight = document.getElementById('ftr-right');
    const aktif = String(p.FOOTER_AKTIF || 'TRUE').toUpperCase() !== 'FALSE';
    if (ftrEl) ftrEl.classList.toggle('hidden', !aktif);

    const web = p.WEBSITE_RESMI || 'PTUN Palembang';
    const kont = p.KONTAK_PANITIA || '';
    const leftText = (p.FOOTER_KIRI && String(p.FOOTER_KIRI).trim())
      ? String(p.FOOTER_KIRI).trim()
      : [web, kont].filter(Boolean).join(' • ');
    const rightText = (p.FOOTER_KANAN !== undefined && String(p.FOOTER_KANAN).trim() !== '')
      ? String(p.FOOTER_KANAN).trim()
      : '© 2026 Pengadilan Tata Usaha Negara — Sistem CAT-Posbakum (PERMA No. 1 Tahun 2014)';

    if (ftrLeft) ftrLeft.textContent = leftText;
    if (ftrRight) ftrRight.textContent = rightText;
  }

  function updateNavBadges() {
    if (!Store.data) return;
    const bSoal = document.getElementById('nav-badge-soal');
    const bKor = document.getElementById('nav-badge-koreksi');
    if (bSoal) bSoal.textContent = (Store.data.bankSoal || []).length;
    if (bKor) {
      const pending = (Store.data.jawabanHasil || []).filter(h =>
        h.Status_Kelulusan === 'MENUNGGU_KOREKSI' || h.Status_Kelulusan === 'DRAF_KOREKSI' || h.Skor_Kasus_Manual === ''
      ).length;
      bKor.textContent = pending;
      bKor.classList.toggle('hidden', pending === 0);
    }
  }

  function navigate(route) {
    if (!Store.session || Store.session.role === 'PESERTA') return;
    const role = Store.session.role;

    // Proteksi RBAC rute klien
    const restricted = {
      'sesi-token': ['ADMIN_PANITIA'],
      'waktu-ujian': ['ADMIN_PANITIA'],
      'peserta-lpbh': ['ADMIN_PANITIA'],
      'bank-soal': ['ADMIN_PANITIA', 'PENGUJI'],
      'master-jenis': ['ADMIN_PANITIA', 'PENGUJI'],
      'monitor-live': ['ADMIN_PANITIA', 'PENGUJI'],
      'log-audit': ['ADMIN_PANITIA', 'PPK_PIMPINAN'],
      'pengaturan': ['ADMIN_PANITIA']
    };
    if (restricted[route] && !restricted[route].includes(role)) {
      route = 'dashboard';
    }

    Store.currentRoute = route;
    if (window.location.hash !== '#/' + route) {
      history.replaceState(null, '', '#/' + route);
    }

    // Highlight sidebar seketika (0ms)
    document.querySelectorAll('#sidebar-nav .nav-link').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-route') === route);
    });
    const hdrTitle = document.getElementById('hdr-page-title');
    if (hdrTitle) hdrTitle.textContent = ROUTE_TITLES[route] || 'Dashboard';
    closeMobileSidebar();

    // Tampilkan container view aktif tanpa merusak view lain
    document.querySelectorAll('.spa-view').forEach(sec => {
      sec.classList.toggle('hidden', sec.id !== 'view-' + route);
    });

    renderCurrentRoute();
    // v2.7.6: jangan timpa angka request terakhir dengan label render.
    if (!Perf.lastTotalMs) Perf.recordInstant('0ms • Instant Render');

    // Revalidasi SWR latar belakang jika data sudah lewat TTL
    if (isLiveMode() && Date.now() - Store.lastSyncAt > FRESH_TTL_MS) {
      revalidateAdminBackground();
    }
  }

  async function revalidateAdminBackground(force = false) {
    if (!Store.session || Store.session.role === 'PESERTA') return;
    const res = await api('adminBootstrap', {});
    if (res && res.success && res.data) {
      Store.lastSyncAt = Date.now();
      const newHash = simpleHash(res.data.bankSoal) + ':' + simpleHash(res.data.peserta) + ':' + simpleHash(res.data.jawabanHasil);
      if (force || newHash !== Store.lastDataHash) {
        Store.lastDataHash = newHash;
        Store.data = Object.assign(Store.data || {}, res.data);
        Store.persistData();
        applyBrandingSettings();
        applyFooterSettings();
        updateNavBadges();
        renderCurrentRoute();
      }
    }
  }

  function renderCurrentRoute() {
    switch (Store.currentRoute) {
      case 'dashboard': renderDashboard(); break;
      case 'bank-soal': renderBankSoal(); break;
      case 'master-jenis': renderMasterJenis(); break;
      case 'sesi-token': renderSesiToken(); break;
      case 'waktu-ujian': renderWaktuUjian(); break;
      case 'peserta-lpbh': renderPesertaLpbh(); break;
      case 'monitor-live': renderMonitorLive(); break;
      case 'laporan-ba': renderLaporanBa(); break;
      case 'log-audit': renderLogAuditAndSystem(); break;
      case 'pengaturan': renderPengaturan(); break;
      default: renderDashboard();
    }
  }

  // ==========================================================================
  // 9. RENDER VIEW 1: DASHBOARD OVERVIEW (Sesuai Referensi & Stitch UI)
  // ==========================================================================
  function renderDashboard() {
    const el = document.getElementById('view-dashboard');
    const db = Store.data;
    const role = Store.session.role;
    const canEdit = role === 'ADMIN_PANITIA' || role === 'PENGUJI';

    const totalSoal = db.bankSoal.length;
    const hasil = db.jawabanHasil || [];
    // Rata-rata hanya dari hasil yang benar-benar bernilai (S8): baris tanpa
    // nilai (mis. submit mode simulasi) tidak boleh menarik rata-rata ke 0.
    const hasilBernilai = hasil.filter(h => h.Nilai_Akhir !== null && h.Nilai_Akhir !== '' && !isNaN(Number(h.Nilai_Akhir)));
    const avgScore = hasilBernilai.length
      ? (hasilBernilai.reduce((a, h) => a + Number(h.Nilai_Akhir), 0) / hasilBernilai.length).toFixed(1)
      : '0.0';
    const lulusCount = hasil.filter(h => h.Status_Kelulusan === 'LULUS').length;
    const passPct = hasil.length ? Math.round((lulusCount / hasil.length) * 100) : 0;
    const lpbhSet = new Set((db.peserta || []).map(p => p.Asal_LPBH).filter(Boolean));
    const activeSesi = (db.sesiUjian || []).find(s => s.Status_Sesi === 'Aktif') || db.sesiUjian[0] || {};
    const gradedCount = hasil.filter(h => h.Skor_Kasus_Manual !== '' && h.Status_Kelulusan !== 'MENUNGGU_KOREKSI').length;
    const gradedPct = hasil.length ? Math.round((gradedCount / hasil.length) * 100) : 0;

    // Hitung rata-rata skor per LPBH untuk Grafik Area/Bar
    const lpbhScores = {};
    hasil.forEach(h => {
      const pst = db.peserta.find(p => p.ID_Peserta === h.ID_Peserta);
      const name = pst ? pst.Asal_LPBH : 'LPBH Umum';
      if (!lpbhScores[name]) lpbhScores[name] = [];
      lpbhScores[name].push(Number(h.Nilai_Akhir) || Number(h.Skor_PG_Otomatis) || 0);
    });
    const lpbhEntries = Object.keys(lpbhScores).map(name => {
      const arr = lpbhScores[name];
      const avg = Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10;
      return { name, avg };
    });

    // Distribusi Kategori Soal untuk Donut Chart
    const katCounts = {};
    db.bankSoal.forEach(q => {
      const k = q.Kategori_Materi || 'Lainnya';
      katCounts[k] = (katCounts[k] || 0) + 1;
    });
    const katColors = ['#0F5132', '#0284C7', '#C89D28', '#0F2942', '#16A34A'];
    const katEntries = Object.keys(katCounts).slice(0, 4).map((k, idx) => ({
      label: k,
      count: katCounts[k],
      pct: totalSoal ? Math.round((katCounts[k] / totalSoal) * 100) : 25,
      color: katColors[idx % katColors.length]
    }));

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        <!-- 1. Hero Banner Full-Width Presisi -->
        <div class="hero-banner">
          <div style="max-width:620px;">
            <span class="pill-judicial mb-2">
              <span class="material-symbols-outlined" style="font-size:15px;">verified</span>
              T.A. ${esc(activeSesi.Tahun_Anggaran || '2026')} • ${esc(db.pengaturan.NAMA_INSTANSI || 'PTUN')}
            </span>
            <h1 class="text-xl font-bold mt-2" style="color:#FFFFFF;">Selamat Datang, ${esc(Store.session.nama)}</h1>
            <p class="text-xs mt-2" style="color:rgba(255,255,255,0.85); line-height:1.6;">
              Portal Evaluasi &amp; Seleksi Terbuka Calon Penyedia Layanan Posbakum. Pantau integritas pengerjaan, kelola bank soal Pilihan Ganda, dan terbitkan Berita Acara secara akuntabel.
            </p>
            <div class="flex flex-wrap gap-2 mt-4">
              ${role === 'ADMIN_PANITIA' ? `
                <button type="button" class="btn" style="background:#FFFFFF; color:var(--primary-container);" data-go="sesi-token">
                  <span class="material-symbols-outlined" style="font-size:18px;">key</span> Kelola Sesi &amp; Token
                </button>` : ''}
              <button type="button" class="btn" style="background:rgba(255,255,255,0.16); color:#FFFFFF; border:1px solid rgba(255,255,255,0.28);" data-go="laporan-ba">
                <span class="material-symbols-outlined" style="font-size:18px;">description</span> Lihat Peringkat &amp; Berita Acara
              </button>
            </div>
          </div>

          <div class="flex flex-col gap-3" style="min-width:250px;">
            <div class="glass-widget">
              <span class="material-symbols-outlined" style="font-size:26px; color:var(--gold-bright);">key</span>
              <div>
                <div class="code-token text-lg" style="color:#FFFFFF;">${esc(activeSesi.Token_Ujian || 'BELUM-AKTIF')}</div>
                <div class="text-xs" style="color:rgba(255,255,255,0.8);">Token Sesi Aktif (${esc(activeSesi.Durasi_Menit || 90)} Menit)</div>
              </div>
            </div>
            <div class="glass-widget">
              <span class="material-symbols-outlined" style="font-size:26px; color:var(--primary-fixed);">workspace_premium</span>
              <div>
                <div class="font-heading font-bold text-lg" style="color:#FFFFFF;">${passPct}% Lulus</div>
                <div class="text-xs" style="color:rgba(255,255,255,0.8);">Ambang Passing Grade: ${esc(activeSesi.Passing_Grade || 75)}</div>
              </div>
            </div>
          </div>
        </div>

        <!-- 2. Empat Kartu Aksi Cepat (Grid 4 Presisi) -->
        <div class="grid-4">
          <div class="qa-card qa-blue">
            <div>
              <div class="qa-icon" style="background:var(--info-bg); color:var(--info-text);">
                <span class="material-symbols-outlined">cloud_upload</span>
              </div>
              <div class="font-heading font-bold text-sm text-navy">Import Soal CSV</div>
              <p class="text-xs text-muted mt-1">Unggah bank soal pilihan ganda massal via file .csv.</p>
            </div>
            <button type="button" class="btn btn-sm btn-info w-full" data-go="${canEdit ? 'bank-soal' : 'laporan-ba'}">
              <span>${canEdit ? 'Buka Bank Soal' : 'Lihat Rekap'}</span>
              <span class="material-symbols-outlined" style="font-size:15px;">arrow_forward</span>
            </button>
          </div>

          <div class="qa-card qa-green">
            <div>
              <div class="qa-icon" style="background:var(--success-bg); color:var(--success-text);">
                <span class="material-symbols-outlined">sensors</span>
              </div>
              <div class="font-heading font-bold text-sm text-navy">Monitor Ujian Live</div>
              <p class="text-xs text-muted mt-1">Pantau progres soal, sisa waktu, dan integritas layar langsung.</p>
            </div>
            <button type="button" class="btn btn-sm btn-success w-full" data-go="${canEdit ? 'monitor-live' : 'laporan-ba'}">
              <span>${canEdit ? 'Buka Monitor' : 'Status Seleksi'}</span>
              <span class="material-symbols-outlined" style="font-size:15px;">arrow_forward</span>
            </button>
          </div>

          <div class="qa-card qa-slate">
            <div>
              <div class="qa-icon" style="background:var(--surface-container); color:var(--navy);">
                <span class="material-symbols-outlined">key</span>
              </div>
              <div class="font-heading font-bold text-sm text-navy">Sesi &amp; Token Ujian</div>
              <p class="text-xs text-muted mt-1">Atur jadwal sesi, durasi, passing grade, reset, &amp; token.</p>
            </div>
            <button type="button" class="btn btn-sm btn-navy w-full" data-go="${role === 'ADMIN_PANITIA' ? 'sesi-token' : 'laporan-ba'}">
              <span>${role === 'ADMIN_PANITIA' ? 'Kelola Sesi' : 'Rincian Skor'}</span>
              <span class="material-symbols-outlined" style="font-size:15px;">arrow_forward</span>
            </button>
          </div>

          <div class="qa-card qa-gold">
            <div>
              <div class="qa-icon" style="background:var(--warning-bg); color:var(--warning-text);">
                <span class="material-symbols-outlined">verified</span>
              </div>
              <div class="font-heading font-bold text-sm text-navy">Berita Acara PDF</div>
              <p class="text-xs text-muted mt-1">Tabel peringkat kandidat LPBH, ekspor CSV, &amp; cetak PDF ber-QR.</p>
            </div>
            <button type="button" class="btn btn-sm btn-gold w-full" data-go="laporan-ba">
              <span>Lihat Laporan</span>
              <span class="material-symbols-outlined" style="font-size:15px;">arrow_forward</span>
            </button>
          </div>
        </div>

        <!-- 3. Empat Kartu KPI (Grid 4 Presisi) -->
        <div class="grid-4">
          <div class="card">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-semibold text-muted">Total Bank Soal</span>
              <span class="material-symbols-outlined text-emerald">quiz</span>
            </div>
            <div class="text-2xl font-bold text-navy font-heading">${totalSoal} <span class="text-xs text-muted font-semibold">Butir</span></div>
            <div class="mt-2"><span class="badge badge-success">${db.masterJenis.length} Kode Soal Aktif</span></div>
          </div>

          <div class="card">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-semibold text-muted">Rata-Rata Nilai</span>
              <span class="material-symbols-outlined text-emerald">analytics</span>
            </div>
            <div class="text-2xl font-bold text-navy font-heading">${avgScore} <span class="text-xs text-muted font-semibold">/ 100</span></div>
            <div class="mt-2"><span class="badge badge-info">Standar PG: ${esc(activeSesi.Passing_Grade || 75)}</span></div>
          </div>

          <div class="card">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-semibold text-muted">Memenuhi Passing Grade</span>
              <span class="material-symbols-outlined" style="color:var(--info-solid);">how_to_reg</span>
            </div>
            <div class="text-2xl font-bold text-navy font-heading">${lulusCount} <span class="text-xs text-muted font-semibold">/ ${hasil.length} Submit</span></div>
            <div class="mt-2"><span class="badge badge-success">${passPct}% Rasio Lulus</span></div>
          </div>

          <div class="card">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-semibold text-muted">LPBH Berpartisipasi</span>
              <span class="material-symbols-outlined" style="color:var(--gold);">balance</span>
            </div>
            <div class="text-2xl font-bold text-navy font-heading">${lpbhSet.size} <span class="text-xs text-muted font-semibold">Lembaga</span></div>
            <div class="mt-2"><span class="badge badge-warning">${db.peserta.length} Calon Petugas</span></div>
          </div>
        </div>

        <!-- 4. Baris Grafik Analitik Ganda (Grid 2 Presisi) -->
        <div class="grid-2">
          <div class="card flex flex-col justify-between">
            <div class="flex items-center justify-between mb-3">
              <div>
                <h2 class="text-sm font-bold text-navy">Perbandingan Rata-Rata Skor LPBH</h2>
                <p class="text-xs text-muted">Akumulasi nilai Pilihan Ganda otomatis per lembaga</p>
              </div>
              <span class="badge badge-neutral">Passing Grade: ${esc(activeSesi.Passing_Grade || 75)}</span>
            </div>
            ${lpbhEntries.length ? renderSvgBarChart(lpbhEntries, Number(activeSesi.Passing_Grade) || 75) : '<div class="text-xs text-muted text-center" style="padding:28px 12px;">Belum ada hasil ujian — grafik akan muncul setelah peserta mengumpulkan jawaban.</div>'}
          </div>

          <div class="card flex flex-col justify-between">
            <div class="flex items-center justify-between mb-3">
              <div>
                <h2 class="text-sm font-bold text-navy">Komposisi Kompetensi Bank Soal</h2>
                <p class="text-xs text-muted">Sebaran materi Hukum Acara PTUN &amp; Objek KTUN</p>
              </div>
              <span class="badge badge-success">${totalSoal} Soal</span>
            </div>
            ${renderSvgDonutChart(katEntries, totalSoal)}
          </div>
        </div>

        <!-- 5. Baris Bawah Presisi: Rekap Hasil Terbaru (65%) + Jadwal Sesi Ujian (35%) -->
        <div class="grid-split-65-35">
          <div class="card">
            <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
              <div>
                <h2 class="text-sm font-bold text-navy">Rekapitulasi Hasil Ujian Peserta Terbaru</h2>
                <p class="text-xs text-muted">Ringkasan nilai Pilihan Ganda otomatis dan status kelulusan</p>
              </div>
              <button type="button" class="btn btn-sm btn-secondary" data-go="laporan-ba">
                <span class="material-symbols-outlined" style="font-size:16px;">open_in_new</span> Peringkat Lengkap
              </button>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Kode Peserta</th>
                    <th>Nama Kandidat</th>
                    <th>Asal LPBH</th>
                    <th class="text-center">Nilai Akhir</th>
                    <th class="text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${hasil.slice(0, 5).map(h => {
                    const p = db.peserta.find(x => x.ID_Peserta === h.ID_Peserta) || {};
                    return `
                      <tr>
                        <td class="code-token text-xs text-navy">${esc(p.Kode_Login || h.ID_Peserta)}</td>
                        <td>
                          <div class="font-semibold">${esc(p.Nama_Lengkap || '-')}</div>
                          <div class="text-xs text-muted">${esc(p.Jabatan_Peran || 'Advokat')}</div>
                        </td>
                        <td>${esc(p.Asal_LPBH || '-')}</td>
                        <td class="text-center font-bold text-navy">${esc(h.Nilai_Akhir)}</td>
                        <td class="text-right">${renderKelulusanBadge(h.Status_Kelulusan)}</td>
                      </tr>
                    `;
                  }).join('') || '<tr><td colspan="5" class="text-center text-muted">Belum ada peserta yang mengumpulkan jawaban.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <div>
                <h3 class="text-sm font-bold text-navy">Jadwal Sesi Ujian</h3>
                <p class="text-xs text-muted">Pelaksanaan seleksi aktif &amp; terjadwal</p>
              </div>
              ${role === 'ADMIN_PANITIA' ? '<button type="button" class="text-xs font-bold text-emerald" data-go="sesi-token">Kelola &rarr;</button>' : ''}
            </div>
            <div class="flex flex-col gap-2">
              ${(db.sesiUjian || []).map(s => `
                <div style="padding:11px 12px; border-radius:10px; background:var(--surface-low); border:1px solid var(--border-subtle);" class="flex items-center justify-between gap-2">
                  <div style="min-width:0;">
                    <div class="font-heading font-bold text-xs text-navy" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(s.Nama_Seleksi)}</div>
                    <div class="text-xs text-muted mt-1">Durasi ${esc(s.Durasi_Menit)} mnt • Token: <span class="code-token">${esc(s.Token_Ujian)}</span></div>
                  </div>
                  <span class="badge ${s.Status_Sesi === 'Aktif' ? 'badge-success' : (s.Status_Sesi === 'Draft' ? 'badge-warning' : 'badge-neutral')}">${esc(s.Status_Sesi.toUpperCase())}</span>
                </div>
              `).join('') || '<div class="text-xs text-muted text-center">Belum ada sesi ujian.</div>'}
            </div>
          </div>
        </div>
      </div>
    `;

    el.querySelectorAll('[data-go]').forEach(btn => {
      btn.addEventListener('click', () => navigate(btn.getAttribute('data-go')));
    });
  }

  function renderSvgBarChart(entries, passingGrade) {
    const w = 440;
    const h = 175;
    const padL = 34;
    const padB = 28;
    const chartW = w - padL - 12;
    const chartH = h - padB - 18;
    const pgY = Math.round(14 + chartH * (1 - Math.min(100, passingGrade) / 100));
    const colW = chartW / Math.max(entries.length, 1);

    const bars = entries.slice(0, 6).map((item, i) => {
      const val = Math.min(100, Math.max(0, item.avg));
      const bh = Math.max(6, Math.round(chartH * (val / 100)));
      const x = Math.round(padL + i * colW + colW * 0.22);
      const bw = Math.max(20, Math.round(colW * 0.56));
      const y = 14 + (chartH - bh);
      const shortName = item.name.length > 12 ? item.name.slice(0, 11) + '…' : item.name;
      const fill = val >= passingGrade ? '#0F5132' : '#D97706';
      return `
        <g>
          <rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="6" fill="${fill}" opacity="0.9"></rect>
          <text x="${x + bw / 2}" y="${y - 5}" text-anchor="middle" font-size="10" font-weight="700" fill="#0F2942">${val}</text>
          <text x="${x + bw / 2}" y="${h - 8}" text-anchor="middle" font-size="9.5" fill="#64748B">${esc(shortName)}</text>
        </g>
      `;
    }).join('');

    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:180px; overflow:visible;">
        <line x1="${padL}" y1="14" x2="${w - 10}" y2="14" stroke="#E2E8F0" stroke-dasharray="3 3"/>
        <line x1="${padL}" y1="${14 + chartH / 2}" x2="${w - 10}" y2="${14 + chartH / 2}" stroke="#E2E8F0" stroke-dasharray="3 3"/>
        <line x1="${padL}" y1="${14 + chartH}" x2="${w - 10}" y2="${14 + chartH}" stroke="#CBD5E1"/>
        <text x="4" y="18" font-size="9" fill="#94A3B8">100</text>
        <text x="8" y="${18 + chartH / 2}" font-size="9" fill="#94A3B8">50</text>
        <text x="14" y="${14 + chartH}" font-size="9" fill="#94A3B8">0</text>
        <line x1="${padL}" y1="${pgY}" x2="${w - 10}" y2="${pgY}" stroke="#DC2626" stroke-dasharray="4 3" stroke-width="1.2"/>
        <text x="${w - 12}" y="${pgY - 4}" text-anchor="end" font-size="9" font-weight="700" fill="#DC2626">PG ${passingGrade}</text>
        ${bars}
      </svg>
    `;
  }

  function renderSvgDonutChart(items, total) {
    const r = 44;
    const c = 2 * Math.PI * r;
    let offsetAcc = 0;
    const circles = items.map(it => {
      const dash = (it.pct / 100) * c;
      const seg = `<circle cx="60" cy="60" r="${r}" fill="transparent" stroke="${it.color}" stroke-width="14" stroke-dasharray="${dash} ${c}" stroke-dashoffset="${-offsetAcc}"></circle>`;
      offsetAcc += dash;
      return seg;
    }).join('');

    return `
      <div class="flex items-center gap-4 flex-wrap">
        <div style="position:relative; width:132px; height:132px; flex-shrink:0;">
          <svg viewBox="0 0 120 120" style="width:100%; height:100%; transform:rotate(-90deg);">
            <circle cx="60" cy="60" r="${r}" fill="transparent" stroke="#E2E8F0" stroke-width="14"></circle>
            ${circles}
          </svg>
          <div style="position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center;">
            <span class="font-heading font-bold text-lg text-navy">${total}</span>
            <span class="text-xs text-muted" style="font-size:10px;">Butir Soal</span>
          </div>
        </div>
        <div class="flex flex-col gap-2" style="flex:1; min-width:170px;">
          ${items.map(it => `
            <div class="flex items-center justify-between text-xs">
              <span class="flex items-center gap-2">
                <span style="width:9px; height:9px; border-radius:50%; background:${it.color}; display:inline-block;"></span>
                <span>${esc(it.label)}</span>
              </span>
              <span class="font-bold text-navy">${it.count} (${it.pct}%)</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderKelulusanBadge(status) {
    if (status === 'LULUS') return '<span class="badge badge-success">LULUS PG</span>';
    if (status === 'TIDAK_LULUS') return '<span class="badge badge-danger">TIDAK LULUS</span>';
    if (status === 'DRAF_KOREKSI') return '<span class="badge badge-info">DRAF KOREKSI</span>';
    return '<span class="badge badge-warning">MENUNGGU KOREKSI</span>';
  }

  // ==========================================================================
  // 10. RENDER VIEW 2: BANK SOAL & IMPORT CSV (RFC-4180 Client Validator)
  // ==========================================================================
  let soalSearchQuery = '';
  let soalFilterKat = '';
  let soalFilterJenis = '';
  let csvTargetJenisId = '';
  let lastRawCsvText = '';

  function renderBankSoal() {
    const el = document.getElementById('view-bank-soal');
    const db = Store.data;
    const jenisMap = {};
    db.masterJenis.forEach(j => { jenisMap[j.ID_Jenis] = j; });
    const sesiMap = {};
    (db.sesiUjian || []).forEach(s => { sesiMap[s.ID_Sesi] = s; });

    const formatJenisLabel = j => {
      const prefix = j.Kode_Soal ? `[${j.Kode_Soal}] ` : '';
      const daftar = parseDaftarSesiJenis(j.ID_Sesi);
      const sesiTag = daftar.length
        ? ' — ' + daftar.map(id => {
            const sesiObj = sesiMap[id];
            return sesiObj ? `${sesiObj.Nama_Seleksi} (${id})` : id;
          }).join(', ')
        : ' — Semua Event (Global)';
      return `${prefix}${j.Nama_Jenis_Soal}${sesiTag}`;
    };

    const pgCount = db.bankSoal.filter(q => (jenisMap[q.ID_Jenis_Soal] || {}).Tipe_Penilaian !== 'RUBRIK_MANUAL').length;
    const kasusCount = db.bankSoal.length - pgCount;
    const kategoriList = Array.from(new Set([
      'Objek Sengketa KTUN',
      'Tenggang Waktu 90 Hari',
      'Syarat Formal Gugatan',
      'Kewenangan Absolut & Relatif',
      'Upaya Administratif',
      'Draf Gugatan',
      ...db.bankSoal.map(q => q.Kategori_Materi).filter(Boolean)
    ]));

    const filtered = db.bankSoal.filter(q => {
      if (soalFilterKat && q.Kategori_Materi !== soalFilterKat) return false;
      if (soalFilterJenis && q.ID_Jenis_Soal !== soalFilterJenis) return false;
      if (soalSearchQuery) {
        const hay = `${q.ID_Soal} ${q.Kategori_Materi} ${q.Pertanyaan}`.toLowerCase();
        if (!hay.includes(soalSearchQuery.toLowerCase())) return false;
      }
      return true;
    });

    const validCsvRows = Store.csvPreviewRows.filter(r => r._valid);

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div>
            <span class="badge badge-info mb-2">MODUL KURASI PENGUJI • PERMA NO. 1 / 2014</span>
            <h1 class="text-xl font-bold text-navy mt-1">Bank Soal &amp; Import CSV</h1>
            <p class="text-xs text-muted mt-1">Kelola butir soal seleksi teknis KTUN &amp; Hukum Acara PTUN beserta validator batch CSV.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btn-dl-template-csv" class="btn btn-secondary">
              <span class="material-symbols-outlined" style="font-size:18px;">download</span> Unduh Template .CSV
            </button>
            <button type="button" id="btn-sample-csv" class="btn btn-gold">
              <span class="material-symbols-outlined" style="font-size:18px;">Bolt</span> Muat Sampel Uji CSV
            </button>
            <button type="button" id="btn-add-soal-manual" class="btn btn-primary">
              <span class="material-symbols-outlined" style="font-size:18px;">add</span> + Tambah Soal Manual
            </button>
          </div>
        </div>

        <!-- Telemetry Ringkas -->
        <div class="grid-4">
          <div class="card"><div class="text-xs text-muted font-semibold">Total Butir Soal PG</div><div class="text-2xl font-bold text-navy mt-1">${db.bankSoal.length}</div></div>
          <div class="card"><div class="text-xs text-muted font-semibold">Soal Objektif (AUTO_PG)</div><div class="text-2xl font-bold text-emerald mt-1">${pgCount}</div></div>
          <div class="card"><div class="text-xs text-muted font-semibold">Soal Aktif</div><div class="text-2xl font-bold text-navy mt-1">${db.bankSoal.filter(q => String(q.Status_Aktif).toUpperCase() !== 'FALSE').length}</div></div>
          <div class="card"><div class="text-xs text-muted font-semibold">Jenis / Kode Soal</div><div class="text-2xl font-bold text-navy mt-1">${db.masterJenis.length}</div></div>
        </div>

        <!-- Dropzone Import CSV + Pratinjau Validasi -->
        <div class="card flex flex-col gap-4">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div class="flex items-center gap-3">
              <div class="brand-emblem-sm"><span class="material-symbols-outlined">upload_file</span></div>
              <div>
                <h2 class="text-sm font-bold text-navy">Modul Import Batch .CSV &amp; Validator Skema Client-Side</h2>
                <p class="text-xs text-muted">Kolom standar: <code>ID_Soal, ID_Jenis_Soal, Kategori_Materi, Pertanyaan, Opsi_A..E, Kunci_Jawaban, Panduan_Rubrik, Bobot_Nilai, Pembahasan</code></p>
              </div>
            </div>
            <span class="badge badge-success">RFC-4180 Parser Ready</span>
          </div>

          <div class="flex items-center justify-between flex-wrap gap-3" style="background:var(--surface-soft, #f8fafc); padding:10px 14px; border-radius:10px; border:1px solid var(--border-subtle, #e2e8f0);">
            <div class="flex flex-col">
              <label for="csv-target-jenis-sel" class="text-xs font-bold text-navy">Target Jenis / Kode Soal Tujuan Import (Opsional)</label>
              <span class="text-xs text-muted">Pilih sesi/jenis soal tujuan agar seluruh baris CSV otomatis masuk ke sesi tersebut tanpa menimpa soal sesi lain.</span>
            </div>
            <select id="csv-target-jenis-sel" class="form-control" style="min-width:280px; max-width:420px;">
              <option value="">-- Ikuti kolom ID_Jenis_Soal di dalam file CSV --</option>
              ${db.masterJenis.map(j => `<option value="${esc(j.ID_Jenis)}" ${csvTargetJenisId === j.ID_Jenis ? 'selected' : ''}>${esc(formatJenisLabel(j))}</option>`).join('')}
            </select>
          </div>

          <div class="csv-dropzone" id="csv-dropzone">
            <input type="file" id="inp-csv-file" accept=".csv,text/csv" />
            <span class="material-symbols-outlined" style="font-size:36px; color:var(--primary-container);">cloud_upload</span>
            <div class="font-heading font-bold text-sm text-navy mt-2">Tarik &amp; Lepas File Bank Soal (.csv) di Sini atau Klik untuk Memilih</div>
            <div class="text-xs text-muted mt-1">
              ${csvTargetJenisId && jenisMap[csvTargetJenisId]
                ? `Target aktif: <strong>${esc(formatJenisLabel(jenisMap[csvTargetJenisId]))}</strong>. Soal sesi lain tetap aman dan tidak akan tertimpa.`
                : 'Seluruh baris akan divalidasi terlebih dahulu di tabel pratinjau sebelum dikirim secara batch ke Google Sheets.'}
            </div>
          </div>

          ${Store.csvPreviewRows.length ? `
            <div class="flex flex-col gap-3">
              <div class="flex items-center justify-between flex-wrap gap-2">
                <div class="font-heading font-bold text-sm text-navy">
                  Pratinjau Validasi CSV (${validCsvRows.length} Valid dari ${Store.csvPreviewRows.length} Baris)
                </div>
                <div class="flex gap-2">
                  <button type="button" id="btn-clear-csv" class="btn btn-sm btn-secondary">Bersihkan Pratinjau</button>
                  <button type="button" id="btn-commit-csv" class="btn btn-sm btn-primary" ${validCsvRows.length === 0 ? 'disabled' : ''}>
                    <span class="material-symbols-outlined" style="font-size:16px;">save</span>
                    Simpan ${validCsvRows.length} Soal Valid ke Bank Soal
                  </button>
                </div>
              </div>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Baris</th>
                      <th>ID Jenis</th>
                      <th>Kategori</th>
                      <th>Cuplikan Pertanyaan</th>
                      <th>Kunci / Bobot</th>
                      <th class="text-right">Status Validasi</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${Store.csvPreviewRows.map((r, i) => `
                      <tr class="${r._valid ? '' : 'row-error'}">
                        <td class="code-token text-xs">#${i + 2}</td>
                        <td class="font-semibold">${esc(r.ID_Jenis_Soal)}</td>
                        <td>${esc(r.Kategori_Materi)}</td>
                        <td style="max-width:360px;">${esc(String(r.Pertanyaan || '').slice(0, 95))}...</td>
                        <td>${esc(r.Kunci_Jawaban || 'RUBRIK')} (${esc(r.Bobot_Nilai)})</td>
                        <td class="text-right">
                          ${r._valid
                            ? '<span class="badge badge-success">Valid ✓</span>'
                            : `<span class="badge badge-danger">Error: ${esc(r._error)} ✗</span>`}
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : ''}
        </div>

        <!-- Tabel Master Bank Soal -->
        <div class="card flex flex-col gap-4">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <h2 class="text-sm font-bold text-navy">Daftar Induk Bank Soal (${filtered.length} Ditampilkan)</h2>
            <div class="flex flex-wrap gap-2">
              <input type="text" id="soal-search-inp" class="form-control" style="width:220px;" placeholder="Cari ID atau teks soal..." value="${esc(soalSearchQuery)}" />
              <select id="soal-kat-sel" class="form-control" style="width:200px;">
                <option value="">Semua Kategori Materi</option>
                ${kategoriList.map(k => `<option value="${esc(k)}" ${soalFilterKat === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}
              </select>
              <select id="soal-jns-sel" class="form-control" style="width:230px;">
                <option value="">Semua Jenis / Kode Soal</option>
                ${db.masterJenis.map(j => `<option value="${esc(j.ID_Jenis)}" ${soalFilterJenis === j.ID_Jenis ? 'selected' : ''}>${esc(j.Kode_Soal ? '[' + j.Kode_Soal + '] ' : '')}${esc(j.Nama_Jenis_Soal)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>ID Soal</th>
                  <th>Kategori &amp; Jenis</th>
                  <th>Pertanyaan &amp; Lampiran</th>
                  <th>Kunci / Bobot</th>
                  <th class="text-center">Aktif</th>
                  <th class="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.map(q => {
                  const jns = jenisMap[q.ID_Jenis_Soal] || { Nama_Jenis_Soal: q.ID_Jenis_Soal, Tipe_Penilaian: 'AUTO_PG' };
                  const isAktif = String(q.Status_Aktif).toUpperCase() !== 'FALSE';
                  return `
                    <tr>
                      <td class="code-token text-xs text-navy">${esc(q.ID_Soal)}</td>
                      <td>
                        <span class="badge badge-info">${esc(q.Kategori_Materi)}</span>
                        <div class="text-xs text-muted mt-1">${esc(jns.Nama_Jenis_Soal)}</div>
                        ${jns.Kode_Soal ? `<div class="code-token text-xs text-navy mt-1">Kode: ${esc(jns.Kode_Soal)}</div>` : ''}
                      </td>
                      <td style="max-width:460px;">
                        <div style="line-height:1.45;">${esc(q.Pertanyaan)}</div>
                        ${q.Lampiran_Drive_URL ? `<div class="text-xs text-emerald font-semibold mt-1">📎 ${esc(q.Lampiran_Drive_URL)}</div>` : ''}
                      </td>
                      <td>
                        <div class="font-bold text-navy">${jns.Tipe_Penilaian === 'RUBRIK_MANUAL' ? 'Rubrik Skala' : 'Opsi ' + esc(q.Kunci_Jawaban)}</div>
                        <div class="text-xs text-muted">Bobot: ${esc(Number(jns.Bobot_Default) || Number(q.Bobot_Nilai) || 20)} Poin</div>
                      </td>
                      <td class="text-center">
                        <label class="switch">
                          <input type="checkbox" data-toggle-soal="${esc(q.ID_Soal)}" ${isAktif ? 'checked' : ''} />
                          <span class="switch-slider"></span>
                        </label>
                      </td>
                      <td class="text-right">
                        <div class="flex justify-end gap-1">
                          <button type="button" class="btn btn-sm btn-secondary" data-edit-soal="${esc(q.ID_Soal)}" title="Edit Soal">
                            <span class="material-symbols-outlined" style="font-size:16px;">edit</span>
                          </button>
                          ${Store.session.role === 'ADMIN_PANITIA' ? `
                            <button type="button" class="btn btn-sm btn-soft" style="color:var(--danger-solid);" data-del-soal="${esc(q.ID_Soal)}" title="Hapus Soal">
                              <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                            </button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('') || '<tr><td colspan="6" class="text-center text-muted">Tidak ada butir soal yang cocok dengan filter.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    // Event Listeners Bank Soal
    document.getElementById('btn-dl-template-csv').addEventListener('click', downloadTemplateCsv);
    document.getElementById('btn-sample-csv').addEventListener('click', () => {
      const sample = [
        'ID_Soal,ID_Jenis_Soal,Kategori_Materi,Pertanyaan,Lampiran_Drive_URL,Opsi_A,Opsi_B,Opsi_C,Opsi_D,Opsi_E,Kunci_Jawaban,Panduan_Rubrik,Bobot_Nilai,Pembahasan',
        'SL-CSV-101,JNS-PG,Objek Sengketa KTUN,"Keputusan fiktif positif pasca UU Cipta Kerja dan PERMA terkait diuji melalui...",,"Gugatan Perdata PN","Permohonan/Gugatan pada PTUN","Mahkamah Konstitusi","BANI","Pengadilan Agama",B,,20,Keputusan fiktif positif diuji melalui gugatan ke PTUN.',
        'SL-CSV-102,JNS-PG,Kewenangan Absolut & Relatif,"Sengketa kepegawaian ASN diajukan ke PTUN setelah menempuh upaya administratif berupa...",,"Somasi Notaris","Banding Administratif ke BPASN","Mediasi Bipartit","Arbitrase","Gugatan Sederhana",, ,20,Upaya administratif (banding administratif) wajib ditempuh sebelum gugatan ke PTUN.',
        'SL-CSV-103,JNS-KASUS,Draf Gugatan,"Susun draf posita dan petitum atas penolakan izin lingkungan pabrik tanpa kajian teknis!",Lampiran_AMDAL.pdf,,,,,,,Kriteria KTUN 30 + Tenggang Waktu 30 + Petitum 40,50,'
      ].join('\n');
      parseAndValidateSoalCsv(sample);
      toast('Sampel CSV dimuat (2 baris valid, 1 baris contoh deteksi error kunci kosong).', 'info');
    });

    document.getElementById('btn-add-soal-manual').addEventListener('click', () => openSoalModal(null));

    const fileInp = document.getElementById('inp-csv-file');
    fileInp.addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = ev => parseAndValidateSoalCsv(String(ev.target.result || ''));
      reader.readAsText(f, 'UTF-8');
      e.target.value = '';
    });

    const csvTargetSel = document.getElementById('csv-target-jenis-sel');
    if (csvTargetSel) {
      csvTargetSel.addEventListener('change', e => {
        csvTargetJenisId = e.target.value;
        if (lastRawCsvText && Store.csvPreviewRows.length) {
          parseAndValidateSoalCsv(lastRawCsvText);
        } else {
          renderBankSoal();
        }
      });
    }

    const clearBtn = document.getElementById('btn-clear-csv');
    if (clearBtn) clearBtn.addEventListener('click', () => { Store.csvPreviewRows = []; lastRawCsvText = ''; renderBankSoal(); });

    const commitBtn = document.getElementById('btn-commit-csv');
    if (commitBtn) commitBtn.addEventListener('click', commitValidCsvRows);

    let debounceTimer;
    document.getElementById('soal-search-inp').addEventListener('input', e => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        soalSearchQuery = e.target.value;
        renderBankSoal();
        const inp = document.getElementById('soal-search-inp');
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      }, 180);
    });
    document.getElementById('soal-kat-sel').addEventListener('change', e => { soalFilterKat = e.target.value; renderBankSoal(); });
    document.getElementById('soal-jns-sel').addEventListener('change', e => {
      soalFilterJenis = e.target.value;
      // Sinkronkan target import CSV agar saat user memfilter ke Sesi 2 lalu langsung upload CSV, soal langsung masuk ke Sesi 2
      csvTargetJenisId = soalFilterJenis;
      if (lastRawCsvText && Store.csvPreviewRows.length) {
        parseAndValidateSoalCsv(lastRawCsvText);
      } else {
        renderBankSoal();
      }
    });

    el.querySelectorAll('[data-toggle-soal]').forEach(chk => {
      chk.addEventListener('change', async () => {
        const id = chk.getAttribute('data-toggle-soal');
        const q = db.bankSoal.find(x => x.ID_Soal === id);
        if (!q) return;
        q.Status_Aktif = chk.checked ? 'TRUE' : 'FALSE';
        Store.persistData();
        toast(`Status soal ${id} diperbarui (${chk.checked ? 'Aktif' : 'Nonaktif'}).`, 'info');
        await api('toggleStatusSoal', { ID_Soal: id, Status_Aktif: q.Status_Aktif });
      });
    });

    el.querySelectorAll('[data-edit-soal]').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = db.bankSoal.find(x => x.ID_Soal === btn.getAttribute('data-edit-soal'));
        if (q) openSoalModal(q);
      });
    });

    el.querySelectorAll('[data-del-soal]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-soal');
        if (!(await konfirmasiModal('Hapus Soal', `Hapus butir soal ${id} dari Bank Soal?`, 'Ya, Hapus'))) return;
        db.bankSoal = db.bankSoal.filter(x => x.ID_Soal !== id);
        Store.persistData();
        updateNavBadges();
        renderBankSoal();
        toast(`Soal ${id} dihapus.`, 'warning');
        await api('hapusSoal', { ID_Soal: id });
      });
    });
  }

  // Deteksi otomatis pemisah CSV (koma ',', titik koma ';' Excel Indonesia, atau tab '\t')
  function detectCsvDelimiter(firstLine) {
    let commas = 0, semis = 0, tabs = 0, inQ = false;
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') inQ = !inQ;
      else if (!inQ) {
        if (ch === ',') commas++;
        else if (ch === ';') semis++;
        else if (ch === '\t') tabs++;
      }
    }
    if (semis > commas && semis >= tabs) return ';';
    if (tabs > commas && tabs > semis) return '\t';
    return ',';
  }

  // RFC-4180 CSV Parser Murni (Kompatibel Excel Indonesia ';' & Standar ',')
  function parseCsvMatrix(csvText) {
    const text = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const firstLine = (text.split('\n')[0] || '');
    const sep = detectCsvDelimiter(firstLine);
    const rows = [];
    let row = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') { inQuotes = false; }
        else { cur += ch; }
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === sep) { row.push(cur); cur = ''; }
        else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
        else { cur += ch; }
      }
    }
    if (cur.length > 0 || row.length > 0) { row.push(cur); rows.push(row); }
    return rows.filter(r => r.some(cell => String(cell).trim() !== ''));
  }

  function mapCsvHeaderToCanonical(rawHeader) {
    const norm = String(rawHeader || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const aliases = {
      idsoal: 'ID_Soal', kode: 'ID_Soal', kodesoal: 'ID_Soal', no: 'ID_Soal',
      idjenissoal: 'ID_Jenis_Soal', idjenis: 'ID_Jenis_Soal', jenissoal: 'ID_Jenis_Soal', jenis: 'ID_Jenis_Soal', tipe: 'ID_Jenis_Soal', tipesoal: 'ID_Jenis_Soal',
      kategorimateri: 'Kategori_Materi', kategori: 'Kategori_Materi', materi: 'Kategori_Materi', tema: 'Kategori_Materi',
      pertanyaan: 'Pertanyaan', soal: 'Pertanyaan', naskahsoal: 'Pertanyaan', tekssoal: 'Pertanyaan',
      lampirandriveurl: 'Lampiran_Drive_URL', lampiran: 'Lampiran_Drive_URL', url: 'Lampiran_Drive_URL',
      opsia: 'Opsi_A', pilihana: 'Opsi_A', a: 'Opsi_A',
      opsib: 'Opsi_B', pilihanb: 'Opsi_B', b: 'Opsi_B',
      opsic: 'Opsi_C', pilihanc: 'Opsi_C', c: 'Opsi_C',
      opsid: 'Opsi_D', pilihand: 'Opsi_D', d: 'Opsi_D',
      opsie: 'Opsi_E', pilihane: 'Opsi_E', e: 'Opsi_E',
      kuncijawaban: 'Kunci_Jawaban', kunci: 'Kunci_Jawaban', jawaban: 'Kunci_Jawaban', jawabanbenar: 'Kunci_Jawaban',
      panduanrubrik: 'Panduan_Rubrik', rubrik: 'Panduan_Rubrik',
      pembahasan: 'Pembahasan',
      bobotnilai: 'Bobot_Nilai', bobot: 'Bobot_Nilai', poin: 'Bobot_Nilai', skor: 'Bobot_Nilai'
    };
    return aliases[norm] || String(rawHeader || '').trim();
  }

  function resolveMasterJenis(rawVal, masterList) {
    const list = masterList || [];
    const val = String(rawVal || '').trim();
    const upper = val.toUpperCase();
    if (!val) {
      return list.find(j => j.Tipe_Penilaian === 'AUTO_PG') || list[0] || null;
    }
    // 1. Cocokkan ID_Jenis, Kode_Soal, Nama_Jenis_Soal, atau ID_Sesi (case-insensitive)
    let found = list.find(j =>
      String(j.ID_Jenis || '').trim().toUpperCase() === upper ||
      String(j.Kode_Soal || '').trim().toUpperCase() === upper ||
      String(j.Nama_Jenis_Soal || '').trim().toUpperCase() === upper ||
      parseDaftarSesiJenis(j.ID_Sesi).indexOf(upper) > -1
    );
    if (found) return found;
    // 2. Cocokkan alias tipe umum (PG / AUTO_PG / Pilihan Ganda vs RUBRIK / KASUS / ESAI)
    if (/^(PG|AUTO_PG|PILIHAN\s*GANDA|OBJEKTIF|JNS-PG)$/i.test(val)) {
      return list.find(j => j.Tipe_Penilaian === 'AUTO_PG') || list[0] || null;
    }
    if (/^(RUBRIK|RUBRIK_MANUAL|KASUS|STUDI\s*KASUS|ESAI|ESSAY|JNS-KASUS)$/i.test(val)) {
      return list.find(j => j.Tipe_Penilaian === 'RUBRIK_MANUAL') || null;
    }
    return null;
  }

  function makeUniqueSoalIdForJenis(baseId, targetJenisObj, existingById, usedInBatch) {
    const cleanBase = String(baseId || '').trim().toUpperCase();
    const targetJenisId = String((targetJenisObj && targetJenisObj.ID_Jenis) || '').trim().toUpperCase();
    const existing = existingById[cleanBase];
    const conflictOtherJenis = existing && String(existing.ID_Jenis_Soal || '').trim().toUpperCase() !== targetJenisId;
    const conflictInBatch = usedInBatch.has(cleanBase);

    if (!conflictOtherJenis && !conflictInBatch) {
      usedInBatch.add(cleanBase);
      return cleanBase;
    }

    const rawPrefix = String((targetJenisObj && (targetJenisObj.Kode_Soal || targetJenisObj.ID_Jenis)) || 'S')
      .trim().toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(-8) || 'S';
    let candidate = `${rawPrefix}-${cleanBase}`;
    let seq = 2;
    while (
      usedInBatch.has(candidate) ||
      (existingById[candidate] && String(existingById[candidate].ID_Jenis_Soal || '').trim().toUpperCase() !== targetJenisId)
    ) {
      candidate = `${rawPrefix}-${cleanBase}-${seq}`;
      seq++;
    }
    usedInBatch.add(candidate);
    return candidate;
  }

  function parseAndValidateSoalCsv(csvText) {
    lastRawCsvText = csvText;
    const matrix = parseCsvMatrix(csvText);
    if (matrix.length < 2) {
      toast('File CSV kosong atau tidak memiliki baris data.', 'error');
      return;
    }
    const headers = matrix[0].map(mapCsvHeaderToCanonical);
    const masterList = Store.data.masterJenis || [];
    const forcedJenis = csvTargetJenisId
      ? masterList.find(j => String(j.ID_Jenis) === String(csvTargetJenisId)) || null
      : null;

    const existingById = {};
    (Store.data.bankSoal || []).forEach(q => {
      existingById[String(q.ID_Soal || '').trim().toUpperCase()] = q;
    });
    const usedInBatch = new Set();

    Store.csvPreviewRows = matrix.slice(1).map((cols, idx) => {
      const o = {};
      headers.forEach((h, ci) => { o[h] = String(cols[ci] || '').trim(); });
      const rawId = String(o.ID_Soal || `SL-CSV-${Date.now().toString().slice(-4)}-${idx + 1}`).trim().toUpperCase();
      o.Kategori_Materi = o.Kategori_Materi || 'Objek Sengketa KTUN';
      o.Bobot_Nilai = Number(o.Bobot_Nilai) || 20;
      o.Kunci_Jawaban = String(o.Kunci_Jawaban || '').trim().toUpperCase();

      // Jika target Jenis/Sesi dipilih di kotak Import CSV, gunakan target tersebut; jika tidak, resolve dari kolom CSV
      const jns = forcedJenis || resolveMasterJenis(o.ID_Jenis_Soal, masterList);
      if (jns) {
        o.ID_Jenis_Soal = jns.ID_Jenis;
        // Bobot soal mengikuti Bobot_Default dari Master Jenis Soal
        if (Number(jns.Bobot_Default) > 0) o.Bobot_Nilai = Number(jns.Bobot_Default);
      } else {
        o.ID_Jenis_Soal = o.ID_Jenis_Soal || ((masterList[0] && masterList[0].ID_Jenis) || 'JNS-PG');
      }

      // Pastikan ID_Soal tidak menimpa soal dari jenis/sesi lain
      o.ID_Soal = makeUniqueSoalIdForJenis(rawId, jns, existingById, usedInBatch);

      let err = '';
      if (!jns) err = `ID_Jenis_Soal "${o.ID_Jenis_Soal}" tidak terdaftar di Master Jenis Soal`;
      else if (!o.Pertanyaan) err = 'Kolom Pertanyaan kosong (cek header CSV)';
      else if (jns.Tipe_Penilaian === 'AUTO_PG' && (!o.Opsi_A || !o.Opsi_B)) err = 'Opsi A & B wajib diisi';
      else if (jns.Tipe_Penilaian === 'AUTO_PG' && !/^[A-E]$/i.test(o.Kunci_Jawaban || '')) err = 'Opsi Kunci Kosong / harus A-E';
      else if (o.Bobot_Nilai <= 0 || o.Bobot_Nilai > 100) err = 'Bobot harus 1–100';

      o._valid = !err;
      o._error = err;
      return o;
    });
    renderBankSoal();
  }

  async function commitValidCsvRows() {
    const valid = Store.csvPreviewRows.filter(r => r._valid).map(r => {
      const clean = Object.assign({}, r);
      delete clean._valid;
      delete clean._error;
      clean.Status_Aktif = 'TRUE';
      clean.Dibuat_Oleh = Store.session.nama;
      clean.Updated_At = new Date().toISOString();
      return clean;
    });
    if (!valid.length) return;

    const commitBtn = document.getElementById('btn-commit-csv');
    if (commitBtn) { commitBtn.disabled = true; commitBtn.textContent = 'Menyimpan ke Bank Soal...'; }

    // Simpan snapshot untuk rollback jika server menolak
    const db = Store.data;
    const prevSnapshot = db.bankSoal.slice();

    // Optimistic UI update seketika (tanpa menimpa soal sesi lain)
    valid.forEach(item => {
      const idx = db.bankSoal.findIndex(x => String(x.ID_Soal).toUpperCase() === String(item.ID_Soal).toUpperCase());
      if (idx > -1) db.bankSoal[idx] = item;
      else db.bankSoal.unshift(item);
    });

    // Pastikan filter jenis soal menampilkan hasil impor
    const importedJenisSet = Array.from(new Set(valid.map(v => v.ID_Jenis_Soal)));
    if (soalFilterJenis && !importedJenisSet.includes(soalFilterJenis)) {
      soalFilterJenis = importedJenisSet.length === 1 ? importedJenisSet[0] : '';
    }

    Store.csvPreviewRows = [];
    lastRawCsvText = '';
    Store.persistData();
    updateNavBadges();
    renderBankSoal();

    const res = await api('importBankSoalCsv', { rows: valid });
    if (res && res.success === false) {
      db.bankSoal = prevSnapshot;
      Store.persistData();
      updateNavBadges();
      renderBankSoal();
      toast(res.message || 'Gagal sinkron impor CSV ke server GAS.', 'error');
      return;
    }

    // Sinkronkan item hasil server (jika ada penyesuaian ID unik di sisi server)
    if (res && Array.isArray(res.items) && res.items.length) {
      db.bankSoal = prevSnapshot.slice();
      res.items.forEach(item => {
        const idx = db.bankSoal.findIndex(x => String(x.ID_Soal).toUpperCase() === String(item.ID_Soal).toUpperCase());
        if (idx > -1) db.bankSoal[idx] = item;
        else db.bankSoal.unshift(item);
      });
      Store.persistData();
      updateNavBadges();
      renderBankSoal();
    }

    toast(res && res.message ? res.message : `Berhasil mengimpor ${valid.length} soal valid secara batch!`, 'success');
  }

  function downloadTemplateCsv() {
    const list = Store.data.masterJenis || [];
    const activeTargetId = csvTargetJenisId || soalFilterJenis;
    const targetJenis = activeTargetId ? list.find(j => String(j.ID_Jenis) === String(activeTargetId)) : null;
    const pgObj = targetJenis || list.find(j => j.Tipe_Penilaian === 'AUTO_PG') || list[0] || { ID_Jenis: 'JNS-PG', Bobot_Default: 20 };
    const pgId = pgObj.ID_Jenis;
    const pgBobot = Number(pgObj.Bobot_Default) || 20;
    const kasusObj = list.find(j => j.Tipe_Penilaian === 'RUBRIK_MANUAL') || { ID_Jenis: 'JNS-KASUS', Bobot_Default: 50 };
    const kasusId = kasusObj.ID_Jenis;
    const kasusBobot = Number(kasusObj.Bobot_Default) || 50;
    const csv = '\uFEFF' + [
      'ID_Soal,ID_Jenis_Soal,Kategori_Materi,Pertanyaan,Lampiran_Drive_URL,Opsi_A,Opsi_B,Opsi_C,Opsi_D,Opsi_E,Kunci_Jawaban,Panduan_Rubrik,Bobot_Nilai,Pembahasan',
      `SL-KTUN-101,${pgId},Objek Sengketa KTUN,"Keputusan Tata Usaha Negara menurut Pasal 1 angka 9 UU 51/2009 harus bersifat...",,"Abstrak dan umum","Konkret, individual, dan final","Perdata murni","Pidana khusus","Belum final",B,"",${pgBobot},"KTUN bersifat konkret, individual, dan final (Pasal 1 angka 9 UU 51/2009)."`,
      `SL-KASUS-201,${kasusId},Draf Gugatan,"Susunlah analisis tenggang waktu 90 hari dan petitum pembatalan SK Pencabutan Izin Usaha!",Lampiran_SK.pdf,,,,,,"","Kriteria 1 Objek KTUN (30), Kriteria 2 Tenggang Waktu (30), Kriteria 3 Petitum (40)",${kasusBobot},`
    ].join('\r\n');
    triggerDownload(csv, `Template_Bank_Soal_${pgId}.csv`, 'text/csv;charset=utf-8;');
  }

  function openSoalModal(existing) {
    const db = Store.data;
    const isEdit = !!existing;
    const defaultJenisId = soalFilterJenis || csvTargetJenisId || (db.masterJenis[0] && db.masterJenis[0].ID_Jenis) || 'JNS-PG';
    const defaultJenisObj = db.masterJenis.find(j => String(j.ID_Jenis) === String(defaultJenisId)) || {};
    const existingJenisObj = existing ? (db.masterJenis.find(j => String(j.ID_Jenis) === String(existing.ID_Jenis_Soal)) || {}) : defaultJenisObj;
    const q = existing ? Object.assign({}, existing, {
      Bobot_Nilai: Number(existingJenisObj.Bobot_Default) || Number(existing.Bobot_Nilai) || 20
    }) : {
      ID_Soal: 'SL-' + Math.floor(1000 + Math.random() * 9000),
      ID_Jenis_Soal: defaultJenisId,
      Kategori_Materi: 'Objek Sengketa KTUN',
      Pertanyaan: '',
      Lampiran_Drive_URL: '',
      Opsi_A: '', Opsi_B: '', Opsi_C: '', Opsi_D: '', Opsi_E: '',
      Kunci_Jawaban: 'B',
      Panduan_Rubrik: '',
      Bobot_Nilai: Number(defaultJenisObj.Bobot_Default) || 20,
      Pembahasan: '',
      Status_Aktif: 'TRUE'
    };

    showModal(`
      <div class="modal-box modal-lg">
        <div class="flex items-center justify-between mb-4">
          <h2 class="text-lg font-bold text-navy">${isEdit ? 'Edit Butir Soal' : 'Tambah Butir Soal Baru'}</h2>
          <button type="button" data-close-modal class="btn btn-sm btn-soft">Tutup ✕</button>
        </div>
        <form id="form-modal-soal" class="flex flex-col gap-3">
          <div class="grid-3">
            <div class="form-group">
              <label class="form-label">ID Soal</label>
              <input type="text" name="ID_Soal" class="form-control code-token" value="${esc(q.ID_Soal)}" ${isEdit ? 'readonly' : ''} required />
            </div>
            <div class="form-group">
              <label class="form-label">Jenis Soal (Master)</label>
              <select name="ID_Jenis_Soal" id="mdl-jenis-soal" class="form-control">
                ${db.masterJenis.map(j => `<option value="${esc(j.ID_Jenis)}" data-tipe="${esc(j.Tipe_Penilaian)}" data-bobot="${esc(Number(j.Bobot_Default) || 20)}" ${q.ID_Jenis_Soal === j.ID_Jenis ? 'selected' : ''}>${esc(j.Kode_Soal ? '[' + j.Kode_Soal + '] ' : '')}${esc(j.Nama_Jenis_Soal)} (${esc(j.Tipe_Penilaian)})</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Kategori Materi PTUN</label>
              <input type="text" name="Kategori_Materi" class="form-control" list="kat-list" value="${esc(q.Kategori_Materi)}" required />
              <datalist id="kat-list">
                <option value="Objek Sengketa KTUN"></option>
                <option value="Tenggang Waktu 90 Hari"></option>
                <option value="Syarat Formal Gugatan"></option>
                <option value="Kewenangan Absolut & Relatif"></option>
                <option value="Upaya Administratif"></option>
                <option value="Draf Gugatan"></option>
              </datalist>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Naskah Pertanyaan / Kasus Posisi</label>
            <textarea name="Pertanyaan" rows="4" class="form-control" required>${esc(q.Pertanyaan)}</textarea>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label class="form-label">Nama / URL Lampiran Google Drive (Opsional)</label>
              <input type="text" name="Lampiran_Drive_URL" class="form-control" placeholder="Contoh: SK_Bupati_412.pdf atau URL Drive" value="${esc(q.Lampiran_Drive_URL)}" />
            </div>
            <div class="form-group">
              <label class="form-label">Bobot Nilai</label>
              <input type="number" name="Bobot_Nilai" min="1" max="100" class="form-control" value="${esc(q.Bobot_Nilai)}" required />
            </div>
          </div>

          <div id="mdl-pg-fields" class="flex flex-col gap-2">
            <div class="grid-2">
              <div class="form-group"><label class="form-label">Opsi A</label><input type="text" name="Opsi_A" class="form-control" value="${esc(q.Opsi_A)}" /></div>
              <div class="form-group"><label class="form-label">Opsi B</label><input type="text" name="Opsi_B" class="form-control" value="${esc(q.Opsi_B)}" /></div>
              <div class="form-group"><label class="form-label">Opsi C</label><input type="text" name="Opsi_C" class="form-control" value="${esc(q.Opsi_C)}" /></div>
              <div class="form-group"><label class="form-label">Opsi D</label><input type="text" name="Opsi_D" class="form-control" value="${esc(q.Opsi_D)}" /></div>
              <div class="form-group"><label class="form-label">Opsi E</label><input type="text" name="Opsi_E" class="form-control" value="${esc(q.Opsi_E)}" /></div>
              <div class="form-group">
                <label class="form-label">Kunci Jawaban Benar</label>
                <select name="Kunci_Jawaban" class="form-control">
                  ${['A', 'B', 'C', 'D', 'E'].map(k => `<option value="${k}" ${String(q.Kunci_Jawaban).toUpperCase() === k ? 'selected' : ''}>Opsi ${k}</option>`).join('')}
                </select>
              </div>
            </div>
          </div>

          <div id="mdl-rubrik-fields" class="form-group hidden">
            <label class="form-label">Panduan Rubrik Penilaian Penguji</label>
            <textarea name="Panduan_Rubrik" rows="3" class="form-control" placeholder="Rincian kriteria penilaian bagi Majelis Penguji...">${esc(q.Panduan_Rubrik)}</textarea>
          </div>

          <div class="form-group">
            <label class="form-label">Pembahasan Soal (untuk peserta setelah ujian, tidak tampil saat mengerjakan)</label>
            <textarea name="Pembahasan" rows="3" class="form-control" placeholder="Penjelasan jawaban benar...">${esc(q.Pembahasan || '')}</textarea>
          </div>

          <div class="flex justify-end gap-2 mt-3">
            <button type="button" data-close-modal class="btn btn-secondary">Batal</button>
            <button type="submit" class="btn btn-primary">Simpan ke Bank Soal</button>
          </div>
        </form>
      </div>
    `);

    const selJenis = document.getElementById('mdl-jenis-soal');
    const bobotInp = document.querySelector('#form-modal-soal input[name="Bobot_Nilai"]');
    const syncFields = (updateBobot) => {
      const opt = selJenis.options[selJenis.selectedIndex];
      const isRubrik = opt && opt.getAttribute('data-tipe') === 'RUBRIK_MANUAL';
      document.getElementById('mdl-pg-fields').classList.toggle('hidden', isRubrik);
      document.getElementById('mdl-rubrik-fields').classList.toggle('hidden', !isRubrik);
      if (updateBobot && opt && bobotInp) {
        const masterBobot = Number(opt.getAttribute('data-bobot'));
        if (masterBobot > 0) bobotInp.value = masterBobot;
      }
    };
    selJenis.addEventListener('change', () => syncFields(true));
    syncFields(true);

    document.getElementById('form-modal-soal').addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const item = Object.fromEntries(fd.entries());
      const masterJns = db.masterJenis.find(j => String(j.ID_Jenis) === String(item.ID_Jenis_Soal)) || {};
      item.Bobot_Nilai = Number(masterJns.Bobot_Default) || Number(item.Bobot_Nilai) || 20;
      item.Status_Aktif = q.Status_Aktif || 'TRUE';
      item.Dibuat_Oleh = Store.session.nama;
      item.Updated_At = new Date().toISOString();

      const idx = db.bankSoal.findIndex(x => x.ID_Soal === item.ID_Soal);
      if (idx > -1) db.bankSoal[idx] = item;
      else db.bankSoal.unshift(item);

      Store.persistData();
      updateNavBadges();
      closeModal();
      renderBankSoal();
      toast('Butir soal berhasil disimpan!', 'success');
      await api('simpanSoal', item);
    });
  }

  // ==========================================================================
  // 11. RENDER VIEW 3: MASTER JENIS SOAL (Menu Tambah/Kelola Jenis Soal Dinamis)
  // ==========================================================================
  let editJenisTarget = null;
  let jenisFilterSesi = '';

  function generateNextJenisId(allList) {
    const used = new Set((allList || []).map(x => String(x.ID_Jenis || '').trim().toUpperCase()));
    let num = 1;
    while (num < 9999) {
      const candidate = 'JNS-PG' + String(num).padStart(2, '0');
      if (!used.has(candidate)) return candidate;
      num++;
    }
    return 'JNS-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  function renderMasterJenis() {
    const el = document.getElementById('view-master-jenis');
    const allList = Store.data.masterJenis || [];
    const sesiList = Store.data.sesiUjian || [];
    const sesiMap = {};
    sesiList.forEach(s => { sesiMap[s.ID_Sesi] = s; });

    const list = jenisFilterSesi
      ? allList.filter(j => {
          const daftar = parseDaftarSesiJenis(j.ID_Sesi);
          if (jenisFilterSesi === '__GLOBAL__') return !daftar.length;
          // Jenis Global berlaku untuk semua event, tetap tampil saat memilih sesi tertentu.
          // v2.7.7: jenis berdaftar koma tampil di tiap sesi yang tercantum.
          return !daftar.length || daftar.indexOf(String(jenisFilterSesi).toUpperCase()) > -1;
        })
      : allList;

    const defaultSesiForNew = (jenisFilterSesi && jenisFilterSesi !== '__GLOBAL__') ? jenisFilterSesi : '';
    const cur = editJenisTarget || {
      ID_Jenis: generateNextJenisId(allList),
      Kode_Soal: '',
      ID_Sesi: defaultSesiForNew,
      Nama_Jenis_Soal: '',
      Tipe_Penilaian: 'AUTO_PG',
      Bobot_Default: 20,
      Deskripsi_Rubrik_Default: '',
      Status_Aktif: 'TRUE'
    };

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div>
            <span class="badge badge-info mb-2">KONFIGURASI DINAMIS EVENT &amp; KODE SOAL</span>
            <h1 class="text-xl font-bold text-navy mt-1">Master Jenis Soal, Kode Soal &amp; Event Ujian</h1>
            <p class="text-xs text-muted mt-1">Atur kode soal dan kaitkan jenis soal dengan Event/Sesi Ujian tertentu agar Bank Soal &amp; ruang CBT otomatis memuat paket soal sesuai event-nya.</p>
          </div>
          <div class="flex items-center gap-2">
            <select id="jenis-filter-sesi" class="form-control" style="width:260px;">
              <option value="">Semua Event / Sesi Ujian</option>
              <option value="__GLOBAL__" ${jenisFilterSesi === '__GLOBAL__' ? 'selected' : ''}>Berlaku Semua Event (Global)</option>
              ${sesiList.map(s => `<option value="${esc(s.ID_Sesi)}" ${jenisFilterSesi === s.ID_Sesi ? 'selected' : ''}>${esc(s.Nama_Seleksi)} (${esc(s.ID_Sesi)})</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="grid-split-65-35">
          <!-- Daftar Jenis Soal -->
          <div class="card flex flex-col gap-3">
            <h2 class="text-sm font-bold text-navy">Daftar Jenis &amp; Kode Soal Terdaftar (${list.length})</h2>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>ID &amp; Kode Soal</th>
                    <th>Nama Jenis &amp; Event Terkait</th>
                    <th>Metode Penilaian</th>
                    <th class="text-center">Bobot</th>
                    <th class="text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  ${list.map(j => {
                    const daftarSesiJenis = parseDaftarSesiJenis(j.ID_Sesi);
                    return `
                    <tr>
                      <td>
                        <div class="code-token text-xs font-bold text-navy">${esc(j.Kode_Soal || j.ID_Jenis)}</div>
                        <div class="text-xs text-muted">${esc(j.ID_Jenis)}</div>
                      </td>
                      <td>
                        <div class="font-bold">${esc(j.Nama_Jenis_Soal)}</div>
                        <div class="mt-1 flex flex-wrap gap-1">
                          ${daftarSesiJenis.length
                            ? daftarSesiJenis.map(id => `<span class="badge badge-info">Event: ${esc(sesiMap[id] ? sesiMap[id].Nama_Seleksi : id)} (${esc(id)})</span>`).join('')
                            : '<span class="badge badge-neutral">Semua Event (Global)</span>'}
                        </div>
                        <div class="text-xs text-muted mt-1">${esc(j.Deskripsi_Rubrik_Default || '-')}</div>
                      </td>
                      <td>
                        ${j.Tipe_Penilaian === 'RUBRIK_MANUAL'
                          ? '<span class="badge badge-warning">RUBRIK_MANUAL</span>'
                          : '<span class="badge badge-success">AUTO_PG</span>'}
                      </td>
                      <td class="text-center font-bold">${esc(j.Bobot_Default)}</td>
                      <td class="text-right">
                        <div class="flex justify-end gap-1">
                          <button type="button" class="btn btn-sm btn-secondary" data-edit-jns="${esc(j.ID_Jenis)}">Edit</button>
                          ${Store.session.role === 'ADMIN_PANITIA' ? `<button type="button" class="btn btn-sm btn-soft" style="color:var(--danger-solid);" data-del-jns="${esc(j.ID_Jenis)}">Hapus</button>` : ''}
                        </div>
                      </td>
                    </tr>`;
                  }).join('') || '<tr><td colspan="5" class="text-center text-muted">Belum ada jenis soal untuk filter event ini.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <!-- Form Tambah / Edit Jenis Soal -->
          <div class="card" id="card-form-jenis-soal" style="${editJenisTarget ? 'border-color:var(--primary-container); box-shadow:0 0 0 2px rgba(15,81,50,0.12);' : ''}">
            <div class="flex items-center justify-between mb-3">
              <h2 class="text-sm font-bold text-navy">${editJenisTarget ? 'Edit Jenis Soal: ' + esc(cur.ID_Jenis) : '+ Tambah Jenis & Kode Soal'}</h2>
              ${editJenisTarget ? '<span class="badge badge-warning">Mode Edit</span>' : ''}
            </div>
            <form id="form-jenis-soal" class="flex flex-col gap-3">
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label">ID Jenis Soal</label>
                  <input type="text" name="ID_Jenis" class="form-control code-token" placeholder="Contoh: JNS-PG01" value="${esc(cur.ID_Jenis)}" ${editJenisTarget ? 'readonly' : ''} required />
                </div>
                <div class="form-group">
                  <label class="form-label">Kode Soal (Event)</label>
                  <input type="text" name="Kode_Soal" class="form-control code-token" placeholder="Contoh: POSBAKUM26-PG" value="${esc(cur.Kode_Soal || '')}" required />
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">Event / Sesi Ujian Terkait (boleh lebih dari satu)</label>
                <div class="flex flex-col gap-2" id="jenis-sesi-checkboxes">
                  <label class="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="ID_Sesi_Global" value="1" ${!parseDaftarSesiJenis(cur.ID_Sesi).length ? 'checked' : ''} />
                    <span><b>Semua Event (Global)</b> — soal jenis ini disajikan di semua sesi</span>
                  </label>
                  ${sesiList.map(s => `<label class="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="ID_Sesi_Terpilih" value="${esc(s.ID_Sesi)}" ${parseDaftarSesiJenis(cur.ID_Sesi).indexOf(String(s.ID_Sesi).toUpperCase()) > -1 ? 'checked' : ''} />
                    <span>${esc(s.Nama_Seleksi)} (${esc(s.ID_Sesi)})</span>
                  </label>`).join('')}
                </div>
                <span class="text-xs text-muted">Centang satu atau beberapa sesi agar soal jenis ini hanya muncul di sesi tersebut. Bila Global dicentang, pilihan sesi diabaikan.</span>
              </div>
              <div class="form-group">
                <label class="form-label">Nama Jenis Soal</label>
                <input type="text" name="Nama_Jenis_Soal" class="form-control" placeholder="Contoh: Pilihan Ganda Hukum Acara" value="${esc(cur.Nama_Jenis_Soal)}" required />
              </div>
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label">Tipe Mesin Penilaian</label>
                  <select name="Tipe_Penilaian" class="form-control">
                    <option value="AUTO_PG" selected>AUTO_PG — Pilihan Ganda Otomatis</option>
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label">Bobot Nilai Default</label>
                  <input type="number" name="Bobot_Default" min="1" max="100" class="form-control" value="${esc(cur.Bobot_Default)}" required />
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">Deskripsi / Panduan Rubrik Standar</label>
                <textarea name="Deskripsi_Rubrik_Default" rows="3" class="form-control" placeholder="Keterangan parameter penilaian jenis soal ini...">${esc(cur.Deskripsi_Rubrik_Default)}</textarea>
              </div>
              <div class="flex gap-2 mt-2">
                ${editJenisTarget ? '<button type="button" id="btn-cancel-jns" class="btn btn-secondary">Batal</button>' : ''}
                <button type="submit" class="btn btn-primary w-full">${editJenisTarget ? 'Simpan Perubahan' : 'Tambahkan Jenis Soal'}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `;

    const selFilterSesi = document.getElementById('jenis-filter-sesi');
    if (selFilterSesi) {
      selFilterSesi.addEventListener('change', e => {
        jenisFilterSesi = e.target.value;
        renderMasterJenis();
      });
    }

    // v2.7.7: Global dan pilihan sesi saling meniadakan secara visual.
    const cbGlobalJenis = el.querySelector('input[name="ID_Sesi_Global"]');
    const cbSesiJenis = Array.from(el.querySelectorAll('input[name="ID_Sesi_Terpilih"]'));
    const sinkronCheckboxJenis = () => {
      const globalAktif = !!(cbGlobalJenis && cbGlobalJenis.checked);
      cbSesiJenis.forEach(cb => { cb.disabled = globalAktif; });
    };
    if (cbGlobalJenis) cbGlobalJenis.addEventListener('change', sinkronCheckboxJenis);
    cbSesiJenis.forEach(cb => cb.addEventListener('change', () => {
      if (cb.checked && cbGlobalJenis) cbGlobalJenis.checked = false;
      sinkronCheckboxJenis();
    }));
    sinkronCheckboxJenis();

    const cancelBtn = document.getElementById('btn-cancel-jns');
    if (cancelBtn) cancelBtn.addEventListener('click', () => { editJenisTarget = null; renderMasterJenis(); });

    document.getElementById('form-jenis-soal').addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const isEdit = Boolean(editJenisTarget);
      const idVal = String(fd.get('ID_Jenis') || '').trim().toUpperCase();
      if (!idVal) {
        toast('ID Jenis Soal wajib diisi.', 'error');
        return;
      }
      const kodeVal = String(fd.get('Kode_Soal') || idVal).trim().toUpperCase();
      // v2.7.7: Global -> ID_Sesi kosong; selain itu daftar koma sesi tercentang.
      const jenisGlobal = !!fd.get('ID_Sesi_Global');
      const sesiTerpilih = jenisGlobal ? [] : fd.getAll('ID_Sesi_Terpilih').map(x => String(x).trim().toUpperCase()).filter(Boolean);
      if (!jenisGlobal && !sesiTerpilih.length) {
        toast('Pilih minimal satu sesi untuk jenis soal ini, atau centang Semua Event (Global).', 'error');
        return;
      }
      const item = {
        ID_Jenis: idVal,
        Kode_Soal: kodeVal,
        ID_Sesi: sesiTerpilih.join(','),
        Nama_Jenis_Soal: String(fd.get('Nama_Jenis_Soal') || '').trim(),
        Tipe_Penilaian: fd.get('Tipe_Penilaian'),
        Bobot_Default: Number(fd.get('Bobot_Default')) || 20,
        Deskripsi_Rubrik_Default: String(fd.get('Deskripsi_Rubrik_Default') || '').trim(),
        Status_Aktif: 'TRUE'
      };

      const existingIdx = Store.data.masterJenis.findIndex(
        x => String(x.ID_Jenis || '').trim().toUpperCase() === item.ID_Jenis
      );

      // Proteksi agar mode Tambah Baru tidak menimpa/menghilangkan master jenis soal sesi lain
      if (!isEdit && existingIdx > -1) {
        const prevItem = Store.data.masterJenis[existingIdx];
        const prevDaftar = parseDaftarSesiJenis(prevItem.ID_Sesi);
        const prevEventLabel = prevDaftar.length
          ? prevDaftar.map(id => sesiMap[id] ? `${sesiMap[id].Nama_Seleksi} (${id})` : id).join(', ')
          : 'Semua Event (Global)';
        toast(`ID Jenis Soal "${item.ID_Jenis}" sudah digunakan pada ${prevEventLabel}. Gunakan ID unik lain agar data sebelumnya tidak tertimpa, atau klik tombol Edit.`, 'error');
        const idInp = e.target.querySelector('input[name="ID_Jenis"]');
        if (idInp) {
          idInp.focus();
          idInp.select();
        }
        return;
      }

      const prevSnapshot = Store.data.masterJenis.slice();
      if (isEdit && existingIdx > -1) {
        Store.data.masterJenis[existingIdx] = item;
      } else {
        Store.data.masterJenis.push(item);
      }

      editJenisTarget = null;
      // Jika filter aktif tidak mencakup event dari item yang baru disimpan, sesuaikan agar langsung terlihat
      if (jenisFilterSesi) {
        const daftarItem = parseDaftarSesiJenis(item.ID_Sesi);
        if (jenisFilterSesi === '__GLOBAL__' && daftarItem.length) {
          jenisFilterSesi = daftarItem[0];
        } else if (jenisFilterSesi !== '__GLOBAL__' && daftarItem.length &&
            daftarItem.indexOf(String(jenisFilterSesi).toUpperCase()) === -1) {
          jenisFilterSesi = daftarItem[0];
        }
      }

      Store.persistData();
      renderMasterJenis();

      const res = await api('simpanJenisSoal', { ...item, isEdit });
      if (res && res.success === false) {
        Store.data.masterJenis = prevSnapshot;
        Store.persistData();
        renderMasterJenis();
        toast(res.message || 'Gagal menyimpan jenis soal.', 'error');
        return;
      }
      toast(`Jenis soal "${item.Nama_Jenis_Soal}" (Kode: ${item.Kode_Soal}) berhasil disimpan!`, 'success');
    });

    el.querySelectorAll('[data-edit-jns]').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = String(btn.getAttribute('data-edit-jns') || '');
        editJenisTarget = Store.data.masterJenis.find(x => String(x.ID_Jenis) === targetId) || null;
        renderMasterJenis();
        const formCard = document.getElementById('card-form-jenis-soal');
        if (formCard) {
          formCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          const firstEditable = formCard.querySelector('input[name="Kode_Soal"]');
          if (firstEditable) firstEditable.focus();
        }
      });
    });

    el.querySelectorAll('[data-del-jns]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = String(btn.getAttribute('data-del-jns') || '');
        if (!(await konfirmasiModal('Hapus Jenis Soal', `Hapus jenis soal ${id}?`, 'Ya, Hapus'))) return;
        Store.data.masterJenis = Store.data.masterJenis.filter(x => String(x.ID_Jenis) !== id);
        if (editJenisTarget && String(editJenisTarget.ID_Jenis) === id) editJenisTarget = null;
        Store.persistData();
        renderMasterJenis();
        toast(`Jenis soal ${id} dihapus.`, 'warning');
        await api('hapusJenisSoal', { ID_Jenis: id });
      });
    });
  }

  // ==========================================================================
  // 11B. RENDER VIEW: PENGATURAN (Pengaturan User & Role + Pengaturan Footer)
  // ==========================================================================
  let editUserTarget = null;
  let userRoleFilter = '';
  let pengaturanSubTab = 'users';

  function renderPengaturan() {
    const el = document.getElementById('view-pengaturan');
    if (!el) return;

    const headerTabs = `
      <div class="flex items-center justify-between flex-wrap gap-3">
        <div>
          <span class="badge badge-info mb-2">PENGATURAN SISTEM, HAK AKSES, WAKTU &amp; TAMPILAN</span>
          <h1 class="text-xl font-bold text-navy mt-1">${pengaturanSubTab === 'waktu' ? 'Pengaturan Waktu Ujian Fleksibel' : (pengaturanSubTab === 'branding' ? 'Pengaturan Logo &amp; Identitas Aplikasi' : (pengaturanSubTab === 'footer' ? 'Pengaturan Footer Aplikasi' : 'Pengaturan User &amp; Pembagian Role'))}</h1>
          <p class="text-xs text-muted mt-1">${pengaturanSubTab === 'waktu'
            ? 'Atur durasi per sesi, jadwal buka–tutup, mode perhitungan timer, tambahan waktu darurat real-time, serta aturan hitung mundur ruang CBT.'
            : (pengaturanSubTab === 'branding'
              ? 'Ubah gambar logo, judul utama, dan subjudul aplikasi yang tampil di sidebar dan halaman login.'
              : (pengaturanSubTab === 'footer'
                ? 'Sesuaikan informasi website, kontak sekretariat, teks hak cipta, atau sembunyikan bilah footer resmi di bagian bawah aplikasi.'
                : 'Kelola akun internal PTUN, tentukan pembagian peran (Admin Panitia, Tim Penguji, PPK/Pimpinan), tambah akun baru, atau hapus akun.'))}</p>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <button type="button" class="btn btn-sm ${pengaturanSubTab === 'users' ? 'btn-primary' : 'btn-secondary'}" data-pengaturan-tab="users">
            <span class="material-symbols-outlined" style="font-size:16px;">manage_accounts</span> Pengaturan User
          </button>
          <button type="button" class="btn btn-sm ${pengaturanSubTab === 'waktu' ? 'btn-primary' : 'btn-secondary'}" data-pengaturan-tab="waktu">
            <span class="material-symbols-outlined" style="font-size:16px;">schedule</span> Waktu Ujian
          </button>
          <button type="button" class="btn btn-sm ${pengaturanSubTab === 'branding' ? 'btn-primary' : 'btn-secondary'}" data-pengaturan-tab="branding">
            <span class="material-symbols-outlined" style="font-size:16px;">palette</span> Logo &amp; Judul
          </button>
          <button type="button" class="btn btn-sm ${pengaturanSubTab === 'footer' ? 'btn-primary' : 'btn-secondary'}" data-pengaturan-tab="footer">
            <span class="material-symbols-outlined" style="font-size:16px;">dock_to_bottom</span> Pengaturan Footer
          </button>
        </div>
      </div>
    `;

    if (pengaturanSubTab === 'waktu') {
      el.innerHTML = `<div class="flex flex-col gap-5">${headerTabs}<div id="pengaturan-waktu-mount"></div></div>`;
      el.querySelectorAll('[data-pengaturan-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
          pengaturanSubTab = btn.getAttribute('data-pengaturan-tab');
          renderPengaturan();
        });
      });
      renderWaktuUjianPanel(document.getElementById('pengaturan-waktu-mount'), { embedded: true });
      return;
    }

    if (pengaturanSubTab === 'branding') {
      const p = (Store.data && Store.data.pengaturan) || {};
      const fb = getLocalBrandingFallback();
      const curTitle = (p.APP_BRAND_TITLE !== undefined && p.APP_BRAND_TITLE !== '') ? p.APP_BRAND_TITLE : (fb.APP_BRAND_TITLE || 'CAT-POSBAKUM');
      const curSub = (p.APP_BRAND_SUBTITLE !== undefined && p.APP_BRAND_SUBTITLE !== '') ? p.APP_BRAND_SUBTITLE : (fb.APP_BRAND_SUBTITLE || 'PTUN — Seleksi LPBH');
      const curLogo = p.APP_LOGO_URL !== undefined ? p.APP_LOGO_URL : (fb.APP_LOGO_URL || '');

      el.innerHTML = `
        <div class="flex flex-col gap-5">
          ${headerTabs}

          <!-- Pratinjau Langsung Logo & Judul -->
          <div class="card flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <h2 class="text-sm font-bold text-navy">Pratinjau Langsung Header Sidebar</h2>
              <span class="badge badge-success">Live Preview</span>
            </div>
            <div style="display:inline-flex; align-items:center; gap:12px; padding:14px 18px; border-radius:12px; background:var(--surface-low); border:1px solid var(--border-subtle); max-width:340px;">
              <div id="brand-prev-logo" class="brand-emblem-sm">
                ${curLogo
                  ? `<img src="${esc(curLogo)}" alt="Logo" style="width:100%; height:100%; object-fit:contain; border-radius:8px;" />`
                  : `<span class="material-symbols-outlined" style="font-size:21px;">balance</span>`}
              </div>
              <div style="min-width:0;">
                <div id="brand-prev-title" class="font-heading font-bold text-sm text-navy" style="letter-spacing:-0.3px;">${esc(curTitle)}</div>
                <div id="brand-prev-sub" class="text-xs text-muted">${esc(curSub)}</div>
              </div>
            </div>
          </div>

          <!-- Form Pengaturan Logo & Judul -->
          <div class="card">
            <h2 class="text-sm font-bold text-navy mb-3">Konfigurasi Logo &amp; Teks Identitas</h2>
            <form id="form-pengaturan-branding" class="flex flex-col gap-4">
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label">Judul Utama Aplikasi</label>
                  <input type="text" name="APP_BRAND_TITLE" id="inp-brand-title" class="form-control" placeholder="Contoh: CAT-POSBAKUM" value="${esc(curTitle)}" required />
                </div>
                <div class="form-group">
                  <label class="form-label">Subjudul (Baris Kedua)</label>
                  <input type="text" name="APP_BRAND_SUBTITLE" id="inp-brand-sub" class="form-control" placeholder="Contoh: PTUN Palembang — Seleksi LPBH" value="${esc(curSub)}" required />
                </div>
              </div>

              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label">Unggah File Logo (PNG / JPG / SVG / WebP)</label>
                  <input type="file" id="inp-brand-file" accept="image/*" class="form-control" />
                  <span class="text-xs text-muted">Otomatis dikompres ke ukuran ringan (maks. 160x160px) agar tersimpan cepat di database.</span>
                </div>
                <div class="form-group">
                  <label class="form-label">Atau URL Gambar Logo (Opsional)</label>
                  <input type="text" name="APP_LOGO_URL" id="inp-brand-url" class="form-control" placeholder="https://... atau hasil unggah otomatis" value="${esc(curLogo)}" />
                  <span class="text-xs text-muted">Kosongkan untuk kembali menggunakan ikon timbangan bawaan.</span>
                </div>
              </div>

              <div class="flex items-center justify-between flex-wrap gap-2 mt-1">
                <button type="button" id="btn-reset-logo-default" class="btn btn-secondary">
                  <span class="material-symbols-outlined" style="font-size:17px;">restart_alt</span> Kembalikan Logo Default
                </button>
                <button type="submit" class="btn btn-primary">
                  <span class="material-symbols-outlined" style="font-size:18px;">save</span> Simpan Logo &amp; Judul
                </button>
              </div>
            </form>
          </div>
        </div>
      `;

      el.querySelectorAll('[data-pengaturan-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
          pengaturanSubTab = btn.getAttribute('data-pengaturan-tab');
          renderPengaturan();
        });
      });

      const syncBrandPreview = () => {
        const t = document.getElementById('inp-brand-title').value.trim() || 'CAT-POSBAKUM';
        const s = document.getElementById('inp-brand-sub').value.trim() || 'PTUN — Seleksi LPBH';
        const u = document.getElementById('inp-brand-url').value.trim();
        document.getElementById('brand-prev-title').textContent = t;
        document.getElementById('brand-prev-sub').textContent = s;
        document.getElementById('brand-prev-logo').innerHTML = u
          ? `<img src="${esc(u)}" alt="Logo" style="width:100%; height:100%; object-fit:contain; border-radius:8px;" />`
          : `<span class="material-symbols-outlined" style="font-size:21px;">balance</span>`;
      };

      ['inp-brand-title', 'inp-brand-sub', 'inp-brand-url'].forEach(id => {
        const inp = document.getElementById(id);
        if (inp) inp.addEventListener('input', syncBrandPreview);
      });

      const fileInp = document.getElementById('inp-brand-file');
      if (fileInp) {
        fileInp.addEventListener('change', e => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          const reader = new FileReader();
          reader.onload = ev => {
            const img = new Image();
            img.onload = () => {
              const maxSide = 128;
              const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
              const w = Math.max(1, Math.round(img.width * scale));
              const h = Math.max(1, Math.round(img.height * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0, w, h);
              // Kompres ke WebP agar ukuran base64 sangat ringan (< 10KB, aman untuk sel Google Sheets)
              let dataUri = canvas.toDataURL('image/webp', 0.85);
              if (!dataUri.startsWith('data:image/webp') || dataUri.length > 35000) {
                dataUri = canvas.toDataURL('image/png');
              }
              if (dataUri.length > 42000) {
                dataUri = canvas.toDataURL('image/jpeg', 0.78);
              }
              document.getElementById('inp-brand-url').value = dataUri;
              syncBrandPreview();
              toast('Gambar logo dimuat ke pratinjau. Klik "Simpan Logo & Judul" untuk menerapkan.', 'info');
            };
            img.onerror = () => toast('File gambar tidak dapat dibaca.', 'error');
            img.src = String(ev.target.result || '');
          };
          reader.readAsDataURL(f);
        });
      }

      const btnResetLogo = document.getElementById('btn-reset-logo-default');
      if (btnResetLogo) {
        btnResetLogo.addEventListener('click', () => {
          document.getElementById('inp-brand-url').value = '';
          if (fileInp) fileInp.value = '';
          syncBrandPreview();
        });
      }

      document.getElementById('form-pengaturan-branding').addEventListener('submit', async e => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const patch = {
          APP_BRAND_TITLE: String(fd.get('APP_BRAND_TITLE') || '').trim() || 'CAT-POSBAKUM',
          APP_BRAND_SUBTITLE: String(fd.get('APP_BRAND_SUBTITLE') || '').trim() || 'PTUN — Seleksi LPBH',
          APP_LOGO_URL: String(fd.get('APP_LOGO_URL') || '').trim()
        };
        if (patch.APP_LOGO_URL.length > 48000) {
          toast('Ukuran gambar logo terlalu besar untuk sel Google Sheets. Gunakan gambar lebih kecil atau URL gambar.', 'error');
          return;
        }
        Store.data.pengaturan = Object.assign(Store.data.pengaturan || {}, patch);
        saveLocalBrandingFallback(patch);
        Store.persistData();
        applyBrandingSettings();
        renderPengaturan();

        const res = await api('simpanPengaturan', { pengaturan: patch });
        if (res && res.success) {
          if (isLiveMode() && res.data && res.data.APP_BRAND_TITLE === undefined) {
            toast('Logo & judul diterapkan di perangkat ini! Agar tersimpan di server untuk semua user, deploy ulang Kode.gs (New Version) di Apps Script.', 'warning');
          } else {
            toast('Logo & identitas aplikasi berhasil disimpan!', 'success');
          }
        } else {
          toast((res && res.message) || 'Logo diterapkan secara lokal, namun gagal sinkron ke server.', 'warning');
        }
      });
      return;
    }

    if (pengaturanSubTab === 'footer') {
      const p = (Store.data && Store.data.pengaturan) || {};
      const ftrAktif = String(p.FOOTER_AKTIF || 'TRUE').toUpperCase() !== 'FALSE';
      const curWeb = p.WEBSITE_RESMI || 'PTUN Palembang';
      const curKontak = p.KONTAK_PANITIA || '';
      const curKiri = p.FOOTER_KIRI || '';
      const curKanan = p.FOOTER_KANAN !== undefined && p.FOOTER_KANAN !== ''
        ? p.FOOTER_KANAN
        : '© 2026 Pengadilan Tata Usaha Negara — Sistem CAT-Posbakum (PERMA No. 1 Tahun 2014)';
      const previewLeft = curKiri.trim() ? curKiri.trim() : [curWeb, curKontak].filter(Boolean).join(' • ');

      el.innerHTML = `
        <div class="flex flex-col gap-5">
          ${headerTabs}

          <!-- Pratinjau Langsung Footer -->
          <div class="card flex flex-col gap-3">
            <div class="flex items-center justify-between flex-wrap gap-2">
              <h2 class="text-sm font-bold text-navy">Pratinjau Langsung Bilah Footer</h2>
              <span id="ftr-preview-status" class="badge ${ftrAktif ? 'badge-success' : 'badge-danger'}">${ftrAktif ? 'Ditampilkan' : 'Disembunyikan'}</span>
            </div>
            <div id="ftr-live-preview" class="official-footer" style="border-radius:10px; ${ftrAktif ? '' : 'opacity:0.4;'}">
              <span id="ftr-prev-left">${esc(previewLeft)}</span>
              <span id="ftr-prev-right">${esc(curKanan)}</span>
            </div>
          </div>

          <!-- Form Pengaturan Footer -->
          <div class="card">
            <h2 class="text-sm font-bold text-navy mb-3">Konfigurasi Konten Footer</h2>
            <form id="form-pengaturan-footer" class="flex flex-col gap-4">
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label">Status Tampilan Footer</label>
                  <select name="FOOTER_AKTIF" id="inp-ftr-aktif" class="form-control">
                    <option value="TRUE" ${ftrAktif ? 'selected' : ''}>Tampilkan Footer di Bagian Bawah</option>
                    <option value="FALSE" ${!ftrAktif ? 'selected' : ''}>Sembunyikan Footer</option>
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label">Website Resmi Instansi</label>
                  <input type="text" name="WEBSITE_RESMI" id="inp-ftr-web" class="form-control" placeholder="Contoh: ptun-palembang.go.id" value="${esc(curWeb)}" />
                </div>
              </div>

              <div class="form-group">
                <label class="form-label">Kontak Sekretariat / Panitia</label>
                <input type="text" name="KONTAK_PANITIA" id="inp-ftr-kontak" class="form-control" placeholder="Contoh: (0711) 410-123 • panitia.posbakum@ptun.go.id" value="${esc(curKontak)}" />
              </div>

              <div class="form-group">
                <label class="form-label">Teks Kiri Kustom (Opsional)</label>
                <input type="text" name="FOOTER_KIRI" id="inp-ftr-kiri" class="form-control" placeholder="Kosongkan untuk otomatis memakai format: Website • Kontak" value="${esc(curKiri)}" />
                <span class="text-xs text-muted">Jika diisi, teks ini akan menggantikan gabungan Website &amp; Kontak di sisi kiri footer.</span>
              </div>

              <div class="form-group">
                <label class="form-label">Teks Kanan / Hak Cipta</label>
                <input type="text" name="FOOTER_KANAN" id="inp-ftr-kanan" class="form-control" placeholder="© 2026 Pengadilan Tata Usaha Negara — Sistem CAT-Posbakum" value="${esc(curKanan)}" />
              </div>

              <div class="flex justify-end gap-2 mt-1">
                <button type="submit" class="btn btn-primary">
                  <span class="material-symbols-outlined" style="font-size:18px;">save</span> Simpan Pengaturan Footer
                </button>
              </div>
            </form>
          </div>
        </div>
      `;

      el.querySelectorAll('[data-pengaturan-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
          pengaturanSubTab = btn.getAttribute('data-pengaturan-tab');
          renderPengaturan();
        });
      });

      const syncPreview = () => {
        const aktifVal = document.getElementById('inp-ftr-aktif').value !== 'FALSE';
        const webVal = document.getElementById('inp-ftr-web').value.trim();
        const kontVal = document.getElementById('inp-ftr-kontak').value.trim();
        const kiriVal = document.getElementById('inp-ftr-kiri').value.trim();
        const kananVal = document.getElementById('inp-ftr-kanan').value.trim();
        const prevLeft = kiriVal || [webVal, kontVal].filter(Boolean).join(' • ');
        document.getElementById('ftr-prev-left').textContent = prevLeft || '-';
        document.getElementById('ftr-prev-right').textContent = kananVal || '-';
        const prevBox = document.getElementById('ftr-live-preview');
        const prevStatus = document.getElementById('ftr-preview-status');
        prevBox.style.opacity = aktifVal ? '1' : '0.4';
        prevStatus.className = 'badge ' + (aktifVal ? 'badge-success' : 'badge-danger');
        prevStatus.textContent = aktifVal ? 'Ditampilkan' : 'Disembunyikan';
      };

      ['inp-ftr-aktif', 'inp-ftr-web', 'inp-ftr-kontak', 'inp-ftr-kiri', 'inp-ftr-kanan'].forEach(id => {
        const inp = document.getElementById(id);
        if (inp) inp.addEventListener('input', syncPreview);
        if (inp) inp.addEventListener('change', syncPreview);
      });

      document.getElementById('form-pengaturan-footer').addEventListener('submit', async e => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const patch = {
          FOOTER_AKTIF: fd.get('FOOTER_AKTIF'),
          WEBSITE_RESMI: String(fd.get('WEBSITE_RESMI') || '').trim(),
          KONTAK_PANITIA: String(fd.get('KONTAK_PANITIA') || '').trim(),
          FOOTER_KIRI: String(fd.get('FOOTER_KIRI') || '').trim(),
          FOOTER_KANAN: String(fd.get('FOOTER_KANAN') || '').trim()
        };
        Store.data.pengaturan = Object.assign(Store.data.pengaturan || {}, patch);
        Store.persistData();
        applyFooterSettings();
        toast('Pengaturan footer berhasil disimpan!', 'success');
        const res = await api('simpanPengaturan', { pengaturan: patch });
        if (res && !res.success) {
          toast(res.message || 'Gagal menyinkronkan pengaturan footer ke server.', 'error');
        }
      });
      return;
    }

    const allUsers = Store.data.penggunaInternal || [];
    const list = userRoleFilter ? allUsers.filter(u => u.Role === userRoleFilter) : allUsers;

    const countAdmin = allUsers.filter(u => u.Role === 'ADMIN_PANITIA').length;
    const countPenguji = allUsers.filter(u => u.Role === 'PENGUJI').length;
    const countPpk = allUsers.filter(u => u.Role === 'PPK_PIMPINAN').length;

    const cur = editUserTarget || {
      ID_User: '',
      Nama_Lengkap: '',
      NIP_Jabatan: '',
      Email: '',
      Role: 'PENGUJI',
      Status_Aktif: 'TRUE'
    };

    const roleBadge = (r) => {
      if (r === 'ADMIN_PANITIA') return '<span class="badge badge-success">ADMIN PANITIA</span>';
      if (r === 'PENGUJI') return '<span class="badge badge-info">TIM PENGUJI</span>';
      return '<span class="badge badge-warning">PPK / PIMPINAN</span>';
    };

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        ${headerTabs}

        <!-- Ringkasan Role + Filter -->
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div class="grid-3" style="flex:1;">
            <div class="card">
              <div class="text-xs text-muted font-semibold">Admin Panitia (Akses Penuh)</div>
              <div class="text-2xl font-bold text-emerald mt-1">${countAdmin} <span class="text-xs font-normal text-muted">Akun</span></div>
            </div>
            <div class="card">
              <div class="text-xs text-muted font-semibold">Tim Penguji (Bank Soal, Monitor &amp; Koreksi)</div>
              <div class="text-2xl font-bold text-navy mt-1">${countPenguji} <span class="text-xs font-normal text-muted">Akun</span></div>
            </div>
            <div class="card">
              <div class="text-xs text-muted font-semibold">PPK / Pimpinan (Verifikator Read-Only)</div>
              <div class="text-2xl font-bold text-navy mt-1">${countPpk} <span class="text-xs font-normal text-muted">Akun</span></div>
            </div>
          </div>
        </div>

        <div class="grid-split-65-35">
          <!-- Daftar Akun User -->
          <div class="card flex flex-col gap-3">
            <div class="flex items-center justify-between flex-wrap gap-2">
              <h2 class="text-sm font-bold text-navy">Daftar Akun Pengguna Internal (${list.length})</h2>
              <select id="user-role-filter" class="form-control" style="width:210px;">
                <option value="">Semua Role (${allUsers.length})</option>
                <option value="ADMIN_PANITIA" ${userRoleFilter === 'ADMIN_PANITIA' ? 'selected' : ''}>Admin Panitia (${countAdmin})</option>
                <option value="PENGUJI" ${userRoleFilter === 'PENGUJI' ? 'selected' : ''}>Tim Penguji (${countPenguji})</option>
                <option value="PPK_PIMPINAN" ${userRoleFilter === 'PPK_PIMPINAN' ? 'selected' : ''}>PPK / Pimpinan (${countPpk})</option>
              </select>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>ID &amp; Nama Lengkap</th>
                    <th>Email / NIP</th>
                    <th>Role Akses</th>
                    <th class="text-center">Status</th>
                    <th class="text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  ${list.map(u => {
                    const isSelf = Store.session && String(Store.session.uid) === String(u.ID_User);
                    const isAktif = String(u.Status_Aktif).toUpperCase() !== 'FALSE';
                    return `
                      <tr>
                        <td>
                          <div class="font-bold text-navy">${esc(u.Nama_Lengkap)} ${isSelf ? '<span class="badge badge-neutral">Anda</span>' : ''}</div>
                          <div class="code-token text-xs text-muted">${esc(u.ID_User)}</div>
                        </td>
                        <td>
                          <div class="text-xs font-semibold">${esc(u.Email)}</div>
                          <div class="text-xs text-muted">${esc(u.NIP_Jabatan || '-')}</div>
                        </td>
                        <td>${roleBadge(u.Role)}</td>
                        <td class="text-center">
                          ${isAktif ? '<span class="badge badge-success">Aktif</span>' : '<span class="badge badge-danger">Nonaktif</span>'}
                        </td>
                        <td class="text-right">
                          <div class="flex justify-end gap-1">
                            <button type="button" class="btn btn-sm btn-secondary" data-edit-user="${esc(u.ID_User)}">Edit</button>
                            ${!isSelf ? `<button type="button" class="btn btn-sm btn-soft" style="color:var(--danger-solid);" data-del-user="${esc(u.ID_User)}">Hapus</button>` : ''}
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('') || '<tr><td colspan="5" class="text-center text-muted">Belum ada akun pengguna untuk role ini.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <!-- Form Tambah / Edit Akun User -->
          <div class="card">
            <h2 class="text-sm font-bold text-navy mb-3">${editUserTarget ? 'Edit Akun: ' + esc(cur.ID_User) : '+ Tambah Akun User Baru'}</h2>
            <form id="form-pengaturan-user" class="flex flex-col gap-3">
              <div class="form-group">
                <label class="form-label">ID Pengguna (Kosongkan untuk Otomatis)</label>
                <input type="text" name="ID_User" class="form-control code-token" placeholder="Contoh: USR-004" value="${esc(cur.ID_User)}" ${editUserTarget ? 'readonly' : ''} />
              </div>
              <div class="form-group">
                <label class="form-label">Nama Lengkap &amp; Gelar</label>
                <input type="text" name="Nama_Lengkap" class="form-control" placeholder="Contoh: Budi Santoso, S.H., M.H." value="${esc(cur.Nama_Lengkap)}" required />
              </div>
              <div class="form-group">
                <label class="form-label">NIP / Jabatan</label>
                <input type="text" name="NIP_Jabatan" class="form-control code-token" placeholder="198501012010011001" value="${esc(cur.NIP_Jabatan || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">Email Dinas (Login)</label>
                <input type="email" name="Email" class="form-control" placeholder="nama@ptun.go.id" value="${esc(cur.Email)}" required />
              </div>
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label">Pembagian Role</label>
                  <select name="Role" class="form-control" required>
                    <option value="ADMIN_PANITIA" ${cur.Role === 'ADMIN_PANITIA' ? 'selected' : ''}>ADMIN_PANITIA (Penuh)</option>
                    <option value="PENGUJI" ${cur.Role === 'PENGUJI' ? 'selected' : ''}>PENGUJI (Soal &amp; Koreksi)</option>
                    <option value="PPK_PIMPINAN" ${cur.Role === 'PPK_PIMPINAN' ? 'selected' : ''}>PPK_PIMPINAN (Verifikator)</option>
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label">Status Akun</label>
                  <select name="Status_Aktif" class="form-control">
                    <option value="TRUE" ${String(cur.Status_Aktif).toUpperCase() !== 'FALSE' ? 'selected' : ''}>Aktif</option>
                    <option value="FALSE" ${String(cur.Status_Aktif).toUpperCase() === 'FALSE' ? 'selected' : ''}>Nonaktif</option>
                  </select>
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">${editUserTarget ? 'Kata Sandi Baru (Opsional — kosongkan jika tetap)' : 'Kata Sandi Login (Min. 6 karakter)'}</label>
                <input type="text" name="Password" class="form-control" placeholder="${editUserTarget ? 'Biarkan kosong jika tidak diubah' : 'Minimal 6 karakter'}" ${editUserTarget ? '' : 'minlength="6" required'} />
              </div>
              <div class="flex gap-2 mt-2">
                ${editUserTarget ? '<button type="button" id="btn-cancel-user" class="btn btn-secondary">Batal</button>' : ''}
                <button type="submit" class="btn btn-primary w-full">${editUserTarget ? 'Simpan Perubahan Akun' : 'Tambah Akun User'}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `;

    el.querySelectorAll('[data-pengaturan-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        pengaturanSubTab = btn.getAttribute('data-pengaturan-tab');
        renderPengaturan();
      });
    });

    const selRoleFilter = document.getElementById('user-role-filter');
    if (selRoleFilter) {
      selRoleFilter.addEventListener('change', e => {
        userRoleFilter = e.target.value;
        renderPengaturan();
      });
    }

    const cancelUserBtn = document.getElementById('btn-cancel-user');
    if (cancelUserBtn) cancelUserBtn.addEventListener('click', () => { editUserTarget = null; renderPengaturan(); });

    document.getElementById('form-pengaturan-user').addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        ID_User: String(fd.get('ID_User') || '').trim().toUpperCase(),
        Nama_Lengkap: String(fd.get('Nama_Lengkap') || '').trim(),
        NIP_Jabatan: String(fd.get('NIP_Jabatan') || '').trim(),
        Email: String(fd.get('Email') || '').trim().toLowerCase(),
        Role: fd.get('Role'),
        Status_Aktif: fd.get('Status_Aktif'),
        Password: String(fd.get('Password') || '').trim()
      };

      const res = await api('simpanPenggunaInternal', payload);
      if (!res || !res.success) {
        toast((res && res.message) || 'Gagal menyimpan akun user.', 'error');
        return;
      }

      const saved = res.item || payload;
      Store.data.penggunaInternal = Store.data.penggunaInternal || [];
      const idx = Store.data.penggunaInternal.findIndex(x => x.ID_User === saved.ID_User);
      if (idx > -1) Store.data.penggunaInternal[idx] = Object.assign(Store.data.penggunaInternal[idx], saved);
      else Store.data.penggunaInternal.push(saved);

      editUserTarget = null;
      Store.persistData();
      renderPengaturan();
      toast(res.message || `Akun ${saved.Nama_Lengkap} (${saved.Role}) berhasil disimpan!`, 'success');
    });

    el.querySelectorAll('[data-edit-user]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = String(btn.getAttribute('data-edit-user') || '');
        editUserTarget = (Store.data.penggunaInternal || []).find(x => String(x.ID_User) === id) || null;
        renderPengaturan();
      });
    });

    el.querySelectorAll('[data-del-user]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = String(btn.getAttribute('data-del-user') || '');
        const target = (Store.data.penggunaInternal || []).find(x => String(x.ID_User) === id);
        if (!(await konfirmasiModal('Hapus Akun', `Hapus akun ${target ? target.Nama_Lengkap + ' (' + target.Email + ')' : id}?`, 'Ya, Hapus'))) return;

        const res = await api('hapusPenggunaInternal', { ID_User: id });
        if (!res || !res.success) {
          toast((res && res.message) || 'Gagal menghapus akun.', 'error');
          return;
        }
        Store.data.penggunaInternal = (Store.data.penggunaInternal || []).filter(x => x.ID_User !== id);
        if (editUserTarget && editUserTarget.ID_User === id) editUserTarget = null;
        Store.persistData();
        renderPengaturan();
        toast(`Akun ${id} berhasil dihapus.`, 'warning');
      });
    });
  }

  // ==========================================================================
  // 12. RENDER VIEW 4: SESI UJIAN & GENERATOR TOKEN
  // ==========================================================================
  function renderSesiToken() {
    const el = document.getElementById('view-sesi-token');
    const sesiList = Store.data.sesiUjian || [];
    const active = sesiList.find(s => s.Status_Sesi === 'Aktif') || sesiList[0];

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div>
            <span class="badge badge-warning mb-2">KONTROL JADWAL &amp; KUNCI RUANG UJIAN</span>
            <h1 class="text-xl font-bold text-navy mt-1">Manajemen Sesi Ujian &amp; Generator Token</h1>
            <p class="text-xs text-muted mt-1">Atur durasi waktu mundur (countdown), pengacakan soal/opsi, ambang batas kelulusan, dan rotasi Token Ujian.</p>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" id="btn-jump-waktu-ujian" class="btn btn-secondary">
              <span class="material-symbols-outlined" style="font-size:18px;">schedule</span> Atur Waktu Ujian
            </button>
            <button type="button" id="btn-new-sesi" class="btn btn-primary">
              <span class="material-symbols-outlined" style="font-size:18px;">add_circle</span> + Buat Sesi Ujian Baru
            </button>
          </div>
        </div>

        ${active ? `
          <div class="card" style="background:linear-gradient(120deg, #FEF7E0 0%, #FFFFFF 65%); border-color:var(--gold-border);">
            <div class="flex items-center justify-between flex-wrap gap-4">
              <div>
                <span class="badge badge-success mb-2">TOKEN SESI AKTIF SAAT INI</span>
                <h2 class="text-lg font-bold text-navy">${esc(active.Nama_Seleksi)} (${esc(active.ID_Sesi)})</h2>
                <p class="text-xs text-muted mt-1">
                  Durasi: <b>${esc(active.Durasi_Menit)} Menit</b>${Number(active.Tambahan_Menit) > 0 ? ` <span class="badge badge-warning">+${esc(active.Tambahan_Menit)} mnt</span>` : ''}
                  • Passing Grade: <b>${esc(active.Passing_Grade)}</b>
                  • Randomizer Soal: <b>${esc(active.Acak_Urutan_Soal)}</b>
                  ${active.Waktu_Mulai ? `• Mulai: <b>${formatDateTime(active.Waktu_Mulai)}</b>` : ''}
                  ${active.Waktu_Selesai ? `• Tutup: <b>${formatDateTime(active.Waktu_Selesai)}</b>` : ''}
                </p>
              </div>
              <div class="flex items-center gap-3 flex-wrap">
                <div class="code-token" style="font-size:24px; padding:10px 20px; border-radius:12px; background:#FFFFFF; border:2px solid var(--gold); color:var(--navy);">
                  ${esc(active.Token_Ujian)}
                </div>
                <button type="button" class="btn btn-secondary" data-copy-token="${esc(active.Token_Ujian)}">
                  <span class="material-symbols-outlined" style="font-size:17px;">content_copy</span> Salin Token
                </button>
                <button type="button" class="btn btn-gold" data-rotate-token="${esc(active.ID_Sesi)}">
                  <span class="material-symbols-outlined" style="font-size:17px;">autorenew</span> Acak Token Baru
                </button>
              </div>
            </div>
          </div>
        ` : ''}

        <div class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>ID Sesi</th>
                  <th>Nama Seleksi</th>
                  <th>Durasi &amp; PG</th>
                  <th>Token Ujian</th>
                  <th>Randomizer</th>
                  <th>Status</th>
                  <th class="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${sesiList.map(s => `
                  <tr>
                    <td class="code-token text-xs text-navy">${esc(s.ID_Sesi)}</td>
                    <td>
                      <div class="font-bold">${esc(s.Nama_Seleksi)}</div>
                      <div class="text-xs text-muted">T.A. ${esc(s.Tahun_Anggaran)}</div>
                    </td>
                    <td>
                      <div><b>${esc(s.Durasi_Menit)} Menit</b>${Number(s.Tambahan_Menit) > 0 ? ` <span class="badge badge-warning">+${esc(s.Tambahan_Menit)}m</span>` : ''} • PG ${esc(s.Passing_Grade)}</div>
                      <div class="text-xs text-muted">${s.Waktu_Mulai ? formatDateTime(s.Waktu_Mulai) : 'Bebas mulai'} &rarr; ${s.Waktu_Selesai ? formatDateTime(s.Waktu_Selesai) : 'Tanpa batas tutup'}</div>
                    </td>
                    <td><span class="code-token badge badge-warning" style="font-size:12px;">${esc(s.Token_Ujian)}</span></td>
                    <td class="text-xs">Soal: ${esc(s.Acak_Urutan_Soal)} / Opsi: ${esc(s.Acak_Opsi_PG)}</td>
                    <td><span class="badge ${s.Status_Sesi === 'Aktif' ? 'badge-success' : (s.Status_Sesi === 'Draft' ? 'badge-warning' : 'badge-neutral')}">${esc(s.Status_Sesi)}</span></td>
                    <td class="text-right">
                      <div class="flex justify-end gap-1 flex-wrap">
                        <button type="button" class="btn btn-sm btn-secondary" data-edit-sesi="${esc(s.ID_Sesi)}">Edit</button>
                        <button type="button" class="btn btn-sm btn-gold" data-rotate-token="${esc(s.ID_Sesi)}" title="Putar Token">Token Baru</button>
                        <button type="button" class="btn btn-sm btn-soft" style="color:var(--warning-text);" data-reset-sesi="${esc(s.ID_Sesi)}" title="Reset status sesi ke Draft & bersihkan progres peserta agar bisa diedit ulang">Reset</button>
                        <button type="button" class="btn btn-sm btn-soft" style="color:var(--danger-solid);" data-del-sesi="${esc(s.ID_Sesi)}" title="Hapus Sesi Ujian">Hapus</button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-new-sesi').addEventListener('click', () => openSesiModal(null));
    const btnJumpWaktu = document.getElementById('btn-jump-waktu-ujian');
    if (btnJumpWaktu) btnJumpWaktu.addEventListener('click', () => navigate('waktu-ujian'));
    el.querySelectorAll('[data-copy-token]').forEach(btn => {
      btn.addEventListener('click', () => {
        navigator.clipboard.writeText(btn.getAttribute('data-copy-token'));
        toast('Token Ujian disalin ke papan klip!', 'success');
      });
    });
    el.querySelectorAll('[data-rotate-token]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-rotate-token');
        const target = Store.data.sesiUjian.find(x => x.ID_Sesi === id);
        if (!target) return;
        const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
        const rand = n => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
        target.Token_Ujian = `PTUN-${rand(4)}-${rand(2)}`;
        Store.persistData();
        renderSesiToken();
        toast(`Token baru dibangkitkan: ${target.Token_Ujian}`, 'success');
        const res = await api('putarTokenSesi', { ID_Sesi: id });
        if (res && res.Token_Ujian) {
          target.Token_Ujian = res.Token_Ujian;
          Store.persistData();
          renderSesiToken();
        }
      });
    });
    el.querySelectorAll('[data-edit-sesi]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = String(btn.getAttribute('data-edit-sesi') || '');
        const s = Store.data.sesiUjian.find(x => String(x.ID_Sesi) === id);
        if (s) openSesiModal(s);
      });
    });
    el.querySelectorAll('[data-reset-sesi]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = String(btn.getAttribute('data-reset-sesi') || '');
        const s = Store.data.sesiUjian.find(x => String(x.ID_Sesi) === id);
        if (!s) return;
        if (!(await konfirmasiModal('Reset Sesi', `Reset sesi "${s.Nama_Seleksi}" (${id})?\n\n• Status sesi dikembalikan ke Draft agar siap diedit.\n• Status pengerjaan peserta & hasil jawaban pada sesi ini akan dibersihkan.`, 'Ya, Reset'))) return;

        s.Status_Sesi = 'Draft';
        s.Waktu_Selesai = '';
        (Store.data.peserta || []).forEach(p => {
          if (p.ID_Sesi === id) {
            p.Status_Ujian = 'Belum Mulai';
            p.Waktu_Mulai = '';
            p.Waktu_Selesai = '';
            p.Jumlah_Pindah_Tab = 0;
          }
        });
        Store.data.jawabanHasil = (Store.data.jawabanHasil || []).filter(h => h.ID_Sesi !== id);
        Store.persistData();
        renderSesiToken();
        toast(`Sesi ${id} berhasil direset ke Draft dan siap diedit.`, 'warning');
        const res = await api('resetSesiUjian', { ID_Sesi: id });
        if (res && !res.success) {
          toast(res.message || 'Gagal mereset sesi di server.', 'error');
        }
      });
    });
    el.querySelectorAll('[data-del-sesi]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-sesi');
        const s = Store.data.sesiUjian.find(x => x.ID_Sesi === id);
        if (!(await konfirmasiModal('Hapus Sesi Ujian', `Hapus sesi ujian "${s ? s.Nama_Seleksi : id}" (${id})?`, 'Ya, Hapus'))) return;

        Store.data.sesiUjian = (Store.data.sesiUjian || []).filter(x => x.ID_Sesi !== id);
        Store.persistData();
        renderSesiToken();
        toast(`Sesi ${id} dihapus.`, 'warning');
        const res = await api('hapusSesiUjian', { ID_Sesi: id });
        if (res && !res.success) {
          toast(res.message || 'Gagal menghapus sesi di server.', 'error');
        }
      });
    });
  }

  function toLocalDatetimeInput(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fromLocalDatetimeInput(val) {
    const clean = String(val || '').trim();
    if (!clean) return '';
    const d = new Date(clean);
    return isNaN(d.getTime()) ? '' : d.toISOString();
  }

  function formatDurationHuman(totalMin) {
    const m = Math.max(0, Number(totalMin) || 0);
    const jam = Math.floor(m / 60);
    const sisa = m % 60;
    if (jam && sisa) return `${jam} jam ${sisa} menit`;
    if (jam) return `${jam} jam`;
    return `${sisa} menit`;
  }

  function openSesiModal(existing) {
    const defaultDurasi = Number((Store.data && Store.data.pengaturan && Store.data.pengaturan.DURASI_DEFAULT_MENIT) || 90);
    const s = existing || {
      ID_Sesi: 'SESI-2026-0' + (Store.data.sesiUjian.length + 1),
      Nama_Seleksi: 'Seleksi Kompetensi Posbakum PTUN',
      Tahun_Anggaran: '2026',
      Waktu_Mulai: new Date().toISOString(),
      Waktu_Selesai: '',
      Durasi_Menit: defaultDurasi,
      Tambahan_Menit: 0,
      Token_Ujian: 'PTUN-' + Math.floor(1000 + Math.random() * 9000) + '-KT',
      Passing_Grade: 75,
      Acak_Urutan_Soal: 'TRUE',
      Acak_Opsi_PG: 'TRUE',
      Status_Sesi: 'Aktif'
    };
    // v2.7.7: jenis soal yang disajikan di sesi ini. Jenis Global selalu
    // ikut (tercentang terkunci); jenis lain dicentang sesuai keterikatan
    // saat ini (edit) atau kosong (sesi baru, panitia wajib memilih).
    const jenisUntukSesi = (Store.data.masterJenis || []).filter(jenisAktifAutoPg);
    const jumlahSoalPerJenis = {};
    (Store.data.bankSoal || []).forEach(q => {
      if (String(q.Status_Aktif).toUpperCase() === 'FALSE') return;
      jumlahSoalPerJenis[q.ID_Jenis_Soal] = (jumlahSoalPerJenis[q.ID_Jenis_Soal] || 0) + 1;
    });
    const adaJenisGlobal = jenisUntukSesi.some(j => !parseDaftarSesiJenis(j.ID_Sesi).length);
    showModal(`
      <div class="modal-box">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-lg font-bold text-navy">${existing ? 'Edit Sesi Ujian' : 'Buat Sesi Ujian Baru'}</h2>
          <button type="button" data-close-modal class="btn btn-sm btn-soft">✕</button>
        </div>
        <form id="form-modal-sesi" class="flex flex-col gap-3">
          <div class="grid-2">
            <div class="form-group"><label class="form-label">ID Sesi</label><input name="ID_Sesi" class="form-control code-token" value="${esc(s.ID_Sesi)}" ${existing ? 'readonly' : ''} required /></div>
            <div class="form-group"><label class="form-label">Tahun Anggaran</label><input name="Tahun_Anggaran" class="form-control" value="${esc(s.Tahun_Anggaran)}" required /></div>
          </div>
          <div class="form-group"><label class="form-label">Nama Seleksi / Gelombang</label><input name="Nama_Seleksi" class="form-control" value="${esc(s.Nama_Seleksi)}" required /></div>
          <div class="grid-3">
            <div class="form-group"><label class="form-label">Durasi (Menit)</label><input type="number" name="Durasi_Menit" min="1" max="720" class="form-control" value="${esc(s.Durasi_Menit)}" required /></div>
            <div class="form-group"><label class="form-label">Tambahan Waktu (Mnt)</label><input type="number" name="Tambahan_Menit" min="0" max="300" class="form-control" value="${esc(Number(s.Tambahan_Menit) || 0)}" /></div>
            <div class="form-group"><label class="form-label">Passing Grade</label><input type="number" name="Passing_Grade" min="1" max="100" class="form-control" value="${esc(s.Passing_Grade)}" required /></div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label">Jadwal Waktu Mulai (Opsional)</label>
              <input type="datetime-local" name="Waktu_Mulai_Local" class="form-control" value="${esc(toLocalDatetimeInput(s.Waktu_Mulai))}" />
            </div>
            <div class="form-group">
              <label class="form-label">Jadwal Waktu Selesai / Tutup (Opsional)</label>
              <input type="datetime-local" name="Waktu_Selesai_Local" class="form-control" value="${esc(toLocalDatetimeInput(s.Waktu_Selesai))}" />
            </div>
          </div>
          <div class="grid-3">
            <div class="form-group">
              <label class="form-label">Status Sesi</label>
              <select name="Status_Sesi" class="form-control">
                ${['Draft', 'Aktif', 'Selesai'].map(st => `<option value="${st}" ${s.Status_Sesi === st ? 'selected' : ''}>${st}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Acak Urutan Soal</label>
              <select name="Acak_Urutan_Soal" class="form-control">
                <option value="TRUE" ${String(s.Acak_Urutan_Soal) !== 'FALSE' ? 'selected' : ''}>Ya (Direkomendasikan)</option>
                <option value="FALSE" ${String(s.Acak_Urutan_Soal) === 'FALSE' ? 'selected' : ''}>Tidak</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Acak Opsi PG</label>
              <select name="Acak_Opsi_PG" class="form-control">
                <option value="TRUE" ${String(s.Acak_Opsi_PG) !== 'FALSE' ? 'selected' : ''}>Ya (Direkomendasikan)</option>
                <option value="FALSE" ${String(s.Acak_Opsi_PG) === 'FALSE' ? 'selected' : ''}>Tidak</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Jenis soal yang disajikan di sesi ini</label>
            <div class="flex flex-col gap-2" id="sesi-jenis-checkboxes">
              ${jenisUntukSesi.map(j => {
                const daftar = parseDaftarSesiJenis(j.ID_Sesi);
                const global = !daftar.length;
                const tercentang = global || (!!existing && daftar.indexOf(String(s.ID_Sesi).toUpperCase()) > -1);
                return `<label class="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="ID_Jenis_Terpilih" value="${esc(j.ID_Jenis)}" ${tercentang ? 'checked' : ''} ${global ? 'disabled' : ''} />
                  <span>${esc(j.Kode_Soal ? '[' + j.Kode_Soal + '] ' : '')}${esc(j.Nama_Jenis_Soal)} — ${esc(jumlahSoalPerJenis[j.ID_Jenis] || 0)} soal${global ? ' <span class="badge badge-neutral">Global — selalu ikut</span>' : ''}</span>
                </label>`;
              }).join('') || '<span class="text-xs text-muted">Belum ada jenis soal AUTO_PG aktif. Buat dulu di menu Master Jenis Soal.</span>'}
            </div>
            <div id="sesi-jenis-peringatan" class="text-xs mt-1" style="color:var(--danger-solid);"></div>
            <span class="text-xs text-muted">Sesi tanpa jenis soal terpilih (dan tanpa jenis Global) akan ditolak server agar peserta tidak disajikan 0 soal.</span>
          </div>
          <input type="hidden" name="Token_Ujian" value="${esc(s.Token_Ujian)}" />
          <div class="flex justify-end gap-2 mt-2">
            <button type="button" data-close-modal class="btn btn-secondary">Batal</button>
            <button type="submit" class="btn btn-primary">Simpan Sesi</button>
          </div>
        </form>
      </div>
    `);
    const perbaruiPeringatanJenisSesi = () => {
      const kotak = document.getElementById('sesi-jenis-peringatan');
      if (!kotak) return;
      const adaTercentang = Array.from(document.querySelectorAll('input[name="ID_Jenis_Terpilih"]:checked:not(:disabled)')).length > 0;
      kotak.textContent = (!adaTercentang && !adaJenisGlobal)
        ? 'Peringatan: belum ada jenis soal yang dipilih dan tidak ada jenis Global aktif — sesi ini akan kebagian 0 soal dan penyimpanan akan ditolak.'
        : '';
    };
    document.querySelectorAll('input[name="ID_Jenis_Terpilih"]').forEach(cb => {
      cb.addEventListener('change', perbaruiPeringatanJenisSesi);
    });
    perbaruiPeringatanJenisSesi();

    document.getElementById('form-modal-sesi').addEventListener('submit', async e => {
      e.preventDefault();
      const fdSesi = new FormData(e.target);
      const raw = Object.fromEntries(fdSesi.entries());
      // v2.7.7: hanya jenis non-global yang dikirim; global selalu ikut.
      const idJenisTerpilih = fdSesi.getAll('ID_Jenis_Terpilih').map(x => String(x).trim().toUpperCase()).filter(Boolean);
      if (!idJenisTerpilih.length && !adaJenisGlobal) {
        perbaruiPeringatanJenisSesi();
        toast('Pilih minimal satu jenis soal untuk sesi ini, atau buat jenis soal Global terlebih dahulu. Sesi tanpa jenis soal akan kebagian 0 soal.', 'error');
        return;
      }
      const item = {
        ID_Sesi: raw.ID_Sesi,
        Tahun_Anggaran: raw.Tahun_Anggaran,
        Nama_Seleksi: raw.Nama_Seleksi,
        Durasi_Menit: Math.min(720, Math.max(1, Number(raw.Durasi_Menit) || 90)),
        Tambahan_Menit: Math.max(0, Math.min(300, Number(raw.Tambahan_Menit) || 0)),
        Waktu_Mulai: fromLocalDatetimeInput(raw.Waktu_Mulai_Local),
        Waktu_Selesai: fromLocalDatetimeInput(raw.Waktu_Selesai_Local),
        Passing_Grade: Number(raw.Passing_Grade) || 75,
        Status_Sesi: raw.Status_Sesi,
        Acak_Urutan_Soal: raw.Acak_Urutan_Soal,
        Acak_Opsi_PG: raw.Acak_Opsi_PG,
        Token_Ujian: raw.Token_Ujian,
        ID_Jenis_Terpilih: idJenisTerpilih
      };
      const snapshotSesi = (Store.data.sesiUjian || []).map(x => Object.assign({}, x));
      const snapshotJenis = (Store.data.masterJenis || []).map(x => Object.assign({}, x));
      const idx = Store.data.sesiUjian.findIndex(x => x.ID_Sesi === item.ID_Sesi);
      if (idx > -1) Store.data.sesiUjian[idx] = Object.assign(Store.data.sesiUjian[idx], item);
      else Store.data.sesiUjian.unshift(item);
      // Sinkronisasi lokal keterikatan jenis<->sesi (cermin logika server).
      const sesiIdBaru = String(item.ID_Sesi).trim().toUpperCase();
      (Store.data.masterJenis || []).forEach(j => {
        const daftar = parseDaftarSesiJenis(j.ID_Sesi);
        if (!daftar.length) return;
        const dipilih = idJenisTerpilih.indexOf(String(j.ID_Jenis).toUpperCase()) > -1;
        const terikat = daftar.indexOf(sesiIdBaru) > -1;
        if (dipilih && !terikat) j.ID_Sesi = daftar.concat([sesiIdBaru]).join(',');
        else if (!dipilih && terikat) j.ID_Sesi = daftar.filter(id => id !== sesiIdBaru).join(',');
      });
      Store.persistData();
      closeModal();
      renderSesiToken();
      const res = await api('simpanSesiUjian', item);
      if (res && res.success === false) {
        Store.data.sesiUjian = snapshotSesi;
        Store.data.masterJenis = snapshotJenis;
        Store.persistData();
        renderSesiToken();
        toast(res.message || 'Gagal menyimpan sesi ujian.', 'error');
        return;
      }
      toast('Konfigurasi sesi ujian disimpan!', 'success');
    });
  }

  // ==========================================================================
  // 12B. RENDER VIEW 4B: PENGATURAN WAKTU UJIAN FLEKSIBEL
  // ==========================================================================
  let waktuClockInterval = null;
  let waktuPesertaSesiFilter = '';
  let waktuPesertaSearch = '';

  function startWaktuLiveClock(clockEl, zona) {
    if (waktuClockInterval) clearInterval(waktuClockInterval);
    const tick = () => {
      if (!clockEl || !document.body.contains(clockEl)) {
        clearInterval(waktuClockInterval);
        waktuClockInterval = null;
        return;
      }
      const now = new Date();
      const tgl = now.toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
      const jam = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      clockEl.textContent = `${tgl} • ${jam} ${zona || 'WIB'}`;
    };
    tick();
    waktuClockInterval = setInterval(tick, 1000);
  }

  function renderWaktuUjian() {
    const el = document.getElementById('view-waktu-ujian');
    if (!el) return;
    renderWaktuUjianPanel(el, { embedded: false });
  }

  function renderWaktuUjianPanel(el, opts = {}) {
    if (!el) return;
    const p = (Store.data && Store.data.pengaturan) || {};
    const sesiList = (Store.data && Store.data.sesiUjian) || [];
    const pesertaAll = (Store.data && Store.data.peserta) || [];

    const durasiDef = Number(p.DURASI_DEFAULT_MENIT) || 90;
    const modeWaktu = p.MODE_WAKTU_UJIAN || 'FLEKSIBEL';
    const cekJadwal = String(p.CEK_JADWAL_LOGIN || 'FALSE').toUpperCase() === 'TRUE';
    const toleransiTelat = Math.max(0, Number(p.TOLERANSI_TELAT_MENIT) || 0);
    const peringatanMnt = Math.max(1, Number(p.PERINGATAN_WAKTU_MENIT) || 10);
    const minSubmitMnt = Math.max(0, Number(p.MIN_WAKTU_SUBMIT_MENIT) || 0);
    const autoSubmit = String(p.AUTO_SUBMIT_HABIS || 'TRUE').toUpperCase() !== 'FALSE';
    const tampilTimer = String(p.TAMPILKAN_TIMER_PESERTA || 'TRUE').toUpperCase() !== 'FALSE';
    const zonaWaktu = p.ZONA_WAKTU_UJIAN || 'WIB';

    const presets = [15, 30, 45, 60, 90, 120, 150, 180];

    const filteredPeserta = pesertaAll.filter(ps => {
      if (waktuPesertaSesiFilter && String(ps.ID_Sesi) !== waktuPesertaSesiFilter) return false;
      if (waktuPesertaSearch) {
        const hay = `${ps.Nama_Lengkap} ${ps.Kode_Login} ${ps.Asal_LPBH}`.toLowerCase();
        if (!hay.includes(waktuPesertaSearch.toLowerCase())) return false;
      }
      return true;
    }).sort((a, b) => {
      const rank = st => (st === 'Mengerjakan' ? 0 : (st === 'Belum Mulai' ? 1 : 2));
      return rank(a.Status_Ujian) - rank(b.Status_Ujian);
    });

    const activeSesiCount = sesiList.filter(s => s.Status_Sesi === 'Aktif').length;
    const totalExtraActive = sesiList.reduce((acc, s) => acc + (Number(s.Tambahan_Menit) || 0), 0);

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        ${!opts.embedded ? `
          <div class="flex items-center justify-between flex-wrap gap-3">
            <div>
              <span class="badge badge-warning mb-2">KONTROL TIMER &amp; JADWAL FLEKSIBEL</span>
              <h1 class="text-xl font-bold text-navy mt-1">Pengaturan Waktu Ujian</h1>
              <p class="text-xs text-muted mt-1">Atur durasi per sesi, jadwal buka–tutup, mode perhitungan timer, tambahan waktu darurat real-time, serta aturan hitung mundur ruang CBT.</p>
            </div>
            <div class="time-clock-pill">
              <span class="material-symbols-outlined" style="font-size:18px; color:#FDE68A;">schedule</span>
              <span id="waktu-live-clock" class="code-token">Memuat jam...</span>
            </div>
          </div>
        ` : `
          <div class="flex items-center justify-between flex-wrap gap-2">
            <span class="text-xs text-muted">Semua perubahan waktu sesi &amp; tambahan waktu darurat akan tersinkron otomatis ke layar CBT peserta.</span>
            <div class="time-clock-pill">
              <span class="material-symbols-outlined" style="font-size:18px; color:#FDE68A;">schedule</span>
              <span id="waktu-live-clock" class="code-token">Memuat jam...</span>
            </div>
          </div>
        `}

        <!-- Ringkasan Status Waktu Aktif -->
        <div class="grid-3">
          <div class="card">
            <div class="text-xs text-muted font-semibold">Mode Perhitungan Timer</div>
            <div class="text-sm font-bold text-navy mt-1">${modeWaktu === 'IKUTI_JADWAL' ? 'Batas Akhir Jadwal (Serentak)' : 'Fleksibel per Peserta'}</div>
            <div class="text-xs text-muted mt-1">Durasi default sesi baru: <b>${durasiDef} menit</b> (${formatDurationHuman(durasiDef)})</div>
          </div>
          <div class="card">
            <div class="text-xs text-muted font-semibold">Validasi Jadwal Saat Login</div>
            <div class="text-sm font-bold ${cekJadwal ? 'text-emerald' : 'text-navy'} mt-1">${cekJadwal ? 'Aktif — Ketat Sesuai Jadwal' : 'Fleksibel — Berdasarkan Status Aktif'}</div>
            <div class="text-xs text-muted mt-1">Toleransi telat: <b>${toleransiTelat > 0 ? toleransiTelat + ' menit' : 'Tanpa batas'}</b> • Zona: <b>${esc(zonaWaktu)}</b></div>
          </div>
          <div class="card">
            <div class="text-xs text-muted font-semibold">Aturan Ruang CBT &amp; Ekstensi</div>
            <div class="text-sm font-bold text-navy mt-1">${activeSesiCount} Sesi Aktif ${totalExtraActive > 0 ? `• +${totalExtraActive} mnt Ekstra` : ''}</div>
            <div class="text-xs text-muted mt-1">Peringatan: <b>${peringatanMnt} mnt</b> • Min. submit: <b>${minSubmitMnt > 0 ? minSubmitMnt + ' mnt' : 'Bebas'}</b></div>
          </div>
        </div>

        <!-- BAGIAN 1: KONTROL WAKTU FLEKSIBEL PER SESI -->
        <div class="card flex flex-col gap-4">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 class="text-sm font-bold text-navy">1. Pengaturan Durasi, Jadwal &amp; Tambahan Waktu per Sesi</h2>
              <p class="text-xs text-muted mt-1">Pilih preset cepat atau isi durasi bebas (1–720 menit), atur jendela buka–tutup, atau berikan tambahan waktu darurat secara instan.</p>
            </div>
            <button type="button" id="btn-waktu-goto-sesi" class="btn btn-sm btn-secondary">
              <span class="material-symbols-outlined" style="font-size:16px;">key</span> Kelola Daftar Sesi &amp; Token
            </button>
          </div>

          ${!sesiList.length ? `
            <div class="text-xs text-muted" style="padding:18px; border-radius:10px; background:var(--surface-low); text-align:center;">
              Belum ada sesi ujian terdaftar. Buat sesi terlebih dahulu di menu <b>Sesi &amp; Token Ujian</b>.
            </div>
          ` : `
            <div class="flex flex-col gap-4">
              ${sesiList.map(s => {
                const dur = Number(s.Durasi_Menit) || 90;
                const extra = Number(s.Tambahan_Menit) || 0;
                const totalEff = dur + extra;
                const isAct = s.Status_Sesi === 'Aktif';
                return `
                  <form class="time-session-card ${isAct ? 'active-session' : ''} flex flex-col gap-3" data-form-waktu-sesi="${esc(s.ID_Sesi)}">
                    <div class="flex items-center justify-between flex-wrap gap-2">
                      <div>
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="code-token badge badge-neutral">${esc(s.ID_Sesi)}</span>
                          <span class="badge ${isAct ? 'badge-success' : (s.Status_Sesi === 'Draft' ? 'badge-warning' : 'badge-neutral')}">${esc(s.Status_Sesi)}</span>
                          <span class="badge badge-info">Total Efektif: ${totalEff} mnt (${formatDurationHuman(totalEff)})</span>
                          ${extra > 0 ? `<span class="badge badge-warning">Ekstra +${extra} mnt</span>` : ''}
                        </div>
                        <div class="font-bold text-navy mt-1">${esc(s.Nama_Seleksi)}</div>
                      </div>
                      <button type="submit" class="btn btn-sm btn-primary">
                        <span class="material-symbols-outlined" style="font-size:16px;">save</span> Simpan Waktu Sesi
                      </button>
                    </div>

                    <!-- Preset Durasi Sekali Klik -->
                    <div class="flex flex-col gap-2">
                      <span class="text-xs font-semibold text-navy">Pilih Cepat Durasi Ujian:</span>
                      <div class="time-preset-group">
                        ${presets.map(m => `
                          <button type="button" class="time-preset-btn ${dur === m ? 'active' : ''}" data-preset-sesi="${esc(s.ID_Sesi)}" data-preset-min="${m}">${m} mnt</button>
                        `).join('')}
                      </div>
                    </div>

                    <div class="grid-3">
                      <div class="form-group">
                        <label class="form-label">Durasi Ujian Bebas (Menit)</label>
                        <input type="number" name="Durasi_Menit" min="1" max="720" class="form-control" value="${dur}" required />
                        <span class="text-xs text-muted">Setara: <b data-human-dur="${esc(s.ID_Sesi)}">${formatDurationHuman(dur)}</b></span>
                      </div>
                      <div class="form-group">
                        <label class="form-label">Jadwal Buka / Mulai (${esc(zonaWaktu)})</label>
                        <input type="datetime-local" name="Waktu_Mulai_Local" class="form-control" value="${esc(toLocalDatetimeInput(s.Waktu_Mulai))}" />
                      </div>
                      <div class="form-group">
                        <label class="form-label">Jadwal Tutup / Selesai (${esc(zonaWaktu)})</label>
                        <input type="datetime-local" name="Waktu_Selesai_Local" class="form-control" value="${esc(toLocalDatetimeInput(s.Waktu_Selesai))}" />
                      </div>
                    </div>

                    <!-- Aksi Cepat Jadwal & Tambahan Waktu Darurat -->
                    <div class="flex items-center justify-between flex-wrap gap-3" style="padding:10px 12px; border-radius:10px; background:var(--surface-low);">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-xs font-semibold text-navy">Pintasan Jadwal:</span>
                        <button type="button" class="btn btn-sm btn-soft" data-quick-schedule="now" data-sesi-id="${esc(s.ID_Sesi)}">Buka Sekarang</button>
                        <button type="button" class="btn btn-sm btn-soft" data-quick-schedule="auto-end" data-sesi-id="${esc(s.ID_Sesi)}">Tutup = Mulai + Durasi</button>
                        <button type="button" class="btn btn-sm btn-soft" data-quick-schedule="clear-end" data-sesi-id="${esc(s.ID_Sesi)}">Bebas Batas Tutup</button>
                      </div>
                      <div class="flex items-center gap-1 flex-wrap">
                        <span class="text-xs font-semibold text-navy mr-1">Ekstra Darurat:</span>
                        <button type="button" class="time-ext-chip" data-ext-sesi="${esc(s.ID_Sesi)}" data-ext-delta="5">+5m</button>
                        <button type="button" class="time-ext-chip" data-ext-sesi="${esc(s.ID_Sesi)}" data-ext-delta="10">+10m</button>
                        <button type="button" class="time-ext-chip" data-ext-sesi="${esc(s.ID_Sesi)}" data-ext-delta="15">+15m</button>
                        <button type="button" class="time-ext-chip" data-ext-sesi="${esc(s.ID_Sesi)}" data-ext-delta="30">+30m</button>
                        ${extra > 0 ? `<button type="button" class="btn btn-sm btn-soft" style="color:var(--danger-solid);" data-ext-sesi="${esc(s.ID_Sesi)}" data-ext-reset="1">Reset +0</button>` : ''}
                      </div>
                    </div>
                    <input type="hidden" name="Tambahan_Menit" value="${extra}" />
                  </form>
                `;
              }).join('')}
            </div>
          `}
        </div>

        <!-- BAGIAN 2: KEBIJAKAN TIMER & ATURAN WAKTU GLOBAL -->
        <div class="card">
          <div class="mb-3">
            <h2 class="text-sm font-bold text-navy">2. Kebijakan Timer &amp; Aturan Waktu Global (Ruang CBT)</h2>
            <p class="text-xs text-muted mt-1">Aturan global berikut berlaku pada gerbang login peserta dan perilaku timer di ruang ujian CBT.</p>
          </div>
          <form id="form-kebijakan-waktu" class="flex flex-col gap-4">
            <div class="grid-3">
              <div class="form-group">
                <label class="form-label">Durasi Default Sesi Baru (Menit)</label>
                <input type="number" name="DURASI_DEFAULT_MENIT" min="1" max="720" class="form-control" value="${durasiDef}" required />
                <span class="text-xs text-muted">Nilai awal saat membuat sesi ujian baru.</span>
              </div>
              <div class="form-group">
                <label class="form-label">Mode Perhitungan Timer Ujian</label>
                <select name="MODE_WAKTU_UJIAN" class="form-control">
                  <option value="FLEKSIBEL" ${modeWaktu !== 'IKUTI_JADWAL' ? 'selected' : ''}>Fleksibel per Peserta (Durasi penuh sejak mulai)</option>
                  <option value="IKUTI_JADWAL" ${modeWaktu === 'IKUTI_JADWAL' ? 'selected' : ''}>Batas Akhir Jadwal (Selesai serentak di Waktu Tutup)</option>
                </select>
                <span class="text-xs text-muted">Pilih apakah peserta selalu mendapat durasi penuh atau dipotong jam tutup sesi.</span>
              </div>
              <div class="form-group">
                <label class="form-label">Zona Waktu Resmi</label>
                <select name="ZONA_WAKTU_UJIAN" class="form-control">
                  ${['WIB', 'WITA', 'WIT'].map(z => `<option value="${z}" ${zonaWaktu === z ? 'selected' : ''}>${z}</option>`).join('')}
                </select>
                <span class="text-xs text-muted">Label zona waktu pada jadwal &amp; notifikasi ujian.</span>
              </div>
            </div>

            <div class="grid-3">
              <div class="form-group">
                <label class="form-label">Validasi Jadwal Saat Login Peserta</label>
                <select name="CEK_JADWAL_LOGIN" class="form-control">
                  <option value="FALSE" ${!cekJadwal ? 'selected' : ''}>Fleksibel (Cukup Status Sesi = Aktif)</option>
                  <option value="TRUE" ${cekJadwal ? 'selected' : ''}>Ketat (Wajib dalam rentang Mulai–Selesai)</option>
                </select>
                <span class="text-xs text-muted">Jika Ketat, peserta ditolak login sebelum Waktu Mulai atau sesudah Waktu Selesai.</span>
              </div>
              <div class="form-group">
                <label class="form-label">Toleransi Keterlambatan Masuk (Menit)</label>
                <input type="number" name="TOLERANSI_TELAT_MENIT" min="0" max="240" class="form-control" value="${toleransiTelat}" />
                <span class="text-xs text-muted">Isi <b>0</b> untuk tanpa batas keterlambatan (berlaku saat Validasi Jadwal Ketat).</span>
              </div>
              <div class="form-group">
                <label class="form-label">Peringatan Sisa Waktu Kritis (Menit)</label>
                <input type="number" name="PERINGATAN_WAKTU_MENIT" min="1" max="120" class="form-control" value="${peringatanMnt}" required />
                <span class="text-xs text-muted">Timer berubah merah &amp; memunculkan peringatan saat sisa waktu menyentuh angka ini.</span>
              </div>
            </div>

            <div class="grid-3">
              <div class="form-group">
                <label class="form-label">Minimal Waktu Sebelum Kumpulkan (Menit)</label>
                <input type="number" name="MIN_WAKTU_SUBMIT_MENIT" min="0" max="240" class="form-control" value="${minSubmitMnt}" />
                <span class="text-xs text-muted">Isi <b>0</b> agar peserta boleh kumpulkan kapan saja.</span>
              </div>
              <div class="form-group">
                <label class="form-label">Tindakan Saat Waktu Habis (00:00:00)</label>
                <select name="AUTO_SUBMIT_HABIS" class="form-control">
                  <option value="TRUE" ${autoSubmit ? 'selected' : ''}>Auto-Submit Otomatis (Direkomendasikan)</option>
                  <option value="FALSE" ${!autoSubmit ? 'selected' : ''}>Kunci Jawaban &amp; Tunggu Peserta Klik Kumpulkan</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Tampilan Timer di Layar Peserta</label>
                <select name="TAMPILKAN_TIMER_PESERTA" class="form-control">
                  <option value="TRUE" ${tampilTimer ? 'selected' : ''}>Tampilkan Hitung Mundur Timer</option>
                  <option value="FALSE" ${!tampilTimer ? 'selected' : ''}>Sembunyikan Angka Timer (Tetap Berjalan)</option>
                </select>
              </div>
            </div>

            <div class="flex justify-end gap-2 mt-1">
              <button type="submit" class="btn btn-primary">
                <span class="material-symbols-outlined" style="font-size:18px;">save</span> Simpan Kebijakan Waktu Global
              </button>
            </div>
          </form>
        </div>

        <!-- BAGIAN 3: KOMPENSASI TAMBAHAN WAKTU PER-PESERTA -->
        <div class="card flex flex-col gap-3">
          <div class="flex items-center justify-between flex-wrap gap-3">
            <div>
              <h2 class="text-sm font-bold text-navy">3. Tambahan Waktu Khusus Per-Peserta (Kompensasi Kendala Teknis)</h2>
              <p class="text-xs text-muted mt-1">Berikan ekstra waktu individual kepada peserta yang mengalami kendala perangkat/jaringan tanpa mengubah waktu peserta lain.</p>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <select id="waktu-filter-sesi" class="form-control" style="width:auto; min-width:170px;">
                <option value="">Semua Sesi</option>
                ${sesiList.map(s => `<option value="${esc(s.ID_Sesi)}" ${waktuPesertaSesiFilter === s.ID_Sesi ? 'selected' : ''}>${esc(s.ID_Sesi)} — ${esc(s.Nama_Seleksi)}</option>`).join('')}
              </select>
              <input type="text" id="waktu-search-peserta" class="form-control" style="width:210px;" placeholder="Cari nama / kode peserta..." value="${esc(waktuPesertaSearch)}" />
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Peserta &amp; LPBH</th>
                  <th>Sesi</th>
                  <th>Status Ujian</th>
                  <th>Ekstra Waktu</th>
                  <th class="text-right">Tambahan Cepat</th>
                </tr>
              </thead>
              <tbody>
                ${!filteredPeserta.length ? `
                  <tr><td colspan="5" class="text-center text-xs text-muted" style="padding:18px;">Tidak ada peserta yang sesuai filter.</td></tr>
                ` : filteredPeserta.slice(0, 40).map(ps => {
                  const extP = Number(ps.Tambahan_Menit) || 0;
                  const stCls = ps.Status_Ujian === 'Mengerjakan' ? 'badge-warning' : (ps.Status_Ujian === 'Selesai' ? 'badge-success' : 'badge-neutral');
                  return `
                    <tr>
                      <td>
                        <div class="font-bold">${esc(ps.Nama_Lengkap)}</div>
                        <div class="text-xs text-muted"><span class="code-token">${esc(ps.Kode_Login)}</span> • ${esc(ps.Asal_LPBH)}</div>
                      </td>
                      <td class="code-token text-xs">${esc(ps.ID_Sesi)}</td>
                      <td><span class="badge ${stCls}">${esc(ps.Status_Ujian)}</span></td>
                      <td>${extP > 0 ? `<span class="badge badge-warning">+${extP} Menit</span>` : `<span class="text-xs text-muted">Normal (+0)</span>`}</td>
                      <td class="text-right">
                        <div class="flex justify-end gap-1 flex-wrap">
                          <button type="button" class="time-ext-chip" data-ext-pst="${esc(ps.ID_Peserta)}" data-ext-delta="5">+5m</button>
                          <button type="button" class="time-ext-chip" data-ext-pst="${esc(ps.ID_Peserta)}" data-ext-delta="10">+10m</button>
                          <button type="button" class="time-ext-chip" data-ext-pst="${esc(ps.ID_Peserta)}" data-ext-delta="15">+15m</button>
                          <button type="button" class="time-ext-chip" data-ext-pst="${esc(ps.ID_Peserta)}" data-ext-delta="30">+30m</button>
                          ${extP > 0 ? `<button type="button" class="btn btn-sm btn-soft" style="color:var(--danger-solid);" data-ext-pst="${esc(ps.ID_Peserta)}" data-ext-reset="1">Reset</button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    startWaktuLiveClock(el.querySelector('#waktu-live-clock'), zonaWaktu);

    const rerenderSelf = () => renderWaktuUjianPanel(el, opts);

    const btnGotoSesi = el.querySelector('#btn-waktu-goto-sesi');
    if (btnGotoSesi) btnGotoSesi.addEventListener('click', () => navigate('sesi-token'));

    // Preset durasi per sesi
    el.querySelectorAll('[data-preset-sesi]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sid = btn.getAttribute('data-preset-sesi');
        const mins = Number(btn.getAttribute('data-preset-min')) || 90;
        const form = el.querySelector(`[data-form-waktu-sesi="${sid}"]`);
        if (!form) return;
        const inp = form.querySelector('input[name="Durasi_Menit"]');
        if (inp) inp.value = mins;
        const hum = form.querySelector(`[data-human-dur="${sid}"]`);
        if (hum) hum.textContent = formatDurationHuman(mins);
        form.querySelectorAll('[data-preset-sesi]').forEach(b => {
          b.classList.toggle('active', Number(b.getAttribute('data-preset-min')) === mins);
        });
      });
    });

    // Update label konversi jam/menit saat input durasi diketik manual
    el.querySelectorAll('[data-form-waktu-sesi]').forEach(form => {
      const sid = form.getAttribute('data-form-waktu-sesi');
      const durInp = form.querySelector('input[name="Durasi_Menit"]');
      if (durInp) {
        durInp.addEventListener('input', () => {
          const val = Number(durInp.value) || 0;
          const hum = form.querySelector(`[data-human-dur="${sid}"]`);
          if (hum) hum.textContent = formatDurationHuman(val);
          form.querySelectorAll('[data-preset-sesi]').forEach(b => {
            b.classList.toggle('active', Number(b.getAttribute('data-preset-min')) === val);
          });
        });
      }

      form.addEventListener('submit', async e => {
        e.preventDefault();
        const fd = new FormData(form);
        const durasi = Math.min(720, Math.max(1, Number(fd.get('Durasi_Menit')) || 90));
        const waktuMulai = fromLocalDatetimeInput(fd.get('Waktu_Mulai_Local'));
        const waktuSelesai = fromLocalDatetimeInput(fd.get('Waktu_Selesai_Local'));
        const tambahan = Math.max(0, Math.min(300, Number(fd.get('Tambahan_Menit')) || 0));

        if (waktuMulai && waktuSelesai && new Date(waktuSelesai).getTime() <= new Date(waktuMulai).getTime()) {
          toast('Jadwal Tutup/Selesai harus lebih besar dari Jadwal Mulai.', 'error');
          return;
        }

        const target = (Store.data.sesiUjian || []).find(s => String(s.ID_Sesi) === String(sid));
        if (target) {
          target.Durasi_Menit = durasi;
          target.Waktu_Mulai = waktuMulai;
          target.Waktu_Selesai = waktuSelesai;
          target.Tambahan_Menit = tambahan;
          Store.persistData();
        }
        rerenderSelf();
        toast(`Waktu sesi ${sid} diperbarui (${durasi} menit${tambahan > 0 ? ' +' + tambahan + ' mnt ekstra' : ''}).`, 'success');
        const res = await api('aturWaktuSesi', {
          ID_Sesi: sid,
          Durasi_Menit: durasi,
          Waktu_Mulai: waktuMulai,
          Waktu_Selesai: waktuSelesai,
          Tambahan_Menit: tambahan
        });
        if (res && !res.success) toast(res.message || 'Gagal menyimpan waktu sesi ke server.', 'error');
      });
    });

    // Pintasan jadwal per sesi (Buka Sekarang / Auto Tutup / Bebas Batas)
    el.querySelectorAll('[data-quick-schedule]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-quick-schedule');
        const sid = btn.getAttribute('data-sesi-id');
        const form = el.querySelector(`[data-form-waktu-sesi="${sid}"]`);
        if (!form) return;
        const inpMulai = form.querySelector('input[name="Waktu_Mulai_Local"]');
        const inpSelesai = form.querySelector('input[name="Waktu_Selesai_Local"]');
        const dur = Math.max(1, Number(form.querySelector('input[name="Durasi_Menit"]').value) || 90);

        if (mode === 'now') {
          inpMulai.value = toLocalDatetimeInput(new Date().toISOString());
          toast('Jadwal Buka diisi waktu sekarang. Klik "Simpan Waktu Sesi" untuk menerapkan.', 'info');
        } else if (mode === 'auto-end') {
          const baseMs = inpMulai.value ? new Date(inpMulai.value).getTime() : Date.now();
          if (!inpMulai.value) inpMulai.value = toLocalDatetimeInput(new Date(baseMs).toISOString());
          inpSelesai.value = toLocalDatetimeInput(new Date(baseMs + dur * 60000).toISOString());
          toast(`Jadwal Tutup otomatis dihitung (+${dur} menit dari Jadwal Mulai). Klik "Simpan Waktu Sesi".`, 'info');
        } else if (mode === 'clear-end') {
          inpSelesai.value = '';
          toast('Batas Waktu Tutup dikosongkan (bebas). Klik "Simpan Waktu Sesi" untuk menerapkan.', 'info');
        }
      });
    });

    // Tambahan waktu darurat sesi (+5 / +10 / +15 / +30 / Reset)
    el.querySelectorAll('[data-ext-sesi]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-ext-sesi');
        const isReset = btn.getAttribute('data-ext-reset') === '1';
        const delta = Number(btn.getAttribute('data-ext-delta')) || 0;
        const target = (Store.data.sesiUjian || []).find(s => String(s.ID_Sesi) === String(sid));
        if (!target) return;
        const nextExtra = isReset ? 0 : Math.min(300, (Number(target.Tambahan_Menit) || 0) + delta);
        target.Tambahan_Menit = nextExtra;
        Store.persistData();
        rerenderSelf();
        toast(isReset ? `Tambahan waktu sesi ${sid} direset ke +0 menit.` : `Berhasil menambah +${delta} menit untuk sesi ${sid} (Total ekstra: +${nextExtra} mnt).`, 'success');
        const payload = isReset ? { ID_Sesi: sid, Tambahan_Menit: 0 } : { ID_Sesi: sid, deltaMenit: delta };
        const res = await api('aturWaktuSesi', payload);
        if (res && !res.success) toast(res.message || 'Gagal sinkron tambahan waktu sesi.', 'error');
      });
    });

    // Simpan kebijakan waktu global
    const formGlobal = el.querySelector('#form-kebijakan-waktu');
    if (formGlobal) {
      formGlobal.addEventListener('submit', async e => {
        e.preventDefault();
        const fd = new FormData(formGlobal);
        const patch = {
          DURASI_DEFAULT_MENIT: String(Math.min(720, Math.max(1, Number(fd.get('DURASI_DEFAULT_MENIT')) || 90))),
          MODE_WAKTU_UJIAN: String(fd.get('MODE_WAKTU_UJIAN') || 'FLEKSIBEL'),
          ZONA_WAKTU_UJIAN: String(fd.get('ZONA_WAKTU_UJIAN') || 'WIB'),
          CEK_JADWAL_LOGIN: String(fd.get('CEK_JADWAL_LOGIN') || 'FALSE'),
          TOLERANSI_TELAT_MENIT: String(Math.max(0, Math.min(240, Number(fd.get('TOLERANSI_TELAT_MENIT')) || 0))),
          PERINGATAN_WAKTU_MENIT: String(Math.max(1, Math.min(120, Number(fd.get('PERINGATAN_WAKTU_MENIT')) || 10))),
          MIN_WAKTU_SUBMIT_MENIT: String(Math.max(0, Math.min(240, Number(fd.get('MIN_WAKTU_SUBMIT_MENIT')) || 0))),
          AUTO_SUBMIT_HABIS: String(fd.get('AUTO_SUBMIT_HABIS') || 'TRUE'),
          TAMPILKAN_TIMER_PESERTA: String(fd.get('TAMPILKAN_TIMER_PESERTA') || 'TRUE')
        };
        Store.data.pengaturan = Object.assign(Store.data.pengaturan || {}, patch);
        Store.persistData();
        rerenderSelf();
        toast('Kebijakan waktu ujian global berhasil disimpan!', 'success');
        const res = await api('simpanPengaturan', { pengaturan: patch });
        if (res && !res.success) toast(res.message || 'Gagal menyinkronkan kebijakan waktu ke server.', 'error');
      });
    }

    // Filter & search peserta
    const fSesi = el.querySelector('#waktu-filter-sesi');
    if (fSesi) fSesi.addEventListener('change', e => { waktuPesertaSesiFilter = e.target.value; rerenderSelf(); });
    const fSearch = el.querySelector('#waktu-search-peserta');
    if (fSearch) {
      fSearch.addEventListener('input', e => {
        waktuPesertaSearch = e.target.value;
        const pos = e.target.selectionStart;
        rerenderSelf();
        const nextInp = el.querySelector('#waktu-search-peserta');
        if (nextInp) { nextInp.focus(); try { nextInp.setSelectionRange(pos, pos); } catch (_) {} }
      });
    }

    // Tambahan waktu per peserta
    el.querySelectorAll('[data-ext-pst]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const pid = btn.getAttribute('data-ext-pst');
        const isReset = btn.getAttribute('data-ext-reset') === '1';
        const delta = Number(btn.getAttribute('data-ext-delta')) || 0;
        const target = (Store.data.peserta || []).find(ps => String(ps.ID_Peserta) === String(pid));
        if (!target) return;
        const nextExtra = isReset ? 0 : Math.min(240, (Number(target.Tambahan_Menit) || 0) + delta);
        target.Tambahan_Menit = nextExtra;
        Store.persistData();
        rerenderSelf();
        toast(isReset ? `Tambahan waktu ${target.Nama_Lengkap} direset ke +0 menit.` : `+${delta} menit diberikan kepada ${target.Nama_Lengkap} (Total ekstra: +${nextExtra} mnt).`, 'success');
        const payload = isReset ? { ID_Peserta: pid, Tambahan_Menit: 0 } : { ID_Peserta: pid, deltaMenit: delta };
        const res = await api('tambahWaktuPeserta', payload);
        if (res && !res.success) toast(res.message || 'Gagal menyinkronkan tambahan waktu peserta.', 'error');
      });
    });
  }

  // ==========================================================================
  // 13. RENDER VIEW 5: DATA PESERTA & LPBH
  // ==========================================================================
  let pstSearch = '';

  function renderPesertaLpbh() {
    const el = document.getElementById('view-peserta-lpbh');
    const list = (Store.data.peserta || []).filter(p => {
      if (!pstSearch) return true;
      return `${p.Nama_Lengkap} ${p.Asal_LPBH} ${p.Kode_Login}`.toLowerCase().includes(pstSearch.toLowerCase());
    });

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div>
            <span class="badge badge-info mb-2">DIREKTORI KANDIDAT &amp; AFILIASI LPBH</span>
            <h1 class="text-xl font-bold text-navy mt-1">Data Peserta Seleksi &amp; Kredensial PIN</h1>
            <p class="text-xs text-muted mt-1">PIN Akses disimpan dalam bentuk salted hash kriptografis dan hanya ditampilkan sekali saat peserta dibuat atau direset.</p>
          </div>
          <div class="flex gap-2">
            <input type="text" id="pst-search-inp" class="form-control" style="width:220px;" placeholder="Cari peserta / LPBH..." value="${esc(pstSearch)}" />
            <button type="button" id="btn-add-peserta" class="btn btn-primary">+ Daftarkan Peserta</button>
          </div>
        </div>

        <div class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Kode Login</th>
                  <th>Nama Lengkap</th>
                  <th>Asal LPBH</th>
                  <th>Peran</th>
                  <th>Sesi Ujian</th>
                  <th>Status Ujian</th>
                  <th class="text-right">Aksi Kredensial</th>
                </tr>
              </thead>
              <tbody>
                ${list.map(p => `
                  <tr>
                    <td class="code-token text-xs text-navy">${esc(p.Kode_Login)}</td>
                    <td class="font-bold">${esc(p.Nama_Lengkap)}</td>
                    <td>${esc(p.Asal_LPBH)}</td>
                    <td><span class="badge badge-neutral">${esc(p.Jabatan_Peran)}</span></td>
                    <td class="text-xs">${esc(p.ID_Sesi)}</td>
                    <td>
                      <span class="badge ${p.Status_Ujian === 'Selesai' ? 'badge-success' : (p.Status_Ujian === 'Mengerjakan' ? 'badge-info' : (p.Status_Ujian === 'Dibekukan' ? 'badge-danger' : 'badge-neutral'))}">
                        ${esc(p.Status_Ujian)}
                      </span>
                    </td>
                    <td class="text-right">
                      <div class="flex justify-end gap-1">
                        ${p.Status_Ujian === 'Dibekukan' ? `<button type="button" class="btn btn-sm btn-success" data-unfreeze-pst="${esc(p.ID_Peserta)}" title="Buka bekukan peserta — jawaban tersimpan tidak dihapus">Buka Beku</button>` : ''}
                        <button type="button" class="btn btn-sm btn-gold" data-reset-pin="${esc(p.ID_Peserta)}">Reset PIN</button>
                        <button type="button" class="btn btn-sm btn-secondary" data-reset-st="${esc(p.ID_Peserta)}" title="Reset status ujian">Reset Ujian</button>
                        <button type="button" class="btn btn-sm btn-soft" style="color:var(--danger-solid);" data-del-pst="${esc(p.ID_Peserta)}">✕</button>
                      </div>
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="7" class="text-center text-muted">Belum ada data peserta.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('pst-search-inp').addEventListener('input', e => {
      pstSearch = e.target.value;
      renderPesertaLpbh();
      const inp = document.getElementById('pst-search-inp');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });

    document.getElementById('btn-add-peserta').addEventListener('click', openPesertaModal);

    el.querySelectorAll('[data-reset-pin]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-reset-pin');
        const p = Store.data.peserta.find(x => x.ID_Peserta === id);
        if (!p) return;
        // PATCH v2.7.2 (2026-12-08): jangan pernah menampilkan PIN lokal.
        // PIN reset yang asli dibuat server (8 karakter) dan hanya ada di
        // res.pinSekaliTampil. Bila server gagal (success:false) atau
        // balasannya replay idempoten tanpa PIN (credentialRedacted — terjadi
        // bila percobaan pertama timeout lalu retry), menampilkan PIN lokal
        // 6 digit SAMA DENGAN menampilkan PIN palsu yang tidak tersimpan:
        // peserta pasti gagal login "Kode Peserta atau PIN Akses tidak valid."
        btn.disabled = true;
        const labelAsliBtn = btn.innerHTML;
        btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px;">hourglass_top</span><span>Mereset…</span>';
        const res = await api('resetPinPesertaApi', { ID_Peserta: id });
        btn.disabled = false;
        btn.innerHTML = labelAsliBtn;
        if (!res || !res.success) {
          toast(res && res.message ? res.message : 'Gagal mereset PIN di server. PIN lama masih berlaku — coba lagi.', 'error');
          return;
        }
        if (!res.pinSekaliTampil) {
          toast('Reset berhasil di server, tapi PIN barunya tidak bisa ditampilkan karena pengiriman terputus. Klik Reset PIN sekali lagi untuk mendapatkan PIN baru.', 'warning');
          return;
        }
        Store.persistData();
        showCredentialModal(p, res.pinSekaliTampil);
      });
    });

    // v2.7.8: Buka Beku dari Data Peserta (peserta beku). Pola konfirmasi
    // sama seperti Bekukan/Reset Ujian (v2.7.9: modal konfirmasi aplikasi).
    el.querySelectorAll('[data-unfreeze-pst]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-unfreeze-pst');
        const p = Store.data.peserta.find(x => x.ID_Peserta === id);
        if (!p || !(await konfirmasiModal('Buka Beku', `Buka bekukan sesi ujian ${p.Nama_Lengkap}? Peserta bisa login lagi dengan PIN/token yang sama; jawaban yang sudah tersimpan tidak dihapus, waktu pengerjaan dimulai lagi dari awal.`, 'Ya, Buka Beku'))) return;
        p.Status_Ujian = 'Belum Mulai';
        p.Waktu_Mulai = '';
        p.Waktu_Selesai = '';
        p.Jumlah_Pindah_Tab = 0;
        Store.persistData();
        renderPesertaLpbh();
        const res = await api('bukaBekuPesertaUjian', { ID_Peserta: id });
        if (res && res.success) {
          toast(`Beku sesi ujian ${p.Nama_Lengkap} telah dibuka. Peserta bisa login lagi.`, 'success');
        } else {
          toast(res && res.message ? res.message : 'Gagal membuka beku di server. Status peserta belum berubah.', 'error');
          await pollMonitorData(); // sinkronkan ulang status peserta dari server
          renderPesertaLpbh();
        }
      });
    });

    el.querySelectorAll('[data-reset-st]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-reset-st');
        const p = Store.data.peserta.find(x => x.ID_Peserta === id);
        if (!p || !(await konfirmasiModal('Reset Ujian', `Reset status pengerjaan ${p.Nama_Lengkap} menjadi Belum Mulai?`, 'Ya, Reset'))) return;
        p.Status_Ujian = 'Belum Mulai';
        p.Waktu_Mulai = '';
        p.Waktu_Selesai = '';
        p.Jumlah_Pindah_Tab = 0;
        Store.persistData();
        renderPesertaLpbh();
        toast('Status pengerjaan peserta berhasil direset.', 'info');
        await api('resetStatusPesertaApi', { ID_Peserta: id });
      });
    });

    el.querySelectorAll('[data-del-pst]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-pst');
        if (!(await konfirmasiModal('Hapus Peserta', 'Hapus peserta ini?', 'Ya, Hapus'))) return;
        Store.data.peserta = Store.data.peserta.filter(x => x.ID_Peserta !== id);
        Store.persistData();
        renderPesertaLpbh();
        await api('hapusPeserta', { ID_Peserta: id });
      });
    });
  }

  function openPesertaModal() {
    const sesiList = Store.data.sesiUjian || [];
    const nextCode = 'PSBK-2026-' + String((Store.data.peserta.length + 1)).padStart(3, '0');
    showModal(`
      <div class="modal-box">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-lg font-bold text-navy">Daftarkan Peserta Seleksi LPBH</h2>
          <button type="button" data-close-modal class="btn btn-sm btn-soft">✕</button>
        </div>
        <form id="form-modal-pst" class="flex flex-col gap-3">
          <div class="grid-2">
            <div class="form-group"><label class="form-label">Kode Login Peserta</label><input name="Kode_Login" class="form-control code-token" value="${esc(nextCode)}" required /></div>
            <div class="form-group">
              <label class="form-label">Jabatan / Peran</label>
              <select name="Jabatan_Peran" class="form-control">
                <option value="Advokat">Advokat</option>
                <option value="Paralegal">Paralegal</option>
                <option value="Delegasi LPBH">Delegasi LPBH</option>
              </select>
            </div>
          </div>
          <div class="form-group"><label class="form-label">Nama Lengkap &amp; Gelar</label><input name="Nama_Lengkap" class="form-control" placeholder="Contoh: Rina Maharani, S.H." required /></div>
          <div class="form-group"><label class="form-label">Asal Lembaga Pemberi Bantuan Hukum (LPBH)</label><input name="Asal_LPBH" class="form-control" placeholder="Contoh: PBH PERADI / LBH Keadilan" required /></div>
          <div class="form-group">
            <label class="form-label">Sesi Ujian</label>
            <select name="ID_Sesi" class="form-control">
              ${sesiList.map(s => `<option value="${esc(s.ID_Sesi)}">${esc(s.Nama_Seleksi)} (${esc(s.ID_Sesi)})</option>`).join('')}
            </select>
          </div>
          <div class="flex justify-end gap-2 mt-2">
            <button type="button" data-close-modal class="btn btn-secondary">Batal</button>
            <button type="submit" class="btn btn-primary">Simpan &amp; Bangkitkan PIN</button>
          </div>
        </form>
      </div>
    `);
    document.getElementById('form-modal-pst').addEventListener('submit', async e => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target).entries());
      let pinGenerated = String(Math.floor(100000 + Math.random() * 900000));
      const newPst = {
        ID_Peserta: 'PST-' + Date.now().toString().slice(-5),
        Nama_Lengkap: fd.Nama_Lengkap,
        Asal_LPBH: fd.Asal_LPBH,
        Jabatan_Peran: fd.Jabatan_Peran,
        Kode_Login: fd.Kode_Login.toUpperCase(),
        ID_Sesi: fd.ID_Sesi,
        Status_Ujian: 'Belum Mulai',
        Waktu_Mulai: '',
        Waktu_Selesai: '',
        Jumlah_Pindah_Tab: 0
      };
      const res = await api('simpanPeserta', Object.assign({ pinBaru: pinGenerated }, newPst));
      // PATCH v2.7.2 (2026-12-08): jangan tampilkan kartu kredensial bila
      // server gagal menyimpan (mis. SERVER_BUSY, Kode Login ganda, flush
      // gagal). Sebelumnya kartu tetap tampil sehingga admin mengira peserta
      // sudah terdaftar padahal sheet Peserta kosong — login peserta lalu
      // gagal "Kode Peserta atau PIN Akses tidak valid." Form dibiarkan
      // terbuka agar admin bisa memperbaiki dan menyimpan ulang.
      if (!res || !res.success) {
        toast(res && res.message ? res.message : 'Gagal menyimpan peserta di server. Peserta belum terdaftar — coba lagi.', 'error');
        return;
      }
      // Bila balasannya replay idempoten tanpa PIN (credentialRedacted),
      // PIN lokal tetap benar karena PIN pendaftaran dibuat frontend dan
      // dikirim sebagai pinBaru — jadi pinGenerated dipertahankan.
      if (res.pinSekaliTampil) pinGenerated = res.pinSekaliTampil;
      if (res.item) Object.assign(newPst, res.item);
      Store.data.peserta.unshift(newPst);
      Store.persistData();
      closeModal();
      renderPesertaLpbh();
      showCredentialModal(newPst, pinGenerated);
    });
  }

  function showCredentialModal(peserta, pinPlain) {
    const sesi = (Store.data.sesiUjian || []).find(s => s.ID_Sesi === peserta.ID_Sesi) || {};
    showModal(`
      <div class="modal-box">
        <div class="text-center mb-3">
          <span class="badge badge-warning mb-2">PENTING: HANYA TAMPIL SATU KALI</span>
          <h2 class="text-lg font-bold text-navy">Kartu Kredensial Peserta CBT</h2>
          <p class="text-xs text-muted">Salin atau cetak kartu ini untuk diberikan kepada peserta sebelum masuk ruang ujian.</p>
        </div>
        <div class="token-highlight-card flex flex-col gap-2">
          <div class="flex justify-between text-xs"><span class="text-muted">Nama Peserta:</span><b>${esc(peserta.Nama_Lengkap)}</b></div>
          <div class="flex justify-between text-xs"><span class="text-muted">Afiliasi LPBH:</span><b>${esc(peserta.Asal_LPBH)}</b></div>
          <div class="flex justify-between text-xs"><span class="text-muted">Kode Peserta:</span><span class="code-token text-navy">${esc(peserta.Kode_Login)}</span></div>
          <div class="flex justify-between text-xs"><span class="text-muted">PIN Akses (6 Digit):</span><span class="code-token text-emerald" style="font-size:18px;">${esc(pinPlain)}</span></div>
          <div class="flex justify-between text-xs"><span class="text-muted">Token Sesi (${esc(peserta.ID_Sesi)}):</span><span class="code-token">${esc(sesi.Token_Ujian || '-')}</span></div>
        </div>
        <div class="flex justify-end gap-2 mt-4">
          <button type="button" id="btn-copy-cred" class="btn btn-secondary">Salin Teks Kredensial</button>
          <button type="button" data-close-modal class="btn btn-primary">Selesai</button>
        </div>
      </div>
    `);
    document.getElementById('btn-copy-cred').addEventListener('click', () => {
      const txt = `CAT-Posbakum PTUN\nNama: ${peserta.Nama_Lengkap}\nKode Peserta: ${peserta.Kode_Login}\nPIN Akses: ${pinPlain}\nToken Sesi: ${sesi.Token_Ujian || '-'}`;
      navigator.clipboard.writeText(txt);
      toast('Kredensial peserta disalin!', 'success');
    });
  }

  // ==========================================================================
  // 14. RENDER VIEW 6: LIVE PROCTORING & REAL-TIME MONITORING
  // ==========================================================================
  let monFilterStatus = 'all';

  function renderMonitorLive() {
    const el = document.getElementById('view-monitor-live');
    const db = Store.data;
    const peserta = db.peserta || [];
    const totalSoal = Math.max(1, db.bankSoal.filter(q => String(q.Status_Aktif) !== 'FALSE').length);
    const activeSesi = db.sesiUjian.find(s => s.Status_Sesi === 'Aktif') || db.sesiUjian[0] || {};

    const sedang = peserta.filter(p => p.Status_Ujian === 'Mengerjakan').length;
    const selesai = peserta.filter(p => p.Status_Ujian === 'Selesai').length;
    const belum = peserta.filter(p => p.Status_Ujian === 'Belum Mulai').length;
    const pelanggar = peserta.filter(p => (Number(p.Jumlah_Pindah_Tab) || 0) > 0);
    const kritis = peserta.find(p => (Number(p.Jumlah_Pindah_Tab) || 0) >= 3 && p.Status_Ujian !== 'Dibekukan');

    const rows = peserta.filter(p => monFilterStatus === 'all' || p.Status_Ujian === monFilterStatus);

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        <div class="card flex items-center justify-between flex-wrap gap-3">
          <div>
            <div class="flex items-center gap-2 mb-1">
              <span class="badge badge-success"><span class="pulse-dot" style="width:6px;height:6px;"></span> LIVE PROCTORING AKTIF</span>
              <span class="badge badge-warning code-token">TOKEN: ${esc(activeSesi.Token_Ujian || '-')}</span>
            </div>
            <h1 class="text-xl font-bold text-navy">Live Proctoring &amp; Real-Time Monitoring</h1>
            <p class="text-xs text-muted">Polling adaptif hemat kuota: aktif setiap 15 detik saat tab terlihat, berhenti otomatis saat tab latar belakang.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btn-mon-refresh" class="btn btn-secondary">
              <span class="material-symbols-outlined" style="font-size:17px;">refresh</span> Refresh Sekarang
            </button>
            <button type="button" id="btn-mon-broadcast" class="btn btn-gold">
              <span class="material-symbols-outlined" style="font-size:17px;">campaign</span> Siarkan Pesan Layar
            </button>
          </div>
        </div>

        <div class="grid-4">
          <div class="card"><div class="text-xs text-muted font-semibold">Sedang Mengerjakan</div><div class="text-2xl font-bold text-emerald mt-1">${sedang} <span class="text-xs text-muted">/ ${peserta.length}</span></div></div>
          <div class="card"><div class="text-xs text-muted font-semibold">Sudah Mengumpulkan</div><div class="text-2xl font-bold text-navy mt-1">${selesai}</div></div>
          <div class="card"><div class="text-xs text-muted font-semibold">Belum Login</div><div class="text-2xl font-bold text-muted mt-1">${belum}</div></div>
          <div class="card" style="${pelanggar.length ? 'border-color:#FCA5A5; background:#FEF2F2;' : ''}">
            <div class="text-xs font-semibold" style="color:var(--danger-text);">Peringatan Pindah Tab</div>
            <div class="text-2xl font-bold text-danger mt-1">${pelanggar.length} <span class="text-xs">Peserta</span></div>
          </div>
        </div>

        ${kritis ? `
          <div style="padding:14px 18px; border-radius:12px; background:var(--danger-bg); border:1px solid #FCA5A5;" class="flex items-center justify-between flex-wrap gap-3">
            <div class="flex items-center gap-3">
              <span class="material-symbols-outlined text-danger" style="font-size:26px;">notification_important</span>
              <div>
                <div class="font-heading font-bold text-sm" style="color:var(--danger-text);">PELANGGARAN FOKUS KRITIS (&ge;3x Pindah Tab): ${esc(kritis.Nama_Lengkap)} (${esc(kritis.Asal_LPBH)})</div>
                <div class="text-xs" style="color:var(--danger-text);">Terdeteksi ${kritis.Jumlah_Pindah_Tab}x meninggalkan jendela ruang ujian CBT.</div>
              </div>
            </div>
            <button type="button" class="btn btn-sm btn-danger" data-freeze-pst="${esc(kritis.ID_Peserta)}">Bekukan Sesi Peserta</button>
          </div>
        ` : ''}

        <div class="card flex flex-col gap-3">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <h2 class="text-sm font-bold text-navy">Tabel Pemantauan Peserta (${rows.length})</h2>
            <select id="mon-status-sel" class="form-control" style="width:210px;">
              <option value="all" ${monFilterStatus === 'all' ? 'selected' : ''}>Semua Status Pengerjaan</option>
              <option value="Mengerjakan" ${monFilterStatus === 'Mengerjakan' ? 'selected' : ''}>Sedang Mengerjakan</option>
              <option value="Selesai" ${monFilterStatus === 'Selesai' ? 'selected' : ''}>Sudah Selesai</option>
              <option value="Belum Mulai" ${monFilterStatus === 'Belum Mulai' ? 'selected' : ''}>Belum Mulai</option>
              <option value="Dibekukan" ${monFilterStatus === 'Dibekukan' ? 'selected' : ''}>Dibekukan</option>
            </select>
          </div>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Peserta &amp; LPBH</th>
                  <th>Progres Soal</th>
                  <th>Waktu Mulai</th>
                  <th>Integritas Layar</th>
                  <th>Status</th>
                  <th class="text-right">Tindakan Pengawas</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map(p => {
                  const prog = p.Status_Ujian === 'Selesai' ? totalSoal : (Number(p.Progres_Live) || 0);
                  const pct = Math.min(100, Math.round((prog / totalSoal) * 100));
                  const sw = Number(p.Jumlah_Pindah_Tab) || 0;
                  return `
                    <tr>
                      <td>
                        <div class="font-bold text-navy">${esc(p.Nama_Lengkap)}</div>
                        <div class="text-xs text-muted">${esc(p.Kode_Login)} • ${esc(p.Asal_LPBH)}</div>
                      </td>
                      <td style="min-width:150px;">
                        <div class="flex justify-between text-xs mb-1"><span><b>${prog}/${totalSoal}</b> Soal</span><span>${pct}%</span></div>
                        <div style="height:6px; border-radius:99px; background:var(--surface-container); overflow:hidden;">
                          <div style="height:100%; width:${pct}%; background:var(--primary-container);"></div>
                        </div>
                      </td>
                      <td class="text-xs">${formatDateTime(p.Waktu_Mulai)}</td>
                      <td>
                        ${sw === 0
                          ? '<span class="badge badge-success">0x Aman ✓</span>'
                          : (sw >= 3
                            ? `<span class="badge badge-danger">${sw}x Kritis ⚠</span>`
                            : `<span class="badge badge-warning">${sw}x Pindah Tab</span>`)}
                      </td>
                      <td>
                        <span class="badge ${p.Status_Ujian === 'Selesai' ? 'badge-success' : (p.Status_Ujian === 'Mengerjakan' ? 'badge-info' : (p.Status_Ujian === 'Dibekukan' ? 'badge-danger' : 'badge-neutral'))}">
                          ${esc(p.Status_Ujian)}
                        </span>
                      </td>
                      <td class="text-right">
                        ${p.Status_Ujian === 'Dibekukan' ? `
                          <button type="button" class="btn btn-sm btn-success" data-unfreeze-pst="${esc(p.ID_Peserta)}">Buka Beku</button>
                        ` : (p.Status_Ujian !== 'Selesai' ? `
                          <button type="button" class="btn btn-sm btn-soft" style="color:var(--danger-solid);" data-freeze-pst="${esc(p.ID_Peserta)}">Bekukan</button>
                        ` : '<span class="text-xs text-muted">Terkunci</span>')}
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('mon-status-sel').addEventListener('change', e => { monFilterStatus = e.target.value; renderMonitorLive(); });
    document.getElementById('btn-mon-refresh').addEventListener('click', pollMonitorData);
    document.getElementById('btn-mon-broadcast').addEventListener('click', () => {
      const msg = prompt('Ketik pengumuman/peringatan pengawas untuk ditampilkan di layar seluruh peserta aktif:', Store.cbtState.broadcast || 'Perhatian: Waktu ujian tersisa 15 menit, periksa kembali kelengkapan draf gugatan Anda.');
      if (msg === null) return;
      Store.cbtState.broadcast = msg.trim();
      toast(msg ? 'Pengumuman berhasil disiarkan ke ruang CBT!' : 'Siaran pengumuman dihapus.', 'success');
      api('siarkanPengumuman', { pesan: msg.trim() });
    });

    el.querySelectorAll('[data-freeze-pst]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-freeze-pst');
        const p = Store.data.peserta.find(x => x.ID_Peserta === id);
        if (!p || !(await konfirmasiModal('Bekukan Peserta', `Bekukan sesi ujian ${p.Nama_Lengkap} karena pelanggaran integritas?`, 'Ya, Bekukan'))) return;
        p.Status_Ujian = 'Dibekukan';
        Store.persistData();
        renderMonitorLive();
        toast(`Sesi ujian ${p.Nama_Lengkap} telah dibekukan.`, 'warning');
        await api('bekukanPesertaUjian', { ID_Peserta: id, alasan: 'Pelanggaran batas pindah tab layar' });
      });
    });

    // v2.7.8: Buka Beku — kebalikan Bekukan. Konfirmasi memakai pola yang
    // sama (v2.7.9: modal konfirmasi aplikasi, seperti Bekukan/Reset Ujian): klik OK
    // tombol DOM sungguhan, bukan dialog bawaan yang ter-suppress otomasi.
    // Buka beku TIDAK menghapus jawaban/draf: peserta login lagi dengan
    // PIN/token yang sama, jawaban tersimpan dipulihkan, jam dimulai lagi
    // dari awal. Bila server menolak, tampilkan galat dan sinkronkan ulang
    // dari server agar status di layar tidak bohong.
    el.querySelectorAll('[data-unfreeze-pst]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-unfreeze-pst');
        const p = Store.data.peserta.find(x => x.ID_Peserta === id);
        if (!p || !(await konfirmasiModal('Buka Beku', `Buka bekukan sesi ujian ${p.Nama_Lengkap}? Peserta bisa login lagi dengan PIN/token yang sama; jawaban yang sudah tersimpan tidak dihapus, waktu pengerjaan dimulai lagi dari awal.`, 'Ya, Buka Beku'))) return;
        p.Status_Ujian = 'Belum Mulai';
        p.Waktu_Mulai = '';
        p.Waktu_Selesai = '';
        p.Jumlah_Pindah_Tab = 0;
        Store.persistData();
        renderMonitorLive();
        const res = await api('bukaBekuPesertaUjian', { ID_Peserta: id });
        if (res && res.success) {
          toast(`Beku sesi ujian ${p.Nama_Lengkap} telah dibuka. Peserta bisa login lagi.`, 'success');
        } else {
          toast(res && res.message ? res.message : 'Gagal membuka beku di server. Status peserta belum berubah.', 'error');
          pollMonitorData();
        }
      });
    });
  }

  async function pollMonitorData() {
    if (!Store.session || Store.session.role === 'PESERTA') return;
    const res = await api('monitorPoll', {});
    if (res && res.success && res.data) {
      Store.data.peserta = res.data.peserta;
      Store.data.jawabanHasil = res.data.jawabanHasil;
      Store.persistData();
      updateNavBadges();
      if (Store.currentRoute === 'monitor-live') renderMonitorLive();
    }
  }

  // ==========================================================================
  // 15. RENDER VIEW 7: KOREKSI STUDI KASUS & DRAF GUGATAN (Split-Screen Rubrik)
  // ==========================================================================
  function renderKoreksiKasus() {
    const el = document.getElementById('view-koreksi-kasus');
    const db = Store.data;
    const hasilList = db.jawabanHasil || [];

    if (!hasilList.length) {
      el.innerHTML = `<div class="card text-center" style="padding:48px;"><span class="material-symbols-outlined" style="font-size:44px;color:var(--text-muted);">fact_check</span><h2 class="text-lg font-bold text-navy mt-2">Belum Ada Jawaban Masuk</h2><p class="text-xs text-muted mt-1">Jawaban studi kasus peserta akan muncul di sini segera setelah peserta menekan tombol Kumpulkan Ujian.</p></div>`;
      return;
    }

    if (Store.koreksiIdx >= hasilList.length) Store.koreksiIdx = 0;
    if (Store.koreksiIdx < 0) Store.koreksiIdx = hasilList.length - 1;

    const cur = hasilList[Store.koreksiIdx];
    const pst = db.peserta.find(p => p.ID_Peserta === cur.ID_Peserta) || {};
    const soalKasusList = db.bankSoal.filter(q => {
      const j = db.masterJenis.find(m => m.ID_Jenis === q.ID_Jenis_Soal);
      return j && j.Tipe_Penilaian === 'RUBRIK_MANUAL';
    });
    let jawabanMap = {};
    try { jawabanMap = JSON.parse(cur.Jawaban_Kasus_JSON || '{}'); } catch (_) {}
    let rubrikMap = { kriteria1: 25, kriteria2: 25, kriteria3: 32 };
    try {
      const parsed = JSON.parse(cur.Detail_Rubrik_JSON || '{}');
      if (parsed.kriteria1 !== undefined) rubrikMap = parsed;
    } catch (_) {}

    const firstKasus = soalKasusList[0] || { ID_Soal: 'SL-KASUS-005', Pertanyaan: 'Studi Kasus Hukum Acara PTUN', Panduan_Rubrik: '' };
    const teksJawaban = jawabanMap[firstKasus.ID_Soal] || Object.values(jawabanMap)[0] || '(Peserta tidak menuliskan jawaban studi kasus)';
    const wordCount = teksJawaban.trim().split(/\s+/).filter(Boolean).length;

    const pPg = (Number(db.pengaturan.BOBOT_PG_PERSEN) || 60) / 100;
    const pKasus = (Number(db.pengaturan.BOBOT_KASUS_PERSEN) || 40) / 100;
    const skorPg = Number(cur.Skor_PG_Otomatis) || 0;

    el.innerHTML = `
      <div class="flex flex-col gap-4">
        <!-- Header Navigator Antrean Peserta -->
        <div class="card flex items-center justify-between flex-wrap gap-3">
          <div>
            <span class="badge badge-warning mb-1">EVALUASI MAJELIS PENGUJI • RUBRIK TERSTANDAR</span>
            <h1 class="text-xl font-bold text-navy">Koreksi Studi Kasus &amp; Draf Gugatan</h1>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" id="btn-kor-prev" class="btn btn-sm btn-secondary">&larr; Sebelumnya</button>
            <select id="kor-queue-sel" class="form-control" style="width:280px;">
              ${hasilList.map((h, idx) => {
                const p = db.peserta.find(x => x.ID_Peserta === h.ID_Peserta) || {};
                const done = h.Skor_Kasus_Manual !== '' && h.Status_Kelulusan !== 'MENUNGGU_KOREKSI';
                return `<option value="${idx}" ${idx === Store.koreksiIdx ? 'selected' : ''}>#${idx + 1} ${esc(p.Nama_Lengkap || h.ID_Peserta)} — ${done ? 'Selesai (' + h.Nilai_Akhir + ')' : 'Menunggu Koreksi'}</option>`;
              }).join('')}
            </select>
            <button type="button" id="btn-kor-next" class="btn btn-sm btn-secondary">Berikutnya &rarr;</button>
          </div>
        </div>

        <!-- Strip Metadata Peserta -->
        <div class="card" style="padding:14px 18px; background:var(--surface-low);">
          <div class="flex items-center justify-between flex-wrap gap-3">
            <div class="flex items-center gap-3">
              <div class="avatar-circle">${initials(pst.Nama_Lengkap)}</div>
              <div>
                <div class="font-heading font-bold text-sm text-navy">${esc(pst.Nama_Lengkap || cur.ID_Peserta)} <span class="badge badge-info">${esc(pst.Kode_Login || '')}</span></div>
                <div class="text-xs text-muted">Afiliasi: <b>${esc(pst.Asal_LPBH || '-')}</b> • Peran: ${esc(pst.Jabatan_Peran || '-')}</div>
              </div>
            </div>
            <div class="flex items-center gap-3">
              <div class="card" style="padding:8px 14px;">
                <div class="text-xs text-muted">Skor PG (Otomatis)</div>
                <div class="font-heading font-bold text-navy">${skorPg} / 100</div>
              </div>
              <div class="card" style="padding:8px 14px;">
                <div class="text-xs text-muted">Integritas Layar</div>
                <div class="font-heading font-bold ${(Number(pst.Jumlah_Pindah_Tab) || 0) > 0 ? 'text-danger' : 'text-emerald'}">${Number(pst.Jumlah_Pindah_Tab) || 0}x Pindah Tab</div>
              </div>
            </div>
          </div>
        </div>

        <!-- Split Screen Workspace -->
        <div class="grid-split-55-45">
          <!-- KIRI: Kasus Posisi & Naskah Jawaban Peserta -->
          <div class="flex flex-col gap-4">
            <div class="card">
              <div class="text-xs font-bold text-emerald mb-1">SOAL STUDI KASUS (${esc(firstKasus.ID_Soal)})</div>
              <p class="text-xs text-muted" style="line-height:1.6;">${esc(firstKasus.Pertanyaan)}</p>
            </div>

            <div class="card">
              <div class="flex items-center justify-between pb-3 mb-3" style="border-bottom:1px solid var(--border-subtle);">
                <div class="font-heading font-bold text-sm text-navy">Naskah Draf Gugatan / Analisis Peserta (${wordCount} Kata)</div>
                <button type="button" id="btn-copy-essay" class="btn btn-sm btn-secondary">Salin Naskah</button>
              </div>
              <div style="white-space:pre-wrap; font-size:13.5px; line-height:1.75; color:var(--text-primary); max-height:540px; overflow-y:auto; padding-right:4px;">${esc(teksJawaban)}</div>
            </div>
          </div>

          <!-- KANAN: Instrumen Rubrik Terukur -->
          <div class="flex flex-col gap-3">
            <div class="card flex flex-col gap-3">
              <h3 class="text-sm font-bold text-navy">Instrumen Rubrik Penilaian Hukum Acara PTUN</h3>

              <!-- Kriteria 1 -->
              <div style="padding:12px; border-radius:10px; background:var(--surface-low);">
                <div class="flex items-center justify-between">
                  <span class="font-heading font-bold text-xs text-navy">1. Identifikasi Objek KTUN &amp; Legal Standing (Maks 30)</span>
                  <input type="number" id="rub-c1" min="0" max="30" class="form-control text-center font-bold" style="width:68px; background:#fff;" value="${esc(rubrikMap.kriteria1)}" />
                </div>
                <p class="text-xs text-muted mt-1">Unsur konkret, individual, final Pasal 1 angka 9 UU 51/2009 &amp; kepentingan menggugat.</p>
                <input type="range" id="sld-c1" min="0" max="30" value="${esc(rubrikMap.kriteria1)}" class="judicial-slider mt-2" />
              </div>

              <!-- Kriteria 2 -->
              <div style="padding:12px; border-radius:10px; background:var(--surface-low);">
                <div class="flex items-center justify-between">
                  <span class="font-heading font-bold text-xs text-navy">2. Tenggang Waktu 90 Hari &amp; Upaya Adm (Maks 30)</span>
                  <input type="number" id="rub-c2" min="0" max="30" class="form-control text-center font-bold" style="width:68px; background:#fff;" value="${esc(rubrikMap.kriteria2)}" />
                </div>
                <p class="text-xs text-muted mt-1">Ketepatan alur keberatan/banding PERMA 6/2018 &amp; batas waktu Pasal 55 UU PTUN.</p>
                <input type="range" id="sld-c2" min="0" max="30" value="${esc(rubrikMap.kriteria2)}" class="judicial-slider mt-2" />
              </div>

              <!-- Kriteria 3 -->
              <div style="padding:12px; border-radius:10px; background:var(--surface-low);">
                <div class="flex items-center justify-between">
                  <span class="font-heading font-bold text-xs text-navy">3. Anatomi Posita AUPB &amp; Petitum (Maks 40)</span>
                  <input type="number" id="rub-c3" min="0" max="40" class="form-control text-center font-bold" style="width:68px; background:#fff;" value="${esc(rubrikMap.kriteria3)}" />
                </div>
                <p class="text-xs text-muted mt-1">Koherensi alasan gugatan dengan tuntutan batal/tidak sah serta kewajiban pencabutan KTUN.</p>
                <input type="range" id="sld-c3" min="0" max="40" value="${esc(rubrikMap.kriteria3)}" class="judicial-slider mt-2" />
              </div>

              <!-- Kalkulasi Nilai Akhir Real-Time -->
              <div style="padding:14px; border-radius:12px; background:var(--primary-container); color:#FFFFFF;" class="flex items-center justify-between">
                <div>
                  <div class="text-xs" style="opacity:0.85;">Skor Kumulatif (${Math.round(pPg * 100)}% PG + ${Math.round(pKasus * 100)}% Kasus)</div>
                  <div class="text-xs mt-1" id="rub-breakdown-label">Kasus: 0 / 100</div>
                </div>
                <div class="text-right">
                  <div id="rub-grand-total" class="font-heading font-bold" style="font-size:28px; color:var(--gold-bright);">0.0</div>
                  <span id="rub-pass-pill" class="badge badge-success">LULUS</span>
                </div>
              </div>

              <div class="form-group">
                <label class="form-label">Catatan &amp; Pertimbangan Yuridis Penguji</label>
                <textarea id="rub-catatan" rows="3" class="form-control" placeholder="Tuliskan evaluasi atas draf gugatan peserta...">${esc(cur.Catatan_Penguji || '')}</textarea>
              </div>

              <div class="flex justify-between gap-2 pt-2">
                <button type="button" id="btn-rub-draft" class="btn btn-secondary">Simpan Draf</button>
                <button type="button" id="btn-rub-final" class="btn btn-primary">Finalisasi &amp; Lanjut Peserta Berikutnya &rarr;</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const c1Inp = document.getElementById('rub-c1');
    const c2Inp = document.getElementById('rub-c2');
    const c3Inp = document.getElementById('rub-c3');
    const s1 = document.getElementById('sld-c1');
    const s2 = document.getElementById('sld-c2');
    const s3 = document.getElementById('sld-c3');

    const recalc = () => {
      const v1 = Math.min(30, Math.max(0, Number(c1Inp.value) || 0));
      const v2 = Math.min(30, Math.max(0, Number(c2Inp.value) || 0));
      const v3 = Math.min(40, Math.max(0, Number(c3Inp.value) || 0));
      const sub = v1 + v2 + v3;
      const grand = Math.round(((skorPg * pPg) + (sub * pKasus)) * 10) / 10;
      document.getElementById('rub-breakdown-label').textContent = `Subtotal Studi Kasus: ${sub} / 100`;
      document.getElementById('rub-grand-total').textContent = grand.toFixed(1);
      const pill = document.getElementById('rub-pass-pill');
      const pg = Number((db.sesiUjian.find(s => s.ID_Sesi === cur.ID_Sesi) || {}).Passing_Grade) || 75;
      if (grand >= pg) {
        pill.className = 'badge badge-success';
        pill.textContent = `MEMENUHI PG (≥${pg})`;
      } else {
        pill.className = 'badge badge-danger';
        pill.textContent = `DI BAWAH PG (<${pg})`;
      }
      return { v1, v2, v3, sub, grand, pg };
    };

    [[c1Inp, s1], [c2Inp, s2], [c3Inp, s3]].forEach(([num, sld]) => {
      num.addEventListener('input', () => { sld.value = num.value; recalc(); });
      sld.addEventListener('input', () => { num.value = sld.value; recalc(); });
    });
    recalc();

    document.getElementById('btn-kor-prev').addEventListener('click', () => { Store.koreksiIdx--; renderKoreksiKasus(); });
    document.getElementById('btn-kor-next').addEventListener('click', () => { Store.koreksiIdx++; renderKoreksiKasus(); });
    document.getElementById('kor-queue-sel').addEventListener('change', e => { Store.koreksiIdx = Number(e.target.value) || 0; renderKoreksiKasus(); });
    document.getElementById('btn-copy-essay').addEventListener('click', () => {
      navigator.clipboard.writeText(teksJawaban);
      toast('Naskah draf gugatan peserta disalin.', 'info');
    });

    const saveGrading = async (isDraft) => {
      const { v1, v2, v3, sub, grand, pg } = recalc();
      const catatan = document.getElementById('rub-catatan').value.trim();
      cur.Skor_Kasus_Manual = sub;
      cur.Detail_Rubrik_JSON = JSON.stringify({ kriteria1: v1, kriteria2: v2, kriteria3: v3 });
      cur.Nilai_Akhir = grand;
      cur.Status_Kelulusan = isDraft ? 'DRAF_KOREKSI' : (grand >= pg ? 'LULUS' : 'TIDAK_LULUS');
      cur.Catatan_Penguji = catatan;
      cur.Korektor_ID = Store.session.nama;

      Store.persistData();
      updateNavBadges();
      toast(isDraft ? 'Draf nilai rubrik disimpan!' : `Nilai akhir ${grand} difinalisasi!`, 'success');
      if (!isDraft && Store.koreksiIdx < hasilList.length - 1) {
        Store.koreksiIdx++;
      }
      renderKoreksiKasus();

      await api('simpanKoreksiKasus', {
        ID_Hasil: cur.ID_Hasil,
        kriteria1: v1,
        kriteria2: v2,
        kriteria3: v3,
        Catatan_Penguji: catatan,
        sebagaiDraf: isDraft
      });
    };

    document.getElementById('btn-rub-draft').addEventListener('click', () => saveGrading(true));
    document.getElementById('btn-rub-final').addEventListener('click', () => saveGrading(false));
  }

  // ==========================================================================
  // 16. RENDER VIEW 8: LAPORAN PERINGKAT & BERITA ACARA RESMI (PDF + QR)
  // ==========================================================================
  let lapSesiId = '';
  let lapLpbh = '';
  let lapSearch = '';

  function renderLaporanBa() {
    const el = document.getElementById('view-laporan-ba');
    const db = Store.data;
    if (!lapSesiId && db.sesiUjian[0]) lapSesiId = db.sesiUjian[0].ID_Sesi;

    const sesi = db.sesiUjian.find(s => s.ID_Sesi === lapSesiId) || db.sesiUjian[0] || {};
    const lpbhList = Array.from(new Set(db.peserta.map(p => p.Asal_LPBH).filter(Boolean)));

    const ranked = (db.jawabanHasil || [])
      .filter(h => !lapSesiId || h.ID_Sesi === lapSesiId)
      .map(h => {
        const p = db.peserta.find(x => x.ID_Peserta === h.ID_Peserta) || {};
        return Object.assign({}, h, {
          Nama_Lengkap: p.Nama_Lengkap || h.ID_Peserta,
          Kode_Login: p.Kode_Login || h.ID_Peserta,
          Asal_LPBH: p.Asal_LPBH || '-',
          Jabatan_Peran: p.Jabatan_Peran || '-',
          Jumlah_Pindah_Tab: Number(p.Jumlah_Pindah_Tab) || 0
        });
      })
      .filter(r => (!lapLpbh || r.Asal_LPBH === lapLpbh) && (!lapSearch || `${r.Nama_Lengkap} ${r.Asal_LPBH} ${r.Kode_Login}`.toLowerCase().includes(lapSearch.toLowerCase())))
      .sort((a, b) => (Number(b.Nilai_Akhir) || 0) - (Number(a.Nilai_Akhir) || 0));

    const baSig = (db.baSignatures && db.baSignatures[sesi.ID_Sesi]) || {
      kode: `BA-${sesi.ID_Sesi || 'PTUN'}-2026`,
      sig: 'PTUNVERIFIED2026'
    };

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div>
            <span class="badge badge-success mb-2">DOKUMEN PENETAPAN PPK &amp; PIMPINAN • PERMA NO. 1 TAHUN 2014</span>
            <h1 class="text-xl font-bold text-navy mt-1">Laporan Peringkat &amp; Berita Acara Hasil Seleksi</h1>
            <p class="text-xs text-muted mt-1">Dilengkapi ekspor Excel (.CSV) dan pencetakan Berita Acara resmi A4 ber-QR Code HMAC.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btn-export-excel" class="btn btn-secondary">
              <span class="material-symbols-outlined" style="font-size:18px;">table_view</span> Unduh Excel (.CSV)
            </button>
            <button type="button" id="btn-print-ba" class="btn btn-primary">
              <span class="material-symbols-outlined" style="font-size:18px;">print</span> Cetak / PDF Berita Acara Resmi (+QR)
            </button>
          </div>
        </div>

        <!-- Filter Bar -->
        <div class="card flex flex-wrap items-center gap-3" style="padding:14px 18px;">
          <select id="lap-sesi-sel" class="form-control" style="width:280px;">
            ${db.sesiUjian.map(s => `<option value="${esc(s.ID_Sesi)}" ${s.ID_Sesi === lapSesiId ? 'selected' : ''}>${esc(s.Nama_Seleksi)}</option>`).join('')}
          </select>
          <select id="lap-lpbh-sel" class="form-control" style="width:220px;">
            <option value="">Semua Lembaga LPBH</option>
            ${lpbhList.map(l => `<option value="${esc(l)}" ${l === lapLpbh ? 'selected' : ''}>${esc(l)}</option>`).join('')}
          </select>
          <input type="text" id="lap-search-inp" class="form-control" style="flex:1; min-width:200px;" placeholder="Cari kandidat atau nomor registrasi..." value="${esc(lapSearch)}" />
        </div>

        <!-- Tabel Peringkat Resmi -->
        <div class="card flex flex-col gap-3">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <h2 class="text-sm font-bold text-navy">Peringkat Nilai Akhir Kandidat Posbakum (${ranked.length} Peserta)</h2>
            <span class="badge badge-warning code-token">KODE BA: ${esc(baSig.kode)} • SIG: ${esc(baSig.sig)}</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Peringkat</th>
                  <th>Kode</th>
                  <th>Nama Kandidat</th>
                  <th>Asal LPBH &amp; Peran</th>
                  <th class="text-center">Skor PG</th>
                  <th class="text-center">Studi Kasus</th>
                  <th class="text-center">Nilai Akhir</th>
                  <th class="text-center">Pindah Tab</th>
                  <th class="text-right">Status Kelulusan</th>
                </tr>
              </thead>
              <tbody>
                ${ranked.map((r, idx) => `
                  <tr>
                    <td>
                      <span class="badge ${idx < 3 ? 'badge-warning' : 'badge-neutral'}" style="font-size:12px;">
                        ${idx < 3 ? '★ ' : ''}#${idx + 1}
                      </span>
                    </td>
                    <td class="code-token text-xs text-navy">${esc(r.Kode_Login)}</td>
                    <td class="font-bold">${esc(r.Nama_Lengkap)}</td>
                    <td>
                      <div>${esc(r.Asal_LPBH)}</div>
                      <div class="text-xs text-muted">${esc(r.Jabatan_Peran)}</div>
                    </td>
                    <td class="text-center">${esc(r.Skor_PG_Otomatis)}</td>
                    <td class="text-center">${r.Skor_Kasus_Manual !== '' ? esc(r.Skor_Kasus_Manual) : '-'}</td>
                    <td class="text-center font-bold text-navy" style="font-size:15px;">${esc(r.Nilai_Akhir)}</td>
                    <td class="text-center">${r.Jumlah_Pindah_Tab}x</td>
                    <td class="text-right">${renderKelulusanBadge(r.Status_Kelulusan)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="9" class="text-center text-muted">Belum ada data hasil seleksi pada filter ini.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('lap-sesi-sel').addEventListener('change', e => { lapSesiId = e.target.value; renderLaporanBa(); });
    document.getElementById('lap-lpbh-sel').addEventListener('change', e => { lapLpbh = e.target.value; renderLaporanBa(); });
    document.getElementById('lap-search-inp').addEventListener('input', e => {
      lapSearch = e.target.value;
      renderLaporanBa();
      const inp = document.getElementById('lap-search-inp');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });

    document.getElementById('btn-export-excel').addEventListener('click', () => exportRankingCsv(ranked, sesi));
    document.getElementById('btn-print-ba').addEventListener('click', () => generateAndPrintBeritaAcara(ranked, sesi, baSig));
  }

  function exportRankingCsv(ranked, sesi) {
    const lines = [
      ['Peringkat', 'Kode_Peserta', 'Nama_Lengkap', 'Asal_LPBH', 'Peran', 'Skor_PG', 'Skor_Studi_Kasus', 'Nilai_Akhir', 'Pindah_Tab', 'Status_Kelulusan', 'Catatan_Penguji'].join(',')
    ];
    ranked.forEach((r, idx) => {
      const cells = [
        idx + 1, r.Kode_Login, r.Nama_Lengkap, r.Asal_LPBH, r.Jabatan_Peran,
        r.Skor_PG_Otomatis, r.Skor_Kasus_Manual, r.Nilai_Akhir, r.Jumlah_Pindah_Tab,
        r.Status_Kelulusan, r.Catatan_Penguji || ''
      ].map(v => `"${String(v === undefined ? '' : v).replace(/"/g, '""')}"`);
      lines.push(cells.join(','));
    });
    triggerDownload('\uFEFF' + lines.join('\r\n'), `Rekap_Peringkat_CAT_Posbakum_${sesi.ID_Sesi || 'PTUN'}.csv`, 'text/csv;charset=utf-8;');
    toast('File CSV (kompatibel Microsoft Excel) berhasil diunduh.', 'success');
  }

  // Generator Matriks SVG QR Deterministik Mandiri (Bebas ketergantungan API gambar eksternal)
  function renderDeterministicQrSvg(payloadStr, size = 96) {
    const N = 21;
    const matrix = Array.from({ length: N }, () => Array(N).fill(0));
    const drawFinder = (ox, oy) => {
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const border = x === 0 || x === 6 || y === 0 || y === 6;
          const inner = x >= 2 && x <= 4 && y >= 2 && y <= 4;
          matrix[oy + y][ox + x] = (border || inner) ? 1 : 0;
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(N - 7, 0);
    drawFinder(0, N - 7);

    let seed = 2166136261;
    for (let i = 0; i < payloadStr.length; i++) {
      seed ^= payloadStr.charCodeAt(i);
      seed = Math.imul(seed, 16777619) >>> 0;
    }
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const inF1 = x < 8 && y < 8;
        const inF2 = x >= N - 8 && y < 8;
        const inF3 = x < 8 && y >= N - 8;
        if (inF1 || inF2 || inF3) continue;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        matrix[y][x] = (seed >>> 24) & 1;
      }
    }
    let rects = '';
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        if (matrix[y][x]) rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="#000"/>`;
      }
    }
    return `<svg viewBox="0 0 ${N} ${N}" width="${size}" height="${size}" shape-rendering="crispEdges" style="border:4px solid #fff; box-shadow:0 0 0 1px #000;">${rects}</svg>`;
  }

  async function generateAndPrintBeritaAcara(ranked, sesi, baSig) {
    const p = Store.data.pengaturan || {};
    const tglCetak = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const qrSvg = renderDeterministicQrSvg(`${baSig.kode}|${baSig.sig}`, 92);

    const htmlDoc = `
      <div class="ba-kop">
        <div style="font-size:13pt; font-weight:bold; text-transform:uppercase;">MAHKAMAH AGUNG REPUBLIK INDONESIA</div>
        <div style="font-size:11pt; font-weight:bold; text-transform:uppercase;">DIREKTORAT JENDERAL BADAN PERADILAN MILITER DAN PERADILAN TATA USAHA NEGARA</div>
        <div style="font-size:15pt; font-weight:bold; text-transform:uppercase; margin-top:2px;">${esc(p.NAMA_INSTANSI || 'PENGADILAN TATA USAHA NEGARA')}</div>
        <div style="font-size:9.5pt; margin-top:3px;">${esc(p.ALAMAT_INSTANSI || '')} • ${esc(p.KONTAK_PANITIA || '')}</div>
      </div>

      <div style="text-align:center; margin-bottom:14px;">
        <div style="font-size:12.5pt; font-weight:bold; text-decoration:underline;">BERITA ACARA HASIL SELEKSI KOMPETENSI POS BANTUAN HUKUM (POSBAKUM)</div>
        <div style="font-size:10.5pt; margin-top:2px;">Nomor: ${esc(p.NOMOR_BA_PREFIX || 'BA-POSBAKUM/PTUN/2026')} • Kode Dokumen: <b>${esc(baSig.kode)}</b></div>
      </div>

      <p style="text-align:justify; font-size:10.5pt; margin-bottom:10px;">
        Pada hari ini, <b>${esc(tglCetak)}</b>, bertempat di ${esc(p.NAMA_INSTANSI)}, Tim Panitia Seleksi bersama Pejabat Pembuat Komitmen (PPK) telah melaksanakan evaluasi hasil ujian tertulis berbasis komputer (<i>Computer Assisted Test</i> / CAT) dan penilaian rubrik penyusunan dokumen hukum bagi calon penyedia layanan Pos Bantuan Hukum mengacu pada <b>Peraturan Mahkamah Agung RI Nomor 1 Tahun 2014</b> pada sesi <b>${esc(sesi.Nama_Seleksi || '-')}</b> (Ambang Batas Kelulusan: ${esc(sesi.Passing_Grade || 75)}), dengan peringkat hasil sebagai berikut:
      </p>

      <table class="ba-table">
        <thead>
          <tr>
            <th>No</th>
            <th>Kode Peserta</th>
            <th>Nama Kandidat</th>
            <th>Afiliasi Lembaga (LPBH)</th>
            <th>Skor PG</th>
            <th>Skor Kasus</th>
            <th>Nilai Akhir</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${ranked.map((r, i) => `
            <tr>
              <td style="text-align:center;">${i + 1}</td>
              <td>${esc(r.Kode_Login)}</td>
              <td><b>${esc(r.Nama_Lengkap)}</b> (${esc(r.Jabatan_Peran)})</td>
              <td>${esc(r.Asal_LPBH)}</td>
              <td style="text-align:center;">${esc(r.Skor_PG_Otomatis)}</td>
              <td style="text-align:center;">${r.Skor_Kasus_Manual !== '' ? esc(r.Skor_Kasus_Manual) : '-'}</td>
              <td style="text-align:center; font-weight:bold;">${esc(r.Nilai_Akhir)}</td>
              <td style="text-align:center;">${esc(r.Status_Kelulusan)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>

      <p style="text-align:justify; font-size:10.5pt; margin-top:10px;">
        Demikian Berita Acara Hasil Seleksi ini dibuat secara objektif, transparan, dan akuntabel untuk dipergunakan sebagai dasar pertimbangan penetapan mitra penyedia layanan Posbakum sesuai ketentuan perundang-undangan yang berlaku.
      </p>

      <div style="display:flex; justify-content:space-between; align-items:flex-end; margin-top:26px; font-size:10.5pt;">
        <div style="text-align:center; width:36%;">
          <div>Mengetahui / Menetapkan,</div>
          <div><b>Pejabat Pembuat Komitmen (PPK)</b></div>
          <div style="height:64px;"></div>
          <div style="font-weight:bold; text-decoration:underline;">${esc(p.NAMA_PPK || '-')}</div>
          <div>NIP. ${esc(p.NIP_PPK || '-')}</div>
        </div>

        <div style="text-align:center;">
          ${qrSvg}
          <div style="font-family:monospace; font-size:8pt; margin-top:4px;">HMAC: ${esc(baSig.sig)}</div>
        </div>

        <div style="text-align:center; width:36%;">
          <div>Ketua Panitia Seleksi Posbakum,</div>
          <div><b>${esc(p.NAMA_INSTANSI || 'PTUN')}</b></div>
          <div style="height:64px;"></div>
          <div style="font-weight:bold; text-decoration:underline;">${esc(p.KETUA_PANITIA || '-')}</div>
          <div>NIP. ${esc(p.NIP_KETUA_PANITIA || '-')}</div>
        </div>
      </div>
    `;

    const printEl = document.getElementById('print-berita-acara');
    printEl.innerHTML = htmlDoc;

    // Arsipkan asinkron ke Google Drive jika Live Mode
    api('arsipkanBeritaAcara', { ID_Sesi: sesi.ID_Sesi, htmlSnapshot: `<html><body>${htmlDoc}</body></html>` });
    setTimeout(() => window.print(), 120);
  }

  // ==========================================================================
  // 17. RENDER VIEW 9: LOG AUDIT, RAHASIA SCRIPT PROPERTIES & MIGRASI DB
  // ==========================================================================
  function renderLogAuditAndSystem() {
    const el = document.getElementById('view-log-audit');
    const isAdmin = Store.session.role === 'ADMIN_PANITIA';
    if (!isAdmin) Store.auditSubTab = 'audit';
    const tab = Store.auditSubTab;
    const db = Store.data;

    el.innerHTML = `
      <div class="flex flex-col gap-5">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div>
            <span class="badge badge-info mb-2">TATA KELOLA KEAMANAN, LOG INTEGRITAS &amp; PEMELIHARAAN</span>
            <h1 class="text-xl font-bold text-navy mt-1">Audit, Keamanan Script Properties &amp; Migrasi Database</h1>
          </div>
          ${isAdmin ? `
            <div class="flex gap-2 flex-wrap">
              <button type="button" class="btn btn-sm ${tab === 'audit' ? 'btn-primary' : 'btn-secondary'}" data-subtab="audit">Log Audit Integritas</button>
              <button type="button" class="btn btn-sm ${tab === 'rahasia' ? 'btn-primary' : 'btn-secondary'}" data-subtab="rahasia">Pengaturan &amp; Rahasia (Script Properties)</button>
              <button type="button" class="btn btn-sm ${tab === 'migrasi' ? 'btn-primary' : 'btn-secondary'}" data-subtab="migrasi">Migrasi &amp; Sinkronisasi Database</button>
            </div>
          ` : ''}
        </div>

        ${tab === 'audit' ? renderSubTabAudit(db) : ''}
        ${tab === 'rahasia' && isAdmin ? renderSubTabRahasia(db) : ''}
        ${tab === 'migrasi' && isAdmin ? renderSubTabMigrasi() : ''}
      </div>
    `;

    el.querySelectorAll('[data-subtab]').forEach(btn => {
      btn.addEventListener('click', () => {
        Store.auditSubTab = btn.getAttribute('data-subtab');
        renderLogAuditAndSystem();
      });
    });

    bindSubTabEvents(tab);
  }

  function renderSubTabAudit(db) {
    const logs = db.logAudit || [];
    return `
      <div class="card flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-bold text-navy">Rekam Jejak Audit Otomatis (Teredaksi Aman R6)</h2>
          <span class="badge badge-success">${logs.length} Entri Terbaru</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Waktu (WIB)</th>
                <th>ID Pengguna</th>
                <th>Peran</th>
                <th>Aksi</th>
                <th>Rincian Perubahan</th>
              </tr>
            </thead>
            <tbody>
              ${logs.map(l => `
                <tr>
                  <td class="text-xs text-muted">${formatDateTime(l.Timestamp)}</td>
                  <td class="code-token text-xs text-navy">${esc(l.ID_User)}</td>
                  <td><span class="badge badge-neutral">${esc(l.Role)}</span></td>
                  <td class="font-bold">${esc(l.Aksi)}</td>
                  <td class="text-xs" style="font-family:monospace;">${esc(l.Detail_Perubahan)}</td>
                </tr>
              `).join('') || '<tr><td colspan="5" class="text-center text-muted">Belum ada catatan log audit.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderSubTabRahasia(db) {
    const p = db.pengaturan || {};
    const m = db.rahasiaMask || {};
    const keys = [
      { key: 'FONNTE_TOKEN', label: 'FONNTE_TOKEN (Token API WhatsApp Notifikasi)' },
      { key: 'EMAIL_NOTIF_TUJUAN', label: 'EMAIL_NOTIF_TUJUAN (Email Penerima Salinan Berita Acara)' },
      { key: 'WEBHOOK_SECRET', label: 'WEBHOOK_SECRET (Kunci Integrasi Eksternal)' },
      { key: 'GOOGLE_CLIENT_ID', label: 'GOOGLE_CLIENT_ID (OAuth Client ID Opsional)' }
    ];

    return `
      <div class="grid-2">
        <!-- Kelas C: Pengaturan Publik Instansi -->
        <div class="card">
          <h2 class="text-sm font-bold text-navy mb-3">Pengaturan Identitas Satuan Kerja PTUN (Kelas C)</h2>
          <form id="form-pengaturan-instansi" class="flex flex-col gap-3">
            <div class="form-group"><label class="form-label">Nama Instansi Pengadilan</label><input name="NAMA_INSTANSI" class="form-control" value="${esc(p.NAMA_INSTANSI || '')}" required /></div>
            <div class="form-group"><label class="form-label">Alamat Lengkap Pengadilan</label><input name="ALAMAT_INSTANSI" class="form-control" value="${esc(p.ALAMAT_INSTANSI || '')}" /></div>
            <div class="grid-2">
              <div class="form-group"><label class="form-label">Ketua Panitia Seleksi</label><input name="KETUA_PANITIA" class="form-control" value="${esc(p.KETUA_PANITIA || '')}" /></div>
              <div class="form-group"><label class="form-label">NIP Ketua Panitia</label><input name="NIP_KETUA_PANITIA" class="form-control" value="${esc(p.NIP_KETUA_PANITIA || '')}" /></div>
            </div>
            <div class="grid-2">
              <div class="form-group"><label class="form-label">Nama Pejabat Pembuat Komitmen (PPK)</label><input name="NAMA_PPK" class="form-control" value="${esc(p.NAMA_PPK || '')}" /></div>
              <div class="form-group"><label class="form-label">NIP PPK</label><input name="NIP_PPK" class="form-control" value="${esc(p.NIP_PPK || '')}" /></div>
            </div>
            <div class="grid-3">
              <div class="form-group"><label class="form-label">Bobot PG (%)</label><input type="number" name="BOBOT_PG_PERSEN" class="form-control" value="${esc(p.BOBOT_PG_PERSEN || '60')}" /></div>
              <div class="form-group"><label class="form-label">Bobot Kasus (%)</label><input type="number" name="BOBOT_KASUS_PERSEN" class="form-control" value="${esc(p.BOBOT_KASUS_PERSEN || '40')}" /></div>
              <div class="form-group"><label class="form-label">Prefix Nomor BA</label><input name="NOMOR_BA_PREFIX" class="form-control" value="${esc(p.NOMOR_BA_PREFIX || '')}" /></div>
            </div>
            <div class="form-group"><label class="form-label">Pengumuman Aktif Dashboard</label><textarea name="PENGUMUMAN_AKTIF" rows="2" class="form-control">${esc(p.PENGUMUMAN_AKTIF || '')}</textarea></div>
            <button type="submit" class="btn btn-primary mt-1">Simpan Pengaturan Instansi</button>
          </form>
        </div>

        <!-- Kelas A: Rahasia Script Properties -->
        <div class="card">
          <div class="flex items-center justify-between mb-2">
            <h2 class="text-sm font-bold text-navy">Brankas Kredensial Script Properties (Kelas A)</h2>
            <span class="badge badge-success">Zero Literal Secrets</span>
          </div>
          <p class="text-xs text-muted mb-3">Nilai rahasia hanya disimpan di <code>PropertiesService.getScriptProperties()</code> dan tidak pernah dikirim utuh ke browser. Biarkan kosong jika tidak ingin mengubah; ketik <code>__HAPUS__</code> untuk menghapus.</p>
          <form id="form-rahasia-props" class="flex flex-col gap-3">
            ${keys.map(k => {
              const info = m[k.key] || { ada: false, tampil: '' };
              return `
                <div class="form-group">
                  <div class="flex items-center justify-between">
                    <label class="form-label">${esc(k.label)}</label>
                    <span class="badge ${info.ada ? 'badge-success' : 'badge-neutral'}">${info.ada ? 'Tersimpan: ' + esc(info.tampil) : 'Belum Diisi'}</span>
                  </div>
                  <input type="password" name="${esc(k.key)}" class="form-control" placeholder="${info.ada ? 'Biarkan kosong agar tetap aman, atau isi nilai baru...' : 'Tempelkan token/rahasia baru...'}" autocomplete="new-password" />
                </div>
              `;
            }).join('')}
            <button type="submit" class="btn btn-navy mt-2">
              <span class="material-symbols-outlined" style="font-size:17px;">lock</span> Simpan Aman ke Script Properties
            </button>
          </form>
        </div>
      </div>
    `;
  }

  function renderSubTabMigrasi() {
    const rep = Store.migrasiReport;
    return `
      <div class="card flex flex-col gap-4">
        <div>
          <span class="badge badge-warning mb-1">UTILITAS UPGRADE TANPA MENYENTUH APP LAMA (8 PRINSIP AMAN)</span>
          <h2 class="text-lg font-bold text-navy">Migrasi &amp; Delta-Sync Database Spreadsheet</h2>
          <p class="text-xs text-muted mt-1">Membaca spreadsheet versi lama secara <i>read-only</i> berdasarkan pencocokan nama header, melakukan <b>Dry-Run (Pindai Simulasi)</b> terlebih dahulu, lalu menjalankan upsert idempoten secara batch di memori.</p>
        </div>

        <div class="flex gap-2 flex-wrap">
          <input type="text" id="inp-migrasi-source" class="form-control" style="flex:1; min-width:280px;" placeholder="Masukkan ID atau URL Google Spreadsheet Lama (Contoh: https://docs.google.com/spreadsheets/d/1AbC.../edit)" />
          <button type="button" id="btn-migrasi-scan" class="btn btn-secondary">
            <span class="material-symbols-outlined" style="font-size:18px;">manage_search</span> 1. Pindai Simulasi (Dry-Run)
          </button>
          <button type="button" id="btn-migrasi-exec" class="btn btn-primary" ${rep ? '' : 'disabled'}>
            <span class="material-symbols-outlined" style="font-size:18px;">sync_saved_locally</span> 2. Eksekusi Upsert &amp; Delta-Sync
          </button>
        </div>

        ${rep ? `
          <div>
            <div class="font-heading font-bold text-sm text-navy mb-2">
              Hasil ${rep.dryRun ? 'Simulasi Dry-Run (Belum Menulis Data)' : 'Eksekusi Migrasi Nyata'} — Sumber: ${esc(rep.sourceName)}
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Nama Sheet</th>
                    <th>Status di Sumber</th>
                    <th class="text-center">Baris Sumber</th>
                    <th class="text-center">Ditambah (Insert)</th>
                    <th class="text-center">Diperbarui (Update)</th>
                    <th class="text-center">Dilewati (Skip Aman)</th>
                  </tr>
                </thead>
                <tbody>
                  ${(rep.report || []).map(r => `
                    <tr>
                      <td class="font-bold text-navy">${esc(r.sheet)}</td>
                      <td>${r.foundInSource ? '<span class="badge badge-success">Ditemukan</span>' : '<span class="badge badge-neutral">Tidak Ada</span>'}</td>
                      <td class="text-center">${r.sourceCount}</td>
                      <td class="text-center font-bold text-emerald">+${r.inserted}</td>
                      <td class="text-center font-bold" style="color:var(--info-solid);">${r.updated}</td>
                      <td class="text-center text-muted">${r.skipped}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  function bindSubTabEvents(tab) {
    if (tab === 'rahasia') {
      const fInst = document.getElementById('form-pengaturan-instansi');
      if (fInst) {
        fInst.addEventListener('submit', async e => {
          e.preventDefault();
          const updates = Object.fromEntries(new FormData(fInst).entries());
          Object.assign(Store.data.pengaturan, updates);
          Store.persistData();
          applyRbacSidebar();
          toast('Pengaturan instansi berhasil diperbarui!', 'success');
          await api('simpanPengaturan', { pengaturan: updates });
        });
      }
      const fSec = document.getElementById('form-rahasia-props');
      if (fSec) {
        fSec.addEventListener('submit', async e => {
          e.preventDefault();
          const secrets = Object.fromEntries(new FormData(fSec).entries());
          const res = await api('simpanRahasiaAdmin', { secrets });
          if (res && res.rahasiaMask) {
            Store.data.rahasiaMask = res.rahasiaMask;
          } else {
            Object.keys(secrets).forEach(k => {
              const v = String(secrets[k] || '').trim();
              if (!v) return;
              if (v === '__HAPUS__') Store.data.rahasiaMask[k] = { ada: false, tampil: '' };
              else Store.data.rahasiaMask[k] = { ada: true, tampil: v.length <= 8 ? '••••••••' : v.slice(0, 4) + '••••••' + v.slice(-3) };
            });
          }
          Store.persistData();
          renderLogAuditAndSystem();
          toast('Rahasia disimpan aman di Script Properties!', 'success');
        });
      }
    } else if (tab === 'migrasi') {
      const inp = document.getElementById('inp-migrasi-source');
      document.getElementById('btn-migrasi-scan').addEventListener('click', async () => {
        const val = inp.value.trim() || (isLiveMode() ? '' : 'SIMULASI-SPREADSHEET-LAMA');
        if (!val) { toast('Masukkan ID atau URL Spreadsheet lama terlebih dahulu.', 'warning'); return; }
        const res = await api('migrasiPindai', { sourceIdOrUrl: val });
        if (!res.success) { toast(res.message, 'error'); return; }
        Store.migrasiReport = res;
        renderLogAuditAndSystem();
        document.getElementById('inp-migrasi-source').value = val;
        toast('Simulasi Dry-Run selesai!', 'info');
      });
      document.getElementById('btn-migrasi-exec').addEventListener('click', async () => {
        const val = inp.value.trim() || (isLiveMode() ? '' : 'SIMULASI-SPREADSHEET-LAMA');
        if (!(await konfirmasiModal('Eksekusi Migrasi', 'Jalankan eksekusi Upsert & Delta-Sync sekarang? Spreadsheet lama tidak akan disentuh.', 'Ya, Jalankan'))) return;
        const res = await api('migrasiEksekusi', { sourceIdOrUrl: val });
        if (!res.success) { toast(res.message, 'error'); return; }
        Store.migrasiReport = res;
        renderLogAuditAndSystem();
        toast('Migrasi & Delta-Sync database selesai!', 'success');
      });
    }
  }

  // ==========================================================================
  // 18. RUANG UJIAN CBT FULL-SCREEN (PESERTA)
  // ==========================================================================
  function computeCbtRemainingSec(st) {
    const cfg = st.pengaturan || (Store.data && Store.data.pengaturan) || {};
    const nowServerMs = Date.now() + (Number(st.serverOffsetMs) || 0);
    const durasiMnt = Number(st.sesi && st.sesi.Durasi_Menit) || 90;
    const extraSesiMnt = Number(st.sesi && st.sesi.Tambahan_Menit) || 0;
    const extraPstMnt = Number(st.peserta && st.peserta.Tambahan_Menit) || 0;
    const totalDurasiSec = Math.max(60, (durasiMnt + extraSesiMnt + extraPstMnt) * 60);

    let sisaIndividu = totalDurasiSec;
    if (st.peserta && st.peserta.Waktu_Mulai) {
      const startMs = new Date(st.peserta.Waktu_Mulai).getTime();
      if (!isNaN(startMs)) {
        const elapsed = Math.floor((nowServerMs - startMs) / 1000);
        sisaIndividu = Math.max(0, totalDurasiSec - Math.max(0, elapsed));
      }
    }

    const modeWaktu = String(cfg.MODE_WAKTU_UJIAN || 'FLEKSIBEL');
    if (modeWaktu === 'IKUTI_JADWAL' && st.sesi && st.sesi.Waktu_Selesai) {
      const endMs = new Date(st.sesi.Waktu_Selesai).getTime();
      if (!isNaN(endMs)) {
        const batasAkhirMs = endMs + (extraSesiMnt + extraPstMnt) * 60000;
        const sisaJadwal = Math.max(0, Math.floor((batasAkhirMs - nowServerMs) / 1000));
        return Math.max(0, Math.min(sisaIndividu, sisaJadwal));
      }
    }
    return Math.max(0, sisaIndividu);
  }

  function applyCbtTimeSync(ts) {
    const st = Store.cbtState;
    if (!ts || !st || !st.sesi || !st.peserta || st.sudahSubmit) return;
    if (ts.serverTime) {
      const srvMs = new Date(ts.serverTime).getTime();
      if (!isNaN(srvMs)) st.serverOffsetMs = srvMs - Date.now();
    }
    const prevTotal = (Number(st.sesi.Durasi_Menit) || 90) + (Number(st.sesi.Tambahan_Menit) || 0) + (Number(st.peserta.Tambahan_Menit) || 0);
    if (ts.durasiMenit !== undefined) st.sesi.Durasi_Menit = Number(ts.durasiMenit) || st.sesi.Durasi_Menit;
    if (ts.tambahanSesi !== undefined) st.sesi.Tambahan_Menit = Number(ts.tambahanSesi) || 0;
    if (ts.tambahanPeserta !== undefined) st.peserta.Tambahan_Menit = Number(ts.tambahanPeserta) || 0;
    if (ts.waktuSelesaiSesi !== undefined) st.sesi.Waktu_Selesai = ts.waktuSelesaiSesi;
    st.pengaturan = Object.assign(st.pengaturan || {}, {
      MODE_WAKTU_UJIAN: ts.modeWaktu || 'FLEKSIBEL',
      PERINGATAN_WAKTU_MENIT: String(ts.peringatanMenit || 10),
      MIN_WAKTU_SUBMIT_MENIT: String(ts.minSubmitMenit || 0),
      AUTO_SUBMIT_HABIS: ts.autoSubmitHabis === false ? 'FALSE' : 'TRUE',
      TAMPILKAN_TIMER_PESERTA: ts.tampilkanTimer === false ? 'FALSE' : 'TRUE'
    });
    if (ts.broadcast !== undefined && ts.broadcast !== st.broadcast) {
      st.broadcast = ts.broadcast;
      renderCbtShell();
    }
    const nextTotal = (Number(st.sesi.Durasi_Menit) || 90) + (Number(st.sesi.Tambahan_Menit) || 0) + (Number(st.peserta.Tambahan_Menit) || 0);
    st.remainingSec = computeCbtRemainingSec(st);
    const tEl = document.getElementById('cbt-live-timer');
    if (tEl) tEl.textContent = formatSeconds(Math.max(0, st.remainingSec));
    if (nextTotal !== prevTotal) {
      const diff = nextTotal - prevTotal;
      toast(diff > 0
        ? `Panitia menambahkan waktu ujian sebesar +${diff} menit. Timer Anda telah diperbarui!`
        : `Panitia memperbarui durasi waktu ujian. Timer Anda telah disesuaikan.`, 'info');
      renderCbtShell();
    }
  }

  // Timer dihitung ulang tiap tick dari jam server (S4), bukan decrement
  // semata — tab tersembunyi yang di-throttle browser tidak lagi menambah
  // waktu. Bila Waktu_Mulai belum tercatat, pakai decrement sebagai fallback.
  function startCbtTimer() {
    const st = Store.cbtState;
    if (st.timerId) clearInterval(st.timerId);
    if (st.sudahSubmit) return;
    st.timerId = setInterval(() => {
      st.remainingSec = (st.peserta && st.peserta.Waktu_Mulai)
        ? computeCbtRemainingSec(st)
        : Math.max(0, st.remainingSec - 1);
      const cfg = st.pengaturan || {};
      const warnSec = Math.max(60, (Number(cfg.PERINGATAN_WAKTU_MENIT) || 10) * 60);
      const autoSub = String(cfg.AUTO_SUBMIT_HABIS || 'TRUE').toUpperCase() !== 'FALSE';
      const tEl = document.getElementById('cbt-live-timer');
      const pillEl = document.getElementById('cbt-timer-pill');
      if (tEl) tEl.textContent = formatSeconds(Math.max(0, st.remainingSec));
      if (pillEl) pillEl.classList.toggle('urgent', st.remainingSec <= warnSec);
      if (!st.warnedCritical && st.remainingSec > 0 && st.remainingSec <= warnSec) {
        st.warnedCritical = true;
        toast(`Perhatian: Sisa waktu pengerjaan kurang dari ${Math.ceil(warnSec / 60)} menit lagi!`, 'warning');
      }
      if (st.remainingSec <= 0) {
        clearInterval(st.timerId);
        if (autoSub) {
          toast('Waktu pengerjaan telah habis! Sistem mengumpulkan jawaban Anda secara otomatis.', 'warning');
          submitCbtExam(true);
        } else {
          st.timeExpiredLocked = true;
          toast('Waktu pengerjaan telah habis! Jawaban dikunci, silakan klik "Selesai & Kumpulkan".', 'warning');
          renderCbtShell();
        }
      }
    }, 1000);
  }

  function initCbtRoom(boot) {
    const st = Store.cbtState;
    st.peserta = boot.peserta;
    st.sesi = boot.sesi;
    st.pengaturan = Object.assign({}, (Store.data && Store.data.pengaturan) || {}, boot.pengaturan || {});
    st.soal = boot.soal || [];
    st.sudahSubmit = !!boot.sudahSubmit;
    st.waktuSubmit = boot.waktuSubmit || '';
    st.hasilRingkas = boot.hasilRingkas || null;
    st.broadcast = boot.broadcast || '';
    st.tabCount = Number(boot.peserta.Jumlah_Pindah_Tab) || 0;
    st.activeIdx = 0;
    st.enteredAt = Date.now();
    st.timeExpiredLocked = false;
    st.warnedCritical = false;
    st.serverOffsetMs = boot.serverTime && !isNaN(new Date(boot.serverTime).getTime())
      ? (new Date(boot.serverTime).getTime() - Date.now())
      : 0;

    // Pulihkan jawaban otomatis dari localStorage per peserta + sesi
    const localKey = `${STORAGE_NS}cbt_${st.peserta.ID_Peserta}_${st.sesi.ID_Sesi}`;
    let savedLocal = null;
    try { savedLocal = JSON.parse(localStorage.getItem(localKey) || 'null'); } catch (_) {}
    const sourceDraft = savedLocal || boot.draft || {};
    st.jawabanPg = sourceDraft.jawabanPg || {};
    st.jawabanKasus = sourceDraft.jawabanKasus || {};
    st.ragu = sourceDraft.ragu || {};

    // Hitung sisa detik sinkron waktu server + mode fleksibel/jadwal + tambahan waktu
    st.remainingSec = computeCbtRemainingSec(st);

    showShell('cbt');
    renderCbtShell();

    startCbtTimer();
  }

  function formatSeconds(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
  }

  function saveCbtDraftOptimistic() {
    const st = Store.cbtState;
    if (!st.peserta || !st.sesi) return;
    const localKey = `${STORAGE_NS}cbt_${st.peserta.ID_Peserta}_${st.sesi.ID_Sesi}`;
    const answeredCount = st.soal.filter(q =>
      q.Tipe_Penilaian === 'RUBRIK_MANUAL'
        ? String(st.jawabanKasus[q.ID_Soal] || '').trim().length > 0
        : !!st.jawabanPg[q.ID_Soal]
    ).length;
    const flaggedCount = Object.keys(st.ragu).filter(k => st.ragu[k]).length;

    const payload = {
      jawabanPg: st.jawabanPg,
      jawabanKasus: st.jawabanKasus,
      ragu: st.ragu,
      answeredCount,
      flaggedCount
    };
    localStorage.setItem(localKey, JSON.stringify(payload));

    // Sinkron ringan ke CacheService server dengan throttle 2.5 detik + piggyback sync waktu live
    clearTimeout(st._syncDebounce);
    st._syncDebounce = setTimeout(async () => {
      const res = await api('simpanJawabanBerkala', payload);
      if (res && res.timeSync) applyCbtTimeSync(res.timeSync);
    }, 2500);
  }

  function renderCbtShell() {
    const root = document.getElementById('cbt-shell');
    const st = Store.cbtState;

    if (st.sudahSubmit) {
      const hr = st.hasilRingkas || {};
      const tanpaNilai = !!hr.simulasiTanpaNilai;
      const skorPg = (!tanpaNilai && hr.Skor_PG_Otomatis !== undefined && hr.Skor_PG_Otomatis !== null) ? Number(hr.Skor_PG_Otomatis) : null;
      const nilaiAkhir = tanpaNilai ? null : (hr.Nilai_Akhir !== undefined && hr.Nilai_Akhir !== null ? Number(hr.Nilai_Akhir) : skorPg);
      const pgGrade = Number(hr.Passing_Grade || (st.sesi && st.sesi.Passing_Grade) || 75);
      const statusKel = hr.Status_Kelulusan || '';
      const adaKasus = !tanpaNilai && (!!hr.Ada_Soal_Kasus || statusKel === 'MENUNGGU_KOREKSI');

      let statusBadgeHtml = '';
      if (statusKel === 'LULUS') {
        statusBadgeHtml = `<span class="badge" style="background:#DCFCE7; color:#166534; font-weight:700;">LULUS PASSING GRADE (&ge; ${pgGrade})</span>`;
      } else if (statusKel === 'TIDAK_LULUS') {
        statusBadgeHtml = `<span class="badge" style="background:#FEE2E2; color:#991B1B; font-weight:700;">BELUM MEMENUHI PASSING GRADE (&lt; ${pgGrade})</span>`;
      } else if (adaKasus) {
        statusBadgeHtml = `<span class="badge" style="background:#FEF3C7; color:#92400E; font-weight:700;">MENUNGGU KOREKSI STUDI KASUS</span>`;
      }

      const scoreBoxHtml = (nilaiAkhir !== null) ? `
        <div style="padding:20px; border-radius:14px; background:linear-gradient(135deg, #0F2942 0%, #0F5132 100%); color:#FFFFFF; text-align:center;" class="flex flex-col items-center gap-2">
          <div class="text-xs" style="color:rgba(255,255,255,0.78); letter-spacing:0.6px; text-transform:uppercase; font-weight:600;">
            Nilai Akhir Ujian CBT (Pilihan Ganda)
          </div>
          <div class="font-heading font-bold" style="font-size:44px; line-height:1.1; color:#FDE68A;">
            ${nilaiAkhir.toFixed(1)}
          </div>
          ${statusBadgeHtml}
          <div class="flex flex-wrap justify-center gap-4 mt-2 text-xs" style="color:rgba(255,255,255,0.88);">
            ${hr.Total_PG ? `<span>Jawaban Benar: <b>${hr.Benar_PG || 0} / ${hr.Total_PG} Soal</b></span>` : ''}
            <span>Passing Grade: <b>${pgGrade}</b></span>
          </div>
        </div>
      ` : '';

      const scoreBoxHtmlFinal = tanpaNilai ? `
        <div style="padding:20px; border-radius:14px; background:#FEF3C7; color:#92400E; text-align:center;" class="flex flex-col items-center gap-2">
          <div class="text-sm font-bold">MODE SIMULASI — NILAI TIDAK DIHITUNG</div>
          <div class="text-xs" style="line-height:1.6;">Jawaban Anda sudah terkumpul sebagai latihan. Kunci jawaban tidak disimpan di perangkat, jadi skor tidak dapat dihitung di mode ini. Gunakan mode live (backend GAS) untuk penilaian resmi.</div>
        </div>
      ` : scoreBoxHtml;

      root.innerHTML = `
        <header class="cbt-header">
          <div class="flex items-center gap-2 font-heading font-bold">CAT-Posbakum PTUN — Bukti Pengumpulan Ujian</div>
          <button type="button" id="btn-cbt-logout" class="btn btn-sm btn-gold">Keluar Sesi</button>
        </header>
        <div style="max-width:640px; margin:48px auto; padding:20px;">
          <div class="card text-center flex flex-col gap-3" style="padding:36px;">
            <span class="material-symbols-outlined" style="font-size:54px; color:var(--success-solid);">verified</span>
            <h1 class="text-xl font-bold text-navy">Jawaban Ujian Berhasil Dikumpulkan</h1>
            <p class="text-sm text-muted">Seluruh jawaban Pilihan Ganda Anda telah tersimpan dan dinilai otomatis oleh sistem Panitia Seleksi Posbakum PTUN Palembang.</p>
            ${scoreBoxHtmlFinal}
            <div style="padding:14px; border-radius:12px; background:var(--surface-low); text-align:left;" class="flex flex-col gap-2 text-xs">
              <div class="flex justify-between"><span>Nama Peserta:</span><b>${esc(st.peserta.Nama_Lengkap)}</b></div>
              <div class="flex justify-between"><span>Kode Peserta / LPBH:</span><b>${esc(st.peserta.Kode_Login)} • ${esc(st.peserta.Asal_LPBH)}</b></div>
              <div class="flex justify-between"><span>Waktu Pengumpulan:</span><b>${formatDateTime(st.waktuSubmit || new Date().toISOString())}</b></div>
              <div class="flex justify-between"><span>Log Integritas Layar:</span><b>${st.tabCount}x Pindah Tab</b></div>
            </div>
            <button type="button" id="btn-cbt-finish-exit" class="btn btn-primary btn-lg mt-2">Kembali ke Halaman Utama</button>
          </div>
        </div>
      `;
      const doExit = () => { Store.clearSession(); showShell('login'); };
      document.getElementById('btn-cbt-logout').addEventListener('click', doExit);
      document.getElementById('btn-cbt-finish-exit').addEventListener('click', doExit);
      return;
    }

    const q = st.soal[st.activeIdx] || {};
    const isRubrik = q.Tipe_Penilaian === 'RUBRIK_MANUAL';
    const answeredCount = st.soal.filter(item =>
      item.Tipe_Penilaian === 'RUBRIK_MANUAL'
        ? String(st.jawabanKasus[item.ID_Soal] || '').trim().length > 0
        : !!st.jawabanPg[item.ID_Soal]
    ).length;
    const flaggedCount = Object.keys(st.ragu).filter(k => st.ragu[k]).length;
    const pctDone = st.soal.length ? Math.round((answeredCount / st.soal.length) * 100) : 0;

    const cbtCfg = st.pengaturan || (Store.data && Store.data.pengaturan) || {};
    const warnSec = Math.max(60, (Number(cbtCfg.PERINGATAN_WAKTU_MENIT) || 10) * 60);
    const tampilTimer = String(cbtCfg.TAMPILKAN_TIMER_PESERTA || 'TRUE').toUpperCase() !== 'FALSE';
    const totalEkstraMnt = (Number(st.sesi && st.sesi.Tambahan_Menit) || 0) + (Number(st.peserta && st.peserta.Tambahan_Menit) || 0);

    root.innerHTML = `
      <header class="cbt-header">
        <div class="flex items-center gap-3" style="min-width:0;">
          <div class="brand-emblem-sm" style="background:rgba(255,255,255,0.14);"><span class="material-symbols-outlined">balance</span></div>
          <div style="min-width:0;">
            <div class="font-heading font-bold text-sm" style="color:#fff;">CAT-Posbakum PTUN</div>
            <div class="text-xs" style="color:#CBD5E1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(st.peserta.Nama_Lengkap)} • ${esc(st.peserta.Asal_LPBH)}</div>
          </div>
        </div>

        ${tampilTimer ? `
          <div id="cbt-timer-pill" class="cbt-timer-pill ${st.remainingSec <= warnSec ? 'urgent' : ''}">
            <span class="material-symbols-outlined">timer</span>
            <span id="cbt-live-timer" class="code-token">${formatSeconds(st.remainingSec)}</span>
            ${totalEkstraMnt > 0 ? `<span class="badge badge-warning" style="font-size:10px; padding:2px 6px;">+${totalEkstraMnt}m</span>` : ''}
          </div>
        ` : `
          <div id="cbt-timer-pill" class="cbt-timer-pill">
            <span class="material-symbols-outlined">schedule</span>
            <span class="text-xs font-bold">Waktu Berjalan</span>
          </div>
        `}

        <div class="flex items-center gap-3">
          <span class="text-xs" style="color:var(--primary-fixed); font-weight:600;">✓ Tersimpan Otomatis</span>
          <button type="button" id="btn-cbt-submit" class="btn btn-gold">
            <span class="material-symbols-outlined" style="font-size:18px;">task_alt</span> Selesai &amp; Kumpulkan
          </button>
        </div>
      </header>

      <div class="cbt-subbar">
        <span>Ujian Seleksi Pos Bantuan Hukum Berdasarkan PERMA No. 1 Tahun 2014 • Sesi: <b>${esc(st.sesi.Nama_Seleksi)}</b> (${esc(st.sesi.Durasi_Menit || 90)} mnt${totalEkstraMnt > 0 ? ` +${totalEkstraMnt} mnt ekstra` : ''})</span>
        <span>Kode Peserta: <b class="code-token">${esc(st.peserta.Kode_Login)}</b></span>
      </div>

      ${st.timeExpiredLocked ? `
        <div style="background:var(--danger-bg); color:var(--danger-text); padding:10px 22px; font-size:13px; font-weight:700; border-bottom:1px solid #FCA5A5;">
          ⏰ WAKTU PENGERJAAN HABIS: Pilihan jawaban dan esai dikunci. Silakan klik tombol "Selesai &amp; Kumpulkan" di kanan atas sekarang.
        </div>
      ` : ''}

      ${st._submitFailed && !st.sudahSubmit ? `
        <div style="background:var(--danger-bg); color:var(--danger-text); padding:10px 22px; font-size:13px; font-weight:700; border-bottom:1px solid #FCA5A5;" class="flex items-center justify-between flex-wrap gap-2">
          <span>⚠ Pengiriman jawaban gagal. Jawaban Anda tersimpan di perangkat.</span>
          <button type="button" id="btn-cbt-retry-submit" class="btn btn-sm btn-gold">Coba kirim lagi</button>
        </div>
      ` : ''}

      ${st.broadcast ? `
        <div style="background:var(--warning-bg); color:var(--warning-text); padding:9px 22px; font-size:12.5px; font-weight:700; border-bottom:1px solid var(--gold-border);">
          📢 PENGUMUMAN PENGAWAS: ${esc(st.broadcast)}
        </div>
      ` : ''}

      <div class="cbt-grid">
        <!-- KIRI: Area Soal -->
        <div class="card flex flex-col gap-4" style="padding:26px;">
          <div class="flex items-center justify-between flex-wrap gap-2" style="padding:12px 14px; border-radius:10px; background:var(--surface-low);">
            <div class="flex items-center gap-2">
              <span class="badge badge-info">${esc(q.Kategori_Materi)}</span>
              <span class="badge ${isRubrik ? 'badge-warning' : 'badge-neutral'}">${esc(q.Nama_Jenis_Soal)}</span>
            </div>
            <div class="text-xs font-bold text-navy">Soal ${st.activeIdx + 1} dari ${st.soal.length} • Bobot: ${esc(q.Bobot_Nilai)} Poin</div>
          </div>

          <div style="font-size:16px; line-height:1.7; font-weight:500; color:var(--text-primary); white-space:pre-wrap;">${esc(q.Pertanyaan)}</div>

          ${q.Lampiran_Drive_URL ? `
            <div style="padding:10px 14px; border-radius:10px; background:var(--surface-low); border:1px solid var(--border-subtle);" class="flex items-center gap-2 text-xs font-semibold text-navy">
              <span class="material-symbols-outlined text-danger">picture_as_pdf</span>
              <span>Berkas Lampiran Kasus: ${esc(q.Lampiran_Drive_URL)}</span>
            </div>
          ` : ''}

          ${!isRubrik ? `
            <div class="flex flex-col gap-3 mt-1">
              ${(q.opsi || []).map(op => {
                const selected = st.jawabanPg[q.ID_Soal] === op.kodeAsli;
                return `
                  <div class="option-card ${selected ? 'selected' : ''}" data-pick-opsi="${esc(op.kodeAsli)}">
                    <div class="option-letter">${esc(op.label)}</div>
                    <div style="padding-top:3px; font-size:14.5px; line-height:1.55;">${esc(op.teks)}</div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : `
            <div class="flex flex-col gap-2 mt-1">
              <div class="flex items-center justify-between flex-wrap gap-2">
                <label class="form-label">Lembar Penyusunan Analisis Hukum / Draf Surat Gugatan TUN:</label>
                <button type="button" id="btn-insert-kerangka" class="btn btn-sm btn-secondary" ${st.timeExpiredLocked ? 'disabled' : ''}>+ Sisipkan Kerangka Surat Gugatan PTUN</button>
              </div>
              <textarea id="cbt-essay-inp" rows="13" class="form-control" style="font-size:14px; line-height:1.7; background:#fff;" placeholder="Ketik jawaban analisis studi kasus atau draf gugatan Anda di sini..." ${st.timeExpiredLocked ? 'disabled' : ''}>${esc(st.jawabanKasus[q.ID_Soal] || '')}</textarea>
              <div class="text-xs text-muted text-right" id="cbt-word-cnt">0 kata • Tersimpan otomatis</div>
            </div>
          `}

          <div class="flex items-center justify-between flex-wrap gap-3 pt-4 mt-2" style="border-top:1px solid var(--border-subtle);">
            <button type="button" id="btn-q-prev" class="btn btn-secondary" ${st.activeIdx === 0 ? 'disabled' : ''}>&larr; Soal Sebelumnya</button>
            <div class="flex gap-2">
              <button type="button" id="btn-q-flag" class="btn ${st.ragu[q.ID_Soal] ? 'btn-gold' : 'btn-soft'}" ${st.timeExpiredLocked ? 'disabled' : ''}>
                <span class="material-symbols-outlined" style="font-size:17px;">flag</span>
                ${st.ragu[q.ID_Soal] ? 'Ditandai Ragu-Ragu' : 'Tandai Ragu-Ragu'}
              </button>
              ${st.activeIdx < st.soal.length - 1
                ? '<button type="button" id="btn-q-next" class="btn btn-primary">Soal Selanjutnya &rarr;</button>'
                : '<button type="button" id="btn-q-finish-inline" class="btn btn-gold">Periksa &amp; Kumpulkan &rarr;</button>'}
            </div>
          </div>
        </div>

        <!-- KANAN: Navigasi Nomor & Sensor Integritas -->
        <div class="flex flex-col gap-4">
          <div class="card flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <h2 class="text-sm font-bold text-navy">Navigasi Nomor Soal</h2>
              <span class="badge badge-neutral">${st.soal.length} Butir</span>
            </div>
            <div class="grid-2 text-xs" style="padding:10px; border-radius:8px; background:var(--surface-low);">
              <span>🟢 Dijawab: <b>${answeredCount}</b></span>
              <span>🟠 Ragu: <b>${flaggedCount}</b></span>
            </div>
            <div class="q-nav-grid">
              ${st.soal.map((item, idx) => {
                const isAns = item.Tipe_Penilaian === 'RUBRIK_MANUAL'
                  ? String(st.jawabanKasus[item.ID_Soal] || '').trim().length > 0
                  : !!st.jawabanPg[item.ID_Soal];
                const isFlag = !!st.ragu[item.ID_Soal];
                const cls = [
                  'q-num-btn',
                  isFlag ? 'flagged' : (isAns ? 'answered' : ''),
                  idx === st.activeIdx ? 'current' : ''
                ].join(' ');
                return `<button type="button" class="${cls}" data-jump-q="${idx}">${idx + 1}</button>`;
              }).join('')}
            </div>
            <div>
              <div class="flex justify-between text-xs mb-1"><span class="text-muted">Kelengkapan</span><b>${pctDone}%</b></div>
              <div style="height:7px; border-radius:99px; background:var(--surface-container); overflow:hidden;">
                <div style="height:100%; width:${pctDone}%; background:var(--primary-container);"></div>
              </div>
            </div>
          </div>

          <div style="padding:14px; border-radius:12px; background:var(--danger-bg); color:var(--danger-text);" class="flex flex-col gap-1 text-xs">
            <div class="flex items-center justify-between font-bold">
              <span>Sensor Integritas Layar</span>
              <span id="cbt-tab-badge" class="badge" style="background:#fff; color:var(--danger-text);">${st.tabCount}x Pindah Tab</span>
            </div>
            <p style="line-height:1.5; margin-top:4px;">Meninggalkan layar ujian dicatat secara otomatis oleh sistem pengawas Panitia Seleksi Posbakum PTUN Palembang.</p>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-pick-opsi]').forEach(card => {
      card.addEventListener('click', () => {
        if (st.timeExpiredLocked) {
          toast('Waktu pengerjaan telah habis. Silakan klik "Selesai & Kumpulkan".', 'warning');
          return;
        }
        st.jawabanPg[q.ID_Soal] = card.getAttribute('data-pick-opsi');
        saveCbtDraftOptimistic();
        renderCbtShell();
      });
    });

    const essayInp = document.getElementById('cbt-essay-inp');
    if (essayInp) {
      const updateWords = () => {
        const w = essayInp.value.trim().split(/\s+/).filter(Boolean).length;
        const wc = document.getElementById('cbt-word-cnt');
        if (wc) wc.textContent = `${w} kata • Tersimpan otomatis di perangkat`;
      };
      updateWords();
      essayInp.addEventListener('input', () => {
        if (st.timeExpiredLocked) return;
        st.jawabanKasus[q.ID_Soal] = essayInp.value;
        updateWords();
        saveCbtDraftOptimistic();
      });
      document.getElementById('btn-insert-kerangka').addEventListener('click', async () => {
        if (st.timeExpiredLocked) { toast('Waktu pengerjaan telah habis. Silakan klik "Selesai & Kumpulkan".', 'warning'); return; }
        if (essayInp.value.trim() && !(await konfirmasiModal('Tambahkan Kerangka', 'Tambahkan kerangka Surat Gugatan di akhir teks Anda saat ini?', 'Ya, Tambahkan'))) return;
        const tpl = [
          'SURAT GUGATAN TATA USAHA NEGARA',
          'Kepada Yth. Ketua Pengadilan Tata Usaha Negara',
          '',
          'I. OBJEK SENGKETA & KEWENANGAN PENGADILAN',
          '1. Bahwa Objek Sengketa dalam perkara ini adalah ...',
          '',
          'II. UPAYA ADMINISTRATIF & TENGGANG WAKTU (PASAL 55 UU PTUN JO. PERMA 6/2018)',
          '1. Bahwa Penggugat telah menempuh upaya administratif ...',
          '',
          'III. KEPENTINGAN MENGGUGAT & ALASAN GUGATAN (POSITA / AUPB)',
          '1. Bahwa penerbitan Objek Sengketa bertentangan dengan peraturan perundang-undangan dan AUPB ...',
          '',
          'IV. PETITUM (TUNTUTAN)',
          '1. Mengabulkan gugatan Penggugat untuk seluruhnya;',
          '2. Menyatakan batal atau tidak sah Keputusan ...;',
          '3. Mewajibkan Tergugat untuk mencabut Keputusan ...;',
          '4. Menghukum Tergugat membayar biaya perkara.'
        ].join('\n');
        essayInp.value = (essayInp.value ? essayInp.value + '\n\n' : '') + tpl;
        st.jawabanKasus[q.ID_Soal] = essayInp.value;
        updateWords();
        saveCbtDraftOptimistic();
      });
    }

    root.querySelectorAll('[data-jump-q]').forEach(b => {
      b.addEventListener('click', () => {
        st.activeIdx = Number(b.getAttribute('data-jump-q')) || 0;
        renderCbtShell();
      });
    });

    const prevB = document.getElementById('btn-q-prev');
    if (prevB) prevB.addEventListener('click', () => { if (st.activeIdx > 0) { st.activeIdx--; renderCbtShell(); } });
    const nextB = document.getElementById('btn-q-next');
    if (nextB) nextB.addEventListener('click', () => { if (st.activeIdx < st.soal.length - 1) { st.activeIdx++; renderCbtShell(); } });

    document.getElementById('btn-q-flag').addEventListener('click', () => {
      if (st.timeExpiredLocked) { toast('Waktu pengerjaan telah habis. Silakan klik "Selesai & Kumpulkan".', 'warning'); return; }
      st.ragu[q.ID_Soal] = !st.ragu[q.ID_Soal];
      saveCbtDraftOptimistic();
      renderCbtShell();
    });

    document.getElementById('btn-cbt-submit').addEventListener('click', () => submitCbtExam(false));
    const retryB = document.getElementById('btn-cbt-retry-submit');
    if (retryB) retryB.addEventListener('click', () => submitCbtExam(!!st._lastSubmitAuto));
    const finInline = document.getElementById('btn-q-finish-inline');
    if (finInline) finInline.addEventListener('click', () => submitCbtExam(false));
  }

  async function submitCbtExam(autoForced) {
    const st = Store.cbtState;
    st._lastSubmitAuto = !!autoForced;
    const isRetry = !!st._submitFailed;
    if (!autoForced && !isRetry) {
      // Cek batas minimal waktu pengerjaan sebelum boleh submit (jika diatur Panitia)
      const cfg = st.pengaturan || (Store.data && Store.data.pengaturan) || {};
      const minSubmitMnt = Math.max(0, Number(cfg.MIN_WAKTU_SUBMIT_MENIT) || 0);
      if (minSubmitMnt > 0 && st.remainingSec > 0 && st.peserta && st.peserta.Waktu_Mulai) {
        const startMs = new Date(st.peserta.Waktu_Mulai).getTime();
        const nowServerMs = Date.now() + (Number(st.serverOffsetMs) || 0);
        if (!isNaN(startMs)) {
          const elapsedMin = (nowServerMs - startMs) / 60000;
          if (elapsedMin < minSubmitMnt) {
            const sisaTunggu = Math.ceil(minSubmitMnt - elapsedMin);
            toast(`Sesuai kebijakan Panitia, tombol Kumpulkan baru aktif setelah ${minSubmitMnt} menit pengerjaan (tunggu ${sisaTunggu} menit lagi).`, 'warning');
            return;
          }
        }
      }
      const answered = st.soal.filter(item =>
        item.Tipe_Penilaian === 'RUBRIK_MANUAL'
          ? String(st.jawabanKasus[item.ID_Soal] || '').trim().length > 0
          : !!st.jawabanPg[item.ID_Soal]
      ).length;
      const ok = await konfirmasiModal('Konfirmasi Pengumpulan Akhir', `• Soal Terjawab: ${answered} dari ${st.soal.length}\n• Ditandai Ragu-Ragu: ${Object.values(st.ragu).filter(Boolean).length}\n\nSetelah dikumpulkan, jawaban tidak dapat diubah kembali. Lanjutkan?`, 'Ya, Kumpulkan');
      if (!ok) return;
    }

    // Timer TIDAK dimatikan di sini (S1): tetap berjalan sampai pengiriman
    // berhasil, supaya submit yang gagal tidak memberi waktu tak terbatas.
    if (st._submitting || st.sudahSubmit) return;
    st._submitting = true;
    st._submitReqId = st._submitReqId || genReqId();
    const btnSubmit = document.getElementById('btn-cbt-submit');
    const btnFinish = document.getElementById('btn-q-finish-inline');
    if (btnSubmit) btnSubmit.disabled = true;
    if (btnFinish) btnFinish.disabled = true;

    // Mode simulasi: kunci jawaban tidak lagi disimpan di perangkat (F-K1),
    // jadi skor PG TIDAK dihitung di sini. Jawaban tetap dicatat sebagai
    // terkumpul tanpa nilai; penilaian resmi hanya terjadi di mode live.
    let localReceipt = null;
    if (!isLiveMode()) {
      const db = Store.data;
      const sesiPg = Number((st.sesi && st.sesi.Passing_Grade) || 75);
      const now = new Date().toISOString();
      const pstRef = db.peserta.find(p => p.ID_Peserta === st.peserta.ID_Peserta);
      if (pstRef) { pstRef.Status_Ujian = 'Selesai'; pstRef.Waktu_Selesai = now; pstRef.Jumlah_Pindah_Tab = st.tabCount; }

      const idHasil = 'HSL-' + Date.now().toString().slice(-5);
      db.jawabanHasil = db.jawabanHasil.filter(h => !(h.ID_Peserta === st.peserta.ID_Peserta && h.ID_Sesi === st.sesi.ID_Sesi));
      db.jawabanHasil.unshift({
        ID_Hasil: idHasil,
        ID_Peserta: st.peserta.ID_Peserta,
        ID_Sesi: st.sesi.ID_Sesi,
        Snapshot_Urutan_Soal_JSON: JSON.stringify(st.soal.map(s => s.ID_Soal)),
        Jawaban_PG_JSON: JSON.stringify(st.jawabanPg),
        Jawaban_Kasus_JSON: JSON.stringify(st.jawabanKasus),
        Skor_PG_Otomatis: null,
        Skor_Kasus_Manual: '',
        Detail_Rubrik_JSON: '{}',
        Nilai_Akhir: null,
        Status_Kelulusan: 'MENUNGGU_KOREKSI',
        Catatan_Penguji: 'Mode simulasi: nilai tidak dihitung (kunci jawaban tidak disimpan di perangkat).',
        Korektor_ID: '',
        Waktu_Submit: now
      });
      Store.persistData();
      localReceipt = {
        ID_Hasil: idHasil,
        Waktu_Submit: now,
        Skor_PG_Otomatis: null,
        Nilai_Akhir: null,
        Status_Kelulusan: 'MENUNGGU_KOREKSI',
        Passing_Grade: sesiPg,
        Benar_PG: null,
        Total_PG: st.soal.filter(x => x.Tipe_Penilaian !== 'RUBRIK_MANUAL').length,
        Ada_Soal_Kasus: false,
        simulasiTanpaNilai: true
      };
    }

    // reqId yang sama dipakai untuk percobaan ulang submit yang sama (S2),
    // supaya idempotensi backend dapat menangkapnya.
    const res = await api('kumpulkanUjian', {
      urutanSoal: st.soal.map(s => s.ID_Soal),
      jawabanPg: st.jawabanPg,
      jawabanKasus: st.jawabanKasus,
      tabCount: st.tabCount || 0
    }, { reqId: st._submitReqId });

    if (res && res.success) {
      if (st.timerId) clearInterval(st.timerId);
      st._submitting = false;
      st._submitFailed = false;
      st._submitReqId = null;
      st.sudahSubmit = true;
      st.hasilRingkas = res.receipt || localReceipt || null;
      st.waktuSubmit = (st.hasilRingkas && st.hasilRingkas.Waktu_Submit) || new Date().toISOString();
      localStorage.removeItem(`${STORAGE_NS}cbt_${st.peserta.ID_Peserta}_${st.sesi.ID_Sesi}`);
      renderCbtShell();
      toast('Jawaban ujian berhasil dikumpulkan!', 'success');
    } else {
      st._submitting = false;
      st._submitFailed = true;
      // Hidupkan lagi timer dari jam server (S1); bila waktu sudah habis,
      // kunci jawaban seperti biasa dan biarkan pengguna menekan Kumpulkan.
      st.remainingSec = computeCbtRemainingSec(st);
      if (st.remainingSec <= 0) {
        st.timeExpiredLocked = true;
      } else {
        startCbtTimer();
      }
      renderCbtShell();
      toast('Gagal mengirim jawaban. Jawaban tersimpan di perangkat — klik "Coba kirim lagi".', 'error');
    }
  }

  // ==========================================================================
  // 19. MODAL HELPER, VERIFIKASI QR PUBLIK, KONEKSI URL GAS & DOWNLOAD
  // ==========================================================================
  function openEditProfilModal(mode = 'profil') {
    if (!Store.session) return;
    const isPasswordMode = mode === 'password';
    const sess = Store.session;
    const meta = sess.meta || {};
    const curUser = (Store.data && Store.data.penggunaInternal || []).find(u => u.ID_User === sess.uid) || {};
    const nama = curUser.Nama_Lengkap || sess.nama || '';
    const nip = curUser.NIP_Jabatan || meta.nip || '';
    const email = curUser.Email || meta.email || '';

    showModal(`
      <div class="modal-box" style="max-width:480px;">
        <div class="flex items-center justify-between mb-3">
          <div>
            <h2 class="text-lg font-bold text-navy">${isPasswordMode ? 'Edit Password' : 'Edit Profil'}</h2>
            <p class="text-xs text-muted">ID: <b>${esc(sess.uid)}</b> • <span class="badge badge-info">${esc(sess.role)}</span></p>
          </div>
          <button type="button" data-close-modal class="btn btn-sm btn-soft">✕</button>
        </div>

        <form id="form-edit-profil-mandiri" class="flex flex-col gap-3">
          ${isPasswordMode ? `
            <input type="hidden" name="Nama_Lengkap" value="${esc(nama)}" />
            <input type="hidden" name="NIP_Jabatan" value="${esc(nip)}" />
            <input type="hidden" name="Email" value="${esc(email)}" />
            <div class="form-group">
              <label class="form-label">Kata Sandi Saat Ini</label>
              <input type="password" name="Password_Lama" class="form-control" placeholder="Masukkan kata sandi lama..." autocomplete="current-password" required />
            </div>
            <div class="form-group">
              <label class="form-label">Kata Sandi Baru</label>
              <input type="password" name="Password_Baru" class="form-control" placeholder="Minimal 6 karakter" minlength="6" autocomplete="new-password" required />
            </div>
            <div class="form-group">
              <label class="form-label">Konfirmasi Kata Sandi Baru</label>
              <input type="password" name="Password_Konfirmasi" class="form-control" placeholder="Ulangi kata sandi baru" minlength="6" autocomplete="new-password" required />
            </div>
          ` : `
            <div class="form-group">
              <label class="form-label">Nama Lengkap &amp; Gelar</label>
              <input type="text" name="Nama_Lengkap" class="form-control" value="${esc(nama)}" required />
            </div>
            <div class="form-group">
              <label class="form-label">NIP / Jabatan</label>
              <input type="text" name="NIP_Jabatan" class="form-control code-token" value="${esc(nip)}" />
            </div>
            <div class="form-group">
              <label class="form-label">Email Dinas (Login)</label>
              <input type="email" name="Email" class="form-control" value="${esc(email)}" required />
            </div>
          `}

          <div class="flex justify-end gap-2 mt-3">
            <button type="button" data-close-modal class="btn btn-secondary">Batal</button>
            <button type="submit" class="btn btn-primary">${isPasswordMode ? 'Simpan Password Baru' : 'Simpan Profil'}</button>
          </div>
        </form>
      </div>
    `);

    document.getElementById('form-edit-profil-mandiri').addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const passLama = String(fd.get('Password_Lama') || '');
      const passBaru = String(fd.get('Password_Baru') || '').trim();
      const passKonf = String(fd.get('Password_Konfirmasi') || '').trim();

      if (isPasswordMode) {
        if (!passLama) {
          toast('Masukkan Kata Sandi Saat Ini.', 'error');
          return;
        }
        if (passBaru.length < 6) {
          toast('Kata sandi baru minimal 6 karakter.', 'error');
          return;
        }
        if (passBaru !== passKonf) {
          toast('Konfirmasi kata sandi baru tidak cocok.', 'error');
          return;
        }
      }

      const payload = {
        Nama_Lengkap: String(fd.get('Nama_Lengkap') || '').trim(),
        NIP_Jabatan: String(fd.get('NIP_Jabatan') || '').trim(),
        Email: String(fd.get('Email') || '').trim().toLowerCase(),
        Password_Lama: passLama,
        Password_Baru: passBaru
      };

      const res = await api('ubahProfilMandiri', payload);
      if (!res || !res.success) {
        toast((res && res.message) || 'Gagal memperbarui akun.', 'error');
        return;
      }

      if (res.user) {
        Store.saveSession(res.user, res.token || Store.token);
      }
      if (Store.data && Array.isArray(Store.data.penggunaInternal)) {
        const idx = Store.data.penggunaInternal.findIndex(u => u.ID_User === Store.session.uid);
        if (idx > -1) {
          Store.data.penggunaInternal[idx].Nama_Lengkap = payload.Nama_Lengkap;
          Store.data.penggunaInternal[idx].NIP_Jabatan = payload.NIP_Jabatan;
          Store.data.penggunaInternal[idx].Email = payload.Email;
          Store.persistData();
        }
      }
      applyRbacSidebar();
      renderCurrentRoute();
      closeModal();
      toast(res.message || (isPasswordMode ? 'Password berhasil diperbarui!' : 'Profil berhasil diperbarui!'), 'success');
    });
  }

  function showModal(innerHtml) {
    const root = document.getElementById('modal-root');
    root.className = 'modal-overlay';
    root.innerHTML = innerHtml;
    root.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));
    root.addEventListener('click', e => { if (e.target === root) closeModal(); });
  }

  function closeModal() {
    const root = document.getElementById('modal-root');
    root.className = 'hidden';
    root.innerHTML = '';
  }

  // v2.7.9: Modal konfirmasi di dalam aplikasi, pengganti dialog bawaan
  // browser. Dialog bawaan terbukti tidak muncul/terbatalkan otomatis di
  // jendela browser yang dikendalikan otomasi (uji final 2026-12-11: klik
  // "Selesai & Kumpulkan" tidak memunculkan apa pun dan tidak sampai ke
  // server), sehingga seluruh konfirmasi memakai tombol DOM sungguhan.
  // Mengembalikan Promise<boolean>: OK/Enter = true; Batal, tombol ✕,
  // Escape, dan klik backdrop = false. Judul/isi/label di-escape; baris
  // baru pada isi dipertahankan (white-space:pre-line).
  let _konfirmasiAktif = false;
  function konfirmasiModal(judul, isi, labelOk, labelBatal) {
    if (_konfirmasiAktif) return Promise.resolve(false);
    _konfirmasiAktif = true;
    return new Promise(resolve => {
      const root = document.getElementById('modal-root');
      root.className = 'modal-overlay';
      root.innerHTML = `
        <div class="modal-box" role="alertdialog" aria-modal="true" aria-labelledby="modal-konfirmasi-judul" style="max-width:460px;">
          <div class="flex items-center justify-between mb-3">
            <h2 id="modal-konfirmasi-judul" class="text-lg font-bold text-navy">${esc(judul || 'Konfirmasi')}</h2>
            <button type="button" id="btn-modal-tutup" class="btn btn-sm btn-soft" aria-label="Tutup">✕</button>
          </div>
          <p id="modal-konfirmasi-isi" class="text-sm mb-4" style="line-height:1.65; white-space:pre-line;">${esc(isi || '')}</p>
          <div class="flex justify-between gap-2">
            <button type="button" id="btn-modal-batal" class="btn btn-secondary">${esc(labelBatal || 'Batal')}</button>
            <button type="button" id="btn-modal-ok" class="btn btn-primary">${esc(labelOk || 'OK')}</button>
          </div>
        </div>`;
      let selesai = false;
      const tutup = hasil => {
        if (selesai) return;
        selesai = true;
        _konfirmasiAktif = false;
        document.removeEventListener('keydown', padaTombol, true);
        root.removeEventListener('click', padaBackdrop);
        closeModal();
        resolve(!!hasil);
      };
      const padaBackdrop = e => { if (e.target === root) tutup(false); };
      const padaTombol = e => {
        if (e.key === 'Escape') { e.preventDefault(); tutup(false); }
        else if (e.key === 'Enter') { e.preventDefault(); tutup(true); }
      };
      root.addEventListener('click', padaBackdrop);
      document.addEventListener('keydown', padaTombol, true);
      document.getElementById('btn-modal-ok').addEventListener('click', () => tutup(true));
      document.getElementById('btn-modal-batal').addEventListener('click', () => tutup(false));
      document.getElementById('btn-modal-tutup').addEventListener('click', () => tutup(false));
      document.getElementById('btn-modal-ok').focus();
    });
  }

  function triggerDownload(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 250);
  }

  function openConnectGasModal() {
    const cur = getGasUrl();
    showModal(`
      <div class="modal-box">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-lg font-bold text-navy">Konfigurasi Koneksi REST API Google Apps Script</h2>
          <button type="button" data-close-modal class="btn btn-sm btn-soft">✕</button>
        </div>
        <p class="text-xs text-muted mb-3" style="line-height:1.6;">
          Untuk produksi di <b>GitHub Pages</b>, tempelkan URL Web App GAS (<code>https://script.google.com/macros/s/.../exec</code>) di dalam file <code>js/config.js</code>. Anda juga dapat mengujinya langsung dari browser di bawah ini:
        </p>
        <div class="form-group mb-3">
          <label class="form-label">URL Web App Google Apps Script (/exec)</label>
          <input type="url" id="inp-gas-url-live" class="form-control" placeholder="https://script.google.com/macros/s/AKfycb.../exec" value="${esc(cur)}" />
        </div>
        <div class="flex justify-between gap-2">
          <button type="button" id="btn-use-sim" class="btn btn-secondary">Gunakan Mode Simulasi Lokal</button>
          <button type="button" id="btn-save-gas-url" class="btn btn-primary">Hubungkan ke Backend GAS</button>
        </div>
      </div>
    `);
    document.getElementById('btn-use-sim').addEventListener('click', () => {
      localStorage.removeItem(STORAGE_NS + 'gas_url_override');
      Store.clearSession();
      closeModal();
      showShell('login');
      toast('Beralih ke Mode Simulasi Lokal 0ms.', 'info');
    });
    document.getElementById('btn-save-gas-url').addEventListener('click', () => {
      const v = document.getElementById('inp-gas-url-live').value.trim();
      if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/i.test(v)) {
        toast('URL harus diawali https://script.google.com/macros/s/ dan diakhiri /exec', 'error');
        return;
      }
      localStorage.setItem(STORAGE_NS + 'gas_url_override', v);
      Store.clearSession();
      closeModal();
      showShell('login');
      toast('Terhubung ke URL Web App Google Apps Script!', 'success');
    });
  }

  function openVerifyQrModal() {
    showModal(`
      <div class="modal-box">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-lg font-bold text-navy">Verifikasi Keaslian Berita Acara (HMAC QR)</h2>
          <button type="button" data-close-modal class="btn btn-sm btn-soft">✕</button>
        </div>
        <p class="text-xs text-muted mb-3">Masukkan Kode Dokumen dan Tanda Tangan HMAC yang tertera di bawah QR Code Berita Acara Hasil Seleksi Posbakum PTUN.</p>
        <form id="form-verify-qr" class="flex flex-col gap-3">
          <div class="form-group"><label class="form-label">Kode Dokumen Berita Acara</label><input id="vq-kode" class="form-control code-token" placeholder="BA-SESI-2026-01-2026" value="BA-SESI-2026-01-2026" required /></div>
          <div class="form-group"><label class="form-label">Signature HMAC (16 Karakter)</label><input id="vq-sig" class="form-control code-token" placeholder="PTUN9F4A2C8E11B7" value="PTUN9F4A2C8E11B7" required /></div>
          <div id="vq-result" class="hidden"></div>
          <button type="submit" class="btn btn-primary">Verifikasi Tanda Tangan Digital</button>
        </form>
      </div>
    `);
    document.getElementById('form-verify-qr').addEventListener('submit', async e => {
      e.preventDefault();
      const kode = document.getElementById('vq-kode').value.trim();
      const sig = document.getElementById('vq-sig').value.trim();
      const res = await api('verifikasiBeritaAcara', { kode, sig });
      const box = document.getElementById('vq-result');
      box.classList.remove('hidden');
      box.style.padding = '12px';
      box.style.borderRadius = '10px';
      box.style.background = res.valid ? 'var(--success-bg)' : 'var(--danger-bg)';
      box.style.color = res.valid ? 'var(--success-text)' : 'var(--danger-text)';
      box.innerHTML = `<b>${res.valid ? '✓ VALID & OTENTIK' : '✗ TIDAK VALID'}</b><div class="text-xs mt-1">${esc(res.message)}</div>`;
    });
  }

  // ==========================================================================
  // 20. MOBILE SIDEBAR, EVENT GLOBAL, DETEKSI PINDAH TAB & POLLING ADAPTIF
  // ==========================================================================
  function closeMobileSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebar-backdrop').classList.add('hidden');
  }

  function setupGlobalEvents() {
    // Tab Switcher Login
    const tPeserta = document.getElementById('tab-btn-peserta');
    const tInternal = document.getElementById('tab-btn-internal');
    const fPeserta = document.getElementById('form-login-peserta');
    const fInternal = document.getElementById('form-login-internal');
    const errBox = document.getElementById('login-error-box');

    const switchAuthTab = mode => {
      tPeserta.classList.toggle('active', mode === 'peserta');
      tInternal.classList.toggle('active', mode === 'internal');
      fPeserta.classList.toggle('hidden', mode !== 'peserta');
      fInternal.classList.toggle('hidden', mode !== 'internal');
      errBox.classList.add('hidden');
    };
    tPeserta.addEventListener('click', () => switchAuthTab('peserta'));
    tInternal.addEventListener('click', () => switchAuthTab('internal'));
    document.getElementById('btn-close-login-err').addEventListener('click', () => errBox.classList.add('hidden'));

    // Toggle Lihat PIN / Sandi
    document.getElementById('btn-toggle-pin').addEventListener('click', e => {
      const inp = document.getElementById('inp-pin-peserta');
      inp.type = inp.type === 'password' ? 'text' : 'password';
      const ic = e.currentTarget.querySelector('.material-symbols-outlined');
      if (ic) ic.textContent = inp.type === 'password' ? 'visibility' : 'visibility_off';
    });
    document.getElementById('btn-toggle-sandi').addEventListener('click', e => {
      const inp = document.getElementById('inp-sandi-internal');
      inp.type = inp.type === 'password' ? 'text' : 'password';
      const ic = e.currentTarget.querySelector('.material-symbols-outlined');
      if (ic) ic.textContent = inp.type === 'password' ? 'visibility' : 'visibility_off';
    });

    // Submit Login Peserta
    fPeserta.addEventListener('submit', async e => {
      e.preventDefault();
      errBox.classList.add('hidden');
      const btn = document.getElementById('btn-submit-peserta');
      btn.disabled = true;
      if (!isLiveMode()) {
        btn.disabled = false;
        document.getElementById('login-error-text').textContent = 'Login peserta diblokir dalam Mode Simulasi. Hubungkan backend GAS (mode live) untuk ujian sesungguhnya.';
        errBox.classList.remove('hidden');
        return;
      }
      const res = await api('loginPeserta', {
        kodeLogin: document.getElementById('inp-kode-peserta').value,
        pin: document.getElementById('inp-pin-peserta').value,
        tokenUjian: document.getElementById('inp-token-ujian').value
      });
      btn.disabled = false;
      if (!res || !res.success) {
        document.getElementById('login-error-text').textContent = (res && res.message) || 'Gagal memvalidasi token ujian.';
        errBox.classList.remove('hidden');
        return;
      }
      Store.saveSession(res.user, res.token);
      initCbtRoom(res.bootstrap);
    });

    // Submit Login Internal
    fInternal.addEventListener('submit', async e => {
      e.preventDefault();
      errBox.classList.add('hidden');
      const btn = document.getElementById('btn-submit-internal');
      btn.disabled = true;
      if (!isLiveMode() && !isExplicitDemo()) {
        btn.disabled = false;
        document.getElementById('login-error-text').textContent = 'Mode Simulasi: login internal hanya tersedia dengan flag ?demo=1 di URL (latihan internal saja).';
        errBox.classList.remove('hidden');
        return;
      }
      const res = await api('loginInternal', {
        identitas: document.getElementById('inp-identitas-internal').value,
        sandi: document.getElementById('inp-sandi-internal').value
      });
      btn.disabled = false;
      if (!res || !res.success) {
        document.getElementById('login-error-text').textContent = (res && res.message) || 'Login gagal.';
        errBox.classList.remove('hidden');
        return;
      }
      Store.saveSession(res.user, res.token);
      if (res.bootstrap) {
        Store.data = Object.assign(Store.data || {}, res.bootstrap);
        Store.lastSyncAt = Date.now();
        Store.persistData();
      }
      showShell('app');
      applyRbacSidebar();
      navigate('dashboard');
    });

    // Login Google (Panitia / Penguji / PPK): tombol resmi GIS dirender
    // menggantikan tombol kustom bila GOOGLE_CLIENT_ID terisi di config.js.
    // Backend memverifikasi id_token (aud harus sama dengan Script Property
    // GOOGLE_CLIENT_ID) dan mencocokkan email ke Pengguna_Internal.
    const btnGoogle = document.getElementById('btn-login-google');
    const googleClientId = (typeof GOOGLE_CLIENT_ID === 'string') ? GOOGLE_CLIENT_ID.trim() : '';
    let googleInitDone = false;
    let googleRendered = false;
    const tampilErrLogin = (msg) => {
      document.getElementById('login-error-text').textContent = msg;
      errBox.classList.remove('hidden');
    };
    const onGoogleCredential = async (resp) => {
      errBox.classList.add('hidden');
      const res = await api('loginGoogle', { idToken: resp && resp.credential });
      if (!res || !res.success) {
        tampilErrLogin((res && res.message) || 'Login Google gagal.');
        return;
      }
      Store.saveSession(res.user, res.token);
      if (res.bootstrap) {
        Store.data = Object.assign(Store.data || {}, res.bootstrap);
        Store.lastSyncAt = Date.now();
        Store.persistData();
      }
      showShell('app');
      applyRbacSidebar();
      navigate('dashboard');
    };
    const initGoogleButton = (attempt) => {
      if (!btnGoogle || googleRendered) return;
      if (!googleClientId) {
        if (!btnGoogle.dataset.googleBound) {
          btnGoogle.dataset.googleBound = '1';
          btnGoogle.addEventListener('click', () => {
            tampilErrLogin('Login Google belum dikonfigurasi: GOOGLE_CLIENT_ID masih kosong di js/config.js.');
          });
        }
        return;
      }
      if (!isLiveMode()) {
        if (!btnGoogle.dataset.googleBound) {
          btnGoogle.dataset.googleBound = '1';
          btnGoogle.addEventListener('click', () => {
            tampilErrLogin('Login Google hanya tersedia di mode live (backend GAS terhubung).');
          });
        }
        return;
      }
      if (!(window.google && google.accounts && google.accounts.id)) {
        if ((attempt || 0) < 15) setTimeout(() => initGoogleButton((attempt || 0) + 1), 400);
        return;
      }
      if (!googleInitDone) {
        google.accounts.id.initialize({
          client_id: googleClientId,
          callback: onGoogleCredential,
          auto_select: false,
          cancel_on_tap_outside: true
        });
        googleInitDone = true;
      }
      const wrap = document.createElement('div');
      wrap.id = 'btn-google-gis-wrap';
      wrap.style.display = 'flex';
      wrap.style.justifyContent = 'center';
      btnGoogle.parentNode.insertBefore(wrap, btnGoogle.nextSibling);
      btnGoogle.classList.add('hidden');
      const targetWidth = Math.min(400, Math.max(240, wrap.offsetWidth || 320));
      google.accounts.id.renderButton(wrap, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'rectangular',
        logo_alignment: 'center',
        locale: 'id',
        width: targetWidth
      });
      googleRendered = true;
    };
    initGoogleButton(0);
    if (tInternal) tInternal.addEventListener('click', () => initGoogleButton(0));

    // Klik Navigasi Sidebar (0ms Instant)
    document.querySelectorAll('#sidebar-nav .nav-link').forEach(btn => {
      btn.addEventListener('click', () => navigate(btn.getAttribute('data-route')));
    });

    // Mobile Menu Drawer
    const btnMobileMenu = document.getElementById('btn-mobile-menu');
    if (btnMobileMenu) {
      btnMobileMenu.addEventListener('click', () => {
        document.getElementById('sidebar').classList.add('open');
        document.getElementById('sidebar-backdrop').classList.remove('hidden');
      });
    }
    document.getElementById('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

    // Pencarian Cepat Header Global (opsional jika elemen ada)
    const globalSearchInp = document.getElementById('global-search-input');
    if (globalSearchInp) {
      globalSearchInp.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          const q = e.target.value.trim();
          if (!q) return;
          lapSearch = q;
          navigate('laporan-ba');
        }
      });
    }

    // Sinkronisasi Manual & Logout
    const btnSyncNow = document.getElementById('btn-sync-now');
    if (btnSyncNow) {
      btnSyncNow.addEventListener('click', async () => {
        toast('Menyinkronkan data terbaru...', 'info');
        await revalidateAdminBackground(true);
        toast('Data tersinkronisasi!', 'success');
      });
    }

    // Menu User Sidebar Bawah Kiri (Edit Profil, Edit Password, Keluar)
    const userTrigger = document.getElementById('btn-sidebar-user-trigger');
    const userPopover = document.getElementById('sidebar-user-popover');
    const closeUserPopover = () => {
      if (userPopover) userPopover.classList.add('hidden');
      if (userTrigger) userTrigger.setAttribute('aria-expanded', 'false');
    };
    if (userTrigger && userPopover) {
      userTrigger.addEventListener('click', e => {
        e.stopPropagation();
        const isOpen = !userPopover.classList.contains('hidden');
        userPopover.classList.toggle('hidden', isOpen);
        userTrigger.setAttribute('aria-expanded', String(!isOpen));
      });
      document.addEventListener('click', e => {
        const wrap = document.getElementById('sidebar-user-menu-wrap');
        if (wrap && !wrap.contains(e.target)) closeUserPopover();
      });
    }

    const btnMenuProfil = document.getElementById('btn-menu-edit-profil');
    if (btnMenuProfil) {
      btnMenuProfil.addEventListener('click', () => {
        closeUserPopover();
        openEditProfilModal('profil');
      });
    }
    const btnMenuPassword = document.getElementById('btn-menu-edit-password');
    if (btnMenuPassword) {
      btnMenuPassword.addEventListener('click', () => {
        closeUserPopover();
        openEditProfilModal('password');
      });
    }

    document.getElementById('btn-logout-internal').addEventListener('click', () => {
      closeUserPopover();
      Store.clearSession();
      showShell('login');
      toast('Anda telah keluar dari sesi.', 'info');
    });

    const btnConnGas = document.getElementById('btn-connect-gas');
    if (btnConnGas) btnConnGas.addEventListener('click', openConnectGasModal);
    const btnVerifyQr = document.getElementById('btn-verify-qr-public');
    if (btnVerifyQr) btnVerifyQr.addEventListener('click', openVerifyQrModal);

    // Sensor Anti-Cheat Pindah Tab Khusus Peserta Aktif CBT
    // Menggunakan visibilitychange (bukan window.blur) agar tidak false-positive
    // saat peserta menjawab soal, membuka modal konfirmasi, atau klik elemen di layar yang sama.
    let lastViolationTs = 0;
    let hiddenVerifyTimer = null;
    const handleVisibilityViolation = () => {
      const st = Store.cbtState;
      const cbtShell = document.getElementById('cbt-shell');
      if (!Store.session || Store.session.role !== 'PESERTA' || st.sudahSubmit) return;
      if (!cbtShell || cbtShell.classList.contains('hidden')) return;
      if (!st.soal || !st.soal.length) return;
      // Masa tenggang 3 detik setelah baru masuk ruang CBT
      if (st.enteredAt && Date.now() - st.enteredAt < 3000) return;
      // Cooldown 3 detik agar satu kejadian pindah tab tidak terhitung ganda
      if (Date.now() - lastViolationTs < 3000) return;
      // Pastikan tab masih benar-benar tersembunyi (bukan kedipan sesaat)
      if (document.visibilityState !== 'hidden') return;

      lastViolationTs = Date.now();
      st.tabCount++;
      const badge = document.getElementById('cbt-tab-badge');
      if (badge) badge.textContent = `${st.tabCount}x Pindah Tab`;
      toast(`PERINGATAN INTEGRITAS: Anda terdeteksi berpindah tab/aplikasi (${st.tabCount}x). Aktivitas ini dicatat pada log Pengawas PTUN.`, 'error');
      api('laporPindahTab', { count: st.tabCount });
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        clearTimeout(hiddenVerifyTimer);
        hiddenVerifyTimer = setTimeout(handleVisibilityViolation, 600);
      } else {
        clearTimeout(hiddenVerifyTimer);
        hiddenVerifyTimer = null;
      }
    });

    // Adaptive Polling untuk Monitor Live (GAS Scale Turbo 4.3):
    // Hentikan total saat tab tidak terlihat; 15 detik saat aktif, melambat otomatis ke 60 detik saat idle.
    let lastUserInteraction = Date.now();
    let lastMonitorPollAt = 0;
    ['mousemove', 'keydown', 'click'].forEach(ev => {
      window.addEventListener(ev, () => { lastUserInteraction = Date.now(); }, { passive: true });
    });

    setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (!Store.session || Store.session.role === 'PESERTA') return;
      if (Store.currentRoute !== 'monitor-live') return;
      const nowMs = Date.now();
      const targetInterval = (nowMs - lastUserInteraction > 60000) ? 60000 : 15000;
      if (nowMs - lastMonitorPollAt < targetInterval) return;
      lastMonitorPollAt = nowMs;
      pollMonitorData();
    }, 5000);
  }

  // ==========================================================================
  // 21. BOOTSTRAP APLIKASI SAAT DOM SIAP
  // ==========================================================================
  document.addEventListener('DOMContentLoaded', async () => {
    // v2.7.5: paksa tulis cache tertunda sebelum tab disembunyikan/ditutup.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') Store.flushPersistData();
    });
    window.addEventListener('beforeunload', () => Store.flushPersistData());
    Store.init();
    setupGlobalEvents();
    updateEnvBanner();
    applyBrandingSettings();

    if (Store.session && Store.token) {
      // Sesi dari mode simulasi tidak berlaku tanpa flag demo eksplisit.
      if (!isLiveMode() && !isExplicitDemo()) {
        Store.clearSession();
        showShell('login');
      } else if (Store.session.role === 'PESERTA') {
        const res = await api('pesertaBootstrap', {});
        if (res && res.success && res.data) {
          initCbtRoom(res.data);
          return;
        }
        Store.clearSession();
        showShell('login');
      } else {
        showShell('app');
        applyRbacSidebar();
        const hashRoute = window.location.hash.replace(/^#\//, '');
        navigate(ROUTE_TITLES[hashRoute] ? hashRoute : 'dashboard');
        if (isLiveMode()) revalidateAdminBackground();
      }
    } else {
      showShell('login');
      if (isLiveMode()) {
        // v2.7.5: hangatkan backend selagi pengguna mengisi formulir login —
        // memanaskan cache tabel + bootstrap admin di server (hangatkan_)
        // agar login pertama tidak membayar bangun-dingin GAS + bangun cache.
        try { fetch(getGasUrl() + '?w=login', { mode: 'no-cors' }).catch(() => {}); } catch (_) {}
        const cfg = await api('publicConfig', {});
        if (cfg && cfg.success && cfg.data) {
          Store.data.pengaturan = Object.assign(Store.data.pengaturan || {}, cfg.data);
          Store.persistData();
          applyBrandingSettings();
        }
      }
    }
  });
})();
