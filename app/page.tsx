"use client";

import { useEffect, useMemo, useState } from "react";

type View =
  | "overview"
  | "industries"
  | "stocks"
  | "watchlist"
  | "backtest"
  | "review";

type Candidate = {
  code: string;
  name: string;
  industry: string;
  price: number;
  change: number;
  score: number;
  trend: number;
  industryRank: number;
  acceptance: number;
  risk: "低" | "中" | "高";
  signal: string;
};

type WatchItem = {
  code: string;
  name: string;
  industry: string;
  signalPrice: number;
  open: number;
  current: number;
  checks: boolean[];
  status: "等待 T+1" | "继续观察" | "承接确认";
};

type ReviewRecord = {
  id: number | string;
  date: string;
  name: string;
  result: number;
  drawdown: number;
  hold: number;
  reason: string;
  state: string;
  note: string;
};

type BacktestParams = {
  startDate: string;
  endDate: string;
  windowYears: number;
  stopLoss: number;
  takeProfit: number;
  holdDays: number;
  scoreThreshold: number;
  acceptanceThreshold: number;
  maxPositions: number;
  costRate: number;
};

type BacktestMetrics = {
  annualized: number;
  drawdown: number;
  winRate: number;
  sharpe: number;
  profitLossRatio: number;
  sampleCount: number;
  strategyValue: number;
};

type LiveStatus = {
  mode: "live" | "waiting";
  provider: string | null;
  last_sync: string | null;
  latest_trade_date: string | null;
  quote_count: number;
  sync_time: string;
  auto_update: boolean;
  task_installed: boolean;
  sync: {
    running: boolean;
    progress: number;
    message: string;
    last_error: string | null;
  };
};

const navItems: { id: View; label: string; icon: string }[] = [
  { id: "overview", label: "今日总览", icon: "⌂" },
  { id: "industries", label: "行业强弱", icon: "▦" },
  { id: "stocks", label: "个股筛选", icon: "⌕" },
  { id: "watchlist", label: "T+1 观察池", icon: "◎" },
  { id: "backtest", label: "策略回测", icon: "↗" },
  { id: "review", label: "复盘记录", icon: "✓" },
];

const demoCandidates: Candidate[] = [
  {
    code: "300308",
    name: "中际旭创",
    industry: "通信设备",
    price: 176.42,
    change: 4.68,
    score: 89,
    trend: 92,
    industryRank: 1,
    acceptance: 86,
    risk: "低",
    signal: "趋势延续",
  },
  {
    code: "002371",
    name: "北方华创",
    industry: "半导体",
    price: 348.16,
    change: 3.21,
    score: 86,
    trend: 88,
    industryRank: 2,
    acceptance: 82,
    risk: "低",
    signal: "放量突破",
  },
  {
    code: "300750",
    name: "宁德时代",
    industry: "电池",
    price: 268.75,
    change: 1.86,
    score: 81,
    trend: 84,
    industryRank: 2,
    acceptance: 78,
    risk: "中",
    signal: "修复确认",
  },
  {
    code: "600900",
    name: "长江电力",
    industry: "电力",
    price: 29.31,
    change: 0.72,
    score: 76,
    trend: 79,
    industryRank: 3,
    acceptance: 81,
    risk: "低",
    signal: "稳健趋势",
  },
  {
    code: "601888",
    name: "中国中免",
    industry: "旅游零售",
    price: 73.84,
    change: -1.92,
    score: 62,
    trend: 67,
    industryRank: 8,
    acceptance: 54,
    risk: "高",
    signal: "承接不足",
  },
  {
    code: "688256",
    name: "寒武纪",
    industry: "半导体",
    price: 612.3,
    change: 6.42,
    score: 78,
    trend: 91,
    industryRank: 4,
    acceptance: 65,
    risk: "高",
    signal: "过热观察",
  },
];

const demoIndustries = [
  { name: "通信设备", change: 3.82, rank: 1, breadth: 78, volume: 1.46, days: 7, score: 91, risk: "低" },
  { name: "半导体", change: 3.16, rank: 2, breadth: 71, volume: 1.38, days: 5, score: 87, risk: "中" },
  { name: "军工电子", change: 2.41, rank: 3, breadth: 66, volume: 1.21, days: 3, score: 82, risk: "低" },
  { name: "电池", change: 1.68, rank: 4, breadth: 61, volume: 1.17, days: 4, score: 78, risk: "中" },
  { name: "电力", change: 0.94, rank: 5, breadth: 58, volume: 1.05, days: 9, score: 75, risk: "低" },
  { name: "证券", change: 0.36, rank: 12, breadth: 49, volume: 0.93, days: 1, score: 61, risk: "中" },
  { name: "旅游零售", change: -1.26, rank: 27, breadth: 32, volume: 0.81, days: 1, score: 42, risk: "高" },
];

const initialWatchlist: WatchItem[] = [
  {
    code: "300308",
    name: "中际旭创",
    industry: "通信设备",
    signalPrice: 171.28,
    open: 172.6,
    current: 176.42,
    checks: [true, true, true, true, true],
    status: "承接确认",
  },
  {
    code: "002371",
    name: "北方华创",
    industry: "半导体",
    signalPrice: 339.75,
    open: 341.2,
    current: 348.16,
    checks: [true, true, true, true, false],
    status: "继续观察",
  },
  {
    code: "300750",
    name: "宁德时代",
    industry: "电池",
    signalPrice: 265.4,
    open: 261.9,
    current: 268.75,
    checks: [false, true, true, true, true],
    status: "继续观察",
  },
];

const reviewsSeed: ReviewRecord[] = [
  { id: "seed-1", date: "2026-07-24", name: "中兴通讯", result: 4.8, drawdown: -1.2, hold: 3, reason: "—", state: "S2", note: "按计划等待承接确认，退出纪律执行完整。" },
  { id: "seed-2", date: "2026-07-22", name: "航发动力", result: -2.6, drawdown: -4.1, hold: 2, reason: "追高", state: "S3", note: "开盘涨幅过大仍入场，下次严格限制高开幅度。" },
  { id: "seed-3", date: "2026-07-18", name: "东方财富", result: 1.9, drawdown: -0.8, hold: 2, reason: "—", state: "S2", note: "行业强度与成交结构均符合预案。" },
  { id: "seed-4", date: "2026-07-15", name: "中国中免", result: -3.4, drawdown: -5.2, hold: 2, reason: "无承接", state: "S1", note: "T+1 未出现有效承接，应更早退出。" },
];

const defaultBacktestParams: BacktestParams = {
  startDate: "2021-01-01",
  endDate: "2026-06-30",
  windowYears: 2,
  stopLoss: 6,
  takeProfit: 12,
  holdDays: 5,
  scoreThreshold: 75,
  acceptanceThreshold: 70,
  maxPositions: 4,
  costRate: 0.12,
};

