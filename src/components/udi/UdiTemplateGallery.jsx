import React, { useState, useMemo } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  Sparkles,
  Search,
  ShieldCheck,
  GitBranch,
  Send,
  Loader2,
} from 'lucide-react';

/**
 * The 2 UDI Use Cases defined in the UDI Proposal Work presentation & Architecture PDF:
 *   1. RECOVER — Reconcile and remediate submitted Health Authority records vs. current internal data
 *   2. PREVENT — Upstream Regulatory True North mapping & Readiness Stop-Gate before submission
 * Zero mock or static dataset records inside templates.
 */
export const UDI_PIPELINE_TEMPLATES = [
  {
    id: 'udi_full_lifecycle',
    name: 'Full UDI Governance Lifecycle (RECOVER + PREVENT)',
    category: 'UNIFIED',
    badge: 'RECOMMENDED · END-TO-END',
    icon: ShieldCheck,
    sourceSummary: 'FDA GUDID + SAP ERP + Veeva RIM + IFU PDFs',
    targetSummary: 'Action Queue + Stop-Gate + 21 CFR Part 11 Export',
    mode: 'unified',
    description:
      'Slide 6 unified pipeline: drop all 4 sources once to run both Health Authority reconciliation (RECOVER) and upstream submission readiness (PREVENT) in a single click.',
    nodes: [
      {
        id: 'udi-full-ha',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'Health Authority Baseline',
        system: 'FDA GUDID / EUDAMED',
        x: 40,
        y: 20,
        config: { udiSourceType: 'ha_gudid', acceptHint: '.xml, .csv, .xlsx, .json' },
      },
      {
        id: 'udi-full-sap',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'SAP ERP / Material Master',
        system: 'MATNR · GTIN · Packaging',
        x: 40,
        y: 165,
        config: { udiSourceType: 'sap_erp', acceptHint: '.xlsx, .csv, .json' },
      },
      {
        id: 'udi-full-veeva',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'Veeva Vault RIM / PLM',
        system: 'Device Identifiers · Specs',
        x: 40,
        y: 310,
        config: { udiSourceType: 'veeva_rim', acceptHint: '.xlsx, .csv, .json' },
      },
      {
        id: 'udi-full-ifu',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'IFU / Labeling PDFs',
        system: 'Unstructured Clinical Claims',
        x: 40,
        y: 455,
        config: { udiSourceType: 'ifu_pdf', acceptHint: '.pdf, .docx, .txt, .md' },
      },
      {
        id: 'udi-full-rules',
        type: 'rules',
        kind: 'consolidator',
        title: 'UDI Identity & 12 Rules',
        system: 'True North + Smart Auto AI',
        x: 345,
        y: 235,
        config: { mode: 'unified', targetMarket: 'ALL', strictnessMode: 'STRICT', fuzzyThreshold: 0.86 },
      },
      {
        id: 'udi-full-recover',
        type: 'conditional',
        kind: 'xref_router',
        title: 'RECOVER Drift Engine',
        system: 'Baseline vs. Internal Drift',
        x: 650,
        y: 120,
        config: {},
      },
      {
        id: 'udi-full-prevent',
        type: 'conditional',
        kind: 'xref_router',
        title: 'PREVENT Stop-Gate',
        system: 'Readiness · IFU Cross-Check',
        x: 650,
        y: 350,
        config: {},
      },
      {
        id: 'udi-full-hitl',
        type: 'hitl',
        kind: 'hitl_gate',
        title: 'Steward Remediation',
        system: '21 CFR Part 11 Sign-Off',
        x: 955,
        y: 120,
        config: { enforceGate: true },
      },
      {
        id: 'udi-full-export',
        type: 'target',
        kind: 'bods_preload',
        title: 'Remediation Pack & Ledger',
        system: 'Excel / CSV / Merkle Audit',
        x: 1255,
        y: 235,
        config: {},
      },
    ],
    edges: [
      { id: 'ef-1', from: 'udi-full-ha', to: 'udi-full-rules' },
      { id: 'ef-2', from: 'udi-full-sap', to: 'udi-full-rules' },
      { id: 'ef-3', from: 'udi-full-veeva', to: 'udi-full-rules' },
      { id: 'ef-4', from: 'udi-full-ifu', to: 'udi-full-rules' },
      { id: 'ef-5', from: 'udi-full-rules', to: 'udi-full-recover' },
      { id: 'ef-6', from: 'udi-full-rules', to: 'udi-full-prevent' },
      { id: 'ef-7', from: 'udi-full-recover', to: 'udi-full-hitl' },
      { id: 'ef-8', from: 'udi-full-hitl', to: 'udi-full-export' },
      { id: 'ef-9', from: 'udi-full-prevent', to: 'udi-full-export' },
    ],
  },
  {
    id: 'udi_recover_reconciliation',
    name: 'RECOVER — Regulatory Data Reconciliation & Remediation',
    category: 'RECOVER',
    badge: 'RECOVER',
    icon: GitBranch,
    sourceSummary: 'Health Authority Baseline + ERP / PLM / RIM',
    targetSummary: 'Discrepancy Matrix + Remediation Report',
    mode: 'recover',
    description:
      'Compare submitted Health Authority records with current internal data, match across GTIN, Material# and Catalog#, detect drift, and assess GTIN/UDI impact.',
    nodes: [
      {
        id: 'udi-rec-ha',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'Health Authority Baseline',
        system: 'FDA GUDID / EUDAMED',
        x: 50,
        y: 35,
        config: { udiSourceType: 'ha_gudid', acceptHint: '.xml, .csv, .xlsx, .json' },
      },
      {
        id: 'udi-rec-sap',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'SAP ERP / Material Master',
        system: 'MATNR · GTIN · Packaging',
        x: 50,
        y: 220,
        config: { udiSourceType: 'sap_erp', acceptHint: '.xlsx, .xls, .csv, .numbers, .json' },
      },
      {
        id: 'udi-rec-veeva',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'Veeva Vault RIM / PLM',
        system: 'Device Identifiers · Specs',
        x: 50,
        y: 405,
        config: { udiSourceType: 'veeva_rim', acceptHint: '.xlsx, .xls, .csv, .numbers, .json' },
      },
      {
        id: 'udi-rec-rules',
        type: 'rules',
        kind: 'consolidator',
        title: 'Match, Harmonize & GTIN Rules',
        system: 'Composite Keys + 12 Rules',
        x: 360,
        y: 220,
        config: { mode: 'recover', targetMarket: 'ALL', fuzzyThreshold: 0.86 },
      },
      {
        id: 'udi-rec-reconciler',
        type: 'conditional',
        kind: 'xref_router',
        title: 'RECOVER Drift Reconciler',
        system: 'Missing · Changed · Conflicting',
        x: 665,
        y: 220,
        config: {},
      },
      {
        id: 'udi-rec-hitl',
        type: 'hitl',
        kind: 'hitl_gate',
        title: 'Remediation Workbench',
        system: 'HITL Steward Sign-Off',
        x: 965,
        y: 95,
        config: { enforceGate: true },
      },
      {
        id: 'udi-rec-export',
        type: 'target',
        kind: 'bods_preload',
        title: 'Discrepancy Report Export',
        system: 'Excel / CSV / Merkle Ledger',
        x: 1250,
        y: 95,
        config: { engine: 'udi_export', writeMode: 'export' },
      },
      {
        id: 'udi-rec-queue',
        type: 'quarantine',
        kind: 'z_errorlog',
        title: 'GTIN Impact Exception Queue',
        system: 'GTIN Re-issue & HA Updates',
        x: 965,
        y: 340,
        config: { table: 'gtin_reissue_queue' },
      },
    ],
    edges: [
      { id: 'eu-r1', from: 'udi-rec-ha', to: 'udi-rec-rules' },
      { id: 'eu-r2', from: 'udi-rec-sap', to: 'udi-rec-rules' },
      { id: 'eu-r3', from: 'udi-rec-veeva', to: 'udi-rec-rules' },
      { id: 'eu-r4', from: 'udi-rec-rules', to: 'udi-rec-reconciler' },
      { id: 'eu-r5', from: 'udi-rec-reconciler', to: 'udi-rec-hitl', branch: 'TRUE' },
      { id: 'eu-r6', from: 'udi-rec-hitl', to: 'udi-rec-export' },
      { id: 'eu-r7', from: 'udi-rec-reconciler', to: 'udi-rec-queue', branch: 'FALSE' },
    ],
  },
  {
    id: 'udi_prevent_readiness',
    name: 'PREVENT — Upstream Data Readiness & Stop-Gate',
    category: 'PREVENT',
    badge: 'PREVENT',
    icon: ShieldCheck,
    sourceSummary: 'SAP / Veeva / PLM + True North + IFU PDFs',
    targetSummary: 'Readiness Stop-Gate + Quarantine Workbench',
    mode: 'prevent',
    description:
      'Translate regulatory requirements via True North mapping, validate structured sources and IFU PDFs against decision rules, and gate non-compliant records.',
    nodes: [
      {
        id: 'udi-prev-erp',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'SAP ERP / Veeva / PLM',
        system: 'Structured Product Data',
        x: 50,
        y: 35,
        config: { udiSourceType: 'sap_erp', acceptHint: '.xlsx, .xls, .csv, .numbers, .json' },
      },
      {
        id: 'udi-prev-tn',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'Regulatory True North',
        system: 'Source Authority Matrix',
        x: 50,
        y: 220,
        config: { udiSourceType: 'true_north', acceptHint: '.xlsx, .csv, .json' },
      },
      {
        id: 'udi-prev-ifu',
        type: 'file_upload',
        kind: 'file_upload',
        title: 'Unstructured IFU PDFs',
        system: 'Labeling & IFU Claims',
        x: 50,
        y: 405,
        config: { udiSourceType: 'ifu_pdf', acceptHint: '.pdf, .docx, .txt, .md' },
      },
      {
        id: 'udi-prev-rag',
        type: 'rag',
        kind: 'consolidator',
        title: 'True North & Decision Rules',
        system: 'Precedence + IFU Cross-Check',
        x: 365,
        y: 220,
        config: { mode: 'prevent', targetMarket: 'US_FDA', strictnessMode: 'STRICT' },
      },
      {
        id: 'udi-prev-gate',
        type: 'conditional',
        kind: 'xref_router',
        title: 'Upstream Readiness Stop-Gate',
        system: 'PASS · REVIEW · HARD_BLOCK',
        x: 675,
        y: 220,
        config: {},
      },
      {
        id: 'udi-prev-pass',
        type: 'target',
        kind: 'target_db',
        title: 'Submission Ready Gate',
        system: 'Certified UDI + Merkle Ledger',
        x: 985,
        y: 95,
        config: { engine: 'udi_submission', writeMode: 'append' },
      },
      {
        id: 'udi-prev-quarantine',
        type: 'quarantine',
        kind: 'z_errorlog',
        title: 'HITL Quarantine Workbench',
        system: 'Blocked / IFU Contradictions',
        x: 985,
        y: 340,
        config: { table: 'udi_stop_gate_dlq' },
      },
    ],
    edges: [
      { id: 'eu-p1', from: 'udi-prev-erp', to: 'udi-prev-rag' },
      { id: 'eu-p2', from: 'udi-prev-tn', to: 'udi-prev-rag' },
      { id: 'eu-p3', from: 'udi-prev-ifu', to: 'udi-prev-rag' },
      { id: 'eu-p4', from: 'udi-prev-rag', to: 'udi-prev-gate' },
      { id: 'eu-p5', from: 'udi-prev-gate', to: 'udi-prev-pass', branch: 'TRUE' },
      { id: 'eu-p6', from: 'udi-prev-gate', to: 'udi-prev-quarantine', branch: 'FALSE' },
    ],
  },
];

