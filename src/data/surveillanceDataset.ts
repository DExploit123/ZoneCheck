import { ClinicUnit, OrganismId, SurveillanceRecord } from "../types/amr";

export const SURVEILLANCE_STORAGE_KEY = "zonecheck_stewardship_surveillance_v1";

export const NGN_PER_USD = 1600;

export interface AntibioticCostProfile {
  courseCostUsd: number;
  packsPerCourse: number;
  co2KgPerWastedCourse: number;
  awarenessTier: "Access" | "Watch";
}

export const ANTIBIOTIC_COST_MAP: Record<string, AntibioticCostProfile> = {
  Ceftriaxone: {
    courseCostUsd: 11.5,
    packsPerCourse: 5, // 5 IV/IM vials per 5-day course
    co2KgPerWastedCourse: 0.68,
    awarenessTier: "Watch",
  },
  Ciprofloxacin: {
    courseCostUsd: 2.8,
    packsPerCourse: 1.5, // 10-14 tablet blister packs
    co2KgPerWastedCourse: 0.31,
    awarenessTier: "Watch",
  },
  "Amoxicillin-Clavulanate": {
    courseCostUsd: 4.5,
    packsPerCourse: 2,
    co2KgPerWastedCourse: 0.36,
    awarenessTier: "Access",
  },
  Gentamicin: {
    courseCostUsd: 5.2,
    packsPerCourse: 5, // 5 ampoules/vials
    co2KgPerWastedCourse: 0.54,
    awarenessTier: "Access",
  },
  Meropenem: {
    courseCostUsd: 38.0,
    packsPerCourse: 6, // IV vials
    co2KgPerWastedCourse: 1.15,
    awarenessTier: "Watch",
  },
};

const DEFAULT_COST_PROFILE: AntibioticCostProfile = {
  courseCostUsd: 5.5,
  packsPerCourse: 2,
  co2KgPerWastedCourse: 0.42,
  awarenessTier: "Access",
};

export function normalizeAntibioticName(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower.includes("amoxicillin-clavulan")) return "Amoxicillin-Clavulanate";
  if (lower.includes("ceftriaxone")) return "Ceftriaxone";
  if (lower.includes("ciprofloxacin")) return "Ciprofloxacin";
  if (lower.includes("gentamicin")) return "Gentamicin";
  if (lower.includes("meropenem")) return "Meropenem";
  if (lower.includes("trimethoprim")) return "Trimethoprim-Sulfamethoxazole";
  if (lower.includes("cefoxitin")) return "Cefoxitin (MRSA screen)";
  return raw.trim() || "Unmapped Agent";
}

export function getAntibioticCostProfile(antibiotic: string): AntibioticCostProfile {
  const canonical = normalizeAntibioticName(antibiotic);
  return ANTIBIOTIC_COST_MAP[canonical] ?? DEFAULT_COST_PROFILE;
}

// Deterministic PRNG so baseline 150-record cohort is reproducible and rich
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