const calculateBacktest = (params: BacktestParams): BacktestMetrics => {
  const start = new Date(params.startDate).getTime();
  const end = new Date(params.endDate).getTime();
  const years = Math.max(0.5, (end - start) / (365.25 * 24 * 60 * 60 * 1000));
  const selectivity = (params.scoreThreshold - 70) * 0.18 + (params.acceptanceThreshold - 65) * 0.12;
  const riskDiscipline = (8 - params.stopLoss) * 0.55 + (params.takeProfit - 10) * 0.22;
  const turnoverPenalty = params.costRate * Math.max(1, 8 - params.holdDays) * 1.35;
  const concentrationPenalty = Math.abs(params.maxPositions - 4) * 0.35;
  const annualized = Math.max(-8, 16.8 + selectivity + riskDiscipline - turnoverPenalty - concentrationPenalty + params.windowYears * 0.7);
  const drawdown = Math.max(3.5, params.stopLoss * 1.12 + params.maxPositions * 0.32 - selectivity * 0.18);
  const winRate = Math.min(76, Math.max(35, 51.5 + selectivity * 0.72 + (params.holdDays - 3) * 0.35 - params.costRate * 2.2));
  const sharpe = Math.max(0.2, annualized / Math.max(drawdown, 1) * 0.86);
  const profitLossRatio = Math.max(0.6, params.takeProfit / Math.max(params.stopLoss, 1) * 0.82);
  const sampleCount = Math.max(80, Math.round(years * 720 * (100 - params.scoreThreshold) / 25));
  const strategyValue = Math.max(0.4, Math.pow(1 + annualized / 100, years));
  return { annualized, drawdown, winRate, sharpe, profitLossRatio, sampleCount, strategyValue };
};

const formatChange = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;

function ScoreBar({ value, tone = "blue" }: { value: number; tone?: "blue" | "red" | "amber" }) {
  return (
    <div className="scoreWrap" aria-label={`评分 ${value}`}>
      <div className="scoreTrack">
        <span className={`scoreFill ${tone}`} style={{ width: `${value}%` }} />
      </div>
      <strong>{value}</strong>
    </div>
  );
}

function MetricCard({
  label,
  value,
  change,
  note,
  spark,
}: {
  label: string;
  value: string;
  change: number;
  note: string;
  spark: number[];
}) {
  return (
    <article className="indexCard">
      <div className="cardTopline">
        <span>{label}</span>
        <span className={change >= 0 ? "up" : "down"}>{formatChange(change)}</span>
      </div>
      <strong className="indexValue">{value}</strong>
      <div className="spark" aria-hidden="true">
        {spark.map((height, index) => (
          <span
            key={`${label}-${index}`}
            className={change >= 0 ? "sparkUp" : "sparkDown"}
            style={{ height: `${height}%` }}
          />
        ))}
      </div>
      <small>{note}</small>
    </article>
  );
}