const CATEGORIES = ['All', 'UNIFIED', 'RECOVER', 'PREVENT'];

const AI_UDI_EXAMPLES = [
  'Full end-to-end UDI governance: reconcile GUDID vs. SAP/Veeva and validate IFU PDFs before submission',
  'Reconcile FDA GUDID baseline against SAP ERP and Veeva RIM extracts and export Remediation Pack',
  'Validate SAP, Veeva, and IFU PDFs against True North authority matrix with PREVENT readiness stop-gate',
];

export function synthesizeUdiPipelineFromPrompt(promptText = '') {
  const lower = String(promptText || '').toLowerCase();
  const isBoth = (lower.includes('recover') && lower.includes('prevent')) || lower.includes('end-to-end') || lower.includes('full');
  const isPrevent = !isBoth && (lower.includes('prevent') || lower.includes('ifu') || lower.includes('stop-gate') || lower.includes('true north'));
  const base = isBoth
    ? UDI_PIPELINE_TEMPLATES.find((t) => t.id === 'udi_full_lifecycle')
    : isPrevent
      ? UDI_PIPELINE_TEMPLATES.find((t) => t.id === 'udi_prevent_readiness')
      : UDI_PIPELINE_TEMPLATES.find((t) => t.id === 'udi_recover_reconciliation');
  return {
    name: promptText.length > 52 ? `${promptText.slice(0, 52)}…` : promptText || base.name,
    nodes: base.nodes.map((n) => ({ ...n, config: { ...(n.config || {}) } })),
    edges: base.edges.map((e) => ({ ...e })),
    mode: base.mode,
  };
}

