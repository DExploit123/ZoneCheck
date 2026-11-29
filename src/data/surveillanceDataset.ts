import { ClinicUnit, OrganismId, SurveillanceRecord } from "../types/amr";
import { AntibioticCostProfile, STEWARDSHIP_ASSUMPTIONS } from "./stewardshipConfig";

export { STEWARDSHIP_ASSUMPTIONS };
export type { AntibioticCostProfile };

export const SURVEILLANCE_STORAGE_KEY = "zonecheck_stewardship_surveillance_v2";
export const NGN_PER_USD = STEWARDSHIP_ASSUMPTIONS.ngnPerUsd;
export const ANTIBIOTIC_COST_MAP: Record<string, AntibioticCostProfile> =
  STEWARDSHIP_ASSUMPTIONS.antibioticProfiles;

export function normalizeAntibioticName(raw: string, pathogen?: OrganismId): string {
  const lower = raw.trim().toLowerCase();
  if (lower.includes("amoxicillin-clavulan")) return "Amoxicillin-Clavulanate";
  if (lower.includes("ceftriaxone")) return "Ceftriaxone";
  if (lower.includes("ciprofloxacin")) return "Ciprofloxacin";
  if (lower.includes("gentamicin")) return "Gentamicin";
  if (lower.includes("meropenem")) return "Meropenem";
  if (lower.includes("trimethoprim")) return "Trimethoprim-Sulfamethoxazole";
  if (lower.includes("cefoxitin")) {
    return pathogen === "S. aureus" ? "Cefoxitin (MRSA screen)" : "Cefoxitin";
  }
  return raw.trim() || "Unmapped Agent";
}

export function getAntibioticCostProfile(antibiotic: string): AntibioticCostProfile {
  const canonical = normalizeAntibioticName(antibiotic);
  const map = STEWARDSHIP_ASSUMPTIONS.antibioticProfiles as Record<string, AntibioticCostProfile>;
  return map[canonical] ?? STEWARDSHIP_ASSUMPTIONS.defaultAntibioticProfile;
}

export interface RecordEconomics {
  empiricalCoursesWasted: number;
  aiResidualCoursesWasted: number;
  coursesSaved: number;
  empiricalSpendUsd: number;
  aiResidualSpendUsd: number;
  savedUsd: number;
  packsSaved: number;
  co2AvoidedKg: number;
}

export function computeRecordEconomics(rec: SurveillanceRecord): RecordEconomics {
  const profile = getAntibioticCostProfile(rec.antibiotic);

  let empCourse = 0;
  let aiCourse = 0;

  if (rec.classification === "R") {
    empCourse = STEWARDSHIP_ASSUMPTIONS.empiricalWasteMultiplierPerResistant;
    aiCourse = STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerResistant;
  } else if (rec.classification === "I") {
    empCourse = STEWARDSHIP_ASSUMPTIONS.empiricalWasteMultiplierPerIntermediate;
    aiCourse = STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerIntermediate;
  } else {
    empCourse = STEWARDSHIP_ASSUMPTIONS.empiricalUnnecessaryBufferPerSusceptible;
    aiCourse = STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerSusceptible;
  }

  const coursesSaved = Math.max(0, empCourse - aiCourse);

  return {
    empiricalCoursesWasted: empCourse,
    aiResidualCoursesWasted: aiCourse,
    coursesSaved,
    empiricalSpendUsd: empCourse * profile.courseCostUsd,
    aiResidualSpendUsd: aiCourse * profile.courseCostUsd,
    savedUsd: coursesSaved * profile.courseCostUsd,
    packsSaved: coursesSaved * profile.packsPerCourse,
    co2AvoidedKg: coursesSaved * profile.co2KgPerWastedCourse,
  };
}

// Deterministic PRNG so the 150-record simulated cohort is reproducible
function createSeededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface DrugDistribution {
  rRate: number;
  iRate: number;
  sZoneRange: [number, number];
  iZoneRange: [number, number];
  rZoneRange: [number, number];
}

