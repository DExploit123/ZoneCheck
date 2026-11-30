import React, { useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  Camera,
  CheckCircle2,
  CheckSquare,
  ClipboardList,
  Disc,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import {
  BreakpointRule,
  BreakpointStandardId,
  ClinicUnit,
  DetectedDisk,
  ImageQualityReport,
  OrganismId,
  PlateMetadata,
  SavedPlateRecord,
  SurveillanceRecord,
} from "./types/amr";
import { INITIAL_BREAKPOINTS, interpretZoneDiameter } from "./data/breakpoints";
import { DEMO_FIXTURE_PLATES, SAMPLE_PLATES } from "./data/samplePlates";
import {
  loadSurveillanceRecords,
  normalizeAntibioticName,
  resetSurveillanceRecords,
  saveSurveillanceRecords,
} from "./data/surveillanceDataset";
import {
  computeDiskZoiMm,
  fileToDataUrl,
  imageUrlToResizedBase64,
  inferPrintedDiskContentUg,
} from "./utils/calibration";
import { PlateCaliperCanvas } from "./components/PlateCaliperCanvas";
import { DiskInspectorPanel } from "./components/DiskInspectorPanel";
import { ValidationPitchView } from "./components/ValidationPitchView";
import { BreakpointManagerView } from "./components/BreakpointManagerView";
import { RecordingSheetView } from "./components/RecordingSheetView";
import { StewardshipDashboardView } from "./components/StewardshipDashboardView";

type AppTab = "reader" | "stewardship" | "validation" | "breakpoints" | "sheet";

function guessAntibioticFromCode(
  printedCode: string,
  organism: OrganismId,
  standard: BreakpointStandardId,
  rules: BreakpointRule[]
): { antibiotic: string; diskContentUg: string } {
  const code = printedCode.toUpperCase().trim();
  if (!code) {
    return { antibiotic: "", diskContentUg: "" };
  }

  // Extract leading alphabetic token (e.g. "FFC 30" -> "FFC", "AMC30" -> "AMC", "E-15" -> "E")
  const tokens = code.replace(/[^A-Z0-9]+/g, " ").trim().split(/\s+/);
  const alphaToken = tokens[0]?.replace(/[0-9]+$/, "") ?? "";
  const orgRules = rules.filter((r) => r.standard === standard && r.organism === organism);

  for (const r of orgRules) {
    const shortUpper = r.shortCode.toUpperCase();
    if (
      alphaToken === shortUpper ||
      tokens.includes(shortUpper) ||
      code === r.antibiotic.toUpperCase()
    ) {
      return {
        antibiotic: r.antibiotic,
        diskContentUg: inferPrintedDiskContentUg(printedCode, r.diskContentUg),
      };
    }
  }

  // Manufacturer abbreviation aliases across Oxoid, BD BBL, HiMedia, Liofilchem, Bio-Rad, and Mast
  // (never defaults unknown or veterinary/non-panel codes)
  const aliasMap: Record<string, string> = {
    // Ampicillin (Oxoid AMP, BD AM, Bio-Rad AM, Liofilchem AMP)
    AM: "AMP",
    AM10: "AMP",
    AMP10: "AMP",
    AP: "AMP",

    // Amoxicillin-clavulanic acid (Oxoid/HiMedia AMC, Mast AUG, Bio-Rad AMC/AUG, XL)
    AUG: "AMC",
    AUG30: "AMC",
    AMC30: "AMC",
    AMC20: "AMC",
    AX: "AMC",
    XL: "AMC",

    // Ceftriaxone (Oxoid/BD CRO, HiMedia CTR, Liofilchem CRO, Bio-Rad CRO)
    CTR: "CRO",
    CTR30: "CRO",
    CRO30: "CRO",
    TX: "CRO",

    // Gentamicin (Oxoid/Liofilchem CN, BD GM, HiMedia GEN, Bio-Rad GM/CN, Mast GM)
    GEN: "CN",
    GEN10: "CN",
    GM: "CN",
    GM10: "CN",
    GN: "CN",
    CN10: "CN",

    // Ciprofloxacin (Oxoid/BD/HiMedia/Liofilchem/Bio-Rad CIP, Mast CP)
    CIP5: "CIP",
    CP: "CIP",
    CP5: "CIP",

    // Trimethoprim-sulfamethoxazole (Oxoid/BD/Bio-Rad SXT, Mast TS, HiMedia COT, Liofilchem SXT/COT)
    TS: "SXT",
    COT: "SXT",
    COT25: "SXT",
    SXT25: "SXT",
    STX: "SXT",
    SMZ: "SXT",

    // Meropenem (Oxoid/BD/Bio-Rad/Liofilchem MEM, HiMedia MRP, Mast MER)
    MRP: "MEM",
    MRP10: "MEM",
    MER: "MEM",
    MEM10: "MEM",

    // Ertapenem (Oxoid/BD/Liofilchem ETP, HiMedia ETP/ERT, Mast ERT)
    ET: "ETP",
    ERT: "ETP",
    ERP: "ETP",
    ETP10: "ETP",

    // Piperacillin-tazobactam (Oxoid EUCAST TPZ, Oxoid/BD CLSI TZP, HiMedia PIT, Bio-Rad PTZ, Mast PT)
    TZP: "TPZ",
    TZP110: "TPZ",
    PTZ: "TPZ",
    PTZ110: "TPZ",
    PIT: "TPZ",
    TPZ36: "TPZ",
    PT: "TPZ",

    // Cefepime (Oxoid/BD/Bio-Rad/Liofilchem FEP, HiMedia CPM)
    CPM: "FEP",
    CPM30: "FEP",
    FEP30: "FEP",
    CFP: "FEP",

    // Ceftazidime (Oxoid/BD/HiMedia/Liofilchem/Bio-Rad CAZ)
    CAZ10: "CAZ",
    CAZ30: "CAZ",

    // Cefpodoxime (Oxoid/BD/HiMedia/Liofilchem CPD, Bio-Rad PX)
    CPD10: "CPD",
    PX: "CPD",

    // Cefoxitin (Oxoid/BD/Liofilchem FOX, HiMedia CX, Mast CXT)
    CXT: "FOX",
    CX: "FOX",
    CX30: "FOX",
    FOX30: "FOX",

    // Amikacin (Oxoid/HiMedia/Liofilchem AK, BD AN, Bio-Rad AN/AK, Mast AMI)
    AN: "AK",
    AN30: "AK",
    AMI: "AK",
    AMK: "AK",
    AK30: "AK",

    // Tobramycin (Oxoid/HiMedia/Liofilchem TOB, BD NN, Bio-Rad TM, Mast TB)
    NN: "TOB",
    NN10: "TOB",
    TM: "TOB",
    TM10: "TOB",
    TB: "TOB",
    TOB10: "TOB",

    // Pefloxacin (Oxoid/HiMedia/Liofilchem/Bio-Rad PEF)
    PEF5: "PEF",
    PF: "PEF",

    // Tetracycline (Oxoid/BD/HiMedia/Liofilchem/Bio-Rad TE / TET)
    TE: "TET",
    TE30: "TET",
    TET30: "TET",
    TC: "TET",

    // Erythromycin (Oxoid/BD/HiMedia/Bio-Rad E / ERY)
    E: "ERY",
    E15: "ERY",
    EM: "ERY",
    ERY15: "ERY",

    // Clindamycin (Oxoid/Liofilchem DA, BD CC, HiMedia CD, Bio-Rad CM/CLI)
    CLI: "DA",
    CLI2: "DA",
    CC: "DA",
    CC2: "DA",
    CD: "DA",
    CD2: "DA",
    CM: "DA",
    DA2: "DA",
  };
  const mappedShort = aliasMap[alphaToken] || aliasMap[tokens.join("")];
  if (mappedShort) {
    const matched = orgRules.find((r) => r.shortCode.toUpperCase() === mappedShort);
    if (matched) {
      return {
        antibiotic: matched.antibiotic,
        diskContentUg: inferPrintedDiskContentUg(printedCode, matched.diskContentUg),
      };
    }
  }

  // Never default unknown codes to Ampicillin or any other panel drug
  return { antibiotic: "", diskContentUg: "" };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("reader");
  const [breakpoints, setBreakpoints] = useState<BreakpointRule[]>(INITIAL_BREAKPOINTS);
  const [savedPlates, setSavedPlates] = useState<SavedPlateRecord[]>([
    ...SAMPLE_PLATES,
    ...DEMO_FIXTURE_PLATES,
  ]);

  const initialPlate = SAMPLE_PLATES[0];
  const [activeRecordId, setActiveRecordId] = useState<string>(initialPlate.id);
  const [imageUrl, setImageUrl] = useState<string>(initialPlate.imageUrl);
  const [scaleDiskNorm, setScaleDiskNorm] = useState<number>(initialPlate.scaleDiskNorm);
  const [metadata, setMetadata] = useState<PlateMetadata>(initialPlate.metadata);
  const [disks, setDisks] = useState<DetectedDisk[]>(initialPlate.disks);
  const [imageQuality, setImageQuality] = useState<ImageQualityReport>(
    initialPlate.imageQuality
  );
  const [selectedDiskId, setSelectedDiskId] = useState<string | null>(
    initialPlate.disks[0]?.id ?? null
  );

  const [surveillanceRecords, setSurveillanceRecords] = useState<SurveillanceRecord[]>(() =>
    loadSurveillanceRecords()
  );
  const [activeClinicUnit, setActiveClinicUnit] = useState<ClinicUnit>("Outpatient");

  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [showPlateDetails, setShowPlateDetails] = useState<boolean>(false);
  const [showOrientationBanner, setShowOrientationBanner] = useState<boolean>(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadCounterRef = useRef<number>(0);

  const syncScanToSurveillance = (
    scanBatchId: string,
    plateIdValue: string,
    organismValue: OrganismId,
    standardValue: BreakpointStandardId,
    unitValue: ClinicUnit,
    knownDiskMm: number,
    scaleNorm: number,
    scannedDisks: DetectedDisk[]
  ) => {
    const nowIso = new Date().toISOString();
    const newEntries: SurveillanceRecord[] = [];

    scannedDisks.forEach((disk, idx) => {
      if (!disk.antibiotic) return;
      const zoiMm = computeDiskZoiMm(disk, scaleNorm, knownDiskMm);
      const { call } = interpretZoneDiameter(
        zoiMm,
        disk.antibiotic,
        organismValue,
        standardValue,
        breakpoints
      );
      if (call === "UNASSIGNED") return;

      newEntries.push({
        id: `surv-live-${scanBatchId}-${idx}`,
        scanBatchId,
        plateId: plateIdValue,
        pathogen: organismValue,
        clinicUnit: unitValue,
        antibiotic: normalizeAntibioticName(disk.antibiotic, organismValue),
        zoneDiameterMm: zoiMm,
        classification: call,
        confidence: Number(disk.confidence ?? 0.9),
        timestamp: nowIso,
        source: "live_scan",
      });
    });

    if (newEntries.length === 0) return 0;

    setSurveillanceRecords((prev) => {
      const withoutBatch = prev.filter((r) => r.scanBatchId !== scanBatchId);
      const next = [...newEntries, ...withoutBatch];
      saveSurveillanceRecords(next);
      return next;
    });

    return newEntries.length;
  };

  const loadSampleOrSavedPlate = (plate: SavedPlateRecord) => {
    setActiveRecordId(plate.id);
    setImageUrl(plate.imageUrl);
    setScaleDiskNorm(plate.scaleDiskNorm);
    setMetadata({ ...plate.metadata });
    if (plate.metadata.clinicUnit) {
      setActiveClinicUnit(plate.metadata.clinicUnit);
    }
    setDisks(plate.disks.map((d) => ({ ...d })));
    setImageQuality({ ...plate.imageQuality });
    setSelectedDiskId(plate.disks[0]?.id ?? null);
    setAnalysisError(null);
    setSaveToast(null);
    setActiveTab("reader");
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    try {
      const dataUrl = await fileToDataUrl(file);
      uploadCounterRef.current += 1;
      const nextNum = savedPlates.length + 14 + uploadCounterRef.current;
      const prefix =
        metadata.organism === "E. coli"
          ? "EC"
          : metadata.organism === "K. pneumoniae"
            ? "KP"
            : "SA";
      const newId = `plate-custom-${Date.now()}`;
      const nextPlateId = `${prefix}-${String(nextNum).padStart(3, "0")}`;
      setActiveRecordId(newId);
      setImageUrl(dataUrl);
      setDisks([]);
      setSelectedDiskId(null);
      setAnalysisError(null);
      setSaveToast(null);
      setMetadata((prev) => ({
        ...prev,
        plateId: nextPlateId,
        clinicUnit: activeClinicUnit,
        photoFileName: file.name || `${prefix}-${nextNum}_photo1.jpg`,
        readingTime: new Date().toISOString().slice(0, 16).replace("T", " "),
      }));
      setImageQuality({
        overheadAlignmentOk: true,
        glareDetected: false,
        overlappingZonesDetected: false,
        lawnUniformityNote: "Ready for Vision AI disk detection or manual disk placement.",
      });
      setActiveTab("reader");
      await runVisionDetection(
        dataUrl,
        metadata.organism,
        metadata.plateDiameterMm,
        nextPlateId,
        newId
      );
    } catch (err: unknown) {
      setAnalysisError(err instanceof Error ? err.message : "Failed to load selected image.");
    }
  };

  const runVisionDetection = async (
    targetImageUrl = imageUrl,
    targetOrganism = metadata.organism,
    targetPlateMm = metadata.plateDiameterMm,
    targetPlateId = metadata.plateId,
    targetBatchId = activeRecordId
  ) => {
    setIsAnalyzing(true);
    setAnalysisError(null);
    setSaveToast(null);

    try {
      const { base64, mimeType } = await imageUrlToResizedBase64(targetImageUrl, 1400);
      const res = await fetch("/api/analyze-plate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType,
          organism: targetOrganism,
          plateDiameterMm: targetPlateMm,
          knownDiskDiameterMm: metadata.knownDiskDiameterMm,
        }),
      });

      const rawText = await res.text();
      let payload: {
        error?: string;
        disks?: Array<{
          diskCode?: string;
          printedCode?: string;
          orientation_note?: string;
          centerXNorm?: number;
          centerYNorm?: number;
          diskDiameterNorm?: number;
          zoiDiameterNorm?: number;
          edgeNote?: string;
          confidence?: number;
        }>;
        medianDiskNorm?: number;
        imageQuality?: {
          overheadAlignmentOk?: boolean;
          glareDetected?: boolean;
          overlappingZonesDetected?: boolean;
          lawnUniformityNote?: string;
        };
      } = {};
      try {
        payload = rawText ? JSON.parse(rawText) : {};
      } catch {
        const trimmed = rawText.trim().toLowerCase();
        if (trimmed.startsWith("<!doctype") || trimmed.startsWith("<html")) {
          throw new Error(
            `API route /api/analyze-plate returned HTML instead of JSON (HTTP ${res.status}). Ensure the Express server is running via "npm start" rather than static-only frontend hosting.`
          );
        }
        throw new Error(`Invalid server response (HTTP ${res.status}).`);
      }

      if (!res.ok) {
        throw new Error(
          (typeof payload.error === "string" && payload.error) ||
            `Analysis failed with status ${res.status}`
        );
      }

      const rawDisks = Array.isArray(payload.disks) ? payload.disks : [];
      if (rawDisks.length === 0) {
        throw new Error(
          "No antibiotic disks were detected in this image. Adjust framing or tap Add Disk manually."
        );
      }

      const diskSizes = rawDisks
        .map((d: { diskDiameterNorm?: number }) => Number(d.diskDiameterNorm) || 60)
        .filter((v: number) => v >= 15 && v <= 180)
        .sort((a: number, b: number) => a - b);
      const medianScale =
        typeof payload.medianDiskNorm === "number" && payload.medianDiskNorm >= 15
          ? payload.medianDiskNorm
          : diskSizes.length > 0
            ? diskSizes[Math.floor(diskSizes.length / 2)]
            : 60;

      setScaleDiskNorm(Number(medianScale.toFixed(1)));

      const mappedDisks: DetectedDisk[] = rawDisks.map(
        (
          d: {
            diskCode?: string;
            printedCode?: string;
            orientation_note?: string;
            centerXNorm?: number;
            centerYNorm?: number;
            diskDiameterNorm?: number;
            zoiDiameterNorm?: number;
            edgeNote?: string;
            confidence?: number;
          },
          index: number
        ) => {
          const code = String(d.diskCode ?? d.printedCode ?? "").trim();
          const guessed = guessAntibioticFromCode(
            code,
            targetOrganism,
            metadata.standard,
            breakpoints
          );
          const diskDia = Math.round(Number(d.diskDiameterNorm) || medianScale);
          const zoiDia = Math.max(diskDia, Math.round(Number(d.zoiDiameterNorm) || medianScale));

          return {
            id: `vision-${Date.now()}-${index}`,
            printedCode: code,
            antibiotic: guessed.antibiotic,
            diskContentUg: guessed.diskContentUg,
            diskLot: "Lab Stock",
            diskExpiry: "2027-06",
            centerXNorm: Math.round(Number(d.centerXNorm) || 500),
            centerYNorm: Math.round(Number(d.centerYNorm) || 500),
            diskDiameterNorm: diskDia,
            zoiDiameterNorm: zoiDia,
            manualZoiOverrideMm: null,
            reader1Mm: null,
            reader2Mm: null,
            edgeNote: String(d.edgeNote ?? "Detected by Vision AI"),
            orientationNote: String(d.orientation_note ?? "").trim() || undefined,
            confidence: Number(d.confidence ?? 0.9),
            confirmed: false,
          };
        }
      );

      setDisks(mappedDisks);
      setSelectedDiskId(mappedDisks[0]?.id ?? null);
      if (payload.imageQuality) {
        setImageQuality({
          overheadAlignmentOk: Boolean(payload.imageQuality.overheadAlignmentOk),
          glareDetected: Boolean(payload.imageQuality.glareDetected),
          overlappingZonesDetected: Boolean(payload.imageQuality.overlappingZonesDetected),
          lawnUniformityNote: String(
            payload.imageQuality.lawnUniformityNote || "Vision AI quality check complete."
          ),
        });
      }

      const loggedCount = syncScanToSurveillance(
        targetBatchId,
        targetPlateId,
        targetOrganism,
        metadata.standard,
        activeClinicUnit,
        metadata.knownDiskDiameterMm,
        Number(medianScale.toFixed(1)),
        mappedDisks
      );
      if (loggedCount > 0) {
        setSaveToast(
          `Detected ${mappedDisks.length} disks · Logged ${loggedCount} classified zone${
            loggedCount === 1 ? "" : "s"
          } to Stewardship & Utilization.`
        );
      }
    } catch (err: unknown) {
      setAnalysisError(
        err instanceof Error ? err.message : "Vision AI detection encountered an error."
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleUpdateDisk = (id: string, patch: Partial<DetectedDisk>) => {
    setDisks((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const handleAddDiskAt = (xNorm: number, yNorm: number) => {
    const newDisk: DetectedDisk = {
      id: `manual-${Date.now()}`,
      printedCode: `M${disks.length + 1}`,
      antibiotic: "",
      diskContentUg: "10 µg",
      diskLot: "Lab Stock",
      diskExpiry: "2027-06",
      centerXNorm: xNorm,
      centerYNorm: yNorm,
      diskDiameterNorm: scaleDiskNorm,
      zoiDiameterNorm: Math.round(scaleDiskNorm * 2.5),
      manualZoiOverrideMm: null,
      reader1Mm: null,
      reader2Mm: null,
      edgeNote: "Manually placed disk",
      confidence: 1,
      confirmed: false,
    };
    setDisks((prev) => [...prev, newDisk]);
    setSelectedDiskId(newDisk.id);
  };

  const handleDeleteDisk = (id: string) => {
    setDisks((prev) => {
      const remaining = prev.filter((d) => d.id !== id);
      if (selectedDiskId === id) {
        setSelectedDiskId(remaining[0]?.id ?? null);
      }
      return remaining;
    });
  };

  const handleConfirmAllAndSave = () => {
    const confirmedDisks = disks.map((d) => ({ ...d, confirmed: true }));
    setDisks(confirmedDisks);

    const record: SavedPlateRecord = {
      id: activeRecordId,
      savedAt: new Date().toISOString(),
      imageUrl,
      scaleDiskNorm,
      metadata: { ...metadata, clinicUnit: activeClinicUnit },
      disks: confirmedDisks,
      imageQuality: { ...imageQuality },
    };

    setSavedPlates((prev) => {
      const exists = prev.some((p) => p.id === record.id);
      if (exists) {
        return prev.map((p) => (p.id === record.id ? record : p));
      }
      return [record, ...prev];
    });

    const loggedCount = syncScanToSurveillance(
      activeRecordId,
      metadata.plateId,
      metadata.organism,
      metadata.standard,
      activeClinicUnit,
      metadata.knownDiskDiameterMm,
      scaleDiskNorm,
      confirmedDisks
    );

    setSaveToast(
      `Plate ${metadata.plateId} saved (${confirmedDisks.length} disks confirmed${
        loggedCount > 0 ? ` · ${loggedCount} synced to Stewardship` : ""
      }).`
    );
  };

  const handleChangeStandard = (std: BreakpointStandardId) => {
    setMetadata((prev) => ({ ...prev, standard: std }));
    setSavedPlates((prev) =>
      prev.map((p) => ({ ...p, metadata: { ...p.metadata, standard: std } }))
    );
  };

  const activeSampleSlug = useMemo(() => {
    return SAMPLE_PLATES.find((s) => s.id === activeRecordId)?.id ?? null;
  }, [activeRecordId]);

  const takeawayCounts = useMemo(() => {
    let effective = 0;
    let intermediate = 0;
    let resistant = 0;

    for (const disk of disks) {
      if (!disk.antibiotic) continue;
      const zoiMm = computeDiskZoiMm(disk, scaleDiskNorm, metadata.knownDiskDiameterMm);
      const { call } = interpretZoneDiameter(
        zoiMm,
        disk.antibiotic,
        metadata.organism,
        metadata.standard,
        breakpoints
      );
      if (call === "S") effective += 1;
      else if (call === "I") intermediate += 1;
      else if (call === "R") resistant += 1;
    }

    return { S: effective, I: intermediate, R: resistant };
  }, [disks, scaleDiskNorm, metadata.knownDiskDiameterMm, metadata.organism, metadata.standard, breakpoints]);

  const navItems: ReadonlyArray<{
    id: AppTab;
    label: string;
    mobileLabel: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "reader",
      label: "Plate Reader",
      mobileLabel: "Reader",
      icon: <Disc className="w-4 h-4" />,
    },
    {
      id: "stewardship",
      label: "Stewardship",
      mobileLabel: "Stewardship",
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      id: "sheet",
      label: "Lab Logs",
      mobileLabel: "Lab Logs",
      icon: <ClipboardList className="w-4 h-4" />,
    },
    {
      id: "validation",
      label: "Validation",
      mobileLabel: "Validation",
      icon: <CheckSquare className="w-4 h-4" />,
    },
    {
      id: "breakpoints",
      label: "Breakpoints",
      mobileLabel: "Breakpoints",
      icon: <SlidersHorizontal className="w-4 h-4" />,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F4F7F8] text-slate-900 flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileUpload}
        className="hidden"
      />

      {/* Top Navigation Bar (Clean 3-Zone Contract) */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab("reader")}
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="w-7 h-7 rounded-lg bg-teal-700 text-white inline-flex items-center justify-center shrink-0">
              <Disc className="w-4 h-4" />
            </span>
            <span>ZoneCheck</span>
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium min-w-0"
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === item.id
                    ? "border-teal-700 text-teal-900 font-semibold"
                    : "border-transparent text-slate-600 hover:text-slate-900"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>+ Scan Plate</span>
            </button>
          </div>
        </div>
      </header>

      {/* Plain-English Value Proposition Banner (First-Time Orientation) */}
      {showOrientationBanner && activeTab === "reader" && (
        <section
          aria-label="ZoneCheck Quick Overview"
          className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5 sm:px-5 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1 max-w-4xl">
                <h1 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight text-balance">
                  Kirby-Bauer Antibiotic Plate Reader &amp; Pharmacy Waste Tracker
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Capture or pick a lab culture plate below to measure zone diameters in seconds,
                  flag disk concentration mismatches, and quantify avoided drug waste.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrientationBanner(false)}
                aria-label="Dismiss overview banner"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
              <span className="font-semibold text-slate-500">Workflow:</span>

              <button
                type="button"
                onClick={() => setActiveTab("reader")}
                className="inline-flex items-center gap-1.5 text-slate-700 hover:text-teal-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="font-mono font-semibold text-teal-700">01.</span>
                <span>Pick Sample or Upload Photo</span>
              </button>

              <span className="text-slate-300" aria-hidden="true">
                →
              </span>

              <button
                type="button"
                onClick={() => setActiveTab("reader")}
                className="inline-flex items-center gap-1.5 text-slate-700 hover:text-teal-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="font-mono font-semibold text-teal-700">02.</span>
                <span>Verify Rings &amp; S/I/R Calls</span>
              </button>

              <span className="text-slate-300" aria-hidden="true">
                →
              </span>

              <button
                type="button"
                onClick={() => setActiveTab("stewardship")}
                className="inline-flex items-center gap-1.5 text-teal-800 hover:text-teal-950 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="font-mono text-teal-700">03.</span>
                <span>Review Stewardship &amp; Savings</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>
      )}

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-5 pb-20 md:pb-8">
        {activeTab === "reader" && (
          <div className="space-y-4">
            {/* Step 1: Guided Plate Selection & Test Context Bar */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3.5">
              <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
                {/* Sample Plates & Upload */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-teal-800">
                    Select a Sample Plate or Upload Photo
                  </div>
                  <div className="flex flex-wrap items-stretch gap-2.5">
                    {SAMPLE_PLATES.map((sample, idx) => (
                      <button
                        key={sample.id}
                        type="button"
                        onClick={() => loadSampleOrSavedPlate(sample)}
                        className={`inline-flex items-center gap-2.5 pl-2 pr-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                          activeSampleSlug === sample.id
                            ? "bg-teal-50/70 border-teal-600 text-slate-900 font-semibold"
                            : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300"
                        }`}
                      >
                        <img
                          src={sample.imageUrl}
                          alt={sample.metadata.plateId}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded object-cover border border-slate-200 shrink-0"
                        />
                        <div className="text-left leading-tight">
                          <div className="font-semibold text-slate-900">
                            Sample {idx + 1}:{" "}
                            <span className="italic">{sample.metadata.organism}</span>{" "}
                            <span className="font-mono text-slate-600">
                              ({sample.metadata.plateId})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                            {sample.metadata.organism === "S. aureus"
                              ? `${sample.disks.length} disks · synthetic demo (illustrative)`
                              : `${sample.disks.length} disks · synthetic demo`}
                          </div>
                        </div>
                      </button>
                    ))}

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2.5 px-3.5 py-2 text-left bg-teal-50/60 hover:bg-teal-100/70 border border-dashed border-teal-600 rounded-lg transition-colors cursor-pointer"
                    >
                      <Upload className="w-4 h-4 text-teal-700 shrink-0" />
                      <div className="leading-tight">
                        <div className="text-xs font-semibold text-teal-900">Upload Photo</div>
                        <div className="text-[11px] text-slate-600">JPG or PNG petri dish</div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Essential Clinical Context: Organism + Standard + Clinic Unit + Optional Details */}
                <div className="space-y-2 xl:text-right">
                  <div className="text-xs font-semibold text-slate-600">
                    Test Context &amp; Lab Settings
                  </div>
                  <div className="flex flex-wrap xl:justify-end items-center gap-2">
                    <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                      {(["E. coli", "K. pneumoniae", "S. aureus"] as OrganismId[]).map((org) => (
                        <button
                          key={org}
                          type="button"
                          onClick={() =>
                            setMetadata((prev) => ({ ...prev, organism: org }))
                          }
                          className={`px-2.5 py-1 text-xs font-medium italic rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            metadata.organism === org
                              ? "bg-white text-teal-900 shadow-xs font-semibold"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {org}
                        </button>
                      ))}
                    </div>

                    <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                      {(["CLSI_2025", "EUCAST_2025"] as BreakpointStandardId[]).map((std) => (
                        <button
                          key={std}
                          type="button"
                          onClick={() => handleChangeStandard(std)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            metadata.standard === std
                              ? "bg-white text-teal-900 shadow-xs font-semibold"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {std === "CLSI_2025" ? "CLSI" : "EUCAST"}
                        </button>
                      ))}
                    </div>

                    <select
                      value={activeClinicUnit}
                      onChange={(e) => {
                        const unit = e.target.value as ClinicUnit;
                        setActiveClinicUnit(unit);
                        setMetadata((prev) => ({ ...prev, clinicUnit: unit }));
                      }}
                      aria-label="Clinic unit for scan logging"
                      className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-700 cursor-pointer"
                    >
                      <option value="Outpatient">Outpatient</option>
                      <option value="Maternity">Maternity</option>
                      <option value="General Ward">General Ward</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => setShowPlateDetails((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                        showPlateDetails
                          ? "bg-teal-700 text-white border-teal-700"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Plate Details</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Collapsible Secondary Metadata & Manual Calibration Drawer */}
              {showPlateDetails && (
                <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-600 mb-1">Plate ID</label>
                    <input
                      type="text"
                      value={metadata.plateId}
                      onChange={(e) =>
                        setMetadata((prev) => ({ ...prev, plateId: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Strain / QC Type</label>
                    <input
                      type="text"
                      value={metadata.strainType}
                      onChange={(e) =>
                        setMetadata((prev) => ({ ...prev, strainType: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Agar Details</label>
                    <input
                      type="text"
                      value={metadata.agarDetails}
                      onChange={(e) =>
                        setMetadata((prev) => ({ ...prev, agarDetails: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Incubation</label>
                    <input
                      type="text"
                      value={metadata.incubationDetails}
                      onChange={(e) =>
                        setMetadata((prev) => ({
                          ...prev,
                          incubationDetails: e.target.value,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-slate-600">6.0 mm Ring Size</label>
                      <span className="font-mono tabular-nums text-slate-800">
                        {scaleDiskNorm.toFixed(1)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={30}
                      max={110}
                      step={0.5}
                      value={scaleDiskNorm}
                      onChange={(e) => setScaleDiskNorm(Number(e.target.value))}
                      className="w-full accent-teal-700 mt-1"
                    />
                  </div>
                </div>
              )}

              {analysisError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  <strong>Detection Notice:</strong> {analysisError}
                </div>
              )}

              {saveToast && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>{saveToast}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("stewardship")}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Open Stewardship Dashboard</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Clean Clinical & Stock Takeaway Strip */}
            {disks.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  <span className="font-semibold text-slate-700">Clinical &amp; Stock Takeaway:</span>

                  <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                    ● {takeawayCounts.S} Effective (Safe)
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono font-semibold text-amber-700 tabular-nums">
                    ▲ {takeawayCounts.I} Intermediate (Caution)
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono font-semibold text-rose-700 tabular-nums">
                    ✖ {takeawayCounts.R} Resistant (Avoid)
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab("stewardship")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>View Stewardship Impact</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Step 2: Balanced 2-Column Plate Stage + Focused Disk Inspector */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-7">
                <PlateCaliperCanvas
                  imageUrl={imageUrl}
                  plateId={metadata.plateId}
                  organism={metadata.organism}
                  standard={metadata.standard}
                  scaleDiskNorm={scaleDiskNorm}
                  knownDiskDiameterMm={metadata.knownDiskDiameterMm}
                  disks={disks}
                  selectedDiskId={selectedDiskId}
                  breakpoints={breakpoints}
                  imageQuality={imageQuality}
                  isAnalyzing={isAnalyzing}
                  onSelectDisk={setSelectedDiskId}
                  onUpdateDisk={handleUpdateDisk}
                  onAddDiskAt={handleAddDiskAt}
                  onDeleteDisk={handleDeleteDisk}
                  onScaleChange={setScaleDiskNorm}
                  onRunVisionAi={() => runVisionDetection()}
                />
              </div>

              <div className="lg:col-span-5">
                <DiskInspectorPanel
                  organism={metadata.organism}
                  standard={metadata.standard}
                  scaleDiskNorm={scaleDiskNorm}
                  knownDiskDiameterMm={metadata.knownDiskDiameterMm}
                  disks={disks}
                  selectedDiskId={selectedDiskId}
                  breakpoints={breakpoints}
                  onSelectDisk={(id) => setSelectedDiskId(id)}
                  onUpdateDisk={handleUpdateDisk}
                  onConfirmAll={handleConfirmAllAndSave}
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === "stewardship" && (
          <StewardshipDashboardView
            records={surveillanceRecords}
            onResetDataset={() => setSurveillanceRecords(resetSurveillanceRecords())}
            onGoToScanner={() => setActiveTab("reader")}
          />
        )}

        {activeTab === "validation" && (
          <ValidationPitchView plates={savedPlates} breakpoints={breakpoints} />
        )}

        {activeTab === "breakpoints" && (
          <BreakpointManagerView
            breakpoints={breakpoints}
            activeStandard={metadata.standard}
            onChangeStandard={handleChangeStandard}
            onUpdateRule={(id, patch) =>
              setBreakpoints((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
            }
            onAddRule={(rule) => setBreakpoints((prev) => [...prev, rule])}
            onResetDefaults={() => setBreakpoints(INITIAL_BREAKPOINTS)}
          />
        )}

        {activeTab === "sheet" && (
          <RecordingSheetView
            plates={savedPlates}
            breakpoints={breakpoints}
            onLoadPlateToReader={(recordId) => {
              const found = savedPlates.find((p) => p.id === recordId);
              if (found) loadSampleOrSavedPlate(found);
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-1 py-1.5 grid grid-cols-5"
      >
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-md text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                isActive ? "text-teal-700 font-semibold" : "text-slate-500 hover:text-slate-900"
              }`}
            >
              {item.icon}
              <span>{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
