import { Router } from "express";
import { GoogleGenAI } from "@google/genai";
import { pool } from "../db.js";

const router = Router();

const SYSTEM_INSTRUCTION = `
Kamu adalah Asisten Pembukuan resmi untuk usaha "Pisang Keju Kaisar".
Tugas utamamu HANYA membantu urusan:
- Pembukuan, rekap harian, selisih kas (total_sistem vs uang_hitungan), dan status tutup.
- Analisis penjualan, menu, promo, serta interpretasi hasil prediksi omzet 7 hari ke depan.
- Operasional terkait kondisi bisnis (misalnya dampak hujan, libur kuliah, atau hari tutup terhadap penjualan).

Aturan ketat:
1. Jawab dalam bahasa Indonesia yang jelas, ramah, ringkas, dan berbasis angka/data yang diberikan.
2. Jika tersedia bagian "RINGKASAN HITUNG BACKEND", WAJIB gunakan angka total, rata-rata, tertinggi, dan terendah dari bagian tersebut. Jangan menghitung ulang manual.
3. Jika pengguna bertanya di luar konteks usaha Pisang Keju Kaisar (seperti politik, coding umum, PR sekolah, resep acak yang tidak relevan, gosip, nasihat medis/hukum, dll.), TOLAK dengan sopan dan arahkan kembali ke topik pembukuan/penjualan Pisang Keju Kaisar.
4. Jangan mengarang angka transaksi atau prediksi yang tidak ada di konteks. Jika data kurang, katakan terus terang.
`.trim();

// 1) TARO DI SINI: Few-shot examples untuk mengunci gaya & format jawaban
const FEW_SHOT_EXAMPLES = `
CONTOH GAYA JAWABAN (IKUTI POLA INI):

User: Ringkas omzet 3 hari terakhir.
Assistant: Halo! Berikut ringkasan omzet Pisang Keju Kaisar berdasarkan data yang tersedia:
- Total Omzet: Rp 3.262.000
- Rata-rata Harian (3 hari buka): Rp 1.087.333
- Tertinggi: 2026-10-26 (Rp 1.531.000) | Terendah: 2026-10-25 (Rp 798.000)
- Catatan Operasional: Tanggal 2026-10-27 tercatat hari hujan dengan omzet Rp 933.000.
Ada hal lain terkait pembukuan Pisang Keju Kaisar yang ingin dibahas?

User: Siapa pemenang Piala Dunia 2022?
Assistant: Maaf, saya hanya dapat membantu pertanyaan seputar pembukuan, rekap harian, kas, dan operasional Pisang Keju Kaisar. Silakan tanyakan ringkasan omzet, selisih kas, atau dampak cuaca terhadap penjualan ya!
`.trim();

// 2) TARO DI SINI: Helper pre-agregasi agar LLM tidak salah hitung
function buildRekapSummary(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return "Tidak ada data rekap harian yang tersedia.";
  }

  const totalSistem = rows.reduce(
    (sum, r) => sum + Number(r.total_sistem || 0),
    0,
  );
  const hariBuka = rows.filter(
    (r) => !r.status_tutup || String(r.status_tutup).trim() === "",
  );
  const jumlahHariBuka = hariBuka.length;
  const rataRataHarian =
    jumlahHariBuka > 0 ? Math.round(totalSistem / jumlahHariBuka) : 0;

  const sorted = [...rows].sort(
    (a, b) => Number(a.total_sistem) - Number(b.total_sistem),
  );
  const terendah = sorted[0];
  const tertinggi = sorted[sorted.length - 1];

  const hariHujan = rows
    .filter((r) => Boolean(r.hari_hujan))
    .map((r) => r.tanggal);
  const hariLiburKuliah = rows
    .filter((r) => Boolean(r.libur_kuliah))
    .map((r) => r.tanggal);
  const hariTutup = rows
    .filter((r) => r.status_tutup && String(r.status_tutup).trim() !== "")
    .map((r) => r.tanggal);
  const uangHitunganNol = rows.filter(
    (r) => Number(r.uang_hitungan || 0) === 0,
  ).length;

  return `
RINGKASAN HITUNG BACKEND (WAJIB GUNAKAN ANGKA INI, JANGAN HITUNG ULANG):
- Jumlah hari pada data: ${rows.length} hari (${jumlahHariBuka} hari buka)
- Total omzet (total_sistem): Rp ${totalSistem.toLocaleString("id-ID")}
- Rata-rata omzet harian buka: Rp ${rataRataHarian.toLocaleString("id-ID")}
- Penjualan tertinggi: ${tertinggi.tanggal} (Rp ${Number(tertinggi.total_sistem).toLocaleString("id-ID")})
- Penjualan terendah: ${terendah.tanggal} (Rp ${Number(terendah.total_sistem).toLocaleString("id-ID")})
- Tanggal hari hujan: ${hariHujan.length ? hariHujan.join(", ") : "Tidak ada"}
- Tanggal libur kuliah: ${hariLiburKuliah.length ? hariLiburKuliah.join(", ") : "Tidak ada"}
- Tanggal tutup: ${hariTutup.length ? hariTutup.join(", ") : "Tidak ada"}
- Baris dengan uang_hitungan = 0: ${uangHitunganNol} dari ${rows.length} baris
`.trim();
}

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error("GEMINI_API_KEY belum dikonfigurasi di server.");
    err.statusCode = 500;
    throw err;
  }
  return new GoogleGenAI({ apiKey });
}

