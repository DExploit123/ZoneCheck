import React, { useState } from "react";
import { Plus, RotateCcw } from "lucide-react";
import { BreakpointRule, BreakpointStandardId, OrganismId } from "../types/amr";
import { STANDARD_LABELS } from "../data/breakpoints";

interface BreakpointManagerViewProps {
  breakpoints: BreakpointRule[];
  activeStandard: BreakpointStandardId;
  onChangeStandard: (std: BreakpointStandardId) => void;
  onUpdateRule: (id: string, patch: Partial<BreakpointRule>) => void;
  onAddRule: (rule: BreakpointRule) => void;
  onResetDefaults: () => void;
}

export const BreakpointManagerView: React.FC<BreakpointManagerViewProps> = ({
  breakpoints,
  activeStandard,
  onChangeStandard,
  onUpdateRule,
  onAddRule,
  onResetDefaults,
}) => {
  const [organismFilter, setOrganismFilter] = useState<OrganismId>("E. coli");
  const [newAntibiotic, setNewAntibiotic] = useState("");
  const [newCode, setNewCode] = useState("");
  const [newContent, setNewContent] = useState("10 µg");
  const [newRMax, setNewRMax] = useState("13");
  const [newSMin, setNewSMin] = useState("17");

  const filtered = breakpoints.filter(
    (b) => b.standard === activeStandard && b.organism === organismFilter
  );

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAntibiotic.trim()) return;
    onAddRule({
      id: `custom-${Date.now()}`,
      standard: activeStandard,
      organism: organismFilter,
      antibiotic: newAntibiotic.trim(),
      shortCode: (newCode.trim() || newAntibiotic.slice(0, 3)).toUpperCase(),
      diskContentUg: newContent.trim() || "10 µg",
      resistantMaxMm: Number(newRMax) || 13,
      susceptibleMinMm: Number(newSMin) || 17,
      notes: "Added by reviewing microbiologist",
    });
    setNewAntibiotic("");
    setNewCode("");
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-semibold text-slate-900">
              Breakpoint Table &amp; Standard Governance
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-1 max-w-3xl leading-relaxed">
              Select a single standard for your study—never mix CLSI and EUCAST in the same
              dataset—and adjust any threshold below to match your lab&apos;s current edition.
            </p>
          </div>
          <button
            type="button"
            onClick={onResetDefaults}
            className="self-start inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>
        </div>

        {/* Standard & Organism Controls (Responsive Mobile + Desktop) */}
        <div className="mt-4 pt-4 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-slate-600 shrink-0">Active Standard:</span>
            <div className="grid grid-cols-2 sm:inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200">
              {(["CLSI_2025", "EUCAST_2025"] as BreakpointStandardId[]).map((std) => (
                <button
                  key={std}
                  type="button"
                  onClick={() => onChangeStandard(std)}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors truncate cursor-pointer ${
                    activeStandard === std
                      ? "bg-white text-teal-900 shadow-xs font-semibold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span className="sm:hidden">{std === "CLSI_2025" ? "CLSI 2025" : "EUCAST 2025"}</span>
                  <span className="hidden sm:inline">{STANDARD_LABELS[std].edition}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-slate-600 shrink-0">Organism Panel:</span>
            <div className="grid grid-cols-3 sm:inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200">
              {(["E. coli", "K. pneumoniae", "S. aureus"] as OrganismId[]).map((org) => (
                <button
                  key={org}
                  type="button"
                  onClick={() => setOrganismFilter(org)}
                  className={`px-2 sm:px-3 py-1.5 text-xs font-medium rounded-md italic transition-colors truncate cursor-pointer ${
                    organismFilter === org
                      ? "bg-white text-teal-900 shadow-xs font-semibold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {org}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Breakpoint Rules Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Mobile Card Stack (< md) */}
        <div className="md:hidden divide-y divide-slate-200">
          {filtered.map((rule) => {
            const hasIntermediate = rule.susceptibleMinMm - rule.resistantMaxMm > 1;
            const iRange = hasIntermediate
              ? `${rule.resistantMaxMm + 1}–${rule.susceptibleMinMm - 1} mm`
              : "None";

            return (
              <div key={rule.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{rule.antibiotic}</div>
                    <div className="text-xs font-mono text-slate-500 mt-0.5">
                      Code {rule.shortCode} · Intermediate: {iRange}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Disk Mass</label>
                    <input
                      type="text"
                      value={rule.diskContentUg}
                      onChange={(e) => onUpdateRule(rule.id, { diskContentUg: e.target.value })}
                      aria-label={`Disk content for ${rule.antibiotic}`}
                      className="w-full px-2.5 py-2 font-mono text-xs border border-slate-300 rounded-md bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">R ≤ mm</label>
                    <input
                      type="number"
                      value={rule.resistantMaxMm}
                      onChange={(e) =>
                        onUpdateRule(rule.id, {
                          resistantMaxMm: Number(e.target.value) || 6,
                        })
                      }
                      aria-label={`Resistant max mm for ${rule.antibiotic}`}
                      className="w-full px-2.5 py-2 font-mono tabular-nums text-xs border border-slate-300 rounded-md bg-white text-rose-700 font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">S ≥ mm</label>
                    <input
                      type="number"
                      value={rule.susceptibleMinMm}
                      onChange={(e) =>
                        onUpdateRule(rule.id, {
                          susceptibleMinMm: Number(e.target.value) || 6,
                        })
                      }
                      aria-label={`Susceptible min mm for ${rule.antibiotic}`}
                      className="w-full px-2.5 py-2 font-mono tabular-nums text-xs border border-slate-300 rounded-md bg-white text-emerald-700 font-semibold"
                    />
                  </div>
                </div>

                {rule.notes && (
                  <p className="text-xs text-slate-600 leading-relaxed">{rule.notes}</p>
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop Table (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                <th className="py-3 px-4">Antibiotic Agent</th>
                <th className="py-3 px-4">Code</th>
                <th className="py-3 px-4">Disk Content</th>
                <th className="py-3 px-4">Resistant (R ≤ mm)</th>
                <th className="py-3 px-4">Intermediate (I range)</th>
                <th className="py-3 px-4">Susceptible (S ≥ mm)</th>
                <th className="py-3 px-4">Microbiologist Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.map((rule) => {
                const hasIntermediate = rule.susceptibleMinMm - rule.resistantMaxMm > 1;
                const iRange = hasIntermediate
                  ? `${rule.resistantMaxMm + 1} – ${rule.susceptibleMinMm - 1} mm`
                  : "None";

                return (
                  <tr key={rule.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{rule.antibiotic}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">{rule.shortCode}</td>
                    <td className="py-2.5 px-4">
                      <input
                        type="text"
                        value={rule.diskContentUg}
                        onChange={(e) => onUpdateRule(rule.id, { diskContentUg: e.target.value })}
                        aria-label={`Disk content for ${rule.antibiotic}`}
                        className="w-28 px-2 py-1 font-mono text-xs border border-slate-300 rounded-md bg-white text-slate-900"
                      />
                    </td>
                    <td className="py-2.5 px-4">
                      <input
                        type="number"
                        value={rule.resistantMaxMm}
                        onChange={(e) =>
                          onUpdateRule(rule.id, {
                            resistantMaxMm: Number(e.target.value) || 6,
                          })
                        }
                        aria-label={`Resistant max mm for ${rule.antibiotic}`}
                        className="w-20 px-2 py-1 font-mono tabular-nums text-xs border border-slate-300 rounded-md bg-white text-rose-700 font-semibold"
                      />
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-amber-700">
                      {iRange}
                    </td>
                    <td className="py-2.5 px-4">
                      <input
                        type="number"
                        value={rule.susceptibleMinMm}
                        onChange={(e) =>
                          onUpdateRule(rule.id, {
                            susceptibleMinMm: Number(e.target.value) || 6,
                          })
                        }
                        aria-label={`Susceptible min mm for ${rule.antibiotic}`}
                        className="w-20 px-2 py-1 font-mono tabular-nums text-xs border border-slate-300 rounded-md bg-white text-emerald-700 font-semibold"
                      />
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">{rule.notes || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Add Custom Drug Row (Responsive Grid) */}
        <form
          onSubmit={handleAdd}
          className="p-4 bg-slate-50 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end text-xs"
        >
          <div className="col-span-2 sm:col-span-2 lg:col-span-1">
            <label className="block text-slate-600 mb-1">Add Antibiotic ({organismFilter})</label>
            <input
              type="text"
              placeholder="e.g. Cefotaxime"
              value={newAntibiotic}
              onChange={(e) => setNewAntibiotic(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white text-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Code</label>
            <input
              type="text"
              placeholder="CTX"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              className="w-full px-2.5 py-2 font-mono border border-slate-300 rounded-md bg-white text-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Content</label>
            <input
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              className="w-full px-2.5 py-2 font-mono border border-slate-300 rounded-md bg-white text-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">R ≤ mm</label>
            <input
              type="number"
              value={newRMax}
              onChange={(e) => setNewRMax(e.target.value)}
              className="w-full px-2.5 py-2 font-mono border border-slate-300 rounded-md bg-white text-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">S ≥ mm</label>
            <input
              type="number"
              value={newSMin}
              onChange={(e) => setNewSMin(e.target.value)}
              className="w-full px-2.5 py-2 font-mono border border-slate-300 rounded-md bg-white text-slate-900"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <button
              type="submit"
              className="w-full h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Rule</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
