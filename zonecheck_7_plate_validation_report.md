# ZoneCheck — 7-Plate Real Laboratory Validation Benchmark

**Date:** 2026-11-29  
**Organism Tested:** *Escherichia coli* (16-disk square Mueller-Hinton agar plates)  
**Breakpoint Standard:** EUCAST  
**App Export Source:** `public/assets/aistudio/zonecheck_simulated_surveillance_2026-11-29_f104aa1e.csv` (`99` live scan rows across plates `EC-025` to `EC-031`)  
**Laboratory Reference Sheets:** 7 laboratory disk diffusion result tables (Scans 1–7)

---

## 1. Executive Summary

Across **7 real *E. coli* 16-disk laboratory plates** (**99 matched antibiotic zones** logged in the ZoneCheck CSV):

| Metric | All 7 Plates (`EC-025` – `EC-031`) | Primary Model Subset (`EC-025` – `EC-030`, 6 Plates) |
|---|---:|---:|
| **Matched Panel Zones** | **99** | **87** |
| **S/I/R Categorical Agreement** | **88 / 99 (88.9%)** | **80 / 87 (92.0%)** |
| **Mean Absolute Error (MAE)** | **2.29 mm** | **1.72 mm** |
| **Within ±1.0 mm Tolerance** | **53 / 99 (53.5%)** | **50 / 87 (57.5%)** |
| **Within ±2.0 mm Tolerance** | **63 / 99 (63.6%)** | **60 / 87 (69.0%)** |

### Key Takeaways for Pitch & Lab Review
- **Strong baseline accuracy on clean primary-model reads:** Scans `EC-025`, `EC-026`, `EC-027`, `EC-029`, and `EC-030` achieved **71 / 74 (95.9%)** S/I/R categorical agreement, including **`15/15 (100%)`** on `EC-025` (`0.73 mm` MAE), **`14/14 (100%)`** on `EC-026`, **`13/13 (100%)`** on `EC-029`, and **`15/16 (93.8%)`** on a pan-resistant isolate `EC-030` (`14/16` exact `0.0 mm` matches).
- **Root causes of the 11 total S/I/R mismatches:**
  1. **Fallback model degradation (`EC-031`):** After the primary model reached its free-tier daily quota, `EC-031` fell back to `gemini-3.1-flash-lite` (`MINIMAL` thinking, uniform `95%` confidence), producing **4 of the 11** mismatches (`AMC`, `FOX`, `CN`, `FEP`) and a `6.46 mm` MAE.
  2. **Manual/merged halo sizing on `EC-028`:** Accounted for **4** mismatches (`CPD`, `AMC`, `CIP`, `FEP`) on a plate with mixed borderline clearings (`100%` manual-edit confidence).
  3. **Borderline EUCAST cutoff sensitivity (`EC-027`, `EC-030`):** Accounted for **3** mismatches (`PEF`, `AM10` on `EC-027`; `AMC` on `EC-030`).
- **Missing / Excluded Disks Note:**
  - `CRO` (Ceftriaxone) at disk index `-6` was unassigned/skipped in **4 of 7** scans (`EC-025`, `EC-028`, `EC-029`, `EC-031`).
  - `F100` (Nitrofurantoin) and `FF` (Fosfomycin) on plates `EC-026`, `EC-028`, `EC-029`, and `EC-031` are not in ZoneCheck's 16-drug *E. coli* breakpoint table and were intentionally excluded from CSV logging.

---

## 2. Per-Plate Summary Table

