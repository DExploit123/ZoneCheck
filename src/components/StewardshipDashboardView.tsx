import React, { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  DollarSign,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Info,
  LayoutGrid,
  Leaf,
  PiggyBank,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  ClinicUnit,
  OrganismId,
  StewardshipInsightResponse,
  SurveillanceRecord,
} from "../types/amr";
import {
  computeRecordEconomics,
  exportSurveillanceCsv,
  getAntibioticCostProfile,
  normalizeAntibioticName,
  STEWARDSHIP_ASSUMPTIONS,
} from "../data/surveillanceDataset";

interface StewardshipDashboardViewProps {
  records: SurveillanceRecord[];
  onResetDataset: () => void;
  onGoToScanner: () => void;
}

type PathogenFilter = "ALL" | OrganismId;
type UnitFilter = "ALL" | ClinicUnit;
type StewardshipSubTab = "overview" | "surveillance" | "interception" | "logs";
type LogSourceFilter = "ALL" | "live_scan" | "simulated";

interface AntibioticSummary {
  antibiotic: string;
  total: number;
  sCount: number;
  iCount: number;
  rCount: number;
  sPct: number;
  iPct: number;
  rPct: number;
  sDisplayPct: number;
  iDisplayPct: number;
  rDisplayPct: number;
  courseCostUsd: number;
}

interface WeeklyPoint {
  weekKey: string;
  label: string;
  total: number;
  resistancePct: number;
  wastageAvoidedPct: number;
  liveCount: number;
}

function getMondayIso(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return "2026-11-23";
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff));
  return monday.toISOString().slice(0, 10);
}

