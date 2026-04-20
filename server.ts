import express from "express";
import { createServer as createViteServer } from "vite";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_FILE = path.join(__dirname, "snapshots.json");

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: "10mb" }));

  // Load snapshots from file
  const loadSnapshots = async () => {
    try {
      const data = await fs.readFile(DATA_FILE, "utf-8");
      return JSON.parse(data);
    } catch (e) {
      return [];
    }
  };

  // Save snapshots to file
  const saveSnapshots = async (snapshots: any[]) => {
    await fs.writeFile(DATA_FILE, JSON.stringify(snapshots, null, 2));
  };

  // --- API Routes ---

  app.get("/api/snapshots", async (req, res) => {
    const snapshots = await loadSnapshots();
    res.json(snapshots);
  });

  app.post("/api/snapshots", async (req, res) => {
    const newSnapshot = req.body;
    const snapshots = await loadSnapshots();
    
    // De-duplicate by date
    const filtered = snapshots.filter((s: any) => s.date !== newSnapshot.date);
    const updated = [newSnapshot, ...filtered].sort((a, b) => b.timestamp - a.timestamp).slice(0, 365);
    
    await saveSnapshots(updated);
    res.json(newSnapshot);
  });

  app.delete("/api/snapshots", async (req, res) => {
    await saveSnapshots([]);
    res.json({ success: true });
  });

  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // --- Vite Middleware ---

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*all", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