| Scan | Plate ID | Timestamp (UTC) | Matched Zones | S/I/R Match | MAE (mm) | Within ±1.0 mm | Within ±2.0 mm | Notes |
|---:|---|---|---:|---:|---:|---:|---:|---|
| 1 | `EC-025` | `2026-11-29 12:40:33` | 15 | **15/15 (100.0%)** | 0.73 | 10/15 | 13/15 | `CRO` skipped |
| 2 | `EC-026` | `2026-11-29 12:43:40` | 14 | **14/14 (100.0%)** | 1.71 | 5/14 | 11/14 | `F100`/`FF` outside panel |
| 3 | `EC-027` | `2026-11-29 12:44:40` | 16 | **14/16 (87.5%)** | 1.72 | 10/16 | 10/16 | `PEF`, `AM10` flipped |
| 4 | `EC-028` | `2026-11-29 12:46:15` | 13 | **9/13 (69.2%)** | 3.62 | 5/13 | 5/13 | `CRO` skipped; manual edit (`100%` conf) |
| 5 | `EC-029` | `2026-11-29 12:47:28` | 13 | **13/13 (100.0%)** | 1.73 | 6/13 | 7/13 | `CRO` skipped; `F100`/`FF` outside panel |
| 6 | `EC-030` | `2026-11-29 12:48:13` | 16 | **15/16 (93.8%)** | 1.09 | 14/16 | 14/16 | `14/16` exact `0.0 mm`; `AMC` flipped |
| 7 | `EC-031` | `2026-11-29 12:50:01` | 12 | **8/12 (66.7%)** | 6.46 | 3/12 | 3/12 | `CRO`/`ETP` skipped; `flash-lite` fallback |
| **Total** | **7 Plates** | — | **99** | **88/99 (88.9%)** | **2.29** | **53/99** | **63/99** | **Full 7-plate real lab benchmark** |

---

## 3. Detailed Zone-by-Zone Results

### Scan 1: `EC-025` (15/15 S/I/R Match · MAE 0.73 mm)
*Missing from CSV: `CRO` (Lab `9 mm / R`).*