// Illustrative West African / LMIC primary & secondary hospital AMR surveillance rates
const SURVEILLANCE_PROFILES: Record<OrganismId, Record<string, DrugDistribution>> = {
  "E. coli": {
    "Amoxicillin-Clavulanate": {
      rRate: 0.56,
      iRate: 0.14,
      sZoneRange: [19, 25],
      iZoneRange: [14, 17],
      rZoneRange: [6, 13],
    },
    Ciprofloxacin: {
      rRate: 0.48,
      iRate: 0.11,
      sZoneRange: [26, 33],
      iZoneRange: [22, 25],
      rZoneRange: [6, 20],
    },
    Ceftriaxone: {
      rRate: 0.42,
      iRate: 0.09,
      sZoneRange: [24, 31],
      iZoneRange: [20, 22],
      rZoneRange: [7, 18],
    },
    Gentamicin: {
      rRate: 0.27,
      iRate: 0.09,
      sZoneRange: [16, 22],
      iZoneRange: [13, 14],
      rZoneRange: [6, 11],
    },
    Meropenem: {
      rRate: 0.06,
      iRate: 0.05,
      sZoneRange: [24, 32],
      iZoneRange: [20, 22],
      rZoneRange: [10, 18],
    },
  },
  "K. pneumoniae": {
    "Amoxicillin-Clavulanate": {
      rRate: 0.62,
      iRate: 0.12,
      sZoneRange: [18, 24],
      iZoneRange: [14, 17],
      rZoneRange: [6, 12],
    },
    Ceftriaxone: {
      rRate: 0.58,
      iRate: 0.1,
      sZoneRange: [23, 29],
      iZoneRange: [20, 22],
      rZoneRange: [6, 17],
    },
    Ciprofloxacin: {
      rRate: 0.47,
      iRate: 0.11,
      sZoneRange: [26, 31],
      iZoneRange: [22, 25],
      rZoneRange: [6, 19],
    },
    Gentamicin: {
      rRate: 0.4,
      iRate: 0.1,
      sZoneRange: [16, 21],
      iZoneRange: [13, 14],
      rZoneRange: [6, 11],
    },
    Meropenem: {
      rRate: 0.11,
      iRate: 0.08,
      sZoneRange: [23, 30],
      iZoneRange: [20, 22],
      rZoneRange: [11, 18],
    },
  },
  "S. aureus": {
    "Amoxicillin-Clavulanate": {
      rRate: 0.45,
      iRate: 0.11,
      sZoneRange: [20, 27],
      iZoneRange: [15, 18],
      rZoneRange: [6, 13],
    },
    Ciprofloxacin: {
      rRate: 0.4,
      iRate: 0.13,
      sZoneRange: [22, 29],
      iZoneRange: [16, 20],
      rZoneRange: [6, 14],
    },
    Ceftriaxone: {
      rRate: 0.35,
      iRate: 0.11,
      sZoneRange: [22, 28],
      iZoneRange: [17, 20],
      rZoneRange: [7, 15],
    },
    Gentamicin: {
      rRate: 0.23,
      iRate: 0.09,
      sZoneRange: [16, 23],
      iZoneRange: [13, 14],
      rZoneRange: [6, 11],
    },
    Meropenem: {
      rRate: 0.07,
      iRate: 0.06,
      sZoneRange: [24, 31],
      iZoneRange: [19, 22],
      rZoneRange: [10, 17],
    },
  },
};

const CORE_ANTIBIOTICS = [
  "Ceftriaxone",
  "Ciprofloxacin",
  "Amoxicillin-Clavulanate",
  "Gentamicin",
  "Meropenem",
] as const;

// 8 Monday-aligned calendar weeks (Oct 5, 2026 -> Nov 23, 2026)
// 30 simulated plates * 5 antibiotics/plate = 150 simulated zone records
const WEEK_MONDAYS_UTC = [
  "2026-10-05",
  "2026-10-12",
  "2026-10-19",
  "2026-10-26",
  "2026-11-02",
  "2026-11-09",
  "2026-11-16",
  "2026-11-23",
] as const;

// Plates assigned per week (sums to 30 plates => 150 zone records; >=15 zones in every week)
const PLATES_PER_WEEK = [4, 4, 4, 4, 4, 4, 3, 3] as const;

// Gentle week-to-week clinical fluctuation (~30%-55% resistance band, no artificial climb to 100%)
const WEEK_RESISTANCE_WAVE = [0.02, -0.05, 0.05, -0.03, 0.06, -0.04, 0.02, -0.03] as const;

