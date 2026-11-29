import "dotenv/config";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.NODE_ENV === "production" ? Number(process.env.PORT || 3000) : 3000;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it in Settings > Secrets to enable Vision AI plate analysis."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

// Track per-model quota cooldowns in memory so exhausted free-tier models
// immediately fall back without hammering the same daily-exhausted model.
const modelCooldownUntil = new Map<string, number>();

interface ParsedGeminiError {
  status: number;
  message: string;
  isTransient: boolean;
  isDailyQuota: boolean;
  retryDelayMs: number;
}

function parseGeminiError(err: unknown): ParsedGeminiError {
  const raw = err instanceof Error ? err.message : String(err);
  let message = raw;
  let parsedStatus: number | null = null;
  let isDailyQuota = /PerDay|GenerateRequestsPerDay/i.test(raw);
  let retryDelayMs = 0;

  if (raw.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error?.message) {
        message = String(parsed.error.message);
      }
      if (typeof parsed?.error?.code === "number") {
        parsedStatus = parsed.error.code;
      }
      const details = Array.isArray(parsed?.error?.details) ? parsed.error.details : [];
      for (const d of details) {
        if (typeof d?.retryDelay === "string") {
          const secs = Number.parseFloat(d.retryDelay.replace(/s$/i, ""));
          if (Number.isFinite(secs) && secs > 0) {
            retryDelayMs = Math.round(secs * 1000);
          }
        }
        if (Array.isArray(d?.violations)) {
          for (const v of d.violations) {
            if (/PerDay|Daily/i.test(String(v?.quotaId ?? "") + String(v?.quotaMetric ?? ""))) {
              isDailyQuota = true;
            }
          }
        }
      }
    } catch {
      // Keep raw string if not valid JSON
    }
  }

  const status =
    parsedStatus ??
    (raw.includes("API_KEY_INVALID") || raw.includes("PERMISSION_DENIED") || raw.includes("403")
      ? 403
      : raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")
        ? 429
        : raw.includes("UNAVAILABLE") || raw.includes("503") || raw.includes("high demand")
          ? 503
          : raw.includes("NOT_FOUND") || raw.includes("404")
            ? 404
            : 500);

  if (retryDelayMs >= 120_000) {
    isDailyQuota = true;
  }

  return {
    status,
    message,
    isTransient: status === 429 || status === 503,
    isDailyQuota,
    retryDelayMs,
  };
}

class ApiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function generateWithModelFallback(
  ai: GoogleGenAI,
  candidates: Array<{ model: string; thinkingLevel: ThinkingLevel }>,
  buildRequest: (candidate: { model: string; thinkingLevel: ThinkingLevel }) => {
    contents: unknown;
    config: Record<string, unknown>;
  }
): Promise<{ text: string; modelUsed: string }> {
  const now = Date.now();
  const activeCandidates = candidates.filter((c) => (modelCooldownUntil.get(c.model) ?? 0) <= now);
  const queue = activeCandidates.length > 0 ? activeCandidates : [candidates[candidates.length - 1]];

  let lastParsed: ParsedGeminiError | null = null;

  for (let i = 0; i < queue.length; i++) {
    const candidate = queue[i];
    try {
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 400));
      }
      const req = buildRequest(candidate);
      const response = await ai.models.generateContent({
        model: candidate.model,
        contents: req.contents as Parameters<typeof ai.models.generateContent>[0]["contents"],
        config: req.config as Parameters<typeof ai.models.generateContent>[0]["config"],
      });
      return {
        text: (response.text ?? "{}").trim(),
        modelUsed: candidate.model,
      };
    } catch (err: unknown) {
      const parsed = parseGeminiError(err);
      lastParsed = parsed;

      if (parsed.status === 429 && (parsed.isDailyQuota || parsed.retryDelayMs >= 60_000)) {
        const cooldownMs = Math.min(Math.max(parsed.retryDelayMs, 5 * 60_000), 6 * 3600_000);
        modelCooldownUntil.set(candidate.model, Date.now() + cooldownMs);
      }

      if (!parsed.isTransient) {
        throw new ApiHttpError(parsed.status, parsed.message);
      }

      if (i < queue.length - 1) {
        console.info(
          `Switching from ${candidate.model} (HTTP ${parsed.status}) to fallback ${queue[i + 1].model}`
        );
      }
    }
  }

  if (lastParsed?.status === 429) {
    throw new ApiHttpError(
      429,
      "Gemini API free-tier request quota exceeded across available models. Please wait for quota reset or select a billing-enabled API key in Settings > Secrets."
    );
  }
  if (lastParsed?.status === 503) {
    throw new ApiHttpError(
      503,
      "Gemini Vision service is temporarily busy. Please try again in a few seconds."
    );
  }
  throw new ApiHttpError(
    lastParsed?.status ?? 500,
    lastParsed?.message ?? "AI request failed."
  );
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "18mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.post("/api/analyze-plate", async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType = "image/jpeg",
        organism = "Escherichia coli",
        plateDiameterMm = 90,
        knownDiskDiameterMm = 6.0,
      } = req.body ?? {};

      if (typeof imageBase64 !== "string" || imageBase64.trim().length === 0) {
        return res.status(400).json({
          error: "Missing plate image payload (imageBase64).",
        });
      }

      const allowedMimes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
      const normalizedMime = allowedMimes.includes(mimeType) ? mimeType : "image/jpeg";

      const ai = getGeminiClient();

      const systemInstruction = [
        `You are a clinical microbiology optical metrology assistant analyzing top-down photographs of Kirby-Bauer disk diffusion Mueller-Hinton agar plates (both 90 mm circular Petri dishes and 120 mm square multi-disk trays).`,
        `Return precise 2D bounding boxes in [y_min, x_min, y_max, x_max] format normalized to 0-1000.`,
        `Recognize BOTH lighting polarities:`,
        `- On dark-background / transilluminated grayscale plates, confluent bacterial lawn appears cloudy/opaque light-gray or textured white, while clear inhibition zones appear DARK, smooth, and translucent.`,
        `- On light-background / blood or yellow agar plates, bacterial lawn is opaque/colored and clear inhibition zones reveal clean agar underneath.`,
        `Be resilient to rotated, faint, or upside-down text printed on antibiotic disks (for example AM 10, FEP 30, FOX 30, MEM 10, CPD 10, AMC 30, ETP 10, TPZ 36, CAZ 10, AK 30, TOB 10, CN 10, CRO 30, CIP 5, PEF 5, SXT 25, MAR 5, FFC 30, ENR 5).`,
        `Ignore handwritten marker ink on the Petri dish lid/underside when sizing paper disks.`,
      ].join("\n");

      const prompt = [
        `Analyze this Kirby-Bauer disk diffusion plate photograph.`,
        `Organism context: ${organism}. Nominal dish/tray span: ${plateDiameterMm} mm. Known antibiotic paper disk diameter: ${knownDiskDiameterMm} mm.`,
        ``,
        `Step 1 — Locate the inner agar surface boundary (plateShape: "circular" or "square", plateBounds: [y_min, x_min, y_max, x_max], plus plateCircle).`,
        `Step 2 — Locate EVERY white circular antibiotic paper disk on the agar (including all 16 disks if this is a 4x4 square plate).`,
        `For each disk, return:`,
        `1. disk_box_2d: Tight bounding box strictly around the 6.0 mm white paper disk itself, ignoring any nearby marker ink or shadows.`,
        `2. zone_box_2d: Concentric outer boundary of the clear inhibition zone centered on that paper disk.`,
        `   - CRITICAL for dense 4x4 square trays & large clearings (22–38 mm): Do NOT constrain zone_box_2d to a single grid cell or stop at an adjacent paper disk! When a clear zone is 24–35 mm wide, its outer circle routinely extends PAST neighboring disks and past the agar wall on corner/edge disks. Measure along the unobstructed arc where the clear zone transitions into cloudy/opaque bacterial lawn, and size zone_box_2d symmetrically (centered on disk_box_2d) to reflect that FULL diameter—even if the box extends slightly past the agar wall on a corner disk.`,
        `   - Outer lawn margin rule (hazy / inner glare rings): zone_box_2d MUST trace the full outer boundary where dense, confluent bacterial lawn begins. Do NOT stop early at faint inner haze or inner glare circles.`,
        `   - Overlapping/merged zones rule: When two clearings merge into a continuous clear region (e.g. MEM, ETP, SXT, CN, CIP on a 4x4 plate), NEVER collapse zone_box_2d to disk_box_2d (6.0 mm)! Even if the disk sits in a corner surrounded by clear dark/clean agar up to the plastic rim, trace the true distance out to where the bacterial lawn begins (or report the full clearing radius symmetrically).`,
        `   - True resistance rule (6.0 mm): ONLY set zone_box_2d equal to disk_box_2d when cloudy/opaque bacterial growth visibly touches the white paper disk perimeter all the way around (360 degrees).`,
        `3. estimatedZoneDiameterMm: Your direct calibrated zone diameter estimate in mm (6.0 to 40.0, using the 6.0 mm paper disk as your visual ruler).`,
        `4. diskCode: Exact code printed on the paper disk (reading rotated, faint, or 180-degree upside-down labels accurately). Use empty string if blank/unreadable.`,
        `5. orientation_note: Label orientation on the disk (e.g. "Upright", "Rotated 180°", "Rotated 90° CW", or "Blank / Unreadable").`,
        `6. edgeNote: Margin morphology (e.g. "Sharp margin", "Merged clearing (estimated from unobstructed edge)", "Growth to disk edge", "Slight haze near edge", "Inner colonies inside zone").`,
      ].join("\n");

      const boxSchema = {
        type: Type.ARRAY,
        items: { type: Type.NUMBER },
        description: "Bounding box [y_min, x_min, y_max, x_max] normalized 0 to 1000",
      };

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          plateShape: {
            type: Type.STRING,
            description: "Either 'circular' or 'square'",
          },
          plateBounds: {
            ...boxSchema,
            description: "Inner agar surface bounding box [y_min, x_min, y_max, x_max] normalized 0-1000",
          },
          plateCircle: {
            type: Type.OBJECT,
            properties: {
              centerXNorm: { type: Type.NUMBER, description: "Plate center X (0-1000)" },
              centerYNorm: { type: Type.NUMBER, description: "Plate center Y (0-1000)" },
              radiusNorm: { type: Type.NUMBER, description: "Plate inner agar half-span (0-500)" },
            },
            required: ["centerXNorm", "centerYNorm", "radiusNorm"],
          },
          disks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                diskCode: {
                  type: Type.STRING,
                  description: "Raw OCR code printed on disk (even if rotated/upside-down) or empty string",
                },
                orientation_note: {
                  type: Type.STRING,
                  description: "Disk label orientation note, e.g. Upright, Rotated 180°, Blank",
                },
                disk_box_2d: {
                  ...boxSchema,
                  description: "Tight [y_min, x_min, y_max, x_max] box around the 6mm paper disk",
                },
                zone_box_2d: {
                  ...boxSchema,
                  description: "Concentric [y_min, x_min, y_max, x_max] box around the full clear inhibition zone; equal to disk_box_2d only if bacterial growth touches disk edge 360°",
                },
                estimatedZoneDiameterMm: {
                  type: Type.NUMBER,
                  description: "Direct calibrated zone diameter in mm (6.0 to 40.0) using the 6.0 mm paper disk as scale",
                },
                edgeNote: { type: Type.STRING, description: "Zone margin morphology note" },
                confidence: { type: Type.NUMBER, description: "Detection confidence 0.0 to 1.0" },
              },
              required: [
                "diskCode",
                "orientation_note",
                "disk_box_2d",
                "zone_box_2d",
                "estimatedZoneDiameterMm",
                "edgeNote",
                "confidence",
              ],
            },
          },
          imageQuality: {
            type: Type.OBJECT,
            properties: {
              overheadAlignmentOk: { type: Type.BOOLEAN },
              glareDetected: { type: Type.BOOLEAN },
              overlappingZonesDetected: { type: Type.BOOLEAN },
              lawnUniformityNote: { type: Type.STRING },
            },
            required: [
              "overheadAlignmentOk",
              "glareDetected",
              "overlappingZonesDetected",
              "lawnUniformityNote",
            ],
          },
        },
        required: ["plateShape", "plateBounds", "plateCircle", "disks", "imageQuality"],
      };

      const attemptModels = [
        { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW },
        { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL },
      ];

      const { text: responseText, modelUsed } = await generateWithModelFallback(
        ai,
        attemptModels,
        (candidate) => ({
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: normalizedMime,
                  data: imageBase64,
                },
              },
              { text: prompt },
            ],
          },
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
            responseMimeType: "application/json",
            responseSchema,
          },
        })
      );

      const parsed = JSON.parse(responseText) as {
        plateShape?: string;
        plateBounds?: number[];
        plateCircle?: { centerXNorm?: number; centerYNorm?: number; radiusNorm?: number };
        disks?: Array<{
          diskCode?: string;
          orientation_note?: string;
          disk_box_2d?: number[];
          zone_box_2d?: number[];
          estimatedZoneDiameterMm?: number;
          edgeNote?: string;
          confidence?: number;
        }>;
        imageQuality?: {
          overheadAlignmentOk?: boolean;
          glareDetected?: boolean;
          overlappingZonesDetected?: boolean;
          lawnUniformityNote?: string;
        };
      };

      const plateCircle = {
        centerXNorm: Number(parsed.plateCircle?.centerXNorm) || 500,
        centerYNorm: Number(parsed.plateCircle?.centerYNorm) || 500,
        radiusNorm: Math.max(150, Math.min(500, Number(parsed.plateCircle?.radiusNorm) || 450)),
      };

      const parseBox = (box: unknown) => {
        if (!Array.isArray(box) || box.length < 4) return null;
        const [yMin, xMin, yMax, xMax] = box.map((n) => Number(n));
        if ([yMin, xMin, yMax, xMax].some((v) => !Number.isFinite(v))) return null;
        const w = Math.max(10, xMax - xMin);
        const h = Math.max(10, yMax - yMin);
        return {
          yMin,
          xMin,
          yMax,
          xMax,
          cx: (xMin + xMax) / 2,
          cy: (yMin + yMax) / 2,
          diameter: (w + h) / 2,
        };
      };

      const agarBounds = parseBox(parsed.plateBounds) ?? {
        yMin: Math.max(0, plateCircle.centerYNorm - plateCircle.radiusNorm),
        xMin: Math.max(0, plateCircle.centerXNorm - plateCircle.radiusNorm),
        yMax: Math.min(1000, plateCircle.centerYNorm + plateCircle.radiusNorm),
        xMax: Math.min(1000, plateCircle.centerXNorm + plateCircle.radiusNorm),
        cx: plateCircle.centerXNorm,
        cy: plateCircle.centerYNorm,
        diameter: plateCircle.radiusNorm * 2,
      };

      const rawDisks = Array.isArray(parsed.disks) ? parsed.disks : [];

      // Step 1: Extract disk boxes and compute median 6.0 mm disk width across ALL detected disks
      const extracted = rawDisks
        .map((d) => {
          const diskBox = parseBox(d.disk_box_2d);
          if (!diskBox) return null;
          const zoneBox = parseBox(d.zone_box_2d) ?? diskBox;
          return { raw: d, diskBox, zoneBox };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const validDiskWidths = extracted
        .map((x) => x.diskBox.diameter)
        .filter((v) => v >= 15 && v <= 180)
        .sort((a, b) => a - b);

      const medianDiskPx =
        validDiskWidths.length > 0
          ? validDiskWidths[Math.floor(validDiskWidths.length / 2)]
          : 60;

      const diskMm = Number(knownDiskDiameterMm || 6.0);
      const pixelsPerMm = medianDiskPx / diskMm;
      const maxAutoZoneNorm = Math.min(
        40.0 * pixelsPerMm, // Clamp auto-detected zone diameter to <= 40 mm
        agarBounds.diameter
      );

      // Step 2: Keep zone center strictly concentric with disk_box_2d and avoid dish-rim clipping collapse
      const rimMargin = Math.max(16, medianDiskPx * 0.45);
      const normalizedDisks = extracted.map(({ raw, diskBox, zoneBox }) => {
        const diskCx = diskBox.cx;
        const diskCy = diskBox.cy;

        // Distances from (disk_cx, disk_cy) to each of the 4 zone_box_2d edges
        const edgeCandidates = [
          {
            dist: Math.max(0, diskCx - zoneBox.xMin),
            clipped: zoneBox.xMin <= agarBounds.xMin + rimMargin || zoneBox.xMin <= 4,
          },
          {
            dist: Math.max(0, zoneBox.xMax - diskCx),
            clipped: zoneBox.xMax >= agarBounds.xMax - rimMargin || zoneBox.xMax >= 996,
          },
          {
            dist: Math.max(0, diskCy - zoneBox.yMin),
            clipped: zoneBox.yMin <= agarBounds.yMin + rimMargin || zoneBox.yMin <= 4,
          },
          {
            dist: Math.max(0, zoneBox.yMax - diskCy),
            clipped: zoneBox.yMax >= agarBounds.yMax - rimMargin || zoneBox.yMax >= 996,
          },
        ];

        const unobstructed = edgeCandidates
          .filter((e) => !e.clipped)
          .map((e) => e.dist)
          .sort((a, b) => a - b);

        const allSorted = edgeCandidates.map((e) => e.dist).sort((a, b) => a - b);
        const radii = unobstructed.length >= 1 ? unobstructed : allSorted;

        const isMergedOrRim =
          /merged|unobstructed|rim|overlap/i.test(String(raw.edgeNote ?? "")) ||
          unobstructed.length < 4;

        // For merged/corner zones, prefer the upper unobstructed radial reach instead of letting clipped/neighbor edges pull down the median
        const boxRadius = isMergedOrRim
          ? radii[Math.min(radii.length - 1, Math.floor(radii.length * 0.75))]
          : radii.length % 2 === 1
            ? radii[Math.floor(radii.length / 2)]
            : (radii[radii.length / 2 - 1] + radii[radii.length / 2]) / 2;

        const estMm = Number(raw.estimatedZoneDiameterMm);
        const estNorm =
          Number.isFinite(estMm) && estMm >= diskMm && estMm <= 42
            ? estMm * pixelsPerMm
            : null;

        const maxUnobstructed = radii[radii.length - 1] ?? 0;
        const boxDia =
          boxRadius <= diskBox.diameter * 0.56 && maxUnobstructed <= diskBox.diameter * 0.65
            ? medianDiskPx
            : boxRadius * 2;

        // Blend geometric zone_box_2d with direct mm estimate if box was heavily grid-constrained
        let concentricZoneDia = boxDia;
        if (estNorm !== null) {
          if (boxDia <= medianDiskPx * 1.08 && estNorm <= medianDiskPx * 1.15) {
            concentricZoneDia = medianDiskPx;
          } else if (estNorm > boxDia * 1.2 && isMergedOrRim) {
            concentricZoneDia = estNorm;
          } else {
            concentricZoneDia = (boxDia + estNorm) / 2;
          }
        }

        const clampedZoiNorm = Math.max(
          medianDiskPx,
          Math.min(maxAutoZoneNorm, concentricZoneDia)
        );

        return {
          diskCode: String(raw.diskCode ?? "").trim(),
          printedCode: String(raw.diskCode ?? "").trim(),
          orientation_note: String(raw.orientation_note ?? "").trim(),
          centerXNorm: Math.round(diskCx),
          centerYNorm: Math.round(diskCy),
          zone_cx: Math.round(diskCx),
          zone_cy: Math.round(diskCy),
          diskDiameterNorm: Math.round(medianDiskPx),
          zoiDiameterNorm: Math.round(clampedZoiNorm),
          disk_box_2d: raw.disk_box_2d,
          zone_box_2d: raw.zone_box_2d,
          edgeNote: String(raw.edgeNote ?? "Detected by Vision AI"),
          confidence: Number(raw.confidence ?? 0.9),
        };
      });

      return res.json({
        plateCircle,
        disks: normalizedDisks,
        medianDiskNorm: Number(medianDiskPx.toFixed(2)),
        pixelsPerMm: Number(pixelsPerMm.toFixed(3)),
        imageQuality: parsed.imageQuality ?? {
          overheadAlignmentOk: true,
          glareDetected: false,
          overlappingZonesDetected: false,
          lawnUniformityNote: "Vision AI quality check complete.",
        },
        modelUsed,
      });
    } catch (err: unknown) {
      if (err instanceof ApiHttpError) {
        console.error(`Plate analysis error (HTTP ${err.status}): ${err.message}`);
        return res.status(err.status).json({ error: err.message });
      }
      const parsed = parseGeminiError(err);
      console.error(`Plate analysis error (HTTP ${parsed.status}): ${parsed.message}`);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  app.post("/api/stewardship-insight", async (req, res) => {
    try {
      const {
        pathogenFilter = "ALL",
        unitFilter = "ALL",
        totalRecords = 0,
        liveScanCount = 0,
        resistantCount = 0,
        resistantPct = 0,
        coursesSavedPer100 = 0,
        savingsUsdPer100 = 0,
        savingsNgnPer100 = 0,
        antibioticBreakdown = [],
      } = req.body ?? {};

      if (!Array.isArray(antibioticBreakdown) || Number(totalRecords) <= 0) {
        return res.status(400).json({
          error: "No filtered surveillance records available to analyze.",
        });
      }

      const ai = getGeminiClient();

      const systemInstruction = [
        "You are a Clinical Antimicrobial Stewardship & Hospital Pharmacy Procurement Advisor supporting hospitals in West Africa / LMIC settings.",
        "Analyze the provided Kirby-Bauer surveillance and utilization metrics and return concise, practical guidance for a hospital medical director or pharmacy administrator.",
        "Return strictly 3 actionable, data-grounded bullet points referencing specific antibiotic resistance percentages and estimated savings from the metrics provided.",
        "Keep each bullet point concise (1–2 sentences max) with plain clinical language and exact figures.",
      ].join("\n");

      const prompt = [
        `Generate a procurement and antimicrobial stewardship summary for the current filtered cohort:`,
        `- Pathogen Filter: ${pathogenFilter === "ALL" ? "All Pathogens (E. coli, K. pneumoniae, S. aureus)" : pathogenFilter}`,
        `- Clinic Unit Filter: ${unitFilter === "ALL" ? "All Units (Outpatient, Maternity, General Ward)" : unitFilter}`,
        `- Total Tested Zones: ${totalRecords} (Live Scans: ${liveScanCount})`,
        `- Overall Resistant (R) Flagged: ${resistantCount} (${Number(resistantPct).toFixed(1)}%)`,
        `- Estimated Avoided Wasted Courses per 100 Patients: ${Number(coursesSavedPer100).toFixed(1)}`,
        `- Estimated Pharmacy Procurement Savings per 100 Patients: $${Number(savingsUsdPer100).toFixed(2)} (₦${Math.round(Number(savingsNgnPer100)).toLocaleString()})`,
        `- Per-Antibiotic S/I/R Profile: ${JSON.stringify(antibioticBreakdown)}`,
        ``,
        `Provide:`,
        `1. summaryHeadline: One crisp executive summary sentence highlighting the primary procurement or resistance takeaway.`,
        `2. bullets: Exactly 3 concise, actionable bullet points covering (a) which high-resistance antibiotic orders to cut back next month, (b) budget reallocation toward effective first-line or targeted therapy, and (c) the highest-priority resistance or Watch-group antibiotic alert.`,
      ].join("\n");

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          summaryHeadline: {
            type: Type.STRING,
            description: "One-sentence executive headline summarizing the stewardship priority",
          },
          bullets: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Exactly 3 actionable procurement & stewardship recommendations",
          },
        },
        required: ["summaryHeadline", "bullets"],
      };

      const attemptModels = [
        { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW },
        { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL },
      ];

      const { text: responseText, modelUsed } = await generateWithModelFallback(
        ai,
        attemptModels,
        (candidate) => ({
          contents: prompt,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
            responseMimeType: "application/json",
            responseSchema,
          },
        })
      );

      const parsed = JSON.parse(responseText) as {
        summaryHeadline?: string;
        bullets?: string[];
      };

      const bullets = Array.isArray(parsed.bullets)
        ? parsed.bullets.map((b) => String(b).trim()).filter(Boolean).slice(0, 3)
        : [];

      return res.json({
        summaryHeadline: String(
          parsed.summaryHeadline || "Stewardship & Procurement Analysis Complete"
        ),
        bullets,
        modelUsed,
      });
    } catch (err: unknown) {
      if (err instanceof ApiHttpError) {
        console.error(`Stewardship insight error (HTTP ${err.status}): ${err.message}`);
        return res.status(err.status).json({ error: err.message });
      }
      const parsed = parseGeminiError(err);
      console.error(`Stewardship insight error (HTTP ${parsed.status}): ${parsed.message}`);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  const httpServer = http.createServer(app);
  const isProduction = process.env.NODE_ENV === "production";

  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === "true" ? false : { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*all", (_req, res) => {
      const indexPath = path.join(distDir, "index.html");
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send("Build artifacts not found. Run npm run build first.");
      }
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`ZoneCheck AMR server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
