# Pisang Keju Kaisar — Asisten Pembukuan API

Backend API berbasis **Node.js (Express)** dan **PostgreSQL** untuk aplikasi pembukuan **Pisang Keju Kaisar**. Layanan ini mengintegrasikan **Gemini AI** untuk asisten pembukuan serta layanan **Machine Learning (RandomForestRegressor)** yang di-hosting di **Railway** untuk memprediksi penjualan harian 7 hari ke depan.

---

## Fitur Utama

* **Health Check Backend & Database**: Memastikan server Express dan koneksi PostgreSQL berjalan normal.
* **Asisten Pembukuan (Gemini AI)**: Endpoint `/api/gemini` untuk kebutuhan tanya-jawab atau analisis pembukuan.
* **Prediksi Penjualan 7 Hari (ML Forecasting)**:
  * Terhubung langsung ke layanan FastAPI di Railway (`FORECAST_API_URL`).
  * Mengambil otomatis 7 hari data historis terakhir dari tabel `rekap_harian` di PostgreSQL.
  * Mendukung kondisi operasional (`hari_hujan`, `libur_kuliah`, `status_tutup` / `is_closed`) untuk data historis maupun simulasi 7 hari ke depan.

---

## Struktur Proyek

```text
.
├── routes/
│   ├── forecast.js     # Endpoint prediksi penjualan (proxy ke Railway + query PostgreSQL)
│   └── gemini.js       # Endpoint asisten pembukuan Gemini AI
├── .env                # Konfigurasi rahasia lokal (tidak di-commit)
├── .env.example        # Contoh template environment variables
├── .gitignore          # Daftar file/folder yang diabaikan Git
├── db.js               # Konfigurasi koneksi PostgreSQL (pg-pool)
├── package.json        # Daftar dependencies dan scripts Node.js
├── package-lock.json
├── README.md           # Dokumentasi proyek
└── server.js           # Entry point Express server
```[cite: 3]

---

## Persyaratan Sistem

* **Node.js** (disarankan v18+) karena menggunakan `fetch` bawaan dan ES Modules (`import`/`export`)
* **PostgreSQL** (lokal atau cloud) dengan tabel `rekap_harian`[cite: 1]
* **API Key Gemini** (Google AI Studio)
* Koneksi internet untuk mengakses layanan ML di Railway (`https://web-production-3699fe4b.up.railway.app`)

---

## Skema Database (`rekap_harian`)

Endpoint `/api/forecast` membaca tabel `rekap_harian` dengan kolom berikut:

| Nama Kolom | Tipe Data | Keterangan |
| :--- | :--- | :--- |
| `tanggal` | `date` | Tanggal rekap harian |
| `total_sistem` | `integer` | Total penjualan harian (dipetakan ke `total_penjualan` saat dikirim ke API ML) |
| `uang_hitungan` | `integer` | Nominal uang hasil hitungan fisik |
| `selisih` | `integer` | Selisih antara `total_sistem` dan `uang_hitungan` |
| `status_tutup` | `character varying` | Status toko tutup (dikonversi ke `0`/`1` untuk `is_closed`) |
| `hari_hujan` | `boolean` | Penanda kondisi hujan (`true`/`false`) |
| `status_data` | `character varying` | Status kelengkapan data rekap |
| `libur_kuliah` | `boolean` | Penanda kondisi libur kuliah (`true`/`false`)[cite: 1] |

---

## Instalasi & Menjalankan Secara Lokal

