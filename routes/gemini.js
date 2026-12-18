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
2. Jika pengguna bertanya di luar konteks usaha Pisang Keju Kaisar (seperti politik, coding umum, PR sekolah, resep acak yang tidak relevan, gosip, nasihat medis/hukum, dll.), TOLAK dengan sopan dan arahkan kembali ke topik pembukuan/penjualan Pisang Keju Kaisar.
3. Jangan mengarang angka transaksi atau prediksi yang tidak ada di konteks. Jika data kurang, katakan terus terang.
`.trim();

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
          contextText = `\n\nRingkasan 7 hari terakhir rekap_harian (terlama ke terbaru):\n${JSON.stringify(rows.reverse())}`;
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
        model: process.env.GEMINI_MODEL || "gemini-2.5-flash-lite",
        contents: `${userPrompt}${contextText}`,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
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
