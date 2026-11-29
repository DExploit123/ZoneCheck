import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  DollarSign,
  Download,
  ExternalLink,
  Info,
  Leaf,
  RotateCcw,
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

// Largest-remainder integer rounding so S% + I% + R% always equals exactly 100%
function roundPercentagesTo100(sCount: number, iCount: number, rCount: number): [number, number, number] {
  const total = sCount + iCount + rCount;
  if (total <= 0) return [0, 0, 0];
  const exact = [(sCount / total) * 100, (iCount / total) * 100, (rCount / total) * 100];
  const floored = exact.map((v) => Math.floor(v));
  let remainder = 100 - (floored[0] + floored[1] + floored[2]);
  const order = exact
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < remainder; k++) {
    floored[order[k].idx] += 1;
  }
  return [floored[0], floored[1], floored[2]];
}

// Convert USD -> NGN using the single rounded display dollar value when rounded to whole dollars
// so hand spot-checks (displayed USD × FX rate === displayed NGN) always reconcile exactly.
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
  const [pathogenFilter, setPathogenFilter] = useState<PathogenFilter>("ALL");
  const [unitFilter, setUnitFilter] = useState<UnitFilter>("ALL");
  const [hoveredAbx, setHoveredAbx] = useState<string | null>(null);
  const [hoveredWeekIdx, setHoveredWeekIdx] = useState<number | null>(null);
  const [showAssumptions, setShowAssumptions] = useState<boolean>(true);

  const [insight, setInsight] = useState<StewardshipInsightResponse | null>(null);
  const [insightFilterKey, setInsightFilterKey] = useState<string>("");
  const [isGeneratingInsight, setIsGeneratingInsight] = useState<boolean>(false);
  const [insightError, setInsightError] = useState<string | null>(null);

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

    // Reconcile displayed USD and NGN cleanly at exact fxRate
    const empiricalMoney = reconcileWholeUsdAndNgn(empiricalCostRaw);
    const aiGuidedMoney = reconcileWholeUsdAndNgn(aiGuidedCostRaw);
    const savedUsd = Math.max(0, empiricalMoney.usd - aiGuidedMoney.usd);
    const savedNgn = savedUsd * fxRate;

    const totalHoursSaved = Math.round(uniquePlates * STEWARDSHIP_ASSUMPTIONS.hoursSavedPerPlate);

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
        // Derived independently from cost-weighted empirical waste avoided vs blind empirical spend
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

  // Line Chart geometry (larger margins & readable fonts for projector + phone)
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

  const renderClassificationBadge = (call: "S" | "I" | "R") => {
    if (call === "S") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-xs font-semibold">
          ● S
        </span>
      );
    }
    if (call === "I") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-mono text-xs font-semibold">
          ▲ I
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-800 font-mono text-xs font-semibold">
        ✖ R
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Interactive Surveillance Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-semibold text-slate-900">
                Stewardship &amp; Utilization Analytics
              </h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
                Simulated demo data. Real lab validation in progress.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-slate-600 font-mono tabular-nums">
              <span>{metrics.total} zone readings</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span>
                {metrics.simulatedPlates} simulated surveillance plate
                {metrics.simulatedPlates === 1 ? "" : "s"}
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className={metrics.liveCount > 0 ? "text-sky-700 font-semibold" : ""}>
                {metrics.livePlates} live plate{metrics.livePlates === 1 ? "" : "s"} (
                {metrics.liveCount} live scan zone{metrics.liveCount === 1 ? "" : "s"} logged)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadDatasetCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Dataset (CSV)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onResetDataset();
                setInsight(null);
                setInsightError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset Demo Data</span>
            </button>
          </div>
        </div>

        {/* Interactive Pathogen & Clinic Unit Filter Controls */}
        <div className="mt-4 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs sm:text-sm font-medium text-slate-600">Pathogen:</span>
            <div
              className="inline-flex flex-wrap items-center p-0.5 bg-slate-100 rounded-md border border-slate-200"
              role="group"
              aria-label="Filter by pathogen"
            >
              {(["ALL", "E. coli", "K. pneumoniae", "S. aureus"] as PathogenFilter[]).map(
                (org) => (
                  <button
                    key={org}
                    type="button"
                    onClick={() => setPathogenFilter(org)}
                    className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      org !== "ALL" ? "italic" : ""
                    } ${
                      pathogenFilter === org
                        ? "bg-white text-slate-900 shadow-xs"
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
            <span className="text-xs sm:text-sm font-medium text-slate-600">Clinic Unit:</span>
            <div
              className="inline-flex flex-wrap items-center p-0.5 bg-slate-100 rounded-md border border-slate-200"
              role="group"
              aria-label="Filter by clinic unit"
            >
              {(["ALL", "Outpatient", "Maternity", "General Ward"] as UnitFilter[]).map((unit) => (
                <button
                  key={unit}
                  type="button"
                  onClick={() => setUnitFilter(unit)}
                  className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    unitFilter === unit
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {unit === "ALL" ? "All Units" : unit}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Empty Filter State Guardrail */}
      {metrics.total === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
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
              className="px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-md cursor-pointer"
            >
              Show All Records
            </button>
            <button
              type="button"
              onClick={onGoToScanner}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Scan New Plate
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Resource & Inventory Efficiency KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* KPI 1: Ineffective Prescriptions Prevented */}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-700">
                  Ineffective Prescriptions Prevented
                </span>
                <ShieldCheck className="w-4 h-4 text-rose-600 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.preventedPct.toFixed(1)}%
                </span>
                <span className="text-xs sm:text-sm font-mono tabular-nums text-rose-700 font-semibold">
                  ({metrics.preventedCount} R flagged)
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-snug">
                Benchmarked vs. ~{STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkPct}% unnecessary
                outpatient Rx (
                <a
                  href={STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-700 underline hover:text-sky-900 inline-flex items-center gap-0.5"
                >
                  <span>Fleming-Dutra et al., JAMA 2016</span>
                  <ExternalLink className="w-3 h-3 inline" />
                </a>
                )
              </p>
            </div>

            {/* KPI 2: Antibiotic Courses Saved & Procurement Value */}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-700">
                  Courses Saved &amp; Procurement Value
                </span>
                <DollarSign className="w-4 h-4 text-emerald-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.coursesSavedPer100.toFixed(1)}
                </span>
                <span className="text-xs sm:text-sm font-mono text-slate-500">
                  courses / 100 plates
                </span>
              </div>
              <p className="mt-2 text-xs sm:text-sm font-mono tabular-nums text-emerald-700 font-semibold">
                ${metrics.savingsUsdPer100.toLocaleString()} · ₦
                {metrics.savingsNgnPer100.toLocaleString()} saved / 100 plates
              </p>
            </div>

            {/* KPI 3: Diagnostic Turnaround Time Saved */}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-700">
                  Diagnostic Turnaround Saved
                </span>
                <Clock className="w-4 h-4 text-sky-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.totalHoursSaved.toLocaleString()}
                </span>
                <span className="text-xs sm:text-sm font-mono text-slate-500">hrs saved</span>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-snug">
                {metrics.uniquePlates} plate{metrics.uniquePlates === 1 ? "" : "s"} × (36 hr manual
                midpoint − {STEWARDSHIP_ASSUMPTIONS.aiReadSeconds}s AI read)
              </p>
            </div>

            {/* KPI 4: Estimated Pharmaceutical & Packaging Waste Avoided */}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-700">
                  Est. Pharma &amp; Packaging Waste Avoided
                </span>
                <Leaf className="w-4 h-4 text-emerald-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.totalCo2AvoidedKg.toFixed(1)}
                </span>
                <span className="text-xs sm:text-sm font-mono text-slate-500">
                  kg CO₂e (est.)
                </span>
              </div>
              <p className="mt-2 text-xs font-mono tabular-nums text-slate-600">
                {metrics.totalPacksSaved.toLocaleString()} wasted blister packs &amp; vials avoided
              </p>
            </div>
          </div>

          {/* SDG 12 Impact Alignment Strip */}
          <section
            aria-label="UN SDG 12 Impact Mapping"
            className="bg-white border border-slate-200 rounded-lg p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                SDG 12 Impact Alignment (Responsible Consumption &amp; Production)
              </h2>
              <span className="text-xs text-slate-500">
                Modeled link between susceptibility testing and clinic pharmacy waste
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {STEWARDSHIP_ASSUMPTIONS.sdg12Targets.map((item) => (
                <div
                  key={item.target}
                  className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-1"
                >
                  <div className="text-xs sm:text-sm font-semibold text-sky-900">
                    {item.target}: {item.title}
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{item.mapping}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Primary Charts Row: Resistance Profile + Empirical vs AI-Guided Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Stacked Bar Chart: Antibiotic Resistance Profile */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Antibiotic Resistance Profile (% S / I / R)
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                      Computed from the {metrics.total} filtered zone readings; bars sum to 100%
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs sm:text-sm font-mono">
                    <span className="text-emerald-700 font-semibold">● S</span>
                    <span className="text-amber-700 font-semibold">▲ I</span>
                    <span className="text-rose-700 font-semibold">✖ R</span>
                  </div>
                </div>

                <div className="space-y-3.5">
                  {antibioticBreakdown.map((item) => {
                    const isHovered = hoveredAbx === item.antibiotic;
                    return (
                      <div
                        key={item.antibiotic}
                        onMouseEnter={() => setHoveredAbx(item.antibiotic)}
                        onMouseLeave={() => setHoveredAbx(null)}
                        className={`p-2 -mx-2 rounded transition-colors ${
                          isHovered ? "bg-slate-50" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs sm:text-sm mb-1.5 gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-medium text-slate-900 truncate">
                              {item.antibiotic}
                            </span>
                            <span className="font-mono text-xs text-slate-500 tabular-nums">
                              (n={item.total})
                            </span>
                          </div>
                          <div className="flex items-center gap-2 font-mono text-xs sm:text-sm tabular-nums shrink-0">
                            <span className="text-emerald-700">S {item.sDisplayPct}%</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-amber-700">I {item.iDisplayPct}%</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-rose-700 font-semibold">
                              R {item.rDisplayPct}%
                            </span>
                          </div>
                        </div>

                        <div
                          className="h-6 w-full rounded overflow-hidden flex bg-slate-100 border border-slate-200"
                          role="img"
                          aria-label={`${item.antibiotic}: ${item.sDisplayPct}% Susceptible, ${item.iDisplayPct}% Intermediate, ${item.rDisplayPct}% Resistant`}
                        >
                          {item.sPct > 0 && (
                            <div
                              style={{ width: `${item.sPct}%` }}
                              className="bg-emerald-600 h-full flex items-center justify-center text-xs font-mono font-semibold text-white"
                            >
                              {item.sPct >= 14 ? `${item.sDisplayPct}%` : ""}
                            </div>
                          )}
                          {item.iPct > 0 && (
                            <div
                              style={{ width: `${item.iPct}%` }}
                              className="bg-amber-500 h-full flex items-center justify-center text-xs font-mono font-semibold text-slate-950"
                            >
                              {item.iPct >= 12 ? `${item.iDisplayPct}%` : ""}
                            </div>
                          )}
                          {item.rPct > 0 && (
                            <div
                              style={{ width: `${item.rPct}%` }}
                              className="bg-rose-600 h-full flex items-center justify-center text-xs font-mono font-semibold text-white"
                            >
                              {item.rPct >= 14 ? `${item.rDisplayPct}%` : ""}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-200 text-xs sm:text-sm font-mono text-slate-600 min-h-[24px] tabular-nums">
                {hoveredAbx ? (
                  (() => {
                    const row = antibioticBreakdown.find((a) => a.antibiotic === hoveredAbx);
                    if (!row) return null;
                    return (
                      <span>
                        {row.antibiotic}: {row.sCount} S · {row.iCount} I · {row.rCount} R (Unit
                        course cost ${row.courseCostUsd.toFixed(2)} / ₦
                        {Math.round(row.courseCostUsd * fxRate).toLocaleString()})
                      </span>
                    );
                  })()
                ) : (
                  <span>Hover any antibiotic bar to inspect exact zone counts and unit cost</span>
                )}
              </div>
            </div>

            {/* Comparison Chart: Empirical vs. AI-Guided Prescribing Impact */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Empirical vs. AI-Guided Prescribing Impact
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                  Modeled wasted courses &amp; procurement spend per 100 plates
                </p>

                <div className="mt-5 space-y-5">
                  {/* Wasted Drug Courses Comparison */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs sm:text-sm">
                      <span className="font-medium text-slate-800">
                        Wasted Drug Courses / 100 Plates
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                        −{metrics.wasteReductionPct.toFixed(0)}% waste
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <div>
                        <div className="flex justify-between text-xs sm:text-sm font-mono text-slate-700 mb-1 tabular-nums">
                          <span>Blind Empirical Treatment</span>
                          <span className="font-semibold text-rose-700">
                            {metrics.empiricalCoursesWastedPer100.toFixed(1)} courses
                          </span>
                        </div>
                        <div className="h-4 w-full bg-slate-100 rounded overflow-hidden border border-slate-200">
                          <div className="h-full bg-rose-600 rounded-r" style={{ width: "100%" }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs sm:text-sm font-mono text-slate-700 mb-1 tabular-nums">
                          <span>AI-Guided Targeted Therapy</span>
                          <span className="font-semibold text-sky-700">
                            {metrics.aiGuidedResidualWastePer100.toFixed(1)} courses
                          </span>
                        </div>
                        <div className="h-4 w-full bg-slate-100 rounded overflow-hidden border border-slate-200">
                          <div
                            className="h-full bg-sky-600 rounded-r transition-all duration-300"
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
                  </div>

                  {/* Procurement Cost Comparison */}
                  <div className="space-y-2.5 pt-4 border-t border-slate-200">
                    <div className="flex items-center justify-between text-xs sm:text-sm">
                      <span className="font-medium text-slate-800">
                        Ineffective Antibiotic Spend / 100 Plates
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                        Saves ${metrics.savingsUsdPer100.toLocaleString()}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <div>
                        <div className="flex justify-between text-xs sm:text-sm font-mono text-slate-700 mb-1 tabular-nums">
                          <span>Blind Empirical Waste Spend</span>
                          <span className="font-semibold text-rose-700">
                            ${metrics.empiricalCostPer100Usd.toLocaleString()} (₦
                            {metrics.empiricalCostPer100Ngn.toLocaleString()})
                          </span>
                        </div>
                        <div className="h-4 w-full bg-slate-100 rounded overflow-hidden border border-slate-200">
                          <div className="h-full bg-amber-500 rounded-r" style={{ width: "100%" }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs sm:text-sm font-mono text-slate-700 mb-1 tabular-nums">
                          <span>AI-Guided Residual Spend</span>
                          <span className="font-semibold text-emerald-700">
                            ${metrics.aiGuidedCostPer100Usd.toLocaleString()} (₦
                            {metrics.aiGuidedCostPer100Ngn.toLocaleString()})
                          </span>
                        </div>
                        <div className="h-4 w-full bg-slate-100 rounded overflow-hidden border border-slate-200">
                          <div
                            className="h-full bg-emerald-600 rounded-r transition-all duration-300"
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
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 leading-relaxed">
                <strong className="text-slate-900">Reconciled Model:</strong> Saving{" "}
                <span className="font-mono tabular-nums font-semibold">
                  {metrics.coursesSavedPer100.toFixed(1)}
                </span>{" "}
                of{" "}
                <span className="font-mono tabular-nums font-semibold">
                  {metrics.empiricalCoursesWastedPer100.toFixed(1)}
                </span>{" "}
                wasted courses equals{" "}
                <span className="font-mono tabular-nums font-semibold">
                  {metrics.wasteReductionPct.toFixed(1)}%
                </span>{" "}
                waste reduction and{" "}
                <span className="font-mono tabular-nums font-semibold">
                  ${metrics.savingsUsdPer100.toLocaleString()}
                </span>{" "}
                (₦{metrics.savingsNgnPer100.toLocaleString()} at ₦{fxRate.toLocaleString()}/USD).
              </div>
            </div>
          </div>

          {/* Secondary Row: Weekly Trend Line Chart + Gemini AI Stewardship Advisor */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Weekly Resistance & Utilization Trend Line Chart */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Weekly Resistance &amp; Utilization Trend
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                    Illustrative simulated trend computed from active filtered records (% R vs. %
                    empirical drug spend avoided)
                  </p>
                </div>

                <div className="flex items-center gap-4 text-xs sm:text-sm font-mono shrink-0">
                  <span className="inline-flex items-center gap-1.5 text-rose-700">
                    <span className="w-3.5 h-0.5 bg-rose-600 inline-block" />
                    Resistance %
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-sky-700">
                    <span className="w-3.5 h-0.5 border-t-2 border-dashed border-sky-600 inline-block" />
                    Spend Waste Avoided %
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
                        stroke="#0284C7"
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
                          fill="#0284C7"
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
                          fill={pt.liveCount > 0 ? "#0369A1" : "#475569"}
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

              <div className="mt-2 pt-2.5 border-t border-slate-200 text-xs sm:text-sm font-mono text-slate-600 min-h-[24px] tabular-nums flex flex-wrap items-center justify-between gap-2">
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
                  <span>
                    Illustrative simulated trend. Hover any week marker to inspect exact rates.
                  </span>
                )}
                {metrics.liveCount > 0 && (
                  <span className="text-sky-700 font-semibold">*Includes live plate scans</span>
                )}
              </div>
            </div>

            {/* AI Stewardship & Procurement Advisor */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      AI Stewardship &amp; Procurement Advisor
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                      Synthesizes filtered susceptibility and cost metrics into next-month pharmacy
                      recommendations
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleGenerateInsight}
                  disabled={isGeneratingInsight}
                  className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {isGeneratingInsight
                      ? "Analyzing Surveillance Metrics..."
                      : "Generate Procurement & Stewardship Insight"}
                  </span>
                </button>

                {insightError && (
                  <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                      <span>{insightError}</span>
                    </div>
                  </div>
                )}

                {isGeneratingInsight && (
                  <div className="space-y-2.5 pt-1">
                    <div className="h-4 bg-slate-100 rounded w-3/4 animate-pulse" />
                    <div className="h-12 bg-slate-100 rounded w-full animate-pulse" />
                    <div className="h-12 bg-slate-100 rounded w-full animate-pulse" />
                    <div className="h-12 bg-slate-100 rounded w-full animate-pulse" />
                  </div>
                )}

                {!isGeneratingInsight && insight && (
                  <div className="space-y-3 pt-1">
                    {insightFilterKey !== currentFilterKey && (
                      <div className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                        Filters changed since this brief was generated — click above to refresh.
                      </div>
                    )}

                    <p className="text-xs sm:text-sm font-semibold text-slate-900 leading-relaxed">
                      {insight.summaryHeadline}
                    </p>

                    <ol className="space-y-2.5 text-xs sm:text-sm text-slate-700">
                      {insight.bullets.map((bullet, idx) => (
                        <li
                          key={idx}
                          className="p-3 rounded-md bg-slate-50 border border-slate-200 leading-relaxed flex gap-2.5"
                        >
                          <span className="font-mono font-semibold text-sky-700 shrink-0">
                            0{idx + 1}.
                          </span>
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {!isGeneratingInsight && !insight && !insightError && (
                  <div className="p-4 rounded-md bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Click <strong>Generate Procurement &amp; Stewardship Insight</strong> to send
                    the active filtered resistance rates and drug cost profile to Gemini for 3
                    administrator-ready recommendations.
                  </div>
                )}
              </div>

              {insight?.modelUsed && (
                <div className="pt-2 border-t border-slate-200 text-xs font-mono text-slate-500 flex items-center justify-between">
                  <span>Cohort: {pathogenFilter === "ALL" ? "All Pathogens" : pathogenFilter}</span>
                  <span>{unitFilter === "ALL" ? "All Units" : unitFilter}</span>
                </div>
              )}
            </div>
          </div>

          {/* Assumptions & Methodology Panel */}
          <section
            aria-label="Assumptions and Methodology"
            className="bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-sky-700 shrink-0" />
                <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                  Assumptions &amp; Methodology
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAssumptions((v) => !v)}
                className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-sky-800 hover:text-sky-900 cursor-pointer"
              >
                <span>{showAssumptions ? "Hide Assumptions" : "Show Assumptions"}</span>
                {showAssumptions ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
            </div>

            {showAssumptions && (
              <div className="p-5 space-y-4 text-xs sm:text-sm text-slate-700">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-900">
                      Courses Avoided per Call
                    </div>
                    <p className="font-mono text-xs text-slate-700 tabular-nums">
                      R: {STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerResistantCall.toFixed(2)} course (
                      {STEWARDSHIP_ASSUMPTIONS.empiricalWasteMultiplierPerResistant.toFixed(2)} −{" "}
                      {STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerResistant.toFixed(2)})
                      <br />
                      I: {STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerIntermediateCall.toFixed(2)}{" "}
                      course ({STEWARDSHIP_ASSUMPTIONS.empiricalWasteMultiplierPerIntermediate.toFixed(2)} −{" "}
                      {STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerIntermediate.toFixed(2)})
                      <br />
                      S: {STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerSusceptibleCall.toFixed(2)}{" "}
                      course ({STEWARDSHIP_ASSUMPTIONS.empiricalUnnecessaryBufferPerSusceptible.toFixed(2)} −{" "}
                      {STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerSusceptible.toFixed(2)})
                    </p>
                  </div>

                  <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-900">
                      Exchange Rate &amp; Turnaround Time
                    </div>
                    <p className="leading-relaxed">
                      <strong>FX Rate:</strong> ₦{fxRate.toLocaleString()} = $1.00 USD applied
                      uniformly across all KPIs, charts, and tooltips.
                      <br />
                      <strong>Turnaround:</strong> {STEWARDSHIP_ASSUMPTIONS.hoursSavedFormula}.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-900">
                      External Prescribing Benchmark
                    </div>
                    <p className="leading-relaxed">
                      ~{STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkPct}% of outpatient antibiotic
                      prescriptions are unnecessary ({" "}
                      <a
                        href={STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sky-700 underline hover:text-sky-900 inline-flex items-center gap-0.5"
                      >
                        <span>{STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkCitation}</span>
                        <ExternalLink className="w-3 h-3 inline" />
                      </a>
                      ).
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-900">
                      Packaging Waste Calculation
                    </div>
                    <p className="leading-relaxed">
                      {STEWARDSHIP_ASSUMPTIONS.packagingWasteMethod}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-900">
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
                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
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

          {/* Recent Surveillance Log (simulated) */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Recent Surveillance Log (simulated)
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Latest 20 zone readings from simulated demo plates and live plate scans
                </p>
              </div>
              <span className="font-mono text-xs sm:text-sm text-slate-600 tabular-nums">
                Showing {Math.min(20, filtered.length)} of {filtered.length} zone readings (
                {metrics.uniquePlates} plate{metrics.uniquePlates === 1 ? "" : "s"})
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th className="py-2.5 px-4 whitespace-nowrap">Timestamp</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Plate ID</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Clinic Unit</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Pathogen</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Antibiotic</th>
                    <th className="py-2.5 px-4 whitespace-nowrap text-right">Zone (mm)</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Call</th>
                    <th className="py-2.5 px-4 whitespace-nowrap text-right">Confidence</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filtered.slice(0, 20).map((rec) => (
                    <tr
                      key={rec.id}
                      className={
                        rec.source === "live_scan"
                          ? "bg-sky-50/40 hover:bg-sky-50/70"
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
                        {renderClassificationBadge(rec.classification)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                        {Math.round(rec.confidence * 100)}%
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`text-xs sm:text-sm font-medium ${
                            rec.source === "live_scan"
                              ? "text-sky-700 font-semibold"
                              : "text-slate-600"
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
          </div>
        </>
      )}
    </div>
  );
};