export default function UdiTemplateGallery({
  onSelectTemplate,
  onStartFromScratch,
  onBuildWithAi,
  onBackToWorkflows,
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [aiPrompt, setAiPrompt] = useState('');
  const [isBuildingAi, setIsBuildingAi] = useState(false);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return UDI_PIPELINE_TEMPLATES.filter((t) => {
      const catOk = category === 'All' || t.category === category;
      const qOk =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.sourceSummary.toLowerCase().includes(q) ||
        t.targetSummary.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [search, category]);

  const handleAiSubmit = async (e) => {
    e.preventDefault();
    const cleaned = aiPrompt.trim();
    if (!cleaned) return;
    setIsBuildingAi(true);
    try {
      await new Promise((r) => setTimeout(r, 300));
      const generated = synthesizeUdiPipelineFromPrompt(cleaned);
      onBuildWithAi(generated, cleaned);
    } finally {
      setIsBuildingAi(false);
    }
  };

  return (
    <div className="h-[var(--studio-content-height,calc(100vh-4rem))] w-full overflow-y-auto bg-[#F8FAFC] dark:bg-[#0E1015] font-sans">
      <div className="max-w-[1360px] mx-auto px-5 sm:px-8 py-6 space-y-6">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToWorkflows}
              className="w-9 h-9 rounded-full border border-[#E3E6EE] dark:border-white/[0.1] bg-white dark:bg-[#18181C] hover:bg-slate-50 dark:hover:bg-white/[0.06] text-[#474E61] dark:text-slate-300 flex items-center justify-center cursor-pointer"
              title="Back to Workflows"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-[#0A0F1F] dark:text-white tracking-tight">
                UDI Regulatory Data Governance Studio
              </h1>
              <p className="text-xs text-[#5F6678] dark:text-slate-400 mt-0.5">
                Pick RECOVER or PREVENT, start from a blank canvas with unlimited nodes, or let AI assemble the UDI pipeline for you.
              </p>
            </div>
          </div>
        </div>

        {/* Two Primary Launch Cards: Start from Scratch + Build with AI */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 rounded-[22px] bg-white dark:bg-[#18181C] border-2 border-[#E3E6EE] dark:border-white/[0.1] hover:border-[#2D55F5] p-5 flex flex-col justify-between transition-all shadow-2xs">
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-xl bg-[#0A0F1F] dark:bg-white text-white dark:text-[#0A0F1F] flex items-center justify-center">
                  <Plus className="w-5 h-5" />
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300">
                  Blank Canvas · Limitless Nodes
                </span>
              </div>
              <h2 className="text-base font-bold text-[#0A0F1F] dark:text-white">
                Start from Scratch
              </h2>
              <p className="text-xs text-[#5F6678] dark:text-slate-400 mt-1.5 leading-relaxed">
                Open a clean Visual Canvas with full access to the Node Library. Add FDA GUDID, SAP ERP, Veeva RIM, PLM, True North, IFU PDF uploaders, GTIN rules, and targets.
              </p>
            </div>

            <div className="mt-5 flex items-center justify-between pt-3 border-t border-[#F1F3F7] dark:border-white/[0.06]">
              <span className="text-[11px] font-medium text-slate-400">Zero pre-configured sources</span>
              <button
                type="button"
                onClick={onStartFromScratch}
                className="px-4 py-2 rounded-full bg-[#0A0F1F] dark:bg-white hover:opacity-90 text-white dark:text-[#0A0F1F] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Open Blank Canvas</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-[22px] bg-gradient-to-br from-[#F5F8FF] via-white to-[#F5F3FF] dark:from-[#1B223C] dark:via-[#18181C] dark:to-[#211B33] border-2 border-[#C7D7FE] dark:border-[#2D55F5]/40 p-5 flex flex-col justify-between shadow-2xs">
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#2D55F5] text-white flex items-center justify-center shadow-xs">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-[#0A0F1F] dark:text-white leading-tight">
                      Build with AI
                    </h2>
                    <p className="text-[11px] text-[#5F6678] dark:text-slate-400">
                      Describe your RECOVER or PREVENT UDI governance flow in plain English
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#2D55F5]/10 text-[#2D55F5] border border-[#2D55F5]/20">
                  AI Architect
                </span>
              </div>

              <form onSubmit={handleAiSubmit} className="mt-3 flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="e.g. Reconcile FDA GUDID against SAP ERP and Veeva RIM, check GTIN rules..."
                  className="flex-1 px-4 py-2.5 rounded-xl bg-white dark:bg-[#141418] border border-[#CDD2DE] dark:border-white/[0.15] text-xs text-[#0A0F1F] dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2D55F5]/30"
                />
                <button
                  type="submit"
                  disabled={isBuildingAi || !aiPrompt.trim()}
                  className="px-4 py-2.5 rounded-xl bg-[#2D55F5] hover:bg-[#1E44D6] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {isBuildingAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>{isBuildingAi ? 'Generating...' : 'Generate Canvas'}</span>
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5 mt-3">
                {AI_UDI_EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setAiPrompt(ex)}
                    className="px-2.5 py-1 rounded-full bg-white/90 dark:bg-white/[0.06] border border-[#E2E8F0] dark:border-white/[0.1] hover:border-[#2D55F5] text-[10px] font-medium text-[#474E61] dark:text-slate-300 truncate max-w-full cursor-pointer transition-colors"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Search & Category Filter Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  category === cat
                    ? 'bg-[#0A0F1F] dark:bg-white text-white dark:text-[#0A0F1F]'
                    : 'bg-white dark:bg-[#18181C] border border-[#E3E6EE] dark:border-white/[0.1] text-[#5F6678] dark:text-slate-300 hover:bg-slate-50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search RECOVER, PREVENT, GUDID, IFU..."
              className="w-full pl-9 pr-3 py-2 rounded-full bg-white dark:bg-[#18181C] border border-[#CDD2DE] dark:border-white/[0.12] text-xs text-[#0A0F1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2D55F5]/25"
            />
          </div>
        </div>

        {/* 3-Column Card Grid: Unified Full Lifecycle + RECOVER + PREVENT */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pb-8">
          {filteredTemplates.map((tmpl) => {
            const Icon = tmpl.icon;
            const isUnified = tmpl.id === 'udi_full_lifecycle';
            return (
              <div
                key={tmpl.id}
                onClick={() => onSelectTemplate(tmpl)}
                className={`group rounded-[20px] bg-white dark:bg-[#18181C] p-5 flex flex-col justify-between cursor-pointer transition-all hover:shadow-md ${
                  isUnified
                    ? 'border-2 border-[#2D55F5]/70 ring-2 ring-[#2D55F5]/10'
                    : 'border border-[#E3E6EE] dark:border-white/[0.08] hover:border-[#2D55F5]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="w-10 h-10 rounded-xl bg-[#F5F8FF] dark:bg-[#2D55F5]/15 border border-[#DCE4FF] dark:border-[#2D55F5]/30 text-[#2D55F5] flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        isUnified
                          ? 'bg-[#EEF2FF] text-[#2D55F5] border border-[#C7D7FE]'
                          : 'bg-slate-100 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {tmpl.badge}
                    </span>
                  </div>

                  <h3 className="text-sm font-bold text-[#0A0F1F] dark:text-white group-hover:text-[#2D55F5] transition-colors">
                    {tmpl.name}
                  </h3>
                  <p className="text-xs text-[#5F6678] dark:text-slate-400 mt-1.5 leading-relaxed line-clamp-2">
                    {tmpl.description}
                  </p>

                  <div className="mt-3.5 space-y-1.5 text-[11px] bg-[#F8FAFC] dark:bg-white/[0.03] rounded-xl p-2.5 border border-[#EEF2F6] dark:border-white/[0.06]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400 font-medium">Source</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">{tmpl.sourceSummary}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400 font-medium">Target</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">{tmpl.targetSummary}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[#F1F3F7] dark:border-white/[0.06] flex items-center justify-between">
                  <span className="text-[11px] text-slate-400 font-medium">
                    {tmpl.nodes.length} customizable nodes
                  </span>
                  <span className="text-xs font-bold text-[#2D55F5] inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                    Use template
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