1. **Clone repository**
   ```bash
   git clone <url-repository-kamu>
   cd <nama-folder-repo>
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Siapkan file `.env`**
   Salin `.env.example` menjadi `.env`:
   ```bash
   cp .env.example .env
   ```
   *(Di Windows PowerShell bisa menggunakan: `Copy-Item .env.example .env`)*

   Lalu isi nilai konfigurasi yang sesuai di dalam `.env`:
   ```env
   # Server
   PORT=3000

   # Gemini AI API
   GEMINI_API_KEY=your_gemini_api_key_here

   # Forecasting ML Service (Railway)
   FORECAST_API_URL=[https://web-production-3699fe4b.up.railway.app](https://web-production-3699fe4b.up.railway.app)

   # PostgreSQL Database (opsi 1: connection string)
   DATABASE_URL=postgresql://postgres:password@localhost:5432/nama_database

   # PostgreSQL Database (opsi 2: konfigurasi terpisah)
   DB_HOST=localhost
   DB_PORT=5432
   DB_USER=postgres
   DB_PASSWORD=your_db_password
   DB_NAME=nama_database
   ```

4. **Jalankan server**
   ```bash
   node server.js
   ```
   Server akan berjalan di `http://localhost:3000` (atau sesuai `PORT` di `.env`).

---

## Dokumentasi Endpoint API

### 1. Health Check Backend & Database
* **URL**: `GET /api/health`
* **Fungsi**: Memeriksa status server Express dan koneksi ke PostgreSQL.
* **Contoh Respons (`200 OK`)**:
  ```json
  {
    "status": "ok",
    "database": "connected"
  }
  ```

### 2. Health Check Layanan Forecasting (Railway)
* **URL**: `GET /api/forecast/health`
* **Fungsi**: Memeriksa apakah server FastAPI dan model ML di Railway sedang aktif.

### 3. Prediksi Data Contoh (Default)
* **URL**: `GET /api/forecast/default`
* **Fungsi**: Mengambil prediksi 7 hari ke depan menggunakan data contoh bawaan dari API Railway (tanpa membaca PostgreSQL).
* **Query Params Opsional**:
  * `rain`: contoh `0,1,0,0,0,0,0`
  * `libur_kuliah`: contoh `0,0,0,0,0,0,0`
  * `closed`: contoh `0,0,0,0,0,0,0`
* **Contoh**:
  ```
  GET http://localhost:3000/api/forecast/default?rain=0,1,0,0,0,0,0&libur_kuliah=0,0,0,0,0,0,0&closed=0,0,0,0,0,0,0
  ```

### 4. Prediksi 7 Hari ke Depan dari PostgreSQL
* **URL**: `POST /api/forecast`
* **Header**: `Content-Type: application/json`
* **Fungsi**: Mengirim 7 hari data historis terakhir ke layanan Railway untuk menghasilkan prediksi 7 hari ke depan.
* **Opsi A — Otomatis dari PostgreSQL** (kirim body kosong):
  ```json
  {}
  ```
* **Opsi B — Dengan simulasi kondisi 7 hari ke depan (`future_conditions`)**:
  ```json
  {
    "future_conditions": [
      { "hari_hujan": 0, "libur_kuliah": 0, "is_closed": 0 },
      { "hari_hujan": 1, "libur_kuliah": 0, "is_closed": 0 }
    ]
  }
  ```
* **Opsi C — Mengirim `history` manual dari frontend/Postman**:
  ```json
  {
    "history": [
      { "tanggal": "2026-12-10", "total_penjualan": 450000, "hari_hujan": 0, "libur_kuliah": 0, "is_closed": 0 }
    ]
  }
  ```

### 5. Asisten Pembukuan (Gemini AI)
* **URL**: `/api/gemini`
* **Fungsi**: Menangani permintaan ke Gemini AI berdasarkan konfigurasi `GEMINI_API_KEY` di `.env` (detail route terdapat di `routes/gemini.js`).

---

## Cara Pengujian Cepat (`curl`)

```bash
# Cek server & database lokal
curl http://localhost:3000/api/health

# Cek server ML di Railway
curl http://localhost:3000/api/forecast/health

# Cek prediksi data default
curl http://localhost:3000/api/forecast/default

# Prediksi 7 hari ke depan dari data PostgreSQL
curl -X POST http://localhost:3000/api/forecast -H "Content-Type: application/json" -d "{}"
```

---

## Catatan

* Pastikan file `.env` tidak pernah di-commit ke GitHub (sudah diatur di `.gitignore`).
* Model Machine Learning berjalan di Railway secara terpisah, sehingga tidak perlu menjalankan Python/FastAPI secara lokal.