export interface AntibioticCostProfile {
  courseCostUsd: number;
  packsPerCourse: number;
  packagingFormat: string;
  co2KgPerWastedCourse: number;
  awarenessTier: "Access" | "Watch";
}

export const STEWARDSHIP_ASSUMPTIONS = {
  datasetLabel: "Simulated demo surveillance baseline (real lab validation in progress)",
  ngnPerUsd: 1600,

  // Blind empirical vs. AI-guided course wastage multipliers per susceptibility reading
  empiricalWasteMultiplierPerResistant: 1.0,
  empiricalWasteMultiplierPerIntermediate: 0.5,
  empiricalUnnecessaryBufferPerSusceptible: 0.15,

  aiResidualWastePerResistant: 0.0,
  aiResidualWastePerIntermediate: 0.15,
  aiResidualWastePerSusceptible: 0.04,

  // Derived courses avoided per reading: (empiricalWaste - aiResidualWaste)
  // R: 1.00 - 0.00 = 1.00 course avoided
  // I: 0.50 - 0.15 = 0.35 course avoided (partial regimen adjustment)
  // S: 0.15 - 0.04 = 0.11 course avoided (narrowing broad-spectrum empirical buffer)
  coursesAvoidedPerResistantCall: 1.0,
  coursesAvoidedPerIntermediateCall: 0.35,
  coursesAvoidedPerSusceptibleCall: 0.11,

  // Turnaround calculation
  manualTurnaroundHours: 36, // Midpoint of standard 24-48 hr culture/referral turnaround
  aiReadSeconds: 15,
  hoursSavedPerPlate: 36 - 15 / 3600,
  hoursSavedFormula: "Unique plates × (36.0 hr manual midpoint − 15 sec AI read)",

  // External clinical benchmark (verifiable CDC / JAMA study)
  outpatientBenchmarkPct: 30,
  outpatientBenchmarkLabel: "at least ~30% of U.S. outpatient antibiotic Rx are unnecessary",
  outpatientBenchmarkCitation: "Fleming-Dutra et al., JAMA 2016 (CDC)",
  outpatientBenchmarkUrl: "https://doi.org/10.1001/jama.2016.4151",

  // Packaging & CO2e estimation method (explicitly labeled as an estimate)
  packagingWasteMethod:
    "Oral regimens modeled at 1.5–2 blister packs per course; parenteral IV/IM regimens modeled at 5–6 vials/ampoules per standard 5-day course.",
  co2EstimationMethod:
    "Illustrative estimate (~0.31–1.15 kg CO2e per avoided wasted course) covering API manufacturing, primary blister/glass vial packaging, clinic distribution, and unused pharmaceutical waste incineration.",

  antibioticProfiles: {
    Ceftriaxone: {
      courseCostUsd: 11.5,
      packsPerCourse: 5,
      packagingFormat: "5 IV/IM vials per 5-day course",
      co2KgPerWastedCourse: 0.68,
      awarenessTier: "Watch",
    },
    Ciprofloxacin: {
      courseCostUsd: 2.8,
      packsPerCourse: 1.5,
      packagingFormat: "1.5 blister packs (10–14 tabs)",
      co2KgPerWastedCourse: 0.31,
      awarenessTier: "Watch",
    },
    "Amoxicillin-Clavulanate": {
      courseCostUsd: 4.5,
      packsPerCourse: 2,
      packagingFormat: "2 oral blister packs",
      co2KgPerWastedCourse: 0.36,
      awarenessTier: "Access",
    },
    Gentamicin: {
      courseCostUsd: 5.2,
      packsPerCourse: 5,
      packagingFormat: "5 ampoules/vials",
      co2KgPerWastedCourse: 0.54,
      awarenessTier: "Access",
    },
    Meropenem: {
      courseCostUsd: 38.0,
      packsPerCourse: 6,
      packagingFormat: "6 IV vials",
      co2KgPerWastedCourse: 1.15,
      awarenessTier: "Watch",
    },
  } satisfies Record<string, AntibioticCostProfile>,

  defaultAntibioticProfile: {
    courseCostUsd: 5.5,
    packsPerCourse: 2,
    packagingFormat: "2 standard packs",
    co2KgPerWastedCourse: 0.42,
    awarenessTier: "Access",
  } satisfies AntibioticCostProfile,

  sdg12Targets: [
    {
      target: "Target 12.2",
      title: "Efficient use of resources",
      mapping:
        "Reduces empirical over-prescribing and shifts pharmacy purchasing away from high-resistance regimens (KPI 1 & KPI 2).",
    },
    {
      target: "Target 12.4",
      title: "Environmentally sound management of chemicals & waste",
      mapping:
        "Intercepts ineffective antibiotic dispensing before unused active pharmaceutical ingredients enter clinic waste streams (KPI 4 — pharmaceutical waste).",
    },
    {
      target: "Target 12.5",
      title: "Substantial waste reduction",
      mapping:
        "Cuts discarded blister packs, glass IV vials, and failed treatment courses through targeted pre-dispensing screening (KPI 4 — packaging & courses).",
    },
  ],
} as const;