function formatWeekLabel(mondayIso: string): string {
  const d = new Date(`${mondayIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return mondayIso;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function roundPercentagesTo100(sCount: number, iCount: number, rCount: number): [number, number, number] {
  const total = sCount + iCount + rCount;
  if (total <= 0) return [0, 0, 0];
  const exact = [(sCount / total) * 100, (iCount / total) * 100, (rCount / total) * 100];
  const floored = exact.map((v) => Math.floor(v));
  const remainder = 100 - (floored[0] + floored[1] + floored[2]);
  const order = exact
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < remainder; k++) {
    floored[order[k].idx] += 1;
  }
  return [floored[0], floored[1], floored[2]];
}

function reconcileWholeUsdAndNgn(rawUsd: number): { usd: number; ngn: number } {
  const usd = Math.round(rawUsd);
  const ngn = usd * STEWARDSHIP_ASSUMPTIONS.ngnPerUsd;
  return { usd, ngn };
}

export const StewardshipDashboardView: React.FC<StewardshipDashboardViewProps> = ({
  records,
  onResetDataset,
  onGoToScanner,
}) => {
  const [subTab, setSubTab] = useState<StewardshipSubTab>("overview");
  const [pathogenFilter, setPathogenFilter] = useState<PathogenFilter>("ALL");
  const [unitFilter, setUnitFilter] = useState<UnitFilter>("ALL");
  const [hoveredAbx, setHoveredAbx] = useState<string | null>(null);
  const [hoveredWeekIdx, setHoveredWeekIdx] = useState<number | null>(null);
  const [showAssumptions, setShowAssumptions] = useState<boolean>(false);

  const [logSearch, setLogSearch] = useState<string>("");
  const [logSourceFilter, setLogSourceFilter] = useState<LogSourceFilter>("ALL");
  const [showAllLogs, setShowAllLogs] = useState<boolean>(false);

  const [insight, setInsight] = useState<StewardshipInsightResponse | null>(null);
  const [insightFilterKey, setInsightFilterKey] = useState<string>("");
  const [isGeneratingInsight, setIsGeneratingInsight] = useState<boolean>(false);
  const [insightError, setInsightError] = useState<string | null>(null);
  const [copiedBrief, setCopiedBrief] = useState<boolean>(false);

  const currentFilterKey = `${pathogenFilter}|${unitFilter}|${records.length}`;
  const fxRate = STEWARDSHIP_ASSUMPTIONS.ngnPerUsd;

  const filtered = useMemo(() => {
    return records.filter((r) => {
      if (pathogenFilter !== "ALL" && r.pathogen !== pathogenFilter) return false;
      if (unitFilter !== "ALL" && r.clinicUnit !== unitFilter) return false;
      return true;
    });
  }, [records, pathogenFilter, unitFilter]);

  const metrics = useMemo(() => {
    const total = filtered.length;
    const liveRecords = filtered.filter((r) => r.source === "live_scan");
    const simRecords = filtered.filter((r) => r.source !== "live_scan");
    const liveCount = liveRecords.length;

    const uniquePlateSet = new Set(filtered.map((r) => r.plateId));
    const simulatedPlateSet = new Set(simRecords.map((r) => r.plateId));
    const livePlateSet = new Set(liveRecords.map((r) => r.plateId));

    const uniquePlates = uniquePlateSet.size;
    const simulatedPlates = simulatedPlateSet.size;
    const livePlates = livePlateSet.size;

    const rRecords = filtered.filter((r) => r.classification === "R");
    const iRecords = filtered.filter((r) => r.classification === "I");
    const sRecords = filtered.filter((r) => r.classification === "S");

    const resistantCount = rRecords.length;
    const resistantPct = total > 0 ? (resistantCount / total) * 100 : 0;
    const susceptiblePct = total > 0 ? (sRecords.length / total) * 100 : 0;

    let totalEmpiricalCoursesWasted = 0;
    let totalAiResidualCoursesWasted = 0;
    let totalCoursesSaved = 0;
    let totalEmpiricalSpendUsd = 0;
    let totalAiResidualSpendUsd = 0;
    let totalSavedUsd = 0;
    let totalPacksSaved = 0;
    let totalCo2AvoidedKg = 0;

    for (const rec of filtered) {
      const econ = computeRecordEconomics(rec);
      totalEmpiricalCoursesWasted += econ.empiricalCoursesWasted;
      totalAiResidualCoursesWasted += econ.aiResidualCoursesWasted;
      totalCoursesSaved += econ.coursesSaved;
      totalEmpiricalSpendUsd += econ.empiricalSpendUsd;
      totalAiResidualSpendUsd += econ.aiResidualSpendUsd;
      totalSavedUsd += econ.savedUsd;
      totalPacksSaved += econ.packsSaved;
      totalCo2AvoidedKg += econ.co2AvoidedKg;
    }

    const plateDenominator = Math.max(1, uniquePlates);
    const scaleTo100 = 100 / plateDenominator;

    const empiricalCoursesWastedPer100 = totalEmpiricalCoursesWasted * scaleTo100;
    const aiGuidedResidualWastePer100 = totalAiResidualCoursesWasted * scaleTo100;
    const coursesSavedPer100 = empiricalCoursesWastedPer100 - aiGuidedResidualWastePer100;

    const wasteReductionPct =
      empiricalCoursesWastedPer100 > 0
        ? ((empiricalCoursesWastedPer100 - aiGuidedResidualWastePer100) /
            empiricalCoursesWastedPer100) *
          100
        : 0;

    const empiricalCostRaw = totalEmpiricalSpendUsd * scaleTo100;
    const aiGuidedCostRaw = totalAiResidualSpendUsd * scaleTo100;

    const empiricalMoney = reconcileWholeUsdAndNgn(empiricalCostRaw);
    const aiGuidedMoney = reconcileWholeUsdAndNgn(aiGuidedCostRaw);
    const savedUsd = Math.max(0, empiricalMoney.usd - aiGuidedMoney.usd);
    const savedNgn = savedUsd * fxRate;

    const totalHoursSaved = Math.round(uniquePlates * STEWARDSHIP_ASSUMPTIONS.hoursSavedPerPlate);
    const turnaroundReductionPct =
      ((36 * 3600 - STEWARDSHIP_ASSUMPTIONS.aiReadSeconds) / (36 * 3600)) * 100;

    return {
      total,
      liveCount,
      uniquePlates,
      simulatedPlates,
      livePlates,
      sCount: sRecords.length,
      iCount: iRecords.length,
      rCount: resistantCount,
      preventedCount: resistantCount,
      preventedPct: resistantPct,
      susceptiblePct,
      coursesSavedTotal: totalCoursesSaved,
      coursesSavedPer100,
      savingsUsdPer100: savedUsd,
      savingsNgnPer100: savedNgn,
      empiricalCoursesWastedPer100,
      aiGuidedResidualWastePer100,
      empiricalCostPer100Usd: empiricalMoney.usd,
      empiricalCostPer100Ngn: empiricalMoney.ngn,
      aiGuidedCostPer100Usd: aiGuidedMoney.usd,
      aiGuidedCostPer100Ngn: aiGuidedMoney.ngn,
      wasteReductionPct,
      totalHoursSaved,
      turnaroundReductionPct,
      totalPacksSaved: Math.round(totalPacksSaved),
      totalCo2AvoidedKg,
    };
  }, [filtered, fxRate]);

  const antibioticBreakdown: AntibioticSummary[] = useMemo(() => {
    const map = new Map<string, { s: number; i: number; r: number }>();
    for (const rec of filtered) {
      const key = normalizeAntibioticName(rec.antibiotic, rec.pathogen);
      const cur = map.get(key) ?? { s: 0, i: 0, r: 0 };
      if (rec.classification === "S") cur.s += 1;
      else if (rec.classification === "I") cur.i += 1;
      else cur.r += 1;
      map.set(key, cur);
    }

    return Array.from(map.entries())
      .map(([antibiotic, counts]) => {
        const total = counts.s + counts.i + counts.r;
        const profile = getAntibioticCostProfile(antibiotic);
        const [sDisplayPct, iDisplayPct, rDisplayPct] = roundPercentagesTo100(
          counts.s,
          counts.i,
          counts.r
        );
        return {
          antibiotic,
          total,
          sCount: counts.s,
          iCount: counts.i,
          rCount: counts.r,
          sPct: total > 0 ? (counts.s / total) * 100 : 0,
          iPct: total > 0 ? (counts.i / total) * 100 : 0,
          rPct: total > 0 ? (counts.r / total) * 100 : 0,
          sDisplayPct,
          iDisplayPct,
          rDisplayPct,
          courseCostUsd: profile.courseCostUsd,
        };
      })
      .sort((a, b) => b.rPct - a.rPct);
  }, [filtered]);

  const weeklyTrend: WeeklyPoint[] = useMemo(() => {
    const buckets = new Map<
      string,
      { total: number; r: number; empSpendUsd: number; savedSpendUsd: number; live: number }
    >();
    for (const rec of filtered) {
      const weekKey = getMondayIso(rec.timestamp);
      const cur = buckets.get(weekKey) ?? {
        total: 0,
        r: 0,
        empSpendUsd: 0,
        savedSpendUsd: 0,
        live: 0,
      };
      const econ = computeRecordEconomics(rec);
      cur.total += 1;
      if (rec.classification === "R") cur.r += 1;
      cur.empSpendUsd += econ.empiricalSpendUsd;
      cur.savedSpendUsd += econ.savedUsd;
      if (rec.source === "live_scan") cur.live += 1;
      buckets.set(weekKey, cur);
    }

    return Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-10)
      .map(([weekKey, val]) => {
        const resistancePct = val.total > 0 ? (val.r / val.total) * 100 : 0;
        const wastageAvoidedPct =
          val.empSpendUsd > 0 ? (val.savedSpendUsd / val.empSpendUsd) * 100 : 0;
        return {
          weekKey,
          label: val.live > 0 ? `${formatWeekLabel(weekKey)}*` : formatWeekLabel(weekKey),
          total: val.total,
          resistancePct,
          wastageAvoidedPct,
          liveCount: val.live,
        };
      });
  }, [filtered]);

  const filteredLogs = useMemo(() => {
    return filtered.filter((rec) => {
      if (logSourceFilter === "live_scan" && rec.source !== "live_scan") return false;
      if (logSourceFilter === "simulated" && rec.source === "live_scan") return false;
      if (logSearch.trim()) {
        const q = logSearch.toLowerCase();
        const match =
          rec.plateId.toLowerCase().includes(q) ||
          rec.pathogen.toLowerCase().includes(q) ||
          rec.antibiotic.toLowerCase().includes(q) ||
          rec.clinicUnit.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [filtered, logSourceFilter, logSearch]);

  const handleDownloadDatasetCsv = () => {
    const csv = exportSurveillanceCsv(records);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zonecheck_simulated_surveillance_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleGenerateInsight = async () => {
    setIsGeneratingInsight(true);
    setInsightError(null);
    setCopiedBrief(false);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 25000);

    try {
      const res = await fetch("/api/stewardship-insight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          pathogenFilter,
          unitFilter,
          totalRecords: metrics.total,
          liveScanCount: metrics.liveCount,
          resistantCount: metrics.rCount,
          resistantPct: metrics.preventedPct,
          coursesSavedPer100: metrics.coursesSavedPer100,
          savingsUsdPer100: metrics.savingsUsdPer100,
          savingsNgnPer100: metrics.savingsNgnPer100,
          antibioticBreakdown: antibioticBreakdown.map((a) => ({
            antibiotic: a.antibiotic,
            total: a.total,
            susceptiblePct: Number(a.sPct.toFixed(1)),
            intermediatePct: Number(a.iPct.toFixed(1)),
            resistantPct: Number(a.rPct.toFixed(1)),
            courseCostUsd: a.courseCostUsd,
          })),
        }),
      });

      const rawText = await res.text();
      let payload: Partial<StewardshipInsightResponse> & { error?: string } = {};
      try {
        payload = rawText ? JSON.parse(rawText) : {};
      } catch {
        const trimmed = rawText.trim().toLowerCase();
        if (trimmed.startsWith("<!doctype") || trimmed.startsWith("<html")) {
          throw new Error(
            "Advisor endpoint returned HTML instead of JSON. Verify the Express server is running."
          );
        }
        throw new Error(`Invalid response from stewardship advisor (HTTP ${res.status}).`);
      }

      if (!res.ok) {
        throw new Error(payload.error || `Advisor request failed (HTTP ${res.status}).`);
      }

      setInsight({
        summaryHeadline:
          payload.summaryHeadline || "Stewardship & Procurement Recommendation Ready",
        bullets: Array.isArray(payload.bullets) ? payload.bullets : [],
        modelUsed: payload.modelUsed,
      });
      setInsightFilterKey(currentFilterKey);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setInsightError(
          "Advisor request timed out on a slow connection (25s limit). Please click again to retry."
        );
      } else {
        setInsightError(
          err instanceof Error
            ? err.message
            : "Unable to generate AI stewardship recommendation. Please check your connection and try again."
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsGeneratingInsight(false);
    }
  };

  const handleCopyBrief = async () => {
    if (!insight) return;
    const text = [
      `ZoneCheck Stewardship & Procurement Brief`,
      `Cohort: ${pathogenFilter === "ALL" ? "All Pathogens" : pathogenFilter} · ${
        unitFilter === "ALL" ? "All Units" : unitFilter
      } (${metrics.total} readings across ${metrics.uniquePlates} plates)`,
      `Summary: ${insight.summaryHeadline}`,
      ...insight.bullets.map((b, i) => `${i + 1}. ${b}`),
      `Modeled Savings / 100 Plates: $${metrics.savingsUsdPer100.toLocaleString()} (₦${metrics.savingsNgnPer100.toLocaleString()}) · ${metrics.coursesSavedPer100.toFixed(1)} redundant courses avoided`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 2500);
    } catch {
      const blob = new Blob([text], { type: "text/plain;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `zonecheck_stewardship_brief_${new Date().toISOString().slice(0, 10)}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  // Line Chart geometry
  const chartW = 580;
  const chartH = 250;
  const padL = 46;
  const padR = 40;
  const padT = 20;
  const padB = 38;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const maxTrendY = 100;

  const getTrendX = (idx: number, len: number) =>
    len <= 1 ? padL + plotW / 2 : padL + (idx / (len - 1)) * plotW;
  const getTrendY = (pct: number) =>
    padT + plotH - (Math.min(maxTrendY, Math.max(0, pct)) / maxTrendY) * plotH;

  const resistancePath = weeklyTrend
    .map(
      (pt, idx) =>
        `${idx === 0 ? "M" : "L"} ${getTrendX(idx, weeklyTrend.length).toFixed(1)} ${getTrendY(
          pt.resistancePct
        ).toFixed(1)}`
    )
    .join(" ");

  const wastagePath = weeklyTrend
    .map(
      (pt, idx) =>
        `${idx === 0 ? "M" : "L"} ${getTrendX(idx, weeklyTrend.length).toFixed(1)} ${getTrendY(
          pt.wastageAvoidedPct
        ).toFixed(1)}`
    )
    .join(" ");

  const renderClassificationCall = (call: "S" | "I" | "R") => {
    if (call === "S") {
      return (
        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-emerald-700">
          ● S
        </span>
      );
    }
    if (call === "I") {
      return (
        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-amber-700">
          ▲ I
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-rose-700">
        ✖ R
      </span>
    );
  };

  const subTabs: ReadonlyArray<{
    id: StewardshipSubTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: "overview", label: "Overview", icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: "surveillance", label: "Surveillance", icon: <Activity className="w-3.5 h-3.5" /> },
    { id: "interception", label: "Interception & AI", icon: <PiggyBank className="w-3.5 h-3.5" /> },
    { id: "logs", label: "Logs & Methods", icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Unified Header + Cohort Filters + Focused Sub-Page Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Stewardship &amp; Utilization
            </h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
              <span className="font-medium text-amber-800">
                Simulated baseline · Real lab validation in progress
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums">{metrics.total} zone readings</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums">
                {metrics.simulatedPlates} simulated plate{metrics.simulatedPlates === 1 ? "" : "s"}
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span
                className={`font-mono tabular-nums ${
                  metrics.liveCount > 0 ? "text-teal-700 font-semibold" : ""
                }`}
              >
                {metrics.livePlates} live plate{metrics.livePlates === 1 ? "" : "s"} (
                {metrics.liveCount} zone{metrics.liveCount === 1 ? "" : "s"})
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadDatasetCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onResetDataset();
                setInsight(null);
                setInsightError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Baseline</span>
            </button>
          </div>
        </div>

        {/* Interactive Pathogen & Clinic Unit Filter Controls */}
        <div className="pt-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Pathogen:</span>
            <div
              className="inline-flex flex-wrap items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200"
              role="group"
              aria-label="Filter by pathogen"
            >
              {(["ALL", "E. coli", "K. pneumoniae", "S. aureus"] as PathogenFilter[]).map(
                (org) => (
                  <button
                    key={org}
                    type="button"
                    onClick={() => setPathogenFilter(org)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      org !== "ALL" ? "italic" : ""
                    } ${
                      pathogenFilter === org
                        ? "bg-white text-teal-900 shadow-xs font-semibold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {org === "ALL" ? "All Pathogens" : org}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Unit:</span>
            <div
              className="inline-flex flex-wrap items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200"
              role="group"
              aria-label="Filter by clinic unit"
            >
              {(["ALL", "Outpatient", "Maternity", "General Ward"] as UnitFilter[]).map((unit) => (
                <button
                  key={unit}
                  type="button"
                  onClick={() => setUnitFilter(unit)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    unitFilter === unit
                      ? "bg-white text-teal-900 shadow-xs font-semibold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {unit === "ALL" ? "All Units" : unit}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Focused Sub-Page Tabs (breaks Screen 2 density into 4 clean pages) */}
        <div
          className="pt-3 border-t border-slate-200 flex items-center gap-1.5 overflow-x-auto"
          role="tablist"
          aria-label="Stewardship sub-pages"
        >
          {subTabs.map((tab) => {
            const isActive = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? "bg-teal-700 text-white border-teal-700"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty Filter State Guardrail */}
      {metrics.total === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <p className="text-base font-semibold text-slate-900">
            No surveillance records match the selected filters
          </p>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Try clearing the Pathogen or Clinic Unit filters, scan a new Kirby-Bauer plate, or
            restore the 150-record simulated baseline dataset.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setPathogenFilter("ALL");
                setUnitFilter("ALL");
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              Show All Records
            </button>
            <button
              type="button"
              onClick={onGoToScanner}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              Scan New Plate
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* SUB-PAGE 1: OVERVIEW (Executive Summary + 4 KPIs + SDG 12 Alignment) */}
          {subTab === "overview" && (
            <div className="space-y-5">
              {/* Executive Stewardship Impact Hero Card */}
              <section
                aria-label="Executive Stewardship Summary"
                className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-2 max-w-3xl">
                    <div className="text-xs font-semibold uppercase tracking-wider text-teal-800">
                      Executive Stewardship Summary
                    </div>
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight text-balance">
                      High-Yield Intervention Impact
                    </h2>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      AST-guided regimens avoid an estimated{" "}
                      <strong className="font-mono tabular-nums text-slate-900">
                        {metrics.coursesSavedPer100.toFixed(1)} redundant courses per 100 plates
                      </strong>{" "}
                      across {metrics.total} sampled zone readings ({metrics.uniquePlates} plate
                      {metrics.uniquePlates === 1 ? "" : "s"}), diverting{" "}
                      <strong className="font-mono tabular-nums text-slate-900">
                        ₦{metrics.savingsNgnPer100.toLocaleString()} ($
                        {metrics.savingsUsdPer100.toLocaleString()})
                      </strong>{" "}
                      per 100 plates from blind empirical misuse while cutting diagnostic turnaround
                      by{" "}
                      <strong className="font-mono tabular-nums text-slate-900">
                        {metrics.turnaroundReductionPct.toFixed(1)}%
                      </strong>
                      .
                    </p>
                  </div>

                  <div className="w-10 h-10 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5 text-teal-700" />
                  </div>
                </div>

                {/* 3 Key Inline Figures */}
                <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                      Susceptible Yield
                    </div>
                    <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-emerald-700">
                      {metrics.susceptiblePct.toFixed(1)}% S ({metrics.sCount} reads)
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                      AI Read Turnaround
                    </div>
                    <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-900">
                      {STEWARDSHIP_ASSUMPTIONS.aiReadSeconds} sec
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                      Resistant Intercepted
                    </div>
                    <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-rose-700">
                      {metrics.preventedPct.toFixed(1)}% R ({metrics.rCount} flagged)
                    </div>
                  </div>
                </div>

                {/* Focused Navigation CTAs to Sub-Pages */}
                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSubTab("surveillance")}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <BarChart3 className="w-3.5 h-3.5 text-teal-700" />
                    <span>Surveillance Profile</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setSubTab("interception")}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <span>Review Savings &amp; AI Advisor</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </section>

              {/* 4-Card Clinical & Economic KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600">Resistance Flagged</span>
                    <ShieldCheck className="w-4 h-4 text-rose-600 shrink-0" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                      {metrics.preventedPct.toFixed(1)}%
                    </span>
                    <span className="text-xs font-mono tabular-nums text-rose-700 font-semibold">
                      {metrics.preventedCount} / {metrics.total} reads
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-slate-600 leading-snug">
                    vs. ~{STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkPct}% unnecessary Rx (
                    <a
                      href={STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-teal-700 underline hover:text-teal-900 inline-flex items-center gap-0.5"
                    >
                      <span>Fleming-Dutra et al.</span>
                      <ExternalLink className="w-3 h-3 inline" />
                    </a>
                    )
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600">Waste Avoided</span>
                    <Leaf className="w-4 h-4 text-emerald-700 shrink-0" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-mono font-semibold tabular-nums text-emerald-700">
                      {metrics.wasteReductionPct.toFixed(1)}%
                    </span>
                    <span className="text-xs font-mono tabular-nums text-emerald-700 font-semibold">
                      −{metrics.coursesSavedPer100.toFixed(1)} courses
                    </span>
                  </div>
                  <p className="mt-2 text-xs font-mono tabular-nums text-slate-600">
                    per 100 test plates
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600">Rx Spend Saved</span>
                    <DollarSign className="w-4 h-4 text-teal-700 shrink-0" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-mono font-semibold tabular-nums text-teal-800">
                      ${metrics.savingsUsdPer100.toLocaleString()}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-600 font-semibold">
                      ₦{metrics.savingsNgnPer100.toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-2 text-xs font-mono tabular-nums text-slate-600">
                    saved per 100 test plates
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600">Time &amp; Packaging</span>
                    <Clock className="w-4 h-4 text-teal-700 shrink-0" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                      {metrics.totalHoursSaved.toLocaleString()}h
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {metrics.totalCo2AvoidedKg.toFixed(1)} kg CO₂e
                    </span>
                  </div>
                  <p className="mt-2 text-xs font-mono tabular-nums text-slate-600">
                    {metrics.totalPacksSaved.toLocaleString()} blister packs &amp; vials avoided
                  </p>
                </div>
              </div>

              {/* SDG 12 Impact Alignment Strip */}
              <section
                aria-label="UN SDG 12 Impact Mapping"
                className="bg-white border border-slate-200 rounded-xl p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-sm font-semibold text-slate-900">
                    SDG 12 Impact Alignment (Responsible Consumption &amp; Production)
                  </h2>
                  <span className="text-xs text-slate-500">
                    Modeled link between susceptibility testing and clinic pharmacy waste
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                  {STEWARDSHIP_ASSUMPTIONS.sdg12Targets.map((item, idx) => (
                    <div
                      key={item.target}
                      className={`py-3 md:py-0 ${
                        idx === 0 ? "md:pr-5" : idx === 1 ? "md:px-5" : "md:pl-5"
                      } space-y-1`}
                    >
                      <div className="text-xs font-semibold text-teal-800">
                        {item.target}: {item.title}
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{item.mapping}</p>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* SUB-PAGE 2: SURVEILLANCE (Resistance Profile + Weekly Trend) */}
          {subTab === "surveillance" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Stacked Bar Chart: Antibiotic Resistance Profile */}
              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Resistance Profile (% S / I / R)
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Computed from {metrics.total} filtered zone readings · bars sum to 100%
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className="text-emerald-700 font-semibold">● S</span>
                      <span className="text-amber-700 font-semibold">▲ I</span>
                      <span className="text-rose-700 font-semibold">✖ R</span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {antibioticBreakdown.map((item) => {
                      const isHovered = hoveredAbx === item.antibiotic;
                      return (
                        <div
                          key={item.antibiotic}
                          onMouseEnter={() => setHoveredAbx(item.antibiotic)}
                          onMouseLeave={() => setHoveredAbx(null)}
                          className={`p-2 -mx-2 rounded-lg transition-colors ${
                            isHovered ? "bg-slate-50" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-medium text-slate-900 truncate">
                                {item.antibiotic}
                              </span>
                              <span className="font-mono text-slate-500 tabular-nums">
                                n={item.total}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 font-mono text-xs tabular-nums shrink-0">
                              <span className="text-emerald-700">{item.sDisplayPct}% S</span>
                              <span className="text-slate-300">·</span>
                              <span className="text-amber-700">{item.iDisplayPct}% I</span>
                              <span className="text-slate-300">·</span>
                              <span className="text-rose-700 font-semibold">
                                {item.rDisplayPct}% R
                              </span>
                            </div>
                          </div>

                          <div
                            className="h-3.5 w-full rounded-full overflow-hidden flex bg-slate-100"
                            role="img"
                            aria-label={`${item.antibiotic}: ${item.sDisplayPct}% Susceptible, ${item.iDisplayPct}% Intermediate, ${item.rDisplayPct}% Resistant`}
                          >
                            {item.sPct > 0 && (
                              <div
                                style={{ width: `${item.sPct}%` }}
                                className="bg-emerald-600 h-full"
                              />
                            )}
                            {item.iPct > 0 && (
                              <div
                                style={{ width: `${item.iPct}%` }}
                                className="bg-amber-500 h-full"
                              />
                            )}
                            {item.rPct > 0 && (
                              <div
                                style={{ width: `${item.rPct}%` }}
                                className="bg-rose-600 h-full"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200 text-xs font-mono text-slate-600 min-h-[24px] tabular-nums">
                  {hoveredAbx ? (
                    (() => {
                      const row = antibioticBreakdown.find((a) => a.antibiotic === hoveredAbx);
                      if (!row) return null;
                      return (
                        <span>
                          {row.antibiotic}: {row.sCount} S · {row.iCount} I · {row.rCount} R · Unit
                          course ${row.courseCostUsd.toFixed(2)} (₦
                          {Math.round(row.courseCostUsd * fxRate).toLocaleString()})
                        </span>
                      );
                    })()
                  ) : (
                    <span>Hover any antibiotic bar to inspect exact counts and unit course cost</span>
                  )}
                </div>
              </div>

              {/* Weekly Resistance & Utilization Trend Line Chart */}
              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Weekly Resistance &amp; Utilization Trend
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Simulated trend computed from active filtered records (% R vs. % empirical
                      spend avoided)
                    </p>
                  </div>

                  <div className="flex items-center gap-4 text-xs font-mono shrink-0">
                    <span className="inline-flex items-center gap-1.5 text-rose-700">
                      <span className="w-3.5 h-0.5 bg-rose-600 inline-block" />
                      Resistance %
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-teal-700">
                      <span className="w-3.5 h-0.5 border-t-2 border-dashed border-teal-700 inline-block" />
                      Spend Avoided %
                    </span>
                  </div>
                </div>

                <div className="w-full overflow-x-auto">
                  <svg
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    className="w-full min-w-[420px] h-auto"
                    role="img"
                    aria-label="Weekly resistance and empirical spend waste avoided trend line chart"
                  >
                    {[0, 25, 50, 75, 100].map((tick) => {
                      const y = getTrendY(tick);
                      return (
                        <g key={tick}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={chartW - padR}
                            y2={y}
                            stroke="#E2E8F0"
                            strokeWidth="1"
                          />
                          <text
                            x={padL - 8}
                            y={y + 4}
                            textAnchor="end"
                            fill="#475569"
                            fontSize="11.5"
                            fontFamily="IBM Plex Mono, monospace"
                          >
                            {tick}%
                          </text>
                        </g>
                      );
                    })}

                    <line
                      x1={padL}
                      y1={padT + plotH}
                      x2={chartW - padR}
                      y2={padT + plotH}
                      stroke="#94A3B8"
                      strokeWidth="1"
                    />

                    {weeklyTrend.length > 1 && (
                      <>
                        <path
                          d={wastagePath}
                          fill="none"
                          stroke="#0F766E"
                          strokeWidth="2.4"
                          strokeDasharray="6 4"
                        />
                        <path d={resistancePath} fill="none" stroke="#DC2626" strokeWidth="2.6" />
                      </>
                    )}

                    {weeklyTrend.map((pt, idx) => {
                      const cx = getTrendX(idx, weeklyTrend.length);
                      const ry = getTrendY(pt.resistancePct);
                      const wy = getTrendY(pt.wastageAvoidedPct);
                      const isHovered = hoveredWeekIdx === idx;
                      return (
                        <g
                          key={pt.weekKey}
                          onMouseEnter={() => setHoveredWeekIdx(idx)}
                          onMouseLeave={() => setHoveredWeekIdx(null)}
                          className="cursor-pointer"
                        >
                          {isHovered && (
                            <line
                              x1={cx}
                              y1={padT}
                              x2={cx}
                              y2={padT + plotH}
                              stroke="#CBD5E1"
                              strokeWidth="1"
                              strokeDasharray="3 3"
                            />
                          )}
                          <rect
                            x={cx - 22}
                            y={padT}
                            width={44}
                            height={plotH}
                            fill="transparent"
                          />
                          <circle
                            cx={cx}
                            cy={wy}
                            r={isHovered ? 6 : 4}
                            fill="#0F766E"
                            stroke="#FFFFFF"
                            strokeWidth="1.5"
                          />
                          <circle
                            cx={cx}
                            cy={ry}
                            r={isHovered ? 6 : 4.5}
                            fill="#DC2626"
                            stroke="#FFFFFF"
                            strokeWidth="1.5"
                          />
                          <text
                            x={cx}
                            y={chartH - 10}
                            textAnchor="middle"
                            fill={pt.liveCount > 0 ? "#0F766E" : "#475569"}
                            fontWeight={pt.liveCount > 0 ? "600" : "500"}
                            fontSize="11.5"
                            fontFamily="IBM Plex Mono, monospace"
                          >
                            {pt.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="mt-2 pt-3 border-t border-slate-200 text-xs font-mono text-slate-600 min-h-[24px] tabular-nums flex flex-wrap items-center justify-between gap-2">
                  {hoveredWeekIdx !== null && weeklyTrend[hoveredWeekIdx] ? (
                    <span>
                      Week of {formatWeekLabel(weeklyTrend[hoveredWeekIdx].weekKey)} (n=
                      {weeklyTrend[hoveredWeekIdx].total}): Resistance{" "}
                      {weeklyTrend[hoveredWeekIdx].resistancePct.toFixed(1)}% · Spend Avoided{" "}
                      {weeklyTrend[hoveredWeekIdx].wastageAvoidedPct.toFixed(1)}%
                      {weeklyTrend[hoveredWeekIdx].liveCount > 0
                        ? ` · ${weeklyTrend[hoveredWeekIdx].liveCount} live`
                        : ""}
                    </span>
                  ) : (
                    <span>Hover any week marker to inspect exact rates</span>
                  )}
                  {metrics.liveCount > 0 && (
                    <span className="text-teal-700 font-semibold">*Includes live plate scans</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SUB-PAGE 3: INTERCEPTION & AI ADVISOR */}
          {subTab === "interception" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Empirical vs. AI-Guided Prescribing Impact */}
              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Empirical vs. AI-Guided Prescribing
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Modeled wasted courses &amp; procurement spend per 100 plates
                      </p>
                    </div>
                    <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums shrink-0">
                      −{metrics.wasteReductionPct.toFixed(1)}% waste
                    </span>
                  </div>

                  <div className="mt-5 space-y-5">
                    {/* Wasted Drug Courses Comparison */}
                    <div className="space-y-3">
                      <div className="text-xs font-semibold text-slate-800">
                        Wasted Drug Courses / 100 Plates
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-mono text-slate-700 mb-1.5 tabular-nums">
                          <span>Blind Empirical Treatment</span>
                          <span className="font-semibold text-rose-700">
                            {metrics.empiricalCoursesWastedPer100.toFixed(1)} courses
                          </span>
                        </div>
                        <div className="h-3.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full bg-rose-600 rounded-full" style={{ width: "100%" }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-mono text-slate-700 mb-1.5 tabular-nums">
                          <span>AI-Guided Targeted Therapy</span>
                          <span className="font-semibold text-teal-700">
                            {metrics.aiGuidedResidualWastePer100.toFixed(1)} courses
                          </span>
                        </div>
                        <div className="h-3.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-teal-700 rounded-full transition-all duration-300"
                            style={{
                              width: `${
                                metrics.empiricalCoursesWastedPer100 > 0
                                  ? Math.min(
                                      100,
                                      (metrics.aiGuidedResidualWastePer100 /
                                        metrics.empiricalCoursesWastedPer100) *
                                        100
                                    )
                                  : 0
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Procurement Cost Comparison */}
                    <div className="space-y-3 pt-4 border-t border-slate-200">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800">
                          Ineffective Antibiotic Spend / 100 Plates
                        </span>
                        <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                          Saves ${metrics.savingsUsdPer100.toLocaleString()}
                        </span>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-mono text-slate-700 mb-1.5 tabular-nums">
                          <span>Blind Empirical Waste Spend</span>
                          <span className="font-semibold text-rose-700">
                            ${metrics.empiricalCostPer100Usd.toLocaleString()} (₦
                            {metrics.empiricalCostPer100Ngn.toLocaleString()})
                          </span>
                        </div>
                        <div className="h-3.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full bg-amber-500 rounded-full" style={{ width: "100%" }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-mono text-slate-700 mb-1.5 tabular-nums">
                          <span>AI-Guided Residual Spend</span>
                          <span className="font-semibold text-emerald-700">
                            ${metrics.aiGuidedCostPer100Usd.toLocaleString()} (₦
                            {metrics.aiGuidedCostPer100Ngn.toLocaleString()})
                          </span>
                        </div>
                        <div className="h-3.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                            style={{
                              width: `${
                                metrics.empiricalCostPer100Usd > 0
                                  ? Math.min(
                                      100,
                                      (metrics.aiGuidedCostPer100Usd /
                                        metrics.empiricalCostPer100Usd) *
                                        100
                                    )
                                  : 0
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200 text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900">Net Institutional Diversion:</strong>{" "}
                  <span className="font-mono tabular-nums font-semibold text-teal-800">
                    ${metrics.savingsUsdPer100.toLocaleString()} (₦
                    {metrics.savingsNgnPer100.toLocaleString()})
                  </span>{" "}
                  saved &amp;{" "}
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {metrics.coursesSavedPer100.toFixed(1)}
                  </span>{" "}
                  of{" "}
                  <span className="font-mono tabular-nums font-semibold">
                    {metrics.empiricalCoursesWastedPer100.toFixed(1)}
                  </span>{" "}
                  wasted courses avoided per 100 plates (at ₦{fxRate.toLocaleString()}/USD).
                </div>
              </div>

              {/* AI Stewardship & Procurement Advisor */}
              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        AI Stewardship &amp; Procurement Advisor
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Synthesizes filtered susceptibility and cost metrics into pharmacy
                        recommendations
                      </p>
                    </div>
                    <span className="text-xs font-mono text-teal-800 font-semibold shrink-0">
                      Next-Month Rx
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleGenerateInsight}
                    disabled={isGeneratingInsight}
                    className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {isGeneratingInsight
                        ? "Analyzing Surveillance Metrics..."
                        : "Generate Procurement & Stewardship Insight"}
                    </span>
                  </button>

                  {insightError && (
                    <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                      <span>{insightError}</span>
                    </div>
                  )}

                  {isGeneratingInsight && (
                    <div className="space-y-2.5 pt-1">
                      <div className="h-4 bg-slate-100 rounded w-3/4 animate-pulse" />
                      <div className="h-14 bg-slate-100 rounded w-full animate-pulse" />
                      <div className="h-14 bg-slate-100 rounded w-full animate-pulse" />
                      <div className="h-14 bg-slate-100 rounded w-full animate-pulse" />
                    </div>
                  )}

                  {!isGeneratingInsight && insight && (
                    <div className="space-y-3 pt-1">
                      {insightFilterKey !== currentFilterKey && (
                        <div className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                          Filters changed since this brief was generated — click above to refresh.
                        </div>
                      )}

                      <p className="text-xs sm:text-sm font-semibold text-slate-900 leading-relaxed">
                        {insight.summaryHeadline}
                      </p>

                      <ol className="divide-y divide-slate-200 border-t border-b border-slate-200 text-xs sm:text-sm text-slate-700">
                        {insight.bullets.map((bullet, idx) => (
                          <li key={idx} className="py-3 leading-relaxed flex gap-3">
                            <span className="font-mono font-semibold text-teal-700 shrink-0">
                              0{idx + 1}.
                            </span>
                            <span>{bullet}</span>
                          </li>
                        ))}
                      </ol>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-xs font-mono text-slate-500">
                          {pathogenFilter === "ALL" ? "All Pathogens" : pathogenFilter} ·{" "}
                          {unitFilter === "ALL" ? "All Units" : unitFilter}
                        </span>
                        <button
                          type="button"
                          onClick={handleCopyBrief}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {copiedBrief ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Brief Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy Pharmacy Committee Brief</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {!isGeneratingInsight && !insight && !insightError && (
                    <div className="py-4 border-t border-slate-200 text-xs sm:text-sm text-slate-600 leading-relaxed">
                      Click <strong>Generate Procurement &amp; Stewardship Insight</strong> to send
                      the active filtered resistance rates and drug cost profile for 3
                      administrator-ready recommendations.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SUB-PAGE 4: LOGS & METHODS (Surveillance Log + Assumptions, FX & Unit Drug Cost Table) */}
          {subTab === "logs" && (
            <div className="space-y-5">
              {/* Collapsible Assumptions, FX & Methodology Panel */}
              <section
                aria-label="Assumptions and Methodology"
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setShowAssumptions((v) => !v)}
                  className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <Info className="w-4 h-4 text-teal-700 shrink-0" />
                    <span className="text-sm font-semibold text-slate-900">
                      Assumptions, FX Rate (₦{fxRate.toLocaleString()}/USD) &amp; Unit Drug Costs
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-800 shrink-0">
                    <span>{showAssumptions ? "Hide" : "Expand"}</span>
                    {showAssumptions ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </span>
                </button>

                {showAssumptions && (
                  <div className="p-5 border-t border-slate-200 space-y-5 text-xs sm:text-sm text-slate-700">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                      <div className="pt-3 md:pt-0 md:pr-4 space-y-1">
                        <div className="font-semibold text-slate-900">Courses Avoided per Call</div>
                        <p className="font-mono text-xs text-slate-600 tabular-nums">
                          R: {STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerResistantCall.toFixed(2)} (
                          {STEWARDSHIP_ASSUMPTIONS.empiricalWasteMultiplierPerResistant.toFixed(2)}{" "}
                          − {STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerResistant.toFixed(2)})
                          <br />
                          I: {STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerIntermediateCall.toFixed(2)}{" "}
                          ({STEWARDSHIP_ASSUMPTIONS.empiricalWasteMultiplierPerIntermediate.toFixed(2)}{" "}
                          − {STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerIntermediate.toFixed(2)})
                          <br />
                          S: {STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerSusceptibleCall.toFixed(2)}{" "}
                          ({STEWARDSHIP_ASSUMPTIONS.empiricalUnnecessaryBufferPerSusceptible.toFixed(2)}{" "}
                          − {STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerSusceptible.toFixed(2)})
                        </p>
                      </div>

                      <div className="pt-3 md:pt-0 md:px-4 space-y-1">
                        <div className="font-semibold text-slate-900">
                          Exchange Rate &amp; Turnaround
                        </div>
                        <p className="text-xs leading-relaxed text-slate-600">
                          <strong className="text-slate-900">FX:</strong> ₦
                          {fxRate.toLocaleString()} = $1.00 USD applied uniformly.
                          <br />
                          <strong className="text-slate-900">Turnaround:</strong>{" "}
                          {STEWARDSHIP_ASSUMPTIONS.hoursSavedFormula}.
                        </p>
                      </div>

                      <div className="pt-3 md:pt-0 md:pl-4 space-y-1">
                        <div className="font-semibold text-slate-900">
                          External Prescribing Benchmark
                        </div>
                        <p className="text-xs leading-relaxed text-slate-600">
                          ~{STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkPct}% of outpatient
                          antibiotic prescriptions are unnecessary ({" "}
                          <a
                            href={STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-teal-700 underline hover:text-teal-900 inline-flex items-center gap-0.5"
                          >
                            <span>{STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkCitation}</span>
                            <ExternalLink className="w-3 h-3 inline" />
                          </a>
                          ).
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-200 text-xs text-slate-600">
                      <div>
                        <div className="font-semibold text-slate-900 mb-1">
                          Packaging Waste Calculation
                        </div>
                        <p className="leading-relaxed">
                          {STEWARDSHIP_ASSUMPTIONS.packagingWasteMethod}
                        </p>
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900 mb-1">
                          CO₂e Estimation Method (Estimate Only)
                        </div>
                        <p className="leading-relaxed">
                          {STEWARDSHIP_ASSUMPTIONS.co2EstimationMethod}
                        </p>
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                        Unit Drug Cost, Packaging &amp; CO₂e Constants (per 5-day course)
                      </div>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                              <th className="py-2 px-3 font-medium">Antibiotic</th>
                              <th className="py-2 px-3 font-medium">AWaRe</th>
                              <th className="py-2 px-3 font-medium text-right">USD / Course</th>
                              <th className="py-2 px-3 font-medium text-right">
                                NGN (@ ₦{fxRate.toLocaleString()})
                              </th>
                              <th className="py-2 px-3 font-medium">Packaging / Course</th>
                              <th className="py-2 px-3 font-medium text-right">Est. kg CO₂e</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                            {Object.entries(STEWARDSHIP_ASSUMPTIONS.antibioticProfiles).map(
                              ([drug, prof]) => (
                                <tr key={drug}>
                                  <td className="py-2 px-3 font-sans font-medium text-slate-900">
                                    {drug}
                                  </td>
                                  <td className="py-2 px-3 font-sans text-slate-700">
                                    {prof.awarenessTier}
                                  </td>
                                  <td className="py-2 px-3 text-right text-slate-800">
                                    ${prof.courseCostUsd.toFixed(2)}
                                  </td>
                                  <td className="py-2 px-3 text-right text-slate-800">
                                    ₦{Math.round(prof.courseCostUsd * fxRate).toLocaleString()}
                                  </td>
                                  <td className="py-2 px-3 font-sans text-slate-700">
                                    {prof.packagingFormat}
                                  </td>
                                  <td className="py-2 px-3 text-right text-slate-700">
                                    {prof.co2KgPerWastedCourse.toFixed(2)}
                                  </td>
                                </tr>
                              )
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Surveillance Log Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Surveillance Zone Log
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Simulated baseline records combined with live confirmed plate scans
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-600 tabular-nums">
                    Showing{" "}
                    {showAllLogs ? filteredLogs.length : Math.min(25, filteredLogs.length)} of{" "}
                    {filteredLogs.length} readings
                  </span>
                </div>

                {/* Log Filter Bar */}
                <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="relative w-full sm:w-72">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Filter plate ID, pathogen, antibiotic..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700"
                    />
                  </div>

                  <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                    {(
                      [
                        { id: "ALL", label: "All Sources" },
                        { id: "live_scan", label: "Live Scans" },
                        { id: "simulated", label: "Simulated" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLogSourceFilter(opt.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          logSourceFilter === opt.id
                            ? "bg-white text-teal-900 shadow-xs font-semibold"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                        <th className="py-2.5 px-4 whitespace-nowrap">Timestamp</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Plate ID</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Unit</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Pathogen</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Antibiotic</th>
                        <th className="py-2.5 px-4 whitespace-nowrap text-right">Zone (mm)</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Call</th>
                        <th className="py-2.5 px-4 whitespace-nowrap text-right">Confidence</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">Source</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {(showAllLogs ? filteredLogs : filteredLogs.slice(0, 25)).map((rec) => (
                        <tr
                          key={rec.id}
                          className={
                            rec.source === "live_scan"
                              ? "bg-teal-50/40 hover:bg-teal-50/70"
                              : "hover:bg-slate-50/70"
                          }
                        >
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {rec.timestamp.slice(0, 16).replace("T", " ")}
                          </td>
                          <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {rec.plateId}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                            {rec.clinicUnit}
                          </td>
                          <td className="py-2.5 px-4 italic font-medium text-slate-900 whitespace-nowrap">
                            {rec.pathogen}
                          </td>
                          <td className="py-2.5 px-4 text-slate-800 whitespace-nowrap">
                            {rec.antibiotic}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-right font-semibold text-slate-900 whitespace-nowrap">
                            {rec.zoneDiameterMm.toFixed(1)}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            {renderClassificationCall(rec.classification)}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                            {Math.round(rec.confidence * 100)}%
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span
                              className={`text-xs font-medium ${
                                rec.source === "live_scan"
                                  ? "text-teal-700 font-semibold"
                                  : "text-slate-500"
                              }`}
                            >
                              {rec.source === "live_scan" ? "Live scan" : "Simulated"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {filteredLogs.length > 25 && (
                  <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllLogs((v) => !v)}
                      className="text-xs font-semibold text-teal-700 hover:text-teal-900 cursor-pointer"
                    >
                      {showAllLogs
                        ? "Show Latest 25 Readings"
                        : `View All ${filteredLogs.length} Surveillance Logs →`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