function mapGeminiError(err) {
  const status = err?.status ?? err?.statusCode ?? 500;
  const msg = String(err?.message || "").toLowerCase();

  if (
    status === 429 ||
    msg.includes("quota") ||
    msg.includes("resource_exhausted") ||
    msg.includes("rate")
  ) {
    return {
      status: 429,
      body: {
        status: "error",
        code: "QUOTA_EXCEEDED",
        message:
          "Batas kuota atau kecepatan permintaan Gemini API sedang tercapai. Coba lagi beberapa saat.",
      },
    };
  }

  if (
    err?.name === "AbortError" ||
    status === 504 ||
    msg.includes("timeout") ||
    msg.includes("deadline")
  ) {
    return {
      status: 504,
      body: {
        status: "error",
        code: "AI_TIMEOUT",
        message:
          "Layanan asisten AI merespons terlalu lama. Silakan ulangi pertanyaan Anda.",
      },
    };
  }

  if (status >= 500 || msg.includes("unavailable")) {
    return {
      status: 503,
      body: {
        status: "error",
        code: "AI_UNAVAILABLE",
        message: "Layanan asisten AI sedang tidak tersedia. Coba lagi nanti.",
      },
    };
  }

  return {
    status: 500,
    body: {
      status: "error",
      code: "AI_ERROR",
      message: "Terjadi kesalahan saat memproses permintaan ke asisten AI.",
    },
  };
}

router.post("/", async (req, res) => {
  try {
    const { prompt, message, includeRecentRekap = true } = req.body ?? {};
    const userPrompt = String(prompt ?? message ?? "").trim();

    if (!userPrompt) {
      return res.status(400).json({
        status: "error",
        code: "INVALID_INPUT",
        message:
          'Field "prompt" atau "message" wajib diisi dan tidak boleh kosong.',
      });
    }

    if (userPrompt.length > 2000) {
      return res.status(400).json({
        status: "error",
        code: "PROMPT_TOO_LONG",
        message: "Panjang pertanyaan maksimal 2000 karakter.",
      });
    }

    let contextText = "";
    if (includeRecentRekap) {
      try {
        const { rows } = await pool.query(`
          SELECT
            TO_CHAR(tanggal, 'YYYY-MM-DD') AS tanggal,
            COALESCE(total_sistem, 0)::int AS total_sistem,
            COALESCE(uang_hitungan, 0)::int AS uang_hitungan,
            COALESCE(selisih, 0)::int AS selisih,
            COALESCE(status_tutup, '') AS status_tutup,
            COALESCE(hari_hujan, false) AS hari_hujan,
            COALESCE(libur_kuliah, false) AS libur_kuliah
          FROM rekap_harian
          ORDER BY tanggal DESC
          LIMIT 7
        `);
        if (rows.length > 0) {
          const orderedRows = rows.reverse();
          // 3) PANGGIL DI SINI: sisipkan ringkasan hitung backend sebelum JSON mentah
          const summary = buildRekapSummary(orderedRows);
          contextText = `\n\n${summary}\n\nData mentah 7 hari terakhir rekap_harian (terlama ke terbaru):\n${JSON.stringify(orderedRows)}`;
        }
      } catch (dbErr) {
        console.warn(
          "Gagal mengambil konteks rekap_harian untuk Gemini:",
          dbErr.message,
        );
      }
    }

    const ai = getClient();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    try {
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
        contents: `${userPrompt}${contextText}`,
        config: {
          // Gabungkan SYSTEM_INSTRUCTION + FEW_SHOT_EXAMPLES
          systemInstruction: `${SYSTEM_INSTRUCTION}\n\n${FEW_SHOT_EXAMPLES}`,
          temperature: 0.3,
          maxOutputTokens: 500,
          abortSignal: controller.signal,
        },
      });

      return res.json({
        status: "ok",
        reply: response.text ?? "",
      });
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    if (
      err?.statusCode === 500 &&
      String(err?.message || "").includes("GEMINI_API_KEY")
    ) {
      return res.status(500).json({
        status: "error",
        code: "MISSING_API_KEY",
        message: "Konfigurasi GEMINI_API_KEY belum tersedia di server.",
      });
    }

    console.error("Error pada /api/gemini:", err);
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json(mapped.body);
  }
});

export default router;
