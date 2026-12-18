import { Router } from "express";
import { GoogleGenAI, Type } from "@google/genai";
import { pool } from "../db.js";

const router = Router();
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const tools = [
  {
    functionDeclarations: [
      {
        name: "getRingkasanPenjualanPeriode",
        description:
          "Mengambil total omzet, jumlah transaksi selesai, dan total porsi terjual dalam rentang tanggal tertentu (YYYY-MM-DD).",
        parameters: {
          type: Type.OBJECT,
          properties: {
            tanggalMulai: {
              type: Type.STRING,
              description: "Tanggal awal format YYYY-MM-DD",
            },
            tanggalAkhir: {
              type: Type.STRING,
              description: "Tanggal akhir format YYYY-MM-DD",
            },
          },
          required: ["tanggalMulai", "tanggalAkhir"],
        },
      },
      {
        name: "getMenuTerlaris",
        description:
          "Mengambil daftar menu dan topping terlaris berdasarkan total porsi atau pendapatan pada rentang tanggal opsional.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            tanggalMulai: {
              type: Type.STRING,
              description: "Opsional, YYYY-MM-DD",
            },
            tanggalAkhir: {
              type: Type.STRING,
              description: "Opsional, YYYY-MM-DD",
            },
            limit: {
              type: Type.INTEGER,
              description: "Jumlah baris maksimal, default 5",
            },
          },
        },
      },
      {
        name: "getRekapHarianDanSelisih",
        description:
          "Mengecek rekap harian, status data (lengkap, tutup, hilang, sebagian), hari hujan, libur kuliah, dan selisih uang kas.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            tanggalMulai: {
              type: Type.STRING,
              description: "Tanggal awal format YYYY-MM-DD",
            },
            tanggalAkhir: {
              type: Type.STRING,
              description: "Tanggal akhir format YYYY-MM-DD",
            },
            hanyaAdaSelisih: {
              type: Type.BOOLEAN,
              description:
                "Jika true, hanya tampilkan hari yang selisihnya tidak 0",
            },
          },
          required: ["tanggalMulai", "tanggalAkhir"],
        },
      },
    ],
  },
];

async function executeTool(name, args) {
  switch (name) {
    case "getRingkasanPenjualanPeriode": {
      const { tanggalMulai, tanggalAkhir } = args;
      const res = await pool.query(
        `SELECT
           COUNT(*)::int AS jumlah_transaksi,
           COALESCE(SUM(jumlah), 0)::int AS total_porsi,
           COALESCE(SUM(total), 0)::bigint AS total_omzet
         FROM transaksi
         WHERE status = 'selesai'
           AND tanggal BETWEEN $1::date AND $2::date`,
        [tanggalMulai, tanggalAkhir],
      );
      return res.rows[0];
    }

    case "getMenuTerlaris": {
      const { tanggalMulai, tanggalAkhir, limit = 5 } = args;
      const conditions = [`t.status = 'selesai'`];
      const params = [];

      if (tanggalMulai && tanggalAkhir) {
        params.push(tanggalMulai, tanggalAkhir);
        conditions.push(
          `t.tanggal BETWEEN $${params.length - 1}::date AND $${params.length}::date`,
        );
      }

      params.push(limit);
      const res = await pool.query(
        `SELECT
           m.nama AS nama_menu,
           COALESCE(tp.nama, 'Tanpa Topping') AS topping,
           SUM(t.jumlah)::int AS total_porsi,
           SUM(t.total)::bigint AS total_pendapatan
         FROM transaksi t
         JOIN menu m ON m.id = t.menu_id
         LEFT JOIN topping tp ON tp.id = t.topping_id
         WHERE ${conditions.join(" AND ")}
         GROUP BY m.nama, tp.nama
         ORDER BY total_porsi DESC, total_pendapatan DESC
         LIMIT $${params.length}`,
        params,
      );
      return res.rows;
    }

    case "getRekapHarianDanSelisih": {
      const { tanggalMulai, tanggalAkhir, hanyaAdaSelisih = false } = args;
      const conditions = [`tanggal BETWEEN $1::date AND $2::date`];
      const params = [tanggalMulai, tanggalAkhir];

      if (hanyaAdaSelisih) {
        conditions.push(`COALESCE(selisih, 0) <> 0`);
      }

      const res = await pool.query(
        `SELECT
           tanggal::text,
           total_sistem,
           uang_hitungan,
           selisih,
           status_tutup,
           hari_hujan,
           status_data,
           libur_kuliah
         FROM rekap_harian
         WHERE ${conditions.join(" AND ")}
         ORDER BY tanggal ASC`,
        params,
      );
      return res.rows;
    }

    default:
      throw new Error(`Tool tidak dikenal: ${name}`);
  }
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateContentWithRetry(params, maxRetries = 4) {
  let attempt = 0;

  while (true) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      const status = err?.status ?? err?.error?.code;
      const isRetryable = status === 503 || status === 429;

      if (!isRetryable || attempt >= maxRetries) {
        throw err;
      }

      const backoffMs = Math.min(1000 * 2 ** attempt, 8000);
      const jitterMs = Math.floor(Math.random() * 300);
      attempt += 1;

      console.warn(
        `Gemini API sibuk (HTTP ${status}), retry ke-${attempt}/${maxRetries} dalam ${backoffMs + jitterMs}ms...`,
      );
      await sleep(backoffMs + jitterMs);
    }
  }
}

router.post("/", async (req, res) => {
  try {
    const { prompt, history = [] } = req.body ?? {};
    if (!prompt || typeof prompt !== "string") {
      return res
        .status(400)
        .json({ error: 'Field "prompt" wajib diisi berupa teks.' });
    }

    const contents = [...history, { role: "user", parts: [{ text: prompt }] }];

    const systemInstruction = `Kamu adalah asisten pembukuan UMKM Pisang Keju Kaisar.
Jawab dalam bahasa Indonesia yang jelas, ringkas, dan akurat berdasarkan hasil query database.
Format nominal Rupiah dengan rapi (contoh: Rp1.250.000).
Jika ada data rekap_harian dengan status_data selain 'lengkap' ('hilang', 'sebagian', 'tutup'), sertakan catatan tersebut.`;

    while (true) {
      const response = await generateContentWithRetry({
        model: "gemini-3.8-flash",
        contents,
        config: {
          systemInstruction,
          tools,
          temperature: 0.2,
        },
      });

      const candidate = response.candidates?.[0];
      const modelParts = candidate?.content?.parts ?? [];
      const functionCalls = modelParts.filter((p) => p.functionCall);

      if (functionCalls.length === 0) {
        const updatedHistory = [
          ...contents,
          { role: "model", parts: modelParts },
        ];

        return res.json({
          reply: response.text,
          history: updatedHistory,
        });
      }

      contents.push({ role: "model", parts: modelParts });

      const responseParts = [];
      for (const part of functionCalls) {
        const { name, args } = part.functionCall;
        const output = await executeTool(name, args ?? {});
        responseParts.push({
          functionResponse: {
            name,
            response: { output },
          },
        });
      }

      contents.push({ role: "user", parts: responseParts });
    }
  } catch (error) {
    console.error("Error pada /api/gemini:", error);
    return res.status(500).json({
      error: "Gagal memproses permintaan asisten Gemini.",
      detail: error.message,
    });
  }
});

export default router;
