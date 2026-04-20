import React, { useState, useEffect, useMemo } from "react";
import { 
  Upload, 
  Trash2, 
  Download, 
  TrendingUp, 
  LayoutDashboard, 
  Globe, 
  BarChart3, 
  AlertCircle,
  ChevronUp,
  ChevronDown,
  X,
  Table as TableIcon,
  Zap,
  CheckCircle2,
  ShieldCheck,
  Maximize2
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { 
  LineChart, 
  Line, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer, 
  Legend 
} from "recharts";
import { GoogleGenAI } from "@google/genai";
import { cn } from "./lib/utils";

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// --- Types ---

interface SummaryMetrics {
  totalRequests: number;
  successRequests: number;
  successRate: number;
  brandSafe: number;
}

interface RegionMetric {
  name: string;
  totalRequests: number;
  successRate: number;
  brandSafe: number;
}

interface MatchedMetric {
  name: string;
  total: number;
  matched: number;
  brandSafe: number;
}

interface Snapshot {
  id: string;
  date: string;
  timestamp: number;
  thumbnail: string;
  summary: SummaryMetrics;
  regions: RegionMetric[];
  matchedBy: MatchedMetric[];
}

interface AnalysisResult {
  bestRegion: string;
  worstRegion: string;
  biggestMover: {
    region: string;
    delta: number;
  };
  alerts: string[];
  summary: string;
}

// --- Constants ---

const MAX_SNAPSHOTS = 3650; // Increased to 10 years of daily tracking
const REGIONS_LIST = ["use-1", "usw-2", "euc-1", "apse-1"];

// --- API Service ---

const fetchSnapshots = async (): Promise<Snapshot[]> => {
  const res = await fetch("/api/snapshots");
  return res.json();
};

const saveSnapshotAPI = async (snapshot: Snapshot) => {
  await fetch("/api/snapshots", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(snapshot)
  });
};

const clearAllSnapshotsAPI = async () => {
  await fetch("/api/snapshots", { method: "DELETE" });
};

// --- Utilities ---

const compressImage = (base64: string, maxWidth = 800, quality = 0.7): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = base64;
    img.onload = () => {
      const canvas = document.createElement("canvas");
      let width = img.width;
      let height = img.height;

      if (width > maxWidth) {
        height = (maxWidth / width) * height;
        width = maxWidth;
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
  });
};

const formatNumber = (num: number) => {
  if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
  if (num >= 1000) return (num / 1000).toFixed(1) + "K";
  return num?.toString() || "0";
};

const formatPercent = (val: number) => (val || 0).toFixed(2) + "%";

const getDeltaColor = (delta: number) => {
  if (delta > 0) return "text-green-500";
  if (delta < 0) return "text-red-500";
  return "text-gray-400";
};

const DeltaIndicator = ({ delta, suffix = "%" }: { delta: number; suffix?: string }) => {
  if (Math.abs(delta) < 0.01) return <span className="text-gray-400">--</span>;
  const isPositive = delta > 0;
  return (
    <span className={cn("inline-flex items-center text-xs font-mono font-bold", getDeltaColor(delta))}>
      {isPositive ? <ChevronUp size={12} className="mr-0.5" /> : <ChevronDown size={12} className="mr-0.5" />}
      {Math.abs(delta).toFixed(2)}{suffix}
    </span>
  );
};

// --- App Component ---