function buildBaselineDataset(): SurveillanceRecord[] {
  const rand = createSeededRandom(20261128);
  const records: SurveillanceRecord[] = [];
  let plateCounter = 0;

  for (let weekIdx = 0; weekIdx < WEEK_MONDAYS_UTC.length; weekIdx++) {
    const mondayMs = new Date(`${WEEK_MONDAYS_UTC[weekIdx]}T08:00:00Z`).getTime();
    const weekPlateCount = PLATES_PER_WEEK[weekIdx];
    const weekWave = WEEK_RESISTANCE_WAVE[weekIdx];

    for (let p = 0; p < weekPlateCount; p++) {
      plateCounter += 1;

      // Weighted clinic unit distribution: Outpatient (~44%), General Ward (~33%), Maternity (~23%)
      const unitRoll = rand();
      const clinicUnit: ClinicUnit =
        unitRoll < 0.44 ? "Outpatient" : unitRoll < 0.77 ? "General Ward" : "Maternity";

      // Weighted pathogen distribution: E. coli (~43%), S. aureus (~30%), K. pneumoniae (~27%)
      const orgRoll = rand();
      const pathogen: OrganismId =
        orgRoll < 0.43 ? "E. coli" : orgRoll < 0.73 ? "S. aureus" : "K. pneumoniae";

      const platePrefix =
        pathogen === "E. coli" ? "EC" : pathogen === "K. pneumoniae" ? "KP" : "SA";
      const plateId = `SIM-${platePrefix}-${100 + plateCounter}`;

      // Keep timestamps strictly within Mon-Fri of the assigned week (and <= Nov 24 for week 8)
      const maxDayOffset = weekIdx === WEEK_MONDAYS_UTC.length - 1 ? 1.4 : 4.5;
      const offsetMs = Math.floor(rand() * maxDayOffset * 24 * 60 * 60 * 1000);
      const plateTimestamp = new Date(mondayMs + offsetMs).toISOString();

      const unitDelta =
        clinicUnit === "General Ward" ? 0.06 : clinicUnit === "Maternity" ? 0.01 : -0.04;

      for (let dIdx = 0; dIdx < CORE_ANTIBIOTICS.length; dIdx++) {
        const antibiotic = CORE_ANTIBIOTICS[dIdx];
        const dist = SURVEILLANCE_PROFILES[pathogen][antibiotic];

        const adjustedR = Math.max(0.03, Math.min(0.68, dist.rRate + unitDelta + weekWave));
        const outcomeRoll = rand();

        let classification: "S" | "I" | "R" = "S";
        let range = dist.sZoneRange;
        if (outcomeRoll < adjustedR) {
          classification = "R";
          range = dist.rZoneRange;
        } else if (outcomeRoll < adjustedR + dist.iRate) {
          classification = "I";
          range = dist.iZoneRange;
        }

        const rawZone = range[0] + rand() * (range[1] - range[0]);
        const zoneDiameterMm = Math.round(rawZone * 2) / 2;

        const recordIdx = (plateCounter - 1) * CORE_ANTIBIOTICS.length + dIdx + 1;
        records.push({
          id: `surv-sim-${String(recordIdx).padStart(3, "0")}`,
          plateId,
          pathogen,
          clinicUnit,
          antibiotic,
          zoneDiameterMm,
          classification,
          confidence: Number((0.86 + rand() * 0.13).toFixed(2)),
          timestamp: plateTimestamp,
          source: "baseline",
        });
      }
    }
  }

  return records.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export const BASELINE_SURVEILLANCE_DATASET: SurveillanceRecord[] = buildBaselineDataset();

export function loadSurveillanceRecords(): SurveillanceRecord[] {
  try {
    const raw = localStorage.getItem(SURVEILLANCE_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(
        SURVEILLANCE_STORAGE_KEY,
        JSON.stringify(BASELINE_SURVEILLANCE_DATASET)
      );
      return [...BASELINE_SURVEILLANCE_DATASET];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      localStorage.setItem(
        SURVEILLANCE_STORAGE_KEY,
        JSON.stringify(BASELINE_SURVEILLANCE_DATASET)
      );
      return [...BASELINE_SURVEILLANCE_DATASET];
    }
    return parsed as SurveillanceRecord[];
  } catch {
    return [...BASELINE_SURVEILLANCE_DATASET];
  }
}

export function saveSurveillanceRecords(records: SurveillanceRecord[]): void {
  try {
    localStorage.setItem(SURVEILLANCE_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors in constrained environments
  }
}

export function resetSurveillanceRecords(): SurveillanceRecord[] {
  const baseline = [...BASELINE_SURVEILLANCE_DATASET];
  saveSurveillanceRecords(baseline);
  return baseline;
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportSurveillanceCsv(records: SurveillanceRecord[]): string {
  const headers = [
    "Record ID",
    "Plate ID",
    "Timestamp",
    "Clinic Unit",
    "Pathogen",
    "Antibiotic",
    "Zone Diameter (mm)",
    "Classification (S/I/R)",
    "AI Confidence",
    "Source",
  ];
  const rows = [headers.map(escapeCsvCell).join(",")];
  for (const r of records) {
    rows.push(
      [
        r.id,
        r.plateId,
        r.timestamp,
        r.clinicUnit,
        r.pathogen,
        r.antibiotic,
        r.zoneDiameterMm.toFixed(1),
        r.classification,
        Math.round(r.confidence * 100) + "%",
        r.source === "live_scan" ? "Live scan" : "Simulated",
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  // Append explicit simulation notice and modeling assumptions for auditability
  rows.push("");
  rows.push([escapeCsvCell("ASSUMPTIONS & METHODOLOGY"), escapeCsvCell("Value / Source")].join(","));
  rows.push(
    [
      escapeCsvCell("Dataset Notice"),
      escapeCsvCell(STEWARDSHIP_ASSUMPTIONS.datasetLabel),
    ].join(",")
  );
  rows.push(
    [
      escapeCsvCell("FX Reference Rate"),
      escapeCsvCell(`1 USD = ${STEWARDSHIP_ASSUMPTIONS.ngnPerUsd} NGN`),
    ].join(",")
  );
  rows.push(
    [
      escapeCsvCell("Courses Avoided per Resistant (R) Call"),
      escapeCsvCell(`${STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerResistantCall} course`),
    ].join(",")
  );
  rows.push(
    [
      escapeCsvCell("Courses Avoided per Intermediate (I) Call"),
      escapeCsvCell(
        `${STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerIntermediateCall} course (0.50 empirical waste - 0.15 AI residual)`
      ),
    ].join(",")
  );
  rows.push(
    [
      escapeCsvCell("Empirical Unnecessary Buffer on Susceptible (S)"),
      escapeCsvCell(
        `${STEWARDSHIP_ASSUMPTIONS.empiricalUnnecessaryBufferPerSusceptible} empirical vs ${STEWARDSHIP_ASSUMPTIONS.aiResidualWastePerSusceptible} AI-guided (${STEWARDSHIP_ASSUMPTIONS.coursesAvoidedPerSusceptibleCall} saved)`
      ),
    ].join(",")
  );
  rows.push(
    [
      escapeCsvCell("Turnaround Time Saved"),
      escapeCsvCell(STEWARDSHIP_ASSUMPTIONS.hoursSavedFormula),
    ].join(",")
  );
  rows.push(
    [
      escapeCsvCell("Outpatient Benchmark"),
      escapeCsvCell(
        `~${STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkPct}% (${STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkCitation} - ${STEWARDSHIP_ASSUMPTIONS.outpatientBenchmarkUrl})`
      ),
    ].join(",")
  );
  rows.push(
    [
      escapeCsvCell("CO2e Estimate Method"),
      escapeCsvCell(STEWARDSHIP_ASSUMPTIONS.co2EstimationMethod),
    ].join(",")
  );
  rows.push(
    [
      escapeCsvCell("Packaging Waste Method"),
      escapeCsvCell(STEWARDSHIP_ASSUMPTIONS.packagingWasteMethod),
    ].join(",")
  );

  for (const [drug, profile] of Object.entries(STEWARDSHIP_ASSUMPTIONS.antibioticProfiles)) {
    rows.push(
      [
        escapeCsvCell(`Unit Profile: ${drug} (${profile.awarenessTier})`),
        escapeCsvCell(
          `$${profile.courseCostUsd.toFixed(2)} (NGN ${Math.round(
            profile.courseCostUsd * STEWARDSHIP_ASSUMPTIONS.ngnPerUsd
          )}) | ${profile.packagingFormat} | ${profile.co2KgPerWastedCourse} kg CO2e est.`
        ),
      ].join(",")
    );
  }

  return rows.join("\n");
}
