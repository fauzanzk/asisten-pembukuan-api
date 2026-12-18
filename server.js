import express from "express";
import dotenv from "dotenv";
import { pool } from "./db.js";
import geminiRouter from "./routes/gemini.js";
import forecastRouter from "./routes/forecast.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch (err) {
    res.status(500).json({ status: "error", database: err.message });
  }
});

app.use("/api/gemini", geminiRouter);
app.use("/api/forecast", forecastRouter);

app.listen(PORT, () => {
  console.log(`Server berjalan di http://localhost:${PORT}`);
});
