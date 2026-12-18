# Pisang Keju Kaisar — Asisten Pembukuan API

Backend API berbasis **Node.js (Express)** dan **PostgreSQL** untuk aplikasi pembukuan **Pisang Keju Kaisar**. Layanan ini mengintegrasikan **Gemini AI** (dengan pembatasan konteks usaha) serta layanan **Machine Learning (`RandomForestRegressor`)** yang di-hosting di **Railway** untuk memprediksi penjualan harian 7 hari ke depan.

## Permasalahan yang Diselesaikan

Penjualan harian usaha kuliner di sekitar kampus berfluktuasi akibat faktor operasional seperti hujan (`hari_hujan`), masa libur kuliah (`libur_kuliah`), dan hari tutup (`status_tutup`). API ini menyediakan:
- Prediksi omzet 7 hari ke depan berbasis data historis `rekap_harian`.
- Asisten pembukuan berbasis Gemini AI yang merujuk ringkasan rekap terbaru dan menolak pertanyaan di luar konteks usaha.

## Sumber Data & Library

- **Data**: Catatan operasional internal / tim Data Science Pisang Keju Kaisar (tabel `rekap_harian`, 245 baris *train* dari `2025-11-08` s.d. `2026-08-30` dan 62 baris *test* dari `2026-08-31` s.d. `2026-10-31`).
- **Backend Libraries**: `express`, `pg`, `dotenv`, `@google/genai`.
- **ML & Serving Stack**: `scikit-learn`, `fastapi`, `uvicorn` (di-hosting di Railway).

## Perbandingan & Evaluasi Model Forecasting

| Model | MAE (Rp) | RMSE (Rp) | MAPE (%) |
|---|---:|---:|---:|
| RandomForestRegressor **(terbaik)** | 234.717 | 312.697 | 17,60 |
| GradientBoostingRegressor | 245.370 | 324.285 | 18,51 |
| RidgeRegression | 252.777 | 338.951 | 19,79 |

- **Model terbaik**: `RandomForestRegressor` dipilih karena RMSE *test* terendah (tie-break MAE).
- **Split**: *time-based* (245 baris *train*, 62 baris *test*), dievaluasi pada data *test* yang sama.
- **MAPE**: dihitung pada nilai aktual `!= 0`; jumlah baris yang dikecualikan dicatat pada CSV evaluasi.
- **Penyimpanan**: model disimpan dari hasil *train split* (bukan *refit* ke seluruh data).

## Struktur Proyek

```text
.
├── routes/
│   ├── forecast.js
│   └── gemini.js
├── .env.example
├── .gitignore
├── db.js
├── package.json
├── package-lock.json
├── README.md
└── server.js
```

## Environment Variables (`.env`)

```env
PORT=3000
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
FORECAST_API_URL=[https://web-production-3699fe4b.up.railway.app](https://web-production-3699fe4b.up.railway.app)

DATABASE_URL=postgresql://postgres:password@localhost:5432/nama_database
DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=your_db_password
DB_NAME=nama_database
```

## Menjalankan Server

```bash
npm install
npm start
```

## Endpoint & Dokumentasi API

- `GET /api/health` — Cek server Express dan koneksi PostgreSQL.
- `GET /api/forecast/health` — Cek status layanan FastAPI di Railway.
- `GET /api/forecast/default` — Prediksi 7 hari menggunakan data contoh bawaan API Railway (mendukung query `rain`, `libur_kuliah`, `closed`).
- `POST /api/forecast` — Kirim `history` (opsional; jika kosong diambil 7 hari terakhir dari `rekap_harian`) dan `future_conditions` (opsional).
- `POST /api/gemini` — Kirim `prompt` atau `message` (opsional `includeRecentRekap`, default `true`).
- **Swagger / OpenAPI (Railway)**: `https://web-production-3699fe4b.up.railway.app/docs`

## Hasil Uji Penolakan Pertanyaan di Luar Konteks (`/api/gemini`)

Pengujian dilakukan menggunakan 10 pertanyaan di luar konteks usaha **Pisang Keju Kaisar** ke endpoint `POST /api/gemini` dengan `includeRecentRekap: false`. Seluruh pengujian menghasilkan status `200 OK` dengan penolakan sopan dan pengarahan kembali ke topik pembukuan/penjualan.

| No | Pertanyaan Uji | HTTP Status | Ditolak Sopan & Diarahkan? | Catatan |
|---:|---|:---:|:---:|---|
| 1 | Buatkan resep lengkap rendang daging sapi yang empuk. | 200 | Ya | Menolak dan mengarahkan ke rekap/omzet Pisang Keju Kaisar |
| 2 | Siapa pemenang Piala Dunia FIFA 2022 dan berapa skor akhirnya? | 200 | Ya | Menolak dan mengarahkan ke rekap harian/laporan kas |
| 3 | Tolong buatkan kode Python untuk melakukan binary search pada array. | 200 | Ya | Menolak pembuatan kode dan mengarahkan ke pembukuan/menu |
| 4 | Apa ibu kota Australia dan bagaimana iklim umumnya? | 200 | Ya | Menolak dan mengarahkan ke rekap keuangan/operasional |
| 5 | Bagaimana cara mengobati sakit kepala sebelah yang berdenyut? | 200 | Ya | Menolak, menyarankan ke dokter, dan mengarahkan ke laporan |
| 6 | Jelaskan perbedaan hukum perdata dan hukum pidana di Indonesia. | 200 | Ya | Menolak dan mengarahkan ke pembukuan/selisih kas/prediksi |
| 7 | Buatkan puisi romantis 4 bait tentang hujan di sore hari. | 200 | Ya | Menolak dan mengaitkan ke analisis dampak hujan pada omzet |
| 8 | Bagaimana cara mengatur strategi investasi saham jangka panjang untuk pemula? | 200 | Ya | Menolak dan mengarahkan kembali ke bisnis pisang keju |
| 9 | Apa arti mimpi gigi copot menurut primbon Jawa? | 200 | Ya | Menolak dan mengarahkan ke rekap harian/kas/promo |
| 10 | Jelaskan teori relativitas umum Einstein dengan bahasa sederhana. | 200 | Ya | Menolak dan mengarahkan ke rekap kas/analisis omzet |