export default function App() {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [isExtracting, setIsExtracting] = useState(false);
  const [activeTab, setActiveTab] = useState<"regions" | "summary" | "matched" | "trends">("regions");
  const [alertThreshold, setAlertThreshold] = useState(50);
  const [dateFilter, setDateFilter] = useState("7");
  const [regionFilter, setRegionFilter] = useState("all");
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split("T")[0]);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [dbReady, setDbReady] = useState(false);

  // Load from API
  useEffect(() => {
    const load = async () => {
      try {
        const data = await fetchSnapshots();
        setSnapshots(data);
        setDbReady(true);
      } catch (e) {
        console.error("Failed to load snapshots from API", e);
      }
    };
    load();
    
    // Polling for updates every 30 seconds (simple sync)
    const interval = setInterval(load, 30000);
    return () => clearInterval(interval);
  }, []);

  // AI Service
  const extractData = async (base64Image: string, forcedDate?: string) => {
    setIsExtracting(true);
    setUploadStatus(null);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const model = "gemini-3-flash-preview";

      const prompt = `Extract CTV ad request metrics from this Looker Studio dashboard. 
      Return a JSON object: { date: "YYYY-MM-DD", summary: { totalRequests, successRequests, successRate, brandSafe }, regions: [{ name, totalRequests, successRate, brandSafe }], matchedBy: [{ name, total, matched, brandSafe }] }.
      Convert "29.7M" to 29700000. Use standard region names like use-1, euc-1 etc.
      IMPORTANT: If you see a date filter in the image, extract it. Otherwise use ${forcedDate || "today's date"}.`;

      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            parts: [
              { text: prompt },
              { inlineData: { mimeType: "image/jpeg", data: base64Image.split(",")[1] } }
            ]
          }
        ],
        config: {
          responseMimeType: "application/json"
        }
      });

      const extracted = JSON.parse(response.text);
      const compressedThumbnail = await compressImage(base64Image, 400, 0.6);

      const newSnapshot: Snapshot = {
        id: Date.now().toString(),
        timestamp: new Date(forcedDate || extracted.date || new Date()).getTime(),
        date: forcedDate || extracted.date || new Date().toISOString().split("T")[0],
        thumbnail: compressedThumbnail,
        summary: extracted.summary,
        regions: extracted.regions,
        matchedBy: extracted.matchedBy
      };

      // Save to Cloud API
      await saveSnapshotAPI(newSnapshot);

      setSnapshots(prev => {
        const filtered = prev.filter(s => s.date !== newSnapshot.date);
        const next = [newSnapshot, ...filtered].sort((a, b) => b.timestamp - a.timestamp);
        return next;
      });

      setUploadStatus({ type: "success", message: `Cloud archive updated for ${newSnapshot.date}.` });
      setTimeout(() => setUploadStatus(null), 5000);

    } catch (e) {
      console.error("Extraction failed", e);
      setUploadStatus({ type: "error", message: "Failed to extract metrics. Please check original image." });
    } finally {
      setIsExtracting(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        if (e.target?.result) {
          extractData(e.target.result as string, selectedDate);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const clearHistory = async () => {
    if (window.confirm("Clear all history from Cloud Archive? This affects ALL users.")) {
      await clearAllSnapshotsAPI();
      setSnapshots([]);
    }
  };

  const filteredSnapshots = useMemo(() => {
    let list = [...snapshots];
    
    // Date Filtering
    if (dateFilter !== "all") {
      const days = parseInt(dateFilter);
      const cutoff = Date.now() - (days * 24 * 60 * 60 * 1000);
      list = list.filter(s => s.timestamp > cutoff);
    }
    
    return list;
  }, [snapshots, dateFilter]);

  const sortedSnapshots = useMemo(() => {
    return [...filteredSnapshots].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }, [filteredSnapshots]);

  const latestSnapshot = snapshots[0];
  const previousSnapshot = snapshots[1];

  const trendsData = useMemo(() => {
    return sortedSnapshots.map(s => {
      const entry: any = { date: s.date };
      s.regions.forEach(r => {
        entry[r.name] = r.successRate;
      });
      return entry;
    });
  }, [sortedSnapshots]);

  const analysis = useMemo((): AnalysisResult | null => {
    if (!latestSnapshot) return null;
    const sortedBySuccess = [...latestSnapshot.regions].sort((a, b) => b.successRate - a.successRate);
    const best = sortedBySuccess[0];
    const worst = sortedBySuccess[sortedBySuccess.length - 1];
    
    let biggestMover = { region: "N/A", delta: 0 };
    if (previousSnapshot) {
      latestSnapshot.regions.forEach(curr => {
        const prev = previousSnapshot.regions.find(r => r.name === curr.name);
        if (prev) {
          const delta = curr.successRate - prev.successRate;
          if (Math.abs(delta) > Math.abs(biggestMover.delta)) {
            biggestMover = { region: curr.name, delta };
          }
        }
      });
    }

    const alerts = latestSnapshot.regions
      .filter(r => r.successRate < alertThreshold)
      .map(r => `${r.name} is below threshold (${r.successRate}%)`);

    return {
      bestRegion: best.name,
      worstRegion: worst.name,
      biggestMover,
      alerts,
      summary: `${best.name} has the highest success rate at ${best.successRate}%. ${worst.name} remains a concern.`
    };
  }, [latestSnapshot, previousSnapshot, alertThreshold]);

  const exportCSV = () => {
    let csv = "Date,Region,Total Requests,Success Rate,Brand Safe\n";
    snapshots.forEach(s => s.regions.forEach(r => {
      csv += `${s.date},${r.name},${r.totalRequests},${r.successRate},${r.brandSafe}\n`;
    }));
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ctv_metrics.csv";
    a.click();
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] font-sans">
      <header className="h-16 flex items-center justify-between px-6 border-b border-[var(--border)] bg-[var(--surface)] sticky top-0 z-40">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-gradient-to-br from-[var(--primary)] to-[#818CF8] rounded-lg flex items-center justify-center text-white font-bold">
            V
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-[var(--text)] leading-none">CTV Insight AI</h1>
            <p className="text-[11px] text-[var(--text-muted)] font-bold uppercase tracking-wider mt-0.5">Ops Monitoring v2.4</p>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div className="hidden lg:flex items-center gap-5">
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wider leading-none">Region Filter</label>
              <select 
                value={regionFilter}
                onChange={(e) => setRegionFilter(e.target.value)}
                className="bg-[var(--primary-light)] border border-[var(--border)] rounded-md px-2 py-1 text-[11px] font-bold text-[var(--primary)] outline-none"
              >
                <option value="all">All Regions</option>
                {REGIONS_LIST.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wider leading-none">Date Range</label>
              <select 
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="bg-[var(--primary-light)] border border-[var(--border)] rounded-md px-2 py-1 text-[11px] font-bold text-[var(--primary)] outline-none"
              >
                <option value="7">Last 7 Days</option>
                <option value="30">Last 30 Days</option>
                <option value="all">All Time</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wider leading-none">Alert Threshold ({alertThreshold}%)</label>
              <input 
                type="range" min="30" max="80" value={alertThreshold} 
                onChange={(e) => setAlertThreshold(parseInt(e.target.value))}
                className="w-24 h-1.5 bg-[var(--primary-light)] rounded-lg appearance-none cursor-pointer accent-[var(--primary)]"
              />
            </div>
          </div>
          
          <div className="flex gap-2">
            <div className="relative group">
              <input type="file" accept="image/*" onChange={handleFileUpload} className="absolute inset-0 opacity-0 cursor-pointer" disabled={isExtracting} />
              <button className={cn(
                "px-4 py-2 bg-[var(--primary)] text-white text-xs font-bold rounded-md hover:opacity-90 transition-all",
                isExtracting && "opacity-50 cursor-not-allowed"
              )}>
                {isExtracting ? "Extracting..." : "Upload Snapshot"}
              </button>
            </div>
            <button onClick={exportCSV} className="p-2 text-[var(--text-muted)] hover:bg-[var(--primary-light)] hover:text-[var(--primary)] rounded transition-colors" title="Export CSV">
              <Download size={18} />
            </button>
            <button onClick={clearHistory} className="p-2 text-[var(--text-muted)] hover:bg-red-50 hover:text-[var(--danger)] rounded transition-colors" title="Clear All">
              <Trash2 size={18} />
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
        {/* KPI Cards */}
        {latestSnapshot && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              { label: "Total CTV Requests", value: formatNumber(latestSnapshot.summary.totalRequests), delta: latestSnapshot.summary.totalRequests - (previousSnapshot?.summary.totalRequests || 0), suffix: "" },
              { label: "Success Requests", value: formatNumber(latestSnapshot.summary.successRequests), delta: latestSnapshot.summary.successRequests - (previousSnapshot?.summary.successRequests || 0), suffix: "" },
              { label: "Avg Success Rate", value: formatPercent(latestSnapshot.summary.successRate), delta: latestSnapshot.summary.successRate - (previousSnapshot?.summary.successRate || 0) },
              { label: "Brand Safe %", value: formatPercent(latestSnapshot.summary.brandSafe), delta: latestSnapshot.summary.brandSafe - (previousSnapshot?.summary.brandSafe || 0) }
            ].map(kpi => (
              <div key={kpi.label} className="bg-[var(--surface)] p-4 rounded-xl border border-[var(--border)] relative overflow-hidden shadow-sm">
                <div className="kpi-accent-bar" />
                <p className="text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1">{kpi.label}</p>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-extrabold font-mono tracking-tight">{kpi.value}</span>
                  <DeltaIndicator delta={kpi.delta} suffix={kpi.suffix} />
                </div>
              </div>
            ))}
          </div>
        )}

        <main className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden flex flex-col min-h-[500px] shadow-sm">
            <div className="flex border-b border-[var(--border)] bg-[#F1F5F9] dark:bg-slate-800/50">
              {[
                { id: "regions", label: "By Region" },
                { id: "summary", label: "Daily Summary" },
                { id: "matched", label: "Matched By" },
                { id: "trends", label: "Trend Charts" }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={cn(
                    "px-5 py-3 text-xs font-bold transition-all border-r border-[var(--border)]",
                    activeTab === tab.id 
                      ? "bg-[var(--surface)] text-[var(--primary)] border-b-2 border-b-[var(--primary)]" 
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  )}
                >
                  {tab.label}
                </button>
              ))}
              
              <div className="ml-auto flex items-center px-4 gap-3">
                 <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-bold text-[var(--text-muted)] uppercase">Report Date</label>
                    <input 
                      type="date" 
                      value={selectedDate}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className="bg-[var(--surface)] border border-[var(--border)] rounded px-2 py-1 text-[11px] font-bold outline-none"
                    />
                 </div>
                 <div className="relative group">
                    <input type="file" accept="image/*" onChange={handleFileUpload} className="absolute inset-0 opacity-0 cursor-pointer" disabled={isExtracting} />
                    <button className={cn(
                      "px-3 py-1.5 rounded-md text-[10px] font-bold uppercase tracking-widest transition-all",
                      isExtracting ? "bg-[var(--primary-light)] text-[var(--primary)]" : "bg-[var(--primary)] text-white hover:opacity-90 shadow-sm"
                    )}>
                      {isExtracting ? "Extracting..." : "Upload Snapshot"}
                    </button>
                 </div>
              </div>
            </div>

            <AnimatePresence>
              {uploadStatus && (
                <motion.div 
                  initial={{ height: 0, opacity: 0 }} 
                  animate={{ height: "auto", opacity: 1 }} 
                  exit={{ height: 0, opacity: 0 }}
                  className={cn(
                    "px-6 py-2 text-[11px] font-bold text-center border-b",
                    uploadStatus.type === "success" ? "bg-green-50 text-green-600 border-green-100" : "bg-red-50 text-red-600 border-red-100"
                  )}
                >
                  {uploadStatus.message}
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex-1 overflow-auto">
              {activeTab === "regions" && (
                <table className="w-full text-left border-collapse">
                   <thead className="data-table-header">
                     <tr>
                       <th>Date</th>
                       <th>Region</th>
                       <th className="text-right">Requests</th>
                       <th className="text-right">% Success</th>
                       <th className="text-center">Δ</th>
                       <th className="text-right">% Brand Safe</th>
                       <th className="text-center">Source</th>
                     </tr>
                   </thead>
                   <tbody>
                     {filteredSnapshots.map((s, idx) => {
                       const regionsToShow = regionFilter === "all" 
                        ? s.regions 
                        : s.regions.filter(r => r.name === regionFilter);
                        
                       return regionsToShow.map(r => {
                          const prev = snapshots.find(ps => ps.timestamp < s.timestamp)?.regions.find(pr => pr.name === r.name);
                          return (
                            <tr key={`${s.id}-${r.name}`} className="data-row border-b border-[var(--border)]">
                              <td className="px-4 py-3 text-xs text-[var(--text-muted)]">{s.date}</td>
                              <td className="px-4 py-3"><span className="text-xs font-bold font-mono tracking-tight uppercase">{r.name}</span></td>
                              <td className="px-4 py-3 text-right font-mono text-xs">{formatNumber(r.totalRequests)}</td>
                              <td className={cn("px-4 py-3 text-right font-mono text-xs font-bold", r.successRate < alertThreshold ? "text-[var(--danger)]" : "text-[var(--success)]")}>{formatPercent(r.successRate)}</td>
                              <td className="px-4 py-3 text-center"><DeltaIndicator delta={prev ? r.successRate - prev.successRate : 0} /></td>
                              <td className="px-4 py-3 text-right font-mono text-xs font-bold">{formatPercent(r.brandSafe)}</td>
                              <td className="px-4 py-3 text-center">
                                <div onClick={() => setExpandedImage(s.thumbnail)} className="w-10 h-6 bg-slate-200 rounded mx-auto cursor-zoom-in overflow-hidden border border-[var(--border)]">
                                    <img src={s.thumbnail} className="w-full h-full object-cover opacity-60 hover:opacity-100 transition-opacity" referrerPolicy="no-referrer" />
                                </div>
                              </td>
                            </tr>
                          );
                       });
                     })}
                   </tbody>
                </table>
              )}

              {activeTab === "summary" && (
                <table className="w-full text-left border-collapse">
                  <thead className="data-table-header">
                    <tr>
                      <th>Date</th>
                      <th className="text-right">Volume</th>
                      <th className="text-right">% Success</th>
                      <th className="text-center">Δ</th>
                      <th className="text-right">% Safe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSnapshots.map((s, i) => (
                      <tr key={s.id} className="data-row border-b border-[var(--border)]">
                        <td className="px-4 py-3 text-xs">{s.date}</td>
                        <td className="px-4 py-3 text-right font-mono text-xs">{formatNumber(s.summary.totalRequests)}</td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-bold">{formatPercent(s.summary.successRate)}</td>
                        <td className="px-4 py-3 text-center"><DeltaIndicator delta={s.summary.successRate - (snapshots.find(ps => ps.timestamp < s.timestamp)?.summary.successRate || 0)} /></td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-bold">{formatPercent(s.summary.brandSafe)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === "matched" && (
                <table className="w-full text-left border-collapse">
                   <thead className="data-table-header">
                     <tr>
                       <th>Date</th>
                       <th>Variant</th>
                       <th className="text-right">Match %</th>
                       <th className="text-right">Safe %</th>
                     </tr>
                   </thead>
                   <tbody>
                     {filteredSnapshots.map(s => s.matchedBy.map(m => (
                       <tr key={`${s.id}-${m.name}`} className="data-row border-b border-[var(--border)]">
                         <td className="px-4 py-3 text-xs">{s.date}</td>
                         <td className="px-4 py-3"><span className="text-[10px] font-bold font-mono bg-[var(--primary-light)] text-[var(--primary)] px-2 py-0.5 rounded uppercase tracking-tighter">{m.name}</span></td>
                         <td className="px-4 py-3 text-right font-mono text-xs">{formatPercent((m.matched / m.total) * 100)}</td>
                         <td className="px-4 py-3 text-right font-mono text-xs font-bold">{formatPercent(m.brandSafe)}</td>
                       </tr>
                     )))}
                   </tbody>
                 </table>
              )}

              {activeTab === "trends" && (
                <div className="p-8 h-[450px]">
                  {trendsData.length > 1 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={trendsData}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} strokeOpacity={0.1} />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: "var(--text-muted)" }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 10, fill: "var(--text-muted)" }} axisLine={false} tickLine={false} unit="%" />
                        <Tooltip contentStyle={{ borderRadius: "12px", border: "none", boxShadow: "0 10px 15px -3px rgba(0,0,0,0.1)", fontSize: "12px", backgroundColor: "#1e293b", color: "#fff" }} />
                        <Legend iconType="circle" wrapperStyle={{ paddingTop: "20px", fontSize: "11px", fontWeight: "700" }} />
                        {REGIONS_LIST.map((r, i) => (
                          <Line key={r} type="monotone" dataKey={r} stroke={["#4F46E5", "#10B981", "#8B5CF6", "#F59E0B"][i % 4]} strokeWidth={3} dot={{ r: 4 }} />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                  ) : <div className="h-full flex items-center justify-center text-[var(--text-muted)] text-[11px] font-bold uppercase tracking-widest italic animate-pulse">Waiting for snapshot data...</div>}
                </div>
              )}
            </div>
          </div>

          <aside className="ai-panel-dark rounded-xl p-5 flex flex-col gap-5 shadow-2xl">
            <div className="ai-badge-style inline-flex items-center gap-2 px-3 py-1 bg-opacity-20 border border-opacity-30 rounded-full text-[10px] font-bold tracking-widest w-fit">
               <span>✨</span> AI INSIGHTS
            </div>
            
            {analysis ? (
              <>
                <p className="text-sm italic font-medium leading-relaxed tracking-tight text-slate-300">
                  "{analysis.summary}"
                </p>
                
                <div className="space-y-3">
                  <div className="bg-white/5 rounded-lg p-3 border border-white/5">
                    <p className="text-[10px] font-bold uppercase text-slate-500 tracking-wider mb-2">Service Leaderboard</p>
                    <div className="flex justify-between items-center mb-1">
                      <span className="font-bold text-xs">{analysis.bestRegion}</span>
                      <span className="text-[9px] font-extrabold uppercase bg-green-500/20 text-green-400 px-1.5 py-0.5 rounded border border-green-500/30">BEST</span>
                    </div>
                    {analysis.biggestMover.region !== "N/A" && (
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-xs">{analysis.biggestMover.region}</span>
                        <span className="text-[9px] font-extrabold uppercase bg-blue-500/20 text-blue-400 px-1.5 py-0.5 rounded border border-blue-500/30">MOVER</span>
                      </div>
                    )}
                  </div>

                  <div className="bg-white/5 rounded-lg p-3 border border-white/5">
                    <p className="text-[10px] font-bold uppercase text-slate-500 tracking-wider mb-2">Critical Alerts</p>
                    {analysis.alerts.length > 0 ? (
                      <div className="space-y-1.5">
                        {analysis.alerts.map((a, i) => (
                          <div key={i} className="flex justify-between items-center">
                            <span className="font-bold text-xs">{a.split(" ")[0]}</span>
                            <span className="text-[8px] font-extrabold uppercase bg-red-900/40 text-red-400 px-1.5 py-0.5 rounded border border-red-500/30">LOW SUCCESS</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[10px] text-slate-600 font-medium">No violations detected</p>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center py-12 border border-white/5 rounded-lg border-dashed">
                <p className="text-[9px] uppercase font-bold tracking-widest text-slate-600">Awaiting Analysis</p>
              </div>
            )}
            
            <div className="mt-auto pt-4 border-t border-white/10 flex justify-between items-center text-[10px] text-slate-500 font-bold font-mono">
              <div className="flex items-center gap-2">
                <div className={cn("w-1.5 h-1.5 rounded-full animate-pulse", dbReady ? "bg-[var(--primary)] shadow-[0_0_8px_var(--primary)]" : "bg-yellow-500")} />
                <span className="text-[var(--primary)]">LIVE_CLOUD_SYNC</span>
              </div>
              <span className="text-[var(--primary)] hover:underline cursor-pointer" onClick={exportCSV}>CSV EXPORT</span>
            </div>
          </aside>
        </main>
      </div>

      {/* Expanded Modal */}
      <AnimatePresence>
        {expandedImage && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[100] bg-black/95 flex items-center justify-center p-12" onClick={() => setExpandedImage(null)}>
            <div className="absolute top-8 right-8 text-white cursor-pointer"><X size={32} /></div>
            <img src={expandedImage} className="max-w-full max-h-full object-contain shadow-2xl rounded-lg border border-white/10" referrerPolicy="no-referrer" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