// Realistic West African / LMIC primary & secondary hospital AMR surveillance rates
const SURVEILLANCE_PROFILES: Record<OrganismId, Record<string, DrugDistribution>> = {
  "E. coli": {
    "Amoxicillin-Clavulanate": {
      rRate: 0.58,
      iRate: 0.14,
      sZoneRange: [19, 25],
      iZoneRange: [14, 17],
      rZoneRange: [6, 13],
    },
    Ciprofloxacin: {
      rRate: 0.5,
      iRate: 0.1,
      sZoneRange: [26, 33],
      iZoneRange: [22, 25],
      rZoneRange: [6, 20],
    },
    Ceftriaxone: {
      rRate: 0.43,
      iRate: 0.08,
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
      rRate: 0.05,
      iRate: 0.05,
      sZoneRange: [24, 32],
      iZoneRange: [20, 22],
      rZoneRange: [10, 18],
    },
  },
  "K. pneumoniae": {
    "Amoxicillin-Clavulanate": {
      rRate: 0.66,
      iRate: 0.12,
      sZoneRange: [18, 24],
      iZoneRange: [14, 17],
      rZoneRange: [6, 12],
    },
    Ceftriaxone: {
      rRate: 0.62,
      iRate: 0.09,
      sZoneRange: [23, 29],
      iZoneRange: [20, 22],
      rZoneRange: [6, 17],
    },
    Ciprofloxacin: {
      rRate: 0.49,
      iRate: 0.11,
      sZoneRange: [26, 31],
      iZoneRange: [22, 25],
      rZoneRange: [6, 19],
    },
    Gentamicin: {
      rRate: 0.42,
      iRate: 0.1,
      sZoneRange: [16, 21],
      iZoneRange: [13, 14],
      rZoneRange: [6, 11],
    },
    Meropenem: {
      rRate: 0.12,
      iRate: 0.08,
      sZoneRange: [23, 30],
      iZoneRange: [20, 22],
      rZoneRange: [11, 18],
    },
  },
  "S. aureus": {
    "Amoxicillin-Clavulanate": {
      rRate: 0.46,
      iRate: 0.11,
      sZoneRange: [20, 27],
      iZoneRange: [15, 18],
      rZoneRange: [6, 13],
    },
    Ciprofloxacin: {
      rRate: 0.41,
      iRate: 0.14,
      sZoneRange: [22, 29],
      iZoneRange: [16, 20],
      rZoneRange: [6, 14],
    },
    Ceftriaxone: {
      rRate: 0.36,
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

const PATHOGENS: OrganismId[] = ["E. coli", "K. pneumoniae", "S. aureus"];
const UNITS: ClinicUnit[] = ["Outpatient", "Maternity", "General Ward"];

function buildBaselineDataset(): SurveillanceRecord[] {
  const rand = createSeededRandom(20250914);
  const records: SurveillanceRecord[] = [];
  // Anchor baseline records over the past 8 weeks relative to a fixed anchor date
  // so charts look immediately dense and consistent while new live scans appear at the top.
  const endAnchorMs = new Date("2026-11-24T16:30:00Z").getTime();
  const totalWeeks = 8;
  const weekMs = 7 * 24 * 60 * 60 * 1000;

  for (let i = 0; i < 150; i++) {
    // Weighted clinic unit distribution: Outpatient (44%), General Ward (32%), Maternity (24%)
    const unitRoll = rand();
    const clinicUnit: ClinicUnit =
      unitRoll < 0.44 ? "Outpatient" : unitRoll < 0.76 ? "General Ward" : "Maternity";

    // Weighted pathogen distribution: E. coli (42%), S. aureus (32%), K. pneumoniae (26%)
    const orgRoll = rand();
    const pathogen: OrganismId =
      orgRoll < 0.42 ? "E. coli" : orgRoll < 0.74 ? "S. aureus" : "K. pneumoniae";

    // Cycle antibiotics evenly with slight emphasis on high-volume oral/IV drugs
    const antibiotic = CORE_ANTIBIOTICS[i % CORE_ANTIBIOTICS.length];
    const dist = SURVEILLANCE_PROFILES[pathogen][antibiotic];

    // Slight temporal shift across weeks (0..7) and unit acuity (+6% R in General Ward, -4% R in Outpatient)
    const weekIndex = Math.min(totalWeeks - 1, Math.floor((i / 150) * totalWeeks));
    const unitDelta = clinicUnit === "General Ward" ? 0.07 : clinicUnit === "Maternity" ? 0.02 : -0.04;
    const trendDelta = (weekIndex - 3.5) * 0.015;
    const adjustedR = Math.max(0.03, Math.min(0.85, dist.rRate + unitDelta + trendDelta));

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

    const weekStartMs = endAnchorMs - (totalWeeks - 1 - weekIndex) * weekMs;
    const offsetInsideWeekMs = Math.floor(rand() * (6 * 24 * 60 * 60 * 1000));
    const timestamp = new Date(weekStartMs - offsetInsideWeekMs).toISOString();

    const platePrefix =
      pathogen === "E. coli" ? "EC" : pathogen === "K. pneumoniae" ? "KP" : "SA";
    const plateNum = 101 + Math.floor(i / 3);

    records.push({
      id: `surv-base-${String(i + 1).padStart(3, "0")}`,
      plateId: `${platePrefix}-${plateNum}`,
      pathogen,
      clinicUnit,
      antibiotic,
      zoneDiameterMm,
      classification,
      confidence: Number((0.86 + rand() * 0.13).toFixed(2)),
      timestamp,
      source: "baseline",
    });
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
        r.source === "live_scan" ? "Live Scan" : "Surveillance Baseline",
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }
  return rows.join("\n");
}