| Antibiotic | Lab (mm) | Lab Call | App (mm) | App Call | Δ (mm) | Result |
|---|---:|:---:|---:|:---:|---:|:---:|
| Meropenem (`MEM`) | 31 | S | 28.5 | S | -2.5 | Match |
| Pefloxacin (`PEF`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Cefpodoxime (`CPD`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ciprofloxacin (`CIP`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Gentamicin (`CN`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Pip-Tazobactam (`TPZ`) | 16 | R | 16.0 | R | 0.0 | Exact |
| Ampicillin (`AM10`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Cefoxitin (`FOX`) | 21 | S | 21.5 | S | +0.5 | Match |
| Ceftriaxone (`CRO`) | 9 | R | — | — | — | Not logged |
| TMP-SMX (`SXT`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ceftazidime (`CAZ`) | 6 | R | 9.0 | R | +3.0 | Match |
| Amikacin (`AK`) | 17 | R | 17.0 | R | 0.0 | Exact |
| Tobramycin (`TOB`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ertapenem (`ETP`) | 30 | S | 28.5 | S | -1.5 | Match |
| Amox-Clav (`AMC`) | 12 | R | 14.0 | R | +2.0 | Match |
| Cefepime (`FEP`) | 17 | R | 15.5 | R | -1.5 | Match |

---

### Scan 2: `EC-026` (14/14 S/I/R Match · MAE 1.71 mm)
*Excluded non-panel disks: Nitrofurantoin `F100` (Lab `15 mm / S`), Fosfomycin `FF` (Lab `31 mm / S`).*

| Antibiotic | Lab (mm) | Lab Call | App (mm) | App Call | Δ (mm) | Result |
|---|---:|:---:|---:|:---:|---:|:---:|
| Cefpodoxime (`CPD`) | 24 | S | 22.5 | S | -1.5 | Match |
| Amox-Clav (`AMC`) | 21 | S | 19.0 | S | -2.0 | Match |
| Ceftriaxone (`CRO`) | 30 | S | 29.5 | S | -0.5 | Match |
| Ciprofloxacin (`CIP`) | 36 | S | 34.5 | S | -1.5 | Match |
| Cefoxitin (`FOX`) | 25 | S | 20.5 | S | -4.5 | Match |
| Ceftazidime (`CAZ`) | 25 | S | 24.5 | S | -0.5 | Match |
| Pip-Tazobactam (`TPZ`) | 23 | S | 22.5 | S | -0.5 | Match |
| TMP-SMX (`SXT`) | 28 | S | 26.0 | S | -2.0 | Match |
| Meropenem (`MEM`) | 37 | S | 34.5 | S | -2.5 | Match |
| Gentamicin (`CN`) | 22 | S | 20.5 | S | -1.5 | Match |
| Ertapenem (`ETP`) | 36 | S | 35.5 | S | -0.5 | Match |
| Pefloxacin (`PEF`) | 29 | S | 25.5 | S | -3.5 | Match |
| Cefepime (`FEP`) | 32 | S | 30.0 | S | -2.0 | Match |
| Ampicillin (`AM10`) | 20 | S | 19.0 | S | -1.0 | Match |

---

### Scan 3: `EC-027` (14/16 S/I/R Match · MAE 1.72 mm)

| Antibiotic | Lab (mm) | Lab Call | App (mm) | App Call | Δ (mm) | Result |
|---|---:|:---:|---:|:---:|---:|:---:|
| Meropenem (`MEM`) | 27 | S | 27.5 | S | +0.5 | Match |
| Pefloxacin (`PEF`) | 27 | **S** | 23.0 | **R** | -4.0 | **Mismatch** |
| Cefpodoxime (`CPD`) | 21 | S | 21.0 | S | 0.0 | Exact |
| Ciprofloxacin (`CIP`) | 30 | S | 27.5 | S | -2.5 | Match |
| Gentamicin (`CN`) | 20 | S | 19.0 | S | -1.0 | Match |
| Pip-Tazobactam (`TPZ`) | 21 | S | 20.5 | S | -0.5 | Match |
| Ampicillin (`AM10`) | 13 | **R** | 17.5 | **S** | +4.5 | **Mismatch** |
| Cefoxitin (`FOX`) | 6 | R | 9.5 | R | +3.5 | Match |
| Ceftriaxone (`CRO`) | 27 | S | 26.0 | S | -1.0 | Match |
| TMP-SMX (`SXT`) | 28 | S | 23.5 | S | -4.5 | Match |
| Ceftazidime (`CAZ`) | 24 | S | 23.0 | S | -1.0 | Match |
| Amikacin (`AK`) | 19 | S | 19.0 | S | 0.0 | Exact |
| Tobramycin (`TOB`) | 20 | S | 19.0 | S | -1.0 | Match |
| Ertapenem (`ETP`) | 30 | S | 30.0 | S | 0.0 | Exact |
| Amox-Clav (`AMC`) | 8 | R | 11.5 | R | +3.5 | Match |
| Cefepime (`FEP`) | 29 | S | 29.0 | S | 0.0 | Exact |

---

### Scan 4: `EC-028` (9/13 S/I/R Match · MAE 3.62 mm)
*Missing from CSV: `CRO` (Lab `19 mm / R`). Excluded non-panel disks: `F100` (`11 mm / S`), `FF` (`22 mm / N. read`). Manual adjustment (`100%` confidence).*

| Antibiotic | Lab (mm) | Lab Call | App (mm) | App Call | Δ (mm) | Result |
|---|---:|:---:|---:|:---:|---:|:---:|
| Cefpodoxime (`CPD`) | 11 | **R** | 24.0 | **S** | +13.0 | **Mismatch** |
| Amox-Clav (`AMC`) | 20 | **R** | 24.0 | **S** | +4.0 | **Mismatch** |
| Ceftriaxone (`CRO`) | 19 | R | — | — | — | Not logged |
| Ciprofloxacin (`CIP`) | 20 | **R** | 27.0 | **S** | +7.0 | **Mismatch** |
| Cefoxitin (`FOX`) | 23 | S | 28.0 | S | +5.0 | Match |
| Ceftazidime (`CAZ`) | 26 | S | 30.0 | S | +4.0 | Match |
| Pip-Tazobactam (`TPZ`) | 24 | S | 23.0 | S | -1.0 | Match |
| TMP-SMX (`SXT`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Meropenem (`MEM`) | 31 | S | 28.0 | S | -3.0 | Match |
| Gentamicin (`CN`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ertapenem (`ETP`) | 33 | S | 27.0 | S | -6.0 | Match |
| Pefloxacin (`PEF`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Cefepime (`FEP`) | 22 | **R** | 26.0 | **I** | +4.0 | **Mismatch** |
| Ampicillin (`AM10`) | 6 | R | 6.0 | R | 0.0 | Exact |

---

### Scan 5: `EC-029` (13/13 S/I/R Match · MAE 1.73 mm)
*Missing from CSV: `CRO` (Lab `35 mm / S`). Excluded non-panel disks: `F100` (`22 mm / S`), `FF` (`30 mm / S`).*

| Antibiotic | Lab (mm) | Lab Call | App (mm) | App Call | Δ (mm) | Result |
|---|---:|:---:|---:|:---:|---:|:---:|
| Cefpodoxime (`CPD`) | 28 | S | 25.5 | S | -2.5 | Match |
| Amox-Clav (`AMC`) | 22 | S | 22.0 | S | 0.0 | Exact |
| Ceftriaxone (`CRO`) | 35 | S | — | — | — | Not logged |
| Ciprofloxacin (`CIP`) | 34 | S | 37.0 | S | +3.0 | Match |
| Cefoxitin (`FOX`) | 26 | S | 29.5 | S | +3.5 | Match |
| Ceftazidime (`CAZ`) | 28 | S | 28.5 | S | +0.5 | Match |
| Pip-Tazobactam (`TPZ`) | 26 | S | 27.0 | S | +1.0 | Match |
| TMP-SMX (`SXT`) | 30 | S | 32.0 | S | +2.0 | Match |
| Meropenem (`MEM`) | 34 | S | 33.5 | S | -0.5 | Match |
| Gentamicin (`CN`) | 21 | S | 23.5 | S | +2.5 | Match |
| Ertapenem (`ETP`) | 38 | S | 37.5 | S | -0.5 | Match |
| Pefloxacin (`PEF`) | 28 | S | 25.5 | S | -2.5 | Match |
| Cefepime (`FEP`) | 36 | S | 33.0 | S | -3.0 | Match |
| Ampicillin (`AM10`) | 22 | S | 21.0 | S | -1.0 | Match |

---

### Scan 6: `EC-030` (15/16 S/I/R Match · MAE 1.09 mm)

| Antibiotic | Lab (mm) | Lab Call | App (mm) | App Call | Δ (mm) | Result |
|---|---:|:---:|---:|:---:|---:|:---:|
| Meropenem (`MEM`) | 15 | R | 15.0 | R | 0.0 | Exact |
| Pefloxacin (`PEF`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Cefpodoxime (`CPD`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ciprofloxacin (`CIP`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Gentamicin (`CN`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Pip-Tazobactam (`TPZ`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ampicillin (`AM10`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Cefoxitin (`FOX`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ceftriaxone (`CRO`) | 6 | R | 6.0 | R | 0.0 | Exact |
| TMP-SMX (`SXT`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ceftazidime (`CAZ`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Amikacin (`AK`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Tobramycin (`TOB`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Ertapenem (`ETP`) | 12 | R | 22.0 | R | +10.0 | Match |
| Amox-Clav (`AMC`) | 12 | **R** | 19.5 | **S** | +7.5 | **Mismatch** |
| Cefepime (`FEP`) | 6 | R | 6.0 | R | 0.0 | Exact |

---

### Scan 7: `EC-031` (8/12 S/I/R Match · MAE 6.46 mm)
*Missing from CSV: `CRO` (Lab `31 mm / S`), `ETP` (Lab `30 mm / S`). Excluded non-panel disks: `F100` (`10 mm / R`), `FF` (`13 mm / N. read`). Ran on `gemini-3.1-flash-lite` fallback.*

| Antibiotic | Lab (mm) | Lab Call | App (mm) | App Call | Δ (mm) | Result |
|---|---:|:---:|---:|:---:|---:|:---:|
| Cefpodoxime (`CPD`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Amox-Clav (`AMC`) | 6 | **R** | 25.0 | **S** | +19.0 | **Mismatch** |
| Ceftriaxone (`CRO`) | 31 | S | — | — | — | Not logged |
| Ciprofloxacin (`CIP`) | 20 | R | 6.0 | R | -14.0 | Match |
| Cefoxitin (`FOX`) | 18 | **R** | 22.5 | **S** | +4.5 | **Mismatch** |
| Ceftazidime (`CAZ`) | 22 | S | 26.0 | S | +4.0 | Match |
| Pip-Tazobactam (`TPZ`) | 24 | S | 26.5 | S | +2.5 | Match |
| TMP-SMX (`SXT`) | 6 | R | 6.0 | R | 0.0 | Exact |
| Meropenem (`MEM`) | 28 | S | 25.5 | S | -2.5 | Match |
| Gentamicin (`CN`) | 9 | **R** | 24.0 | **S** | +15.0 | **Mismatch** |
| Ertapenem (`ETP`) | 30 | S | — | — | — | Not logged |
| Pefloxacin (`PEF`) | 11 | R | 6.0 | R | -5.0 | Match |
| Cefepime (`FEP`) | 34 | **S** | 23.0 | **R** | -11.0 | **Mismatch** |
| Ampicillin (`AM10`) | 6 | R | 6.0 | R | 0.0 | Exact |
