import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Clock,
  DollarSign,
  Download,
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
  exportSurveillanceCsv,
  getAntibioticCostProfile,
  NGN_PER_USD,
  normalizeAntibioticName,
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

export const StewardshipDashboardView: React.FC<StewardshipDashboardViewProps> = ({
  records,
  onResetDataset,
  onGoToScanner,
}) => {
  const [pathogenFilter, setPathogenFilter] = useState<PathogenFilter>("ALL");
  const [unitFilter, setUnitFilter] = useState<UnitFilter>("ALL");
  const [hoveredAbx, setHoveredAbx] = useState<string | null>(null);
  const [hoveredWeekIdx, setHoveredWeekIdx] = useState<number | null>(null);

  const [insight, setInsight] = useState<StewardshipInsightResponse | null>(null);
  const [insightFilterKey, setInsightFilterKey] = useState<string>("");
  const [isGeneratingInsight, setIsGeneratingInsight] = useState<boolean>(false);
  const [insightError, setInsightError] = useState<string | null>(null);

  const currentFilterKey = `${pathogenFilter}|${unitFilter}|${records.length}`;

  const filtered = useMemo(() => {
    return records.filter((r) => {
      if (pathogenFilter !== "ALL" && r.pathogen !== pathogenFilter) return false;
      if (unitFilter !== "ALL" && r.clinicUnit !== unitFilter) return false;
      return true;
    });
  }, [records, pathogenFilter, unitFilter]);

  const metrics = useMemo(() => {
    const total = filtered.length;
    const liveCount = filtered.filter((r) => r.source === "live_scan").length;
    const uniquePlates = new Set(filtered.map((r) => r.plateId)).size;

    const rRecords = filtered.filter((r) => r.classification === "R");
    const iRecords = filtered.filter((r) => r.classification === "I");
    const sRecords = filtered.filter((r) => r.classification === "S");

    const resistantCount = rRecords.length;
    const resistantPct = total > 0 ? (resistantCount / total) * 100 : 0;

    // Empirical prescribing mismatch combines detected R (ineffective) + ~30% unnecessary empirical Rx benchmark
    // Conservative prevented ineffective prescriptions = R detections flagged prior to empirical dispensing
    const preventedCount = resistantCount;
    const preventedPct = resistantPct;

    // Cost & courses saved per 100 patients screened
    let totalSavedUsd = 0;
    let totalEmpiricalWasteUsd = 0;
    let totalPacksSaved = 0;
    let totalCo2AvoidedKg = 0;

    for (const rec of filtered) {
      const profile = getAntibioticCostProfile(rec.antibiotic);
      if (rec.classification === "R") {
        totalSavedUsd += profile.courseCostUsd;
        totalEmpiricalWasteUsd += profile.courseCostUsd;
        totalPacksSaved += profile.packsPerCourse;
        totalCo2AvoidedKg += profile.co2KgPerWastedCourse;
      } else if (rec.classification === "I") {
        // Partial dose optimization / avoidance of full empirical failure
        totalSavedUsd += profile.courseCostUsd * 0.35;
        totalEmpiricalWasteUsd += profile.courseCostUsd * 0.5;
        totalPacksSaved += profile.packsPerCourse * 0.35;
        totalCo2AvoidedKg += profile.co2KgPerWastedCourse * 0.35;
      }
    }

    // Scale to per-100-patients (approx 3 disk readings per patient plate)
    const estimatedPatients = Math.max(1, uniquePlates);
    const scaleTo100 = 100 / estimatedPatients;

    const coursesSavedTotal = resistantCount + Math.round(iRecords.length * 0.35);
    const coursesSavedPer100 = coursesSavedTotal * scaleTo100;
    const savingsUsdPer100 = totalSavedUsd * scaleTo100;
    const savingsNgnPer100 = savingsUsdPer100 * NGN_PER_USD;

    // Empirical vs AI-guided comparison per 100 patients
    // Blind empirical therapy incurs full R waste + ~30% unnecessary broad-spectrum empirical buffer
    const empiricalCoursesWastedPer100 =
      (resistantCount + iRecords.length * 0.5 + total * 0.12) * scaleTo100;
    const aiGuidedResidualWastePer100 = (iRecords.length * 0.15 + total * 0.04) * scaleTo100;
    const empiricalCostPer100 = (totalEmpiricalWasteUsd + total * 0.12 * 5.2) * scaleTo100;
    const aiGuidedCostPer100 = empiricalCostPer100 - savingsUsdPer100;
    const wasteReductionPct =
      empiricalCoursesWastedPer100 > 0
        ? ((empiricalCoursesWastedPer100 - aiGuidedResidualWastePer100) /
            empiricalCoursesWastedPer100) *
          100
        : 0;

    // Turnaround time: ~15 sec AI read vs 36h (midpoint of 24-48h) manual lab / referral delay
    const hoursSavedPerPatient = 35.99;
    const totalHoursSaved = Math.round(uniquePlates * hoursSavedPerPatient);

    return {
      total,
      liveCount,
      uniquePlates,
      sCount: sRecords.length,
      iCount: iRecords.length,
      rCount: resistantCount,
      preventedCount,
      preventedPct,
      coursesSavedTotal,
      coursesSavedPer100,
      totalSavedUsd,
      savingsUsdPer100,
      savingsNgnPer100,
      empiricalCoursesWastedPer100,
      aiGuidedResidualWastePer100: Math.max(0, aiGuidedResidualWastePer100),
      empiricalCostPer100,
      aiGuidedCostPer100: Math.max(0, aiGuidedCostPer100),
      wasteReductionPct,
      totalHoursSaved,
      totalPacksSaved: Math.round(totalPacksSaved),
      totalCo2AvoidedKg,
    };
  }, [filtered]);

  const antibioticBreakdown: AntibioticSummary[] = useMemo(() => {
    const map = new Map<string, { s: number; i: number; r: number }>();
    for (const rec of filtered) {
      const key = normalizeAntibioticName(rec.antibiotic);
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
        return {
          antibiotic,
          total,
          sCount: counts.s,
          iCount: counts.i,
          rCount: counts.r,
          sPct: total > 0 ? (counts.s / total) * 100 : 0,
          iPct: total > 0 ? (counts.i / total) * 100 : 0,
          rPct: total > 0 ? (counts.r / total) * 100 : 0,
          courseCostUsd: profile.courseCostUsd,
        };
      })
      .sort((a, b) => b.rPct - a.rPct);
  }, [filtered]);

  const weeklyTrend: WeeklyPoint[] = useMemo(() => {
    const buckets = new Map<
      string,
      { total: number; r: number; i: number; live: number }
    >();
    for (const rec of filtered) {
      const weekKey = getMondayIso(rec.timestamp);
      const cur = buckets.get(weekKey) ?? { total: 0, r: 0, i: 0, live: 0 };
      cur.total += 1;
      if (rec.classification === "R") cur.r += 1;
      if (rec.classification === "I") cur.i += 1;
      if (rec.source === "live_scan") cur.live += 1;
      buckets.set(weekKey, cur);
    }

    return Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-10)
      .map(([weekKey, val]) => {
        const resistancePct = val.total > 0 ? (val.r / val.total) * 100 : 0;
        const wastageAvoidedPct =
          val.total > 0 ? ((val.r + val.i * 0.35) / val.total) * 100 : 0;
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
    a.download = `zonecheck_stewardship_surveillance_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleGenerateInsight = async () => {
    setIsGeneratingInsight(true);
    setInsightError(null);

    try {
      const res = await fetch("/api/stewardship-insight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
      setInsightError(
        err instanceof Error ? err.message : "Unable to generate AI stewardship recommendation."
      );
    } finally {
      setIsGeneratingInsight(false);
    }
  };

  // Line Chart geometry
  const chartW = 540;
  const chartH = 230;
  const padL = 40;
  const padR = 18;
  const padT = 18;
  const padB = 34;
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
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[11px] font-semibold">
          ● S
        </span>
      );
    }
    if (call === "I") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-mono text-[11px] font-semibold">
          ▲ I
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-800 font-mono text-[11px] font-semibold">
        ✖ R
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Interactive Surveillance Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Stewardship &amp; Utilization Analytics
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono tabular-nums">
              <span>{metrics.total} zones analyzed</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span>{metrics.uniquePlates} patient plates</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className={metrics.liveCount > 0 ? "text-sky-700 font-semibold" : ""}>
                {metrics.liveCount} live scan{metrics.liveCount === 1 ? "" : "s"} logged
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadDatasetCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Dataset (CSV)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onResetDataset();
                setInsight(null);
                setInsightError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Demo Data</span>
            </button>
          </div>
        </div>

        {/* Interactive Pathogen & Clinic Unit Filter Controls */}
        <div className="mt-4 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Pathogen:</span>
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
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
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
            <span className="text-xs font-medium text-slate-600">Clinic Unit:</span>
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
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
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
          <p className="text-sm font-semibold text-slate-900">
            No surveillance records match the selected filters
          </p>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            Try clearing the Pathogen or Clinic Unit filters, scan a new Kirby-Bauer plate, or
            restore the 150-record baseline dataset.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setPathogenFilter("ALL");
                setUnitFilter("ALL");
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-md cursor-pointer"
            >
              Show All Records
            </button>
            <button
              type="button"
              onClick={onGoToScanner}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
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
                <span className="text-xs font-medium text-slate-600">
                  Ineffective Prescriptions Prevented
                </span>
                <ShieldCheck className="w-4 h-4 text-rose-600 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.preventedPct.toFixed(1)}%
                </span>
                <span className="text-xs font-mono tabular-nums text-rose-700 font-semibold">
                  ({metrics.preventedCount} R flagged)
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Benchmarked vs. ~30% global unnecessary outpatient Rx rate
              </p>
            </div>

            {/* KPI 2: Antibiotic Courses Saved & Procurement Value */}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">
                  Courses Saved &amp; Procurement Value
                </span>
                <DollarSign className="w-4 h-4 text-emerald-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.coursesSavedPer100.toFixed(1)}
                </span>
                <span className="text-xs font-mono text-slate-500">courses / 100 pts</span>
              </div>
              <p className="mt-1.5 text-xs font-mono tabular-nums text-emerald-700 font-medium">
                ${metrics.savingsUsdPer100.toFixed(0)} · ₦
                {Math.round(metrics.savingsNgnPer100).toLocaleString()} saved / 100 pts
              </p>
            </div>

            {/* KPI 3: Diagnostic Turnaround Time Saved */}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">
                  Diagnostic Turnaround Saved
                </span>
                <Clock className="w-4 h-4 text-sky-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.totalHoursSaved.toLocaleString()}
                </span>
                <span className="text-xs font-mono text-slate-500">hrs saved</span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                ~15 sec AI read vs. 24–48 hr manual lab / referral delay
              </p>
            </div>

            {/* KPI 4: Pharmaceutical & Packaging Waste Avoided */}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">
                  Pharma &amp; Packaging Waste Avoided
                </span>
                <Leaf className="w-4 h-4 text-emerald-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.totalCo2AvoidedKg.toFixed(1)}
                </span>
                <span className="text-xs font-mono text-slate-500">kg CO₂e</span>
              </div>
              <p className="mt-1.5 text-xs font-mono tabular-nums text-slate-600">
                {metrics.totalPacksSaved} wasted blister packs &amp; vials avoided
              </p>
            </div>
          </div>

          {/* Primary Charts Row: Resistance Profile + Empirical vs AI-Guided Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Stacked Bar Chart: Antibiotic Resistance Profile */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Antibiotic Resistance Profile (% S / I / R)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Sorted by highest resistance to guide monthly pharmacy procurement away from
                      failing regimens
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono">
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
                        <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-medium text-slate-900 truncate">
                              {item.antibiotic}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              (n={item.total})
                            </span>
                          </div>
                          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums shrink-0">
                            <span className="text-emerald-700">S {item.sPct.toFixed(0)}%</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-amber-700">I {item.iPct.toFixed(0)}%</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-rose-700 font-semibold">
                              R {item.rPct.toFixed(0)}%
                            </span>
                          </div>
                        </div>

                        <div
                          className="h-5 w-full rounded overflow-hidden flex bg-slate-100 border border-slate-200"
                          role="img"
                          aria-label={`${item.antibiotic}: ${item.sPct.toFixed(
                            1
                          )}% Susceptible, ${item.iPct.toFixed(1)}% Intermediate, ${item.rPct.toFixed(
                            1
                          )}% Resistant`}
                        >
                          {item.sPct > 0 && (
                            <div
                              style={{ width: `${item.sPct}%` }}
                              className="bg-emerald-600 h-full flex items-center justify-center text-[10px] font-mono font-semibold text-white"
                            >
                              {item.sPct >= 14 ? `${item.sPct.toFixed(0)}%` : ""}
                            </div>
                          )}
                          {item.iPct > 0 && (
                            <div
                              style={{ width: `${item.iPct}%` }}
                              className="bg-amber-500 h-full flex items-center justify-center text-[10px] font-mono font-semibold text-slate-950"
                            >
                              {item.iPct >= 12 ? `${item.iPct.toFixed(0)}%` : ""}
                            </div>
                          )}
                          {item.rPct > 0 && (
                            <div
                              style={{ width: `${item.rPct}%` }}
                              className="bg-rose-600 h-full flex items-center justify-center text-[10px] font-mono font-semibold text-white"
                            >
                              {item.rPct >= 14 ? `${item.rPct.toFixed(0)}%` : ""}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-200 text-xs font-mono text-slate-600 min-h-[20px] tabular-nums">
                {hoveredAbx ? (
                  (() => {
                    const row = antibioticBreakdown.find((a) => a.antibiotic === hoveredAbx);
                    if (!row) return null;
                    return (
                      <span>
                        {row.antibiotic}: {row.sCount} S · {row.iCount} I · {row.rCount} R (Unit
                        course cost ~${row.courseCostUsd.toFixed(2)} / ₦
                        {Math.round(row.courseCostUsd * NGN_PER_USD).toLocaleString()})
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
                <h2 className="text-sm font-semibold text-slate-900">
                  Empirical vs. AI-Guided Prescribing Impact
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Projected wasted courses &amp; procurement spend per 100 patients screened
                </p>

                <div className="mt-5 space-y-5">
                  {/* Wasted Drug Courses Comparison */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">
                        Wasted Drug Courses / 100 Patients
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                        −{metrics.wasteReductionPct.toFixed(0)}% waste
                      </span>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <div className="flex justify-between text-[11px] font-mono text-slate-600 mb-1 tabular-nums">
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
                        <div className="flex justify-between text-[11px] font-mono text-slate-600 mb-1 tabular-nums">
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
                  <div className="space-y-2 pt-3 border-t border-slate-200">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">
                        Ineffective Antibiotic Spend / 100 Patients
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                        Saves ${metrics.savingsUsdPer100.toFixed(0)}
                      </span>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <div className="flex justify-between text-[11px] font-mono text-slate-600 mb-1 tabular-nums">
                          <span>Blind Empirical Waste Spend</span>
                          <span className="font-semibold text-rose-700">
                            ${metrics.empiricalCostPer100.toFixed(0)} (₦
                            {Math.round(metrics.empiricalCostPer100 * NGN_PER_USD).toLocaleString()}
                            )
                          </span>
                        </div>
                        <div className="h-4 w-full bg-slate-100 rounded overflow-hidden border border-slate-200">
                          <div className="h-full bg-amber-500 rounded-r" style={{ width: "100%" }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] font-mono text-slate-600 mb-1 tabular-nums">
                          <span>AI-Guided Residual Spend</span>
                          <span className="font-semibold text-emerald-700">
                            ${metrics.aiGuidedCostPer100.toFixed(0)} (₦
                            {Math.round(metrics.aiGuidedCostPer100 * NGN_PER_USD).toLocaleString()})
                          </span>
                        </div>
                        <div className="h-4 w-full bg-slate-100 rounded overflow-hidden border border-slate-200">
                          <div
                            className="h-full bg-emerald-600 rounded-r transition-all duration-300"
                            style={{
                              width: `${
                                metrics.empiricalCostPer100 > 0
                                  ? Math.min(
                                      100,
                                      (metrics.aiGuidedCostPer100 / metrics.empiricalCostPer100) * 100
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
                <strong className="text-slate-900">Procurement Note:</strong> Modeling assumes 1
                avoided full drug course per resistant call intercepted prior to outpatient or ward
                dispensing (FX reference ₦{NGN_PER_USD.toLocaleString()}/USD).
              </div>
            </div>
          </div>

          {/* Secondary Row: Weekly Trend Line Chart + Gemini AI Stewardship Advisor */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Weekly Resistance & Utilization Trend Line Chart */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Weekly Resistance &amp; Utilization Trend
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tracks weekly resistance rate (%) alongside avoided drug wastage rate (%)
                  </p>
                </div>

                <div className="flex items-center gap-4 text-xs font-mono">
                  <span className="inline-flex items-center gap-1.5 text-rose-700">
                    <span className="w-3.5 h-0.5 bg-rose-600 inline-block" />
                    Resistance %
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-sky-700">
                    <span className="w-3.5 h-0.5 border-t-2 border-dashed border-sky-600 inline-block" />
                    Waste Avoided %
                  </span>
                </div>
              </div>

              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="w-full min-w-[380px] h-auto"
                  role="img"
                  aria-label="Weekly resistance and avoided drug wastage trend line chart"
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
                          y={y + 3}
                          textAnchor="end"
                          fill="#64748B"
                          fontSize="10"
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
                        strokeWidth="2.2"
                        strokeDasharray="6 4"
                      />
                      <path d={resistancePath} fill="none" stroke="#DC2626" strokeWidth="2.4" />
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
                          x={cx - 18}
                          y={padT}
                          width={36}
                          height={plotH}
                          fill="transparent"
                        />
                        <circle
                          cx={cx}
                          cy={wy}
                          r={isHovered ? 5.5 : 3.5}
                          fill="#0284C7"
                          stroke="#FFFFFF"
                          strokeWidth="1.5"
                        />
                        <circle
                          cx={cx}
                          cy={ry}
                          r={isHovered ? 5.5 : 4}
                          fill="#DC2626"
                          stroke="#FFFFFF"
                          strokeWidth="1.5"
                        />
                        <text
                          x={cx}
                          y={chartH - 10}
                          textAnchor="middle"
                          fill={pt.liveCount > 0 ? "#0369A1" : "#64748B"}
                          fontWeight={pt.liveCount > 0 ? "600" : "400"}
                          fontSize="10"
                          fontFamily="IBM Plex Mono, monospace"
                        >
                          {pt.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="mt-2 pt-2 border-t border-slate-200 text-xs font-mono text-slate-600 min-h-[20px] tabular-nums flex flex-wrap items-center justify-between gap-2">
                {hoveredWeekIdx !== null && weeklyTrend[hoveredWeekIdx] ? (
                  <span>
                    Week of {formatWeekLabel(weeklyTrend[hoveredWeekIdx].weekKey)} (n=
                    {weeklyTrend[hoveredWeekIdx].total}): Resistance{" "}
                    {weeklyTrend[hoveredWeekIdx].resistancePct.toFixed(1)}% · Waste Avoided{" "}
                    {weeklyTrend[hoveredWeekIdx].wastageAvoidedPct.toFixed(1)}%
                    {weeklyTrend[hoveredWeekIdx].liveCount > 0
                      ? ` · ${weeklyTrend[hoveredWeekIdx].liveCount} live`
                      : ""}
                  </span>
                ) : (
                  <span>Hover any week marker to inspect weekly resistance &amp; waste avoidance</span>
                )}
                {metrics.liveCount > 0 && (
                  <span className="text-sky-700">*Includes live plate scans</span>
                )}
              </div>
            </div>

            {/* AI Stewardship & Procurement Advisor */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      AI Stewardship &amp; Procurement Advisor
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Synthesizes filtered susceptibility and cost metrics into next-month pharmacy
                      recommendations
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleGenerateInsight}
                  disabled={isGeneratingInsight}
                  className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {isGeneratingInsight
                      ? "Analyzing Surveillance Metrics..."
                      : "Generate Procurement & Stewardship Insight"}
                  </span>
                </button>

                {insightError && (
                  <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                    <span>{insightError}</span>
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
                      <div className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                        Filters changed since this brief was generated — click above to refresh.
                      </div>
                    )}

                    <p className="text-xs font-semibold text-slate-900 leading-relaxed">
                      {insight.summaryHeadline}
                    </p>

                    <ol className="space-y-2.5 text-xs text-slate-700">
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
                  <div className="p-4 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                    Click <strong>Generate Procurement &amp; Stewardship Insight</strong> to send
                    the active filtered resistance rates and drug cost profile to Gemini for 3
                    administrator-ready recommendations.
                  </div>
                )}
              </div>

              {insight?.modelUsed && (
                <div className="pt-2 border-t border-slate-200 text-[11px] font-mono text-slate-500 flex items-center justify-between">
                  <span>Cohort: {pathogenFilter === "ALL" ? "All Pathogens" : pathogenFilter}</span>
                  <span>{unitFilter === "ALL" ? "All Units" : unitFilter}</span>
                </div>
              )}
            </div>
          </div>

          {/* Live Surveillance Feed Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Recent Clinical Surveillance Log
                </h2>
                <p className="text-xs text-slate-500">
                  Latest 20 entries from live plate scans and clinic baseline surveillance
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                Showing {Math.min(20, filtered.length)} of {filtered.length} records
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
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
                        rec.source === "live_scan" ? "bg-sky-50/40 hover:bg-sky-50/70" : "hover:bg-slate-50/70"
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
                          className={`text-xs font-medium ${
                            rec.source === "live_scan" ? "text-sky-700 font-semibold" : "text-slate-500"
                          }`}
                        >
                          {rec.source === "live_scan" ? "Live Scan" : "Surveillance"}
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