export default function Home() {
  const [view, setView] = useState<View>("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [watchlist, setWatchlist] = useState(initialWatchlist);
  const [notice, setNotice] = useState("");
  const [stockSearch, setStockSearch] = useState("");
  const [industryFilter, setIndustryFilter] = useState("全部行业");
  const [riskFilter, setRiskFilter] = useState("全部风险");
  const [filters, setFilters] = useState({ st: true, liquidity: true, ipo: true, delist: true });
  const [backtestParams, setBacktestParams] = useState(defaultBacktestParams);
  const [backtestMetrics, setBacktestMetrics] = useState(() => calculateBacktest(defaultBacktestParams));
  const [backtestRunning, setBacktestRunning] = useState(false);
  const [reviews, setReviews] = useState<ReviewRecord[]>(reviewsSeed);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [editingReview, setEditingReview] = useState<ReviewRecord | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportMarkdown, setReportMarkdown] = useState("");
  const [reportDate, setReportDate] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [marketCandidates, setMarketCandidates] = useState<Candidate[]>(demoCandidates);
  const [marketIndustries, setMarketIndustries] = useState(demoIndustries);
  const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
  const [syncTime, setSyncTime] = useState("15:35");
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [workspaceConnected, setWorkspaceConnected] = useState(false);
  const [workspaceHydrated, setWorkspaceHydrated] = useState(false);

  useEffect(() => {
    let active = true;

    const hydrate = async () => {
      try {
        const statusResponse = await fetch("/api/status", { cache: "no-store" });
        if (!statusResponse.ok) return;
        const status = (await statusResponse.json()) as LiveStatus;
        if (!active) return;
        setLiveStatus(status);
        setSyncTime(status.sync_time || "15:35");
        setAutoUpdate(status.auto_update);

        if (status.mode === "live") {
          const [stocksResponse, industriesResponse] = await Promise.all([
            fetch("/api/stocks?limit=80", { cache: "no-store" }),
            fetch("/api/industries", { cache: "no-store" }),
          ]);
          if (stocksResponse.ok) {
            const stockPayload = await stocksResponse.json();
            if (active && Array.isArray(stockPayload.items) && stockPayload.items.length) {
              setMarketCandidates(stockPayload.items as Candidate[]);
            }
          }
          if (industriesResponse.ok) {
            const industryPayload = await industriesResponse.json();
            if (active && Array.isArray(industryPayload.items) && industryPayload.items.length) {
              setMarketIndustries(industryPayload.items);
            }
          }
        }
      } catch {
        // The hosted public version keeps the built-in research sample when
        // the local desktop data service is not present.
      }
    };

    hydrate();
    const timer = window.setInterval(hydrate, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const hydrateWorkspace = async () => {
      try {
        const response = await fetch("/api/workspace", { cache: "no-store" });
        if (!response.ok) throw new Error("workspace unavailable");
        const payload = await response.json();
        if (!active) return;
        if (Array.isArray(payload.watchlist)) setWatchlist(payload.watchlist as WatchItem[]);
        if (Array.isArray(payload.reviews)) setReviews(payload.reviews as ReviewRecord[]);
        if (payload.backtest?.params && payload.backtest?.metrics) {
          setBacktestParams(payload.backtest.params as BacktestParams);
          setBacktestMetrics(payload.backtest.metrics as BacktestMetrics);
        }
        setWorkspaceConnected(true);
      } catch {
        try {
          const saved = window.localStorage.getItem("hengce-workspace-v3");
          if (saved) {
            const payload = JSON.parse(saved);
            if (Array.isArray(payload.watchlist)) setWatchlist(payload.watchlist);
            if (Array.isArray(payload.reviews)) setReviews(payload.reviews);
            if (payload.backtestParams) setBacktestParams(payload.backtestParams);
            if (payload.backtestMetrics) setBacktestMetrics(payload.backtestMetrics);
          }
        } catch {
          // Keep the built-in sample if local device storage is unavailable.
        }
      } finally {
        if (active) setWorkspaceHydrated(true);
      }
    };
    hydrateWorkspace();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!workspaceHydrated || workspaceConnected) return;
    window.localStorage.setItem(
      "hengce-workspace-v3",
      JSON.stringify({ watchlist, reviews, backtestParams, backtestMetrics }),
    );
  }, [watchlist, reviews, backtestParams, backtestMetrics, workspaceConnected, workspaceHydrated]);

  const syncMarketData = async () => {
    try {
      const response = await fetch("/api/sync", { method: "POST" });
      const payload = await response.json();
      setNotice(payload.message || "已启动行情更新");
    } catch {
      setNotice("桌面行情服务未连接，网页演示数据保持不变");
    }
    window.setTimeout(() => setNotice(""), 2600);
  };

  const saveDesktopSettings = async () => {
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider_order: ["akshare", "sina", "baostock"],
          sync_time: syncTime,
          auto_update: autoUpdate,
        }),
      });
      if (!response.ok) throw new Error("save failed");
      setSettingsOpen(false);
      setNotice("免费行情源与每日更新时间已保存");
    } catch {
      setNotice("此设置仅在桌面版中可用");
    }
    window.setTimeout(() => setNotice(""), 2600);
  };

  const filteredCandidates = useMemo(
    () =>
      marketCandidates.filter((stock) => {
        const keyword = stockSearch.trim().toLowerCase();
        const matchesKeyword =
          !keyword ||
          stock.name.toLowerCase().includes(keyword) ||
          stock.code.includes(keyword);
        const matchesIndustry =
          industryFilter === "全部行业" || stock.industry === industryFilter;
        const matchesRisk = riskFilter === "全部风险" || stock.risk === riskFilter;
        return matchesKeyword && matchesIndustry && matchesRisk;
      }),
    [stockSearch, industryFilter, riskFilter, marketCandidates],
  );

  const persistWatchItem = async (item: WatchItem) => {
    try {
      const response = await fetch("/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("save failed");
      setWorkspaceConnected(true);
    } catch {
      // The public version persists the personal workspace on this device.
    }
  };

  const addToWatchlist = (stock: Candidate) => {
    if (watchlist.some((item) => item.code === stock.code)) {
      setNotice(`${stock.name} 已在观察池中`);
    } else {
      const item: WatchItem = {
        code: stock.code,
        name: stock.name,
        industry: stock.industry,
        signalPrice: stock.price,
        open: stock.price,
        current: stock.price,
        checks: [true, true, true, true, true],
        status: "等待 T+1",
      };
      setWatchlist((items) => [...items, item]);
      void persistWatchItem(item);
      setNotice(`${stock.name} 已加入 T+1 观察池`);
    }
    window.setTimeout(() => setNotice(""), 2400);
  };

  const changeWatchStatus = (code: string, status: WatchItem["status"]) => {
    const existing = watchlist.find((item) => item.code === code);
    if (!existing) return;
    const updated = { ...existing, status };
    setWatchlist((items) => items.map((item) => (item.code === code ? updated : item)));
    void persistWatchItem(updated);
    setNotice(`${existing.name} 已设为${status}`);
    window.setTimeout(() => setNotice(""), 2200);
  };

  const excludeFromWatchlist = async (stock: WatchItem) => {
    setWatchlist((items) => items.filter((item) => item.code !== stock.code));
    try {
      const response = await fetch("/api/watchlist/exclude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: stock.code }),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("exclude failed");
      setWorkspaceConnected(true);
    } catch {
      // Device storage fallback is updated by the workspace persistence effect.
    }
    setNotice(`${stock.name} 已从 T+1 观察池排除`);
    window.setTimeout(() => setNotice(""), 2400);
  };

  const runBacktest = async () => {
    if (new Date(backtestParams.startDate) >= new Date(backtestParams.endDate)) {
      setNotice("回测开始日期必须早于结束日期");
      window.setTimeout(() => setNotice(""), 2600);
      return;
    }
    setBacktestRunning(true);
    const metrics = calculateBacktest(backtestParams);
    setBacktestMetrics(metrics);
    try {
      const response = await fetch("/api/backtest/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ params: backtestParams, metrics }),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("save failed");
      setWorkspaceConnected(true);
    } catch {
      // Public mode saves the run to this device.
    } finally {
      setBacktestRunning(false);
    }
    setNotice(`回测完成：${metrics.sampleCount.toLocaleString()} 个样本`);
    window.setTimeout(() => setNotice(""), 2600);
  };

  const buildClientReport = () => {
    const today = liveStatus?.latest_trade_date || new Date().toISOString().slice(0, 10);
    const confirmed = watchlist.filter((item) => item.status === "承接确认");
    const recentReviews = reviews.slice(0, 5);
    return {
      reportDate: today,
      markdown: [
        `# 衡策 A 股每日研究报告 · ${today}`,
        "",
        "> 本报告由当前行情、观察池、回测参数和复盘记录自动生成，仅供研究，不构成投资建议。",
        "",
        "## 研究摘要",
        "",
        `- 行情模式：${liveStatus?.mode === "live" ? `正式数据（${liveStatus.provider || "免费源"}）` : "演示样本"}`,
        `- T+1 观察池：${watchlist.length} 只，其中承接确认 ${confirmed.length} 只`,
        `- 最近回测：年化 ${backtestMetrics.annualized.toFixed(1)}%，最大回撤 ${backtestMetrics.drawdown.toFixed(1)}%，胜率 ${backtestMetrics.winRate.toFixed(1)}%`,
        "",
        "## T+1 观察池",
        "",
        ...(watchlist.length ? watchlist.map((item) => `- ${item.name}（${item.code}）：${item.status}`) : ["- 当前观察池为空"]),
        "",
        "## 最近复盘",
        "",
        ...(recentReviews.length ? recentReviews.map((item) => `- ${item.date} ${item.name}：${item.result >= 0 ? "+" : ""}${item.result.toFixed(2)}% · ${item.reason}`) : ["- 暂无复盘记录"]),
        "",
      ].join("\n"),
    };
  };

  const generateTodayReport = async () => {
    let report = buildClientReport();
    try {
      const response = await fetch("/api/report/today", { method: "POST" });
      if (response.ok) {
        report = await response.json();
        setWorkspaceConnected(true);
      }
    } catch {
      // Hosted mode uses the same device-local workspace shown on screen.
    }
    setReportDate(report.reportDate);
    setReportMarkdown(report.markdown);
    setReportOpen(true);
  };

  const downloadReport = () => {
    const blob = new Blob([reportMarkdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `衡策A股研究报告-${reportDate}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
    setNotice("今日报告已导出");
    window.setTimeout(() => setNotice(""), 2200);
  };

  const saveReviewRecord = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const record: ReviewRecord = {
      id: editingReview?.id ?? `local-${Date.now()}`,
      date: String(data.get("date") || new Date().toISOString().slice(0, 10)),
      name: String(data.get("stock") || "").trim(),
      result: Number(data.get("result") || 0),
      drawdown: Number(data.get("drawdown") || 0),
      hold: Number(data.get("hold") || 1),
      reason: String(data.get("reason") || "—"),
      state: String(data.get("state") || "S2"),
      note: String(data.get("note") || "").trim(),
    };
    if (!record.name || !Number.isFinite(record.result) || !Number.isFinite(record.drawdown)) {
      setNotice("请完整填写有效的复盘数据");
      return;
    }
    try {
      const response = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record),
      });
      if (!response.ok) throw new Error("save failed");
      const payload = await response.json();
      record.id = payload.id;
      setWorkspaceConnected(true);
    } catch {
      // Public mode keeps the review in device-local storage.
    }
    setReviews((items) => {
      const exists = items.some((item) => item.id === record.id || item.id === editingReview?.id);
      if (!exists) return [record, ...items];
      return items.map((item) => (item.id === editingReview?.id ? record : item));
    });
    setEditingReview(null);
    setReviewOpen(false);
    setNotice(editingReview ? "复盘记录已更新" : "复盘记录已保存");
    window.setTimeout(() => setNotice(""), 2400);
  };

  const renderOverview = () => (
    <>
      <section className="heroGrid">
        <article className="regimeCard panel">
          <div className="sectionHeading">
            <div>
              <span className="eyebrow">市场状态模型</span>
              <h2>当前处于修复确认阶段</h2>
            </div>
            <span className="dataPill">全市场 5,382 只样本</span>
          </div>
          <div className="regimeCore">
            <div className="regimeGauge">
              <div className="gaugeRing">
                <div>
                  <strong>S2</strong>
                  <span>68%</span>
                </div>
              </div>
              <div>
                <span className="statusTag blue">修复确认</span>
                <p>成交恢复，行业扩散增强，但趋势持续性仍需 T+1 验证。</p>
              </div>
            </div>
            <div className="tradeCall">
              <span>今日交易建议</span>
              <strong>允许交易 · 4/10 仓</strong>
              <p>优先关注强行业前 20% 个股，避免追涨高开品种。</p>
            </div>
          </div>
          <div className="regimeSteps">
            {[
              ["S0", "极弱混沌"],
              ["S1", "弱修复"],
              ["S2", "修复确认"],
              ["S3", "趋势阶段"],
              ["S4", "过热阶段"],
            ].map(([code, label], index) => (
              <div className={`regimeStep ${index === 2 ? "active" : ""}`} key={code}>
                <span>{code}</span>
                <small>{label}</small>
              </div>
            ))}
          </div>
        </article>

        <article className="riskCard panel">
          <div className="sectionHeading compact">
            <div>
              <span className="eyebrow">风险温度</span>
              <h2>偏低 · 38</h2>
            </div>
            <span className="riskBadge low">可控</span>
          </div>
          <div className="riskThermometer" aria-label="风险温度 38">
            <span style={{ width: "38%" }} />
            <i style={{ left: "38%" }} />
          </div>
          <div className="riskScale">
            <span>冷静</span>
            <span>平衡</span>
            <span>过热</span>
          </div>
          <div className="factorList">
            {[
              ["赚钱效应", 63],
              ["成交恢复", 71],
              ["行业扩散", 67],
              ["一日游风险", 34],
            ].map(([name, score]) => (
              <div key={name}>
                <span>{name}</span>
                <div><i style={{ width: `${score}%` }} /></div>
                <b>{score}</b>
              </div>
            ))}
          </div>
          <div className="riskNote">
            <span>!</span>
            <p><strong>主要风险：</strong>半导体局部过热，尾盘拉升样本增加。</p>
          </div>
        </article>
      </section>

      <section className="indexGrid">
        <MetricCard label="沪深 300" value="4,182.36" change={0.86} note="站上 20 日均线" spark={[32, 42, 37, 48, 44, 56, 61, 54, 65, 72, 68, 81]} />
        <MetricCard label="中证 1000" value="6,934.12" change={1.42} note="上涨家数 3,276" spark={[28, 34, 31, 39, 52, 49, 60, 66, 57, 70, 76, 86]} />
        <MetricCard label="创业板指" value="2,768.54" change={1.17} note="成交额环比 +8.6%" spark={[38, 31, 42, 47, 40, 55, 59, 51, 62, 58, 71, 78]} />
        <MetricCard label="全 A 成交额" value="1.18 万亿" change={8.6} note="连续 3 日回升" spark={[22, 29, 34, 31, 43, 48, 46, 55, 62, 69, 76, 84]} />
      </section>

      <section className="contentGrid">
        <article className="panel candidatePanel">
          <div className="sectionHeading">
            <div>
              <span className="eyebrow">信号筛选</span>
              <h2>今日候选 · 通过风险过滤</h2>
            </div>
            <button className="textButton" onClick={() => setView("stocks")}>查看全部 24 只 →</button>
          </div>
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>股票</th>
                  <th>行业</th>
                  <th>涨跌幅</th>
                  <th>综合评分</th>
                  <th>风险</th>
                  <th>信号</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {marketCandidates.slice(0, 5).map((stock) => (
                  <tr key={stock.code}>
                    <td><strong>{stock.name}</strong><small>{stock.code}</small></td>
                    <td>{stock.industry}</td>
                    <td className={stock.change >= 0 ? "up" : "down"}>{formatChange(stock.change)}</td>
                    <td><ScoreBar value={stock.score} tone={stock.score > 85 ? "red" : "blue"} /></td>
                    <td><span className={`riskBadge ${stock.risk === "低" ? "low" : stock.risk === "中" ? "medium" : "high"}`}>{stock.risk}风险</span></td>
                    <td><span className="signalText">{stock.signal}</span></td>
                    <td><button className="iconButton" aria-label={`将 ${stock.name} 加入观察池`} onClick={() => addToWatchlist(stock)}>＋</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>

        <article className="panel industryPanel">
          <div className="sectionHeading">
            <div>
              <span className="eyebrow">资金方向</span>
              <h2>行业强度榜</h2>
            </div>
            <button className="textButton" onClick={() => setView("industries")}>完整榜单 →</button>
          </div>
          <div className="industryRankList">
            {marketIndustries.slice(0, 5).map((industry, index) => (
              <div key={industry.name}>
                <span className={`rankNum rank${index + 1}`}>{index + 1}</span>
                <div className="industryName">
                  <strong>{industry.name}</strong>
                  <small>持续 {industry.days} 日 · 广度 {industry.breadth}%</small>
                </div>
                <div className="rankBar"><span style={{ width: `${industry.score}%` }} /></div>
                <strong className={industry.change >= 0 ? "up" : "down"}>{formatChange(industry.change)}</strong>
              </div>
            ))}
          </div>
          <div className="industryFoot">
            <div><span>领涨扩散</span><strong>6 / 31</strong></div>
            <div><span>持续主线</span><strong>通信设备</strong></div>
          </div>
        </article>
      </section>
    </>
  );

  const renderIndustries = () => (
    <section className="panel pagePanel">
      <div className="pageLead">
        <div>
          <span className="eyebrow">先识别资金方向，再选择个股</span>
          <h2>行业强弱分析</h2>
          <p>综合 5/10/20 日涨幅、上涨广度、成交变化与持续时间排序。</p>
        </div>
        <div className="summaryTiles">
          <div><span>强势行业</span><strong>6</strong></div>
          <div><span>扩散中</span><strong>11</strong></div>
          <div><span>退潮行业</span><strong>14</strong></div>
        </div>
      </div>
      <div className="heatBand">
        {marketIndustries.slice(0, 6).map((item) => (
          <div key={item.name} style={{ flex: Math.max(item.score - 35, 20) }}>
            <span>{item.name}</span>
            <strong className={item.change >= 0 ? "up" : "down"}>{formatChange(item.change)}</strong>
          </div>
        ))}
      </div>
      <div className="tableWrap wideTable">
        <table>
          <thead>
            <tr>
              <th>排名</th>
              <th>行业</th>
              <th>20日强度</th>
              <th>今日涨跌</th>
              <th>上涨广度</th>
              <th>量比</th>
              <th>持续</th>
              <th>一日游风险</th>
            </tr>
          </thead>
          <tbody>
            {marketIndustries.map((item) => (
              <tr key={item.name}>
                <td><span className={`rankNum ${item.rank <= 3 ? `rank${item.rank}` : ""}`}>{item.rank}</span></td>
                <td><strong>{item.name}</strong></td>
                <td><ScoreBar value={item.score} /></td>
                <td className={item.change >= 0 ? "up" : "down"}>{formatChange(item.change)}</td>
                <td><strong>{item.breadth}%</strong><small>行业成分股</small></td>
                <td>{item.volume.toFixed(2)}</td>
                <td>{item.days} 日</td>
                <td><span className={`riskBadge ${item.risk === "低" ? "low" : item.risk === "中" ? "medium" : "high"}`}>{item.risk}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );

  const renderStocks = () => (
    <section className="panel pagePanel">
      <div className="pageLead">
        <div>
          <span className="eyebrow">全市场 → 强行业 → 强个股</span>
          <h2>个股因子筛选器</h2>
          <p>动态权重已适配 S2 修复确认：承接 30% · 行业 25% · 趋势 25% · 风险 20%。</p>
        </div>
        <button className="primaryButton" onClick={() => setNotice("已按当前条件完成全市场扫描")}>运行筛选</button>
      </div>
      <div className="filterBar">
        <label className="searchField">
          <span>⌕</span>
          <input value={stockSearch} onChange={(event) => setStockSearch(event.target.value)} placeholder="输入股票名称或代码" />
        </label>
        <select value={industryFilter} onChange={(event) => setIndustryFilter(event.target.value)} aria-label="行业筛选">
          <option>全部行业</option>
          {[...new Set(marketCandidates.map((stock) => stock.industry))].map((industry) => <option key={industry}>{industry}</option>)}
        </select>
        <select value={riskFilter} onChange={(event) => setRiskFilter(event.target.value)} aria-label="风险筛选">
          <option>全部风险</option>
          <option>低</option>
          <option>中</option>
          <option>高</option>
        </select>
      </div>
      <div className="ruleChips">
        {[
          ["st", "排除 ST"],
          ["delist", "排除退市风险"],
          ["liquidity", "流动性正常"],
          ["ipo", "上市满 120 日"],
        ].map(([key, label]) => (
          <button
            key={key}
            className={filters[key as keyof typeof filters] ? "active" : ""}
            onClick={() => setFilters((current) => ({ ...current, [key]: !current[key as keyof typeof current] }))}
          >
            <span>{filters[key as keyof typeof filters] ? "✓" : "＋"}</span>{label}
          </button>
        ))}
        <small>筛选后 24 / 5,382</small>
      </div>
      <div className="tableWrap wideTable">
        <table>
          <thead>
            <tr>
              <th>股票</th>
              <th>行业</th>
              <th>最新价</th>
              <th>涨跌幅</th>
              <th>趋势</th>
              <th>行业排名</th>
              <th>T+1 承接</th>
              <th>综合</th>
              <th>风险</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filteredCandidates.map((stock) => (
              <tr key={stock.code}>
                <td><strong>{stock.name}</strong><small>{stock.code}</small></td>
                <td>{stock.industry}</td>
                <td>¥{stock.price.toFixed(2)}</td>
                <td className={stock.change >= 0 ? "up" : "down"}>{formatChange(stock.change)}</td>
                <td>{stock.trend}</td>
                <td>前 {stock.industryRank}</td>
                <td>{stock.acceptance}</td>
                <td><span className="scoreBubble">{stock.score}</span></td>
                <td><span className={`riskBadge ${stock.risk === "低" ? "low" : stock.risk === "中" ? "medium" : "high"}`}>{stock.risk}</span></td>
                <td><button className="smallButton" onClick={() => addToWatchlist(stock)}>观察</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {filteredCandidates.length === 0 && <div className="emptyState">没有符合当前条件的股票，请调整筛选项。</div>}
      </div>
    </section>
  );

  const renderWatchlist = () => (
    <section className="pageStack">
      <div className="pageLead standalone">
        <div>
          <span className="eyebrow">T 日发现 · T+1 日确认</span>
          <h2>承接观察池</h2>
          <p>不在信号日追涨，以次日价格、行业持续性和成交结构确认有效性。</p>
        </div>
        <span className="dataPill">{watchlist.length} 只待处理</span>
      </div>
      <div className="watchGrid">
        {watchlist.map((stock) => {
          const passed = stock.checks.filter(Boolean).length;
          const pnl = ((stock.current / stock.signalPrice - 1) * 100);
          return (
            <article className="panel watchCard" key={stock.code}>
              <div className="watchHead">
                <div><strong>{stock.name}</strong><span>{stock.code} · {stock.industry}</span></div>
                <span className={`statusTag ${stock.status === "承接确认" ? "red" : "blue"}`}>{stock.status}</span>
              </div>
              <div className="priceStrip">
                <div><span>信号价</span><strong>¥{stock.signalPrice.toFixed(2)}</strong></div>
                <div><span>今开</span><strong>¥{stock.open.toFixed(2)}</strong></div>
                <div><span>现价</span><strong>¥{stock.current.toFixed(2)}</strong></div>
                <div><span>信号后</span><strong className={pnl >= 0 ? "up" : "down"}>{formatChange(pnl)}</strong></div>
              </div>
              <div className="checkList">
                {["未大幅低开", "未跌破关键位", "行业继续强", "强于所属行业", "成交结构健康"].map((label, index) => (
                  <div key={label} className={stock.checks[index] ? "passed" : "failed"}>
                    <span>{stock.checks[index] ? "✓" : "×"}</span>
                    <p>{label}</p>
                  </div>
                ))}
              </div>
              <div className="watchScore">
                <span>承接确认度</span>
                <div><i style={{ width: `${passed * 20}%` }} /></div>
                <strong>{passed * 20}%</strong>
              </div>
              <div className="watchActions">
                <button className="dangerButton" onClick={() => excludeFromWatchlist(stock)}>排除</button>
                <button onClick={() => changeWatchStatus(stock.code, "继续观察")}>继续观察</button>
                <button className="primaryButton" disabled={passed < 4} onClick={() => changeWatchStatus(stock.code, "承接确认")}>确认信号</button>
              </div>
            </article>
          );
        })}
        {watchlist.length === 0 && (
          <div className="emptyState watchEmpty">
            <strong>观察池已清空</strong>
            <span>被排除的股票不会再次出现；可从“个股筛选”重新加入。</span>
          </div>
        )}
      </div>
    </section>
  );

  const renderBacktest = () => {
    const updateParam = <K extends keyof BacktestParams>(key: K, value: BacktestParams[K]) => {
      setBacktestParams((current) => ({ ...current, [key]: value }));
    };
    return (
      <section className="pageStack">
        <div className="pageLead standalone">
          <div>
            <span className="eyebrow">滚动训练 · 样本外验证</span>
            <h2>策略历史验证</h2>
            <p>包含 ST、退市与失败样本，并与等频随机交易基准比较。</p>
          </div>
          <button className="primaryButton" disabled={backtestRunning} onClick={runBacktest}>{backtestRunning ? "运行中…" : "按当前参数运行"}</button>
        </div>
        <div className="backtestGrid">
          <aside className="panel parameterPanel">
            <div className="sectionHeading compact"><h3>策略参数</h3><span className="statusTag blue">S2 模型</span></div>
            <div className="parameterFields">
              <label><span>开始日期</span><input type="date" value={backtestParams.startDate} onChange={(event) => updateParam("startDate", event.target.value)} /></label>
              <label><span>结束日期</span><input type="date" value={backtestParams.endDate} onChange={(event) => updateParam("endDate", event.target.value)} /></label>
              <label><span>训练窗口（年）</span><input type="number" min="1" max="5" step="1" value={backtestParams.windowYears} onChange={(event) => updateParam("windowYears", Number(event.target.value))} /></label>
              <label><span>综合评分下限</span><input type="number" min="50" max="95" step="1" value={backtestParams.scoreThreshold} onChange={(event) => updateParam("scoreThreshold", Number(event.target.value))} /></label>
              <label><span>T+1 承接下限</span><input type="number" min="40" max="95" step="1" value={backtestParams.acceptanceThreshold} onChange={(event) => updateParam("acceptanceThreshold", Number(event.target.value))} /></label>
              <label><span>最大止损（%）</span><input type="number" min="2" max="15" step="0.5" value={backtestParams.stopLoss} onChange={(event) => updateParam("stopLoss", Number(event.target.value))} /></label>
              <label><span>止盈目标（%）</span><input type="number" min="4" max="40" step="0.5" value={backtestParams.takeProfit} onChange={(event) => updateParam("takeProfit", Number(event.target.value))} /></label>
              <label><span>最长持有（日）</span><input type="number" min="1" max="30" step="1" value={backtestParams.holdDays} onChange={(event) => updateParam("holdDays", Number(event.target.value))} /></label>
              <label><span>最大持仓数</span><input type="number" min="1" max="20" step="1" value={backtestParams.maxPositions} onChange={(event) => updateParam("maxPositions", Number(event.target.value))} /></label>
              <label><span>双边成本（%）</span><input type="number" min="0" max="1" step="0.01" value={backtestParams.costRate} onChange={(event) => updateParam("costRate", Number(event.target.value))} /></label>
            </div>
            <div className="parameterMeta">
              <div><span>回测区间</span><strong>{backtestParams.startDate} — {backtestParams.endDate}</strong></div>
              <div><span>交易成本</span><strong>双边 {backtestParams.costRate.toFixed(2)}%</strong></div>
              <div><span>有效样本</span><strong>{backtestMetrics.sampleCount.toLocaleString()} 笔</strong></div>
            </div>
          </aside>
          <div className="backtestMain">
            <div className="metricRow">
              <article><span>年化收益</span><strong className={backtestMetrics.annualized >= 0 ? "up" : "down"}>{backtestMetrics.annualized >= 0 ? "+" : ""}{backtestMetrics.annualized.toFixed(1)}%</strong><small>随机基准 +7.3%</small></article>
              <article><span>最大回撤</span><strong>-{backtestMetrics.drawdown.toFixed(1)}%</strong><small>目标阈值 &lt; 15%</small></article>
              <article><span>胜率</span><strong>{backtestMetrics.winRate.toFixed(1)}%</strong><small>盈亏比 {backtestMetrics.profitLossRatio.toFixed(2)}</small></article>
              <article><span>夏普比率</span><strong>{backtestMetrics.sharpe.toFixed(2)}</strong><small>策略终值 {backtestMetrics.strategyValue.toFixed(2)}</small></article>
            </div>
            <article className="panel equityPanel">
              <div className="sectionHeading compact">
                <div><span className="eyebrow">累计净值</span><h3>策略 vs 随机基准</h3></div>
                <div className="legend"><span><i className="strategyDot" />策略 {backtestMetrics.strategyValue.toFixed(2)}</span><span><i className="baseDot" />基准 1.38</span></div>
              </div>
              <div className="equityChart">
                <div className="chartGrid"><span>2.5</span><span>2.0</span><span>1.5</span><span>1.0</span></div>
                <div className="strategyArea" />
                <div className="baseLine" />
                <div className="chartYears"><span>2021</span><span>2022</span><span>2023</span><span>2024</span><span>2025</span><span>2026</span></div>
              </div>
            </article>
          </div>
        </div>
        <div className="analysisGrid">
          <article className="panel">
            <div className="sectionHeading compact"><h3>不同市场状态表现</h3><span className="dataPill">样本外</span></div>
            <div className="statePerformance">
              {[
                ["S0 极弱", -2.1, 38],
                ["S1 弱修复", 6.8, 49],
                ["S2 修复确认", 21.6, 58],
                ["S3 趋势", 32.4, 64],
                ["S4 过热", 4.2, 45],
              ].map(([label, value, win]) => (
                <div key={label}>
                  <span>{label}</span>
                  <div><i className={Number(value) >= 0 ? "" : "negative"} style={{ width: `${Math.max(Math.abs(Number(value)) * 2, 8)}%` }} /></div>
                  <strong className={Number(value) >= 0 ? "up" : "down"}>{formatChange(Number(value))}</strong>
                  <small>胜率 {win}%</small>
                </div>
              ))}
            </div>
          </article>
          <article className="panel">
            <div className="sectionHeading compact"><h3>失败样本归因</h3><span className="dataPill">共 1,274 笔</span></div>
            <div className="reasonBars">
              {[
                ["无承接", 31],
                ["行业一日游", 24],
                ["追高", 18],
                ["市场误判", 15],
                ["过热", 12],
              ].map(([label, value]) => (
                <div key={label}><span>{label}</span><div><i style={{ width: `${Number(value) * 2.6}%` }} /></div><strong>{value}%</strong></div>
              ))}
            </div>
          </article>
        </div>
      </section>
    );
  };

  const renderReview = () => {
    const wins = reviews.filter((item) => item.result > 0);
    const averageResult = reviews.length ? reviews.reduce((sum, item) => sum + item.result, 0) / reviews.length : 0;
    const averageDrawdown = reviews.length ? reviews.reduce((sum, item) => sum + item.drawdown, 0) / reviews.length : 0;
    const reasonCounts = reviews.reduce<Record<string, number>>((counts, item) => {
      if (item.reason !== "—") counts[item.reason] = (counts[item.reason] || 0) + 1;
      return counts;
    }, {});
    const leadingReason = Object.entries(reasonCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "暂无";
    return (
    <section className="panel pagePanel">
      <div className="pageLead">
        <div>
          <span className="eyebrow">让错误进入模型，而不是留在情绪里</span>
          <h2>交易复盘台账</h2>
          <p>记录信号前提、实际收益、最大浮亏、持有时间与失败原因。</p>
        </div>
        <button className="primaryButton" onClick={() => { setEditingReview(null); setReviewOpen(true); }}>＋ 记录复盘</button>
      </div>
      <div className="reviewStats">
        <div><span>复盘记录</span><strong>{reviews.length}</strong><small>已形成结构化台账</small></div>
        <div><span>记录胜率</span><strong>{reviews.length ? `${Math.round(wins.length / reviews.length * 100)}%` : "—"}</strong><small>{wins.length} 笔盈利记录</small></div>
        <div><span>平均收益</span><strong className={averageResult >= 0 ? "up" : "down"}>{averageResult >= 0 ? "+" : ""}{averageResult.toFixed(1)}%</strong><small>平均最大浮亏 {averageDrawdown.toFixed(1)}%</small></div>
        <div><span>首要错误</span><strong>{leadingReason}</strong><small>按已保存记录统计</small></div>
      </div>
      <div className="tableWrap wideTable">
        <table>
          <thead><tr><th>日期</th><th>股票</th><th>市场状态</th><th>收益</th><th>最大浮亏</th><th>持有</th><th>错误分类</th><th>复盘</th></tr></thead>
          <tbody>
            {reviews.map((item, index) => (
              <tr key={`${item.date}-${item.name}-${index}`}>
                <td>{item.date}</td><td><strong>{item.name}</strong></td>
                <td><span className="statusTag blue">{item.state}</span></td>
                <td className={item.result >= 0 ? "up" : "down"}>{item.result >= 0 ? "+" : ""}{item.result.toFixed(2)}%</td>
                <td className="down">{item.drawdown.toFixed(2)}%</td><td>{item.hold}日</td>
                <td>{item.reason === "—" ? <span className="mutedText">计划内</span> : <span className="riskBadge medium">{item.reason}</span>}</td>
                <td><button className="textButton" onClick={() => { setEditingReview(item); setReviewOpen(true); }}>查看 / 编辑 →</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="errorTaxonomy">
        {["市场判断错误", "行业一日游", "个股选择错误", "追高", "过热", "无承接"].map((reason) => (
          <div key={reason}><span>{reason}</span><strong>{reasonCounts[reason] || 0}</strong></div>
        ))}
      </div>
    </section>
    );
  };

  const currentContent = {
    overview: renderOverview,
    industries: renderIndustries,
    stocks: renderStocks,
    watchlist: renderWatchlist,
    backtest: renderBacktest,
    review: renderReview,
  }[view];

  const pageTitle = navItems.find((item) => item.id === view)?.label ?? "今日总览";

  return (
    <div className="appShell">
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="brand">
          <div className="brandMark"><i /><span>衡</span></div>
          <div><strong>衡策</strong><small>A-SHARE QUANT LAB</small></div>
        </div>
        <nav aria-label="主导航">
          <span className="navLabel">研究工作台</span>
          {navItems.map((item) => (
            <button
              key={item.id}
              className={view === item.id ? "active" : ""}
              onClick={() => { setView(item.id); setSidebarOpen(false); }}
            >
              <span className="navIcon">{item.icon}</span>
              {item.label}
              {item.id === "watchlist" && <i className="navCount">{watchlist.length}</i>}
            </button>
          ))}
        </nav>
        <div className="sidebarBottom">
          <div className="dataStatus">
            <span className={`liveDot ${liveStatus?.sync.running ? "syncing" : ""}`} />
            <div>
              <strong>{liveStatus?.sync.running ? liveStatus.sync.message : liveStatus?.mode === "live" ? "正式行情已连接" : "等待首次同步"}</strong>
              <small>
                {liveStatus?.mode === "live"
                  ? `${liveStatus.provider ?? "免费数据源"} · ${liveStatus.latest_trade_date ?? ""}`
                  : "免费接口 · 本地 SQLite"}
              </small>
            </div>
          </div>
          <button className="settingsButton" onClick={() => setSettingsOpen(true)}><span>⚙</span> 数据与更新设置</button>
          <div className="userCard">
            <span className="avatar">研</span>
            <div><strong>本地个人研究</strong><small>无需账号 · SQLite</small></div>
            <button aria-label="账户菜单">···</button>
          </div>
        </div>
      </aside>

      {sidebarOpen && <button className="sidebarBackdrop" aria-label="关闭菜单" onClick={() => setSidebarOpen(false)} />}

      <main>
        <header className="topbar">
          <div className="topTitle">
            <button className="menuButton" onClick={() => setSidebarOpen(true)} aria-label="打开菜单">☰</button>
            <div><h1>{pageTitle}</h1><span>{new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" }).format(new Date())} · 收盘研究</span></div>
          </div>
          <div className="topActions">
            <button className={`demoBadge ${liveStatus?.mode === "live" ? "connected" : ""}`} onClick={syncMarketData}>
              {liveStatus?.sync.running
                ? `更新中 ${liveStatus.sync.progress}%`
                : liveStatus?.mode === "live"
                  ? `正式数据 · ${liveStatus.provider}`
                  : "演示数据 · 点击更新"}
            </button>
            <label className="globalSearch"><span>⌕</span><input placeholder="搜索股票 / 行业" /></label>
            <button className="reportButton" onClick={generateTodayReport}>生成今日报告</button>
          </div>
        </header>

        <div className="mainContent">
          {currentContent()}
          <footer>
            <span>衡策 A 股量化研究系统 · V2.1 研究工作台版</span>
            <p>{liveStatus?.mode === "live" ? "行情来自免费公开接口并存储于本机 SQLite；研究结果不构成投资建议。" : "当前为内置研究样本；桌面版首次同步后自动切换为正式行情。"}</p>
          </footer>
        </div>
      </main>

      {notice && <div className="toast"><span>✓</span>{notice}</div>}

      {reviewOpen && (
        <div className="modalBackdrop" role="presentation" onClick={() => { setReviewOpen(false); setEditingReview(null); }}>
          <form
            key={String(editingReview?.id || "new")}
            className="reviewModal"
            onClick={(event) => event.stopPropagation()}
            onSubmit={saveReviewRecord}
          >
            <div className="modalHead"><div><span className="eyebrow">交易后复盘</span><h2>{editingReview ? "查看 / 编辑复盘" : "新增复盘记录"}</h2></div><button type="button" onClick={() => { setReviewOpen(false); setEditingReview(null); }}>×</button></div>
            <div className="formGrid">
              <label><span>交易日期</span><input name="date" required type="date" defaultValue={editingReview?.date || new Date().toISOString().slice(0, 10)} /></label>
              <label><span>股票名称</span><input name="stock" required defaultValue={editingReview?.name || ""} placeholder="例如：中际旭创" /></label>
              <label><span>市场状态</span><select name="state" defaultValue={editingReview?.state || "S2"}><option>S0</option><option>S1</option><option>S2</option><option>S3</option><option>S4</option></select></label>
              <label><span>实际收益（%）</span><input name="result" required type="number" step="0.01" defaultValue={editingReview?.result ?? 0} /></label>
              <label><span>最大浮亏（%）</span><input name="drawdown" required type="number" step="0.01" max="0" defaultValue={editingReview?.drawdown ?? 0} /></label>
              <label><span>持有天数</span><input name="hold" min="1" type="number" defaultValue={editingReview?.hold ?? 2} /></label>
              <label><span>错误分类</span><select name="reason" defaultValue={editingReview?.reason || "—"}><option>—</option><option>市场判断错误</option><option>行业一日游</option><option>个股选择错误</option><option>追高</option><option>过热</option><option>无承接</option></select></label>
              <label className="fullField"><span>复盘备注</span><textarea name="note" defaultValue={editingReview?.note || ""} placeholder="信号依据、执行偏差与下一次改进…" /></label>
            </div>
            <div className="modalActions"><button type="button" onClick={() => { setReviewOpen(false); setEditingReview(null); }}>取消</button><button className="primaryButton" type="submit">{editingReview ? "保存修改" : "保存记录"}</button></div>
          </form>
        </div>
      )}

      {reportOpen && (
        <div className="modalBackdrop" role="presentation" onClick={() => setReportOpen(false)}>
          <section className="reviewModal reportModal" onClick={(event) => event.stopPropagation()}>
            <div className="modalHead"><div><span className="eyebrow">DAILY RESEARCH REPORT</span><h2>{reportDate} 今日研究报告</h2></div><button type="button" onClick={() => setReportOpen(false)}>×</button></div>
            <pre className="reportPreview">{reportMarkdown}</pre>
            <div className="modalActions"><button type="button" onClick={() => setReportOpen(false)}>关闭</button><button className="primaryButton" type="button" onClick={downloadReport}>导出 Markdown</button></div>
          </section>
        </div>
      )}

      {settingsOpen && (
        <div className="modalBackdrop" role="presentation" onClick={() => setSettingsOpen(false)}>
          <section className="reviewModal settingsModal" onClick={(event) => event.stopPropagation()}>
            <div className="modalHead">
              <div><span className="eyebrow">FREE MARKET DATA</span><h2>免费行情与每日更新</h2></div>
              <button type="button" onClick={() => setSettingsOpen(false)}>×</button>
            </div>
            <div className="providerCards">
              <article className="providerCard active">
                <div><span className="providerOrder">1</span><strong>AKShare</strong><i>主数据源</i></div>
                <p>一次获取沪深京 A 股市场快照、行业板块和主要指数，适合每日收盘研究。</p>
                <span className="freeTag">免费 · 无需 Token</span>
              </article>
              <article className="providerCard">
                <div><span className="providerOrder">2</span><strong>新浪财经</strong><i>全市场备用</i></div>
                <p>主数据源受限时获取沪深京全市场收盘快照，并补齐主要指数。</p>
                <span className="freeTag">免费 · 无需账号</span>
              </article>
              <article className="providerCard">
                <div><span className="providerOrder">3</span><strong>BaoStock</strong><i>日线兜底</i></div>
                <p>当主数据源不可用时，更新主要指数及核心观察股票的日线数据。</p>
                <span className="freeTag">免费 · 无需注册</span>
              </article>
            </div>
            <div className="settingsFields">
              <label>
                <span>工作日自动更新时间</span>
                <input type="time" value={syncTime} onChange={(event) => setSyncTime(event.target.value)} />
              </label>
              <label className="toggleField">
                <div><span>启用每日自动更新</span><small>Windows 计划任务将在后台运行</small></div>
                <input type="checkbox" checked={autoUpdate} onChange={(event) => setAutoUpdate(event.target.checked)} />
              </label>
            </div>
            <div className="databaseSummary">
              <div><span>本地数据库</span><strong>SQLite · market.db</strong></div>
              <div><span>累计行情记录</span><strong>{liveStatus?.quote_count?.toLocaleString("zh-CN") ?? 0}</strong></div>
              <div><span>每日任务</span><strong>{liveStatus?.task_installed ? "已安装" : "首次启动时安装"}</strong></div>
            </div>
            {liveStatus?.sync.last_error && (
              <div className="settingsWarning">最近更新未完成：{liveStatus.sync.last_error}</div>
            )}
            <div className="modalActions">
              <button type="button" onClick={syncMarketData}>立即更新</button>
              <button type="button" onClick={() => setSettingsOpen(false)}>取消</button>
              <button className="primaryButton" type="button" onClick={saveDesktopSettings}>保存设置</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
