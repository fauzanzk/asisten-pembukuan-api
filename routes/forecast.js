import { Router } from "express";
import { pool } from "../db.js";

const router = Router();
const FORECAST_API_URL =
  process.env.FORECAST_API_URL ||
  "https://web-production-3699fe4b.up.railway.app";

/**
 * 1. GET /api/forecast/health
 * Cek apakah server & model FastAPI di Railway sedang aktif
 */
router.get("/health", async (_req, res) => {
  try {
    const response = await fetch(`${FORECAST_API_URL}/health`);
    const data = await response.json();
    return res.status(response.status).json(data);
  } catch (err) {
    return res.status(503).json({
      status: "error",
      message: "Layanan perkiraan sedang tidak tersedia.",
    });
  }
});

/**
 * 2. GET /api/forecast/default
 * Prediksi 7 hari menggunakan data contoh bawaan API
 * Query opsional: ?rain=0,1,0,0,0,0,0&libur_kuliah=0,0,0,0,0,0,0&closed=0,0,0,0,0,0,0
 */
router.get("/default", async (req, res) => {
  try {
    const query = new URLSearchParams();
    if (req.query.rain) query.set("rain", req.query.rain);
    if (req.query.libur_kuliah)
      query.set("libur_kuliah", req.query.libur_kuliah);
    if (req.query.closed) query.set("closed", req.query.closed);

    const qs = query.toString() ? `?${query.toString()}` : "";
    const response = await fetch(`${FORECAST_API_URL}/forecast/default${qs}`);
    const data = await response.json();

    return res.status(response.status).json(data);
  } catch (err) {
    return res.status(503).json({
      status: "error",
      message: "Gagal menghubungi layanan perkiraan penjualan.",
    });
  }
});

/**
 * 3. POST /api/forecast
 * Mengirim 7 hari terakhir (dari body frontend atau otomatis dari PostgreSQL) ke Railway
 * Body opsional: { history: [...], future_conditions: [...] }
 */
router.post("/", async (req, res) => {
  try {
    let { history, future_conditions } = req.body ?? {};

    // Jika frontend/Postman tidak mengirim `history`, ambil 7 hari terakhir dari PostgreSQL
    if (!history || !Array.isArray(history) || history.length === 0) {
      const { rows } = await pool.query(`
        SELECT
          TO_CHAR(tanggal, 'YYYY-MM-DD') AS tanggal,
          COALESCE(total_sistem, 0)::int AS total_penjualan,
          CASE WHEN COALESCE(hari_hujan, false) THEN 1 ELSE 0 END AS hari_hujan,
          CASE WHEN COALESCE(libur_kuliah, false) THEN 1 ELSE 0 END AS libur_kuliah,
          CASE
            WHEN LOWER(TRIM(COALESCE(status_tutup, ''))) IN ('true', 't', '1', 'ya', 'yes', 'tutup', 'closed')
            THEN 1 ELSE 0
          END AS is_closed
        FROM rekap_harian
        ORDER BY tanggal DESC
        LIMIT 7
      `);

      if (rows.length === 0) {
        return res.status(404).json({
          status: "error",
          message:
            "Tidak ada data rekap_harian di database untuk dijadikan history.",
        });
      }

      history = rows.reverse(); // wajib urut dari tanggal paling lama -> terbaru
    }

    const payload = { history };
    if (future_conditions) {
      payload.future_conditions = future_conditions;
    }

    const response = await fetch(`${FORECAST_API_URL}/forecast`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    // Teruskan status 400/422 beserta pesan error dari FastAPI jika input tidak valid
    if (!response.ok) {
      return res.status(response.status).json(data);
    }

    return res.json(data);
  } catch (err) {
    console.error("Error pada /api/forecast:", err);
    return res.status(503).json({
      status: "error",
      message:
        "Layanan perkiraan sedang tidak tersedia atau server belum siap.",
      detail: err.message,
    });
  }
});

export default router;
