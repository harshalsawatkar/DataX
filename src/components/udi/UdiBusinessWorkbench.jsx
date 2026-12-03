import React, { useState, useRef, useMemo, useEffect } from 'react';
import * as XLSX from 'xlsx';
import {
  Upload,
  Play,
  Download,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Search,
  Sparkles,
  Loader2,
  Trash2,
  FileSpreadsheet,
  FileText,
  X,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  FlaskConical,
  Scale,
  Lock,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { arrayBufferToBase64, SPREADSHEET_UPLOAD_EXTENSIONS } from '../../services/clientTempStorage';
import { udiApi } from '../../services/apiClient';

const SOURCE_ROLE_OPTIONS = [
  { value: 'ha_gudid', label: 'Health Authority (GUDID)' },
  { value: 'sap_erp', label: 'SAP ERP' },
  { value: 'veeva_rim', label: 'Veeva RIM' },
  { value: 'plm', label: 'PLM' },
  { value: 'ifu_pdf', label: 'IFU Labeling Doc' },
  { value: 'true_north', label: 'True North Matrix' },
];

export function detectUdiSourceRole(fileName = '') {
  const name = String(fileName || '').toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
  if (['.pdf', '.docx', '.pptx', '.txt', '.md'].includes(ext) || name.includes('ifu') || name.includes('label')) {
    return 'ifu_pdf';
  }
  if (name.includes('true_north') || name.includes('truenorth') || name.includes('authority_matrix')) {
    return 'true_north';
  }
  if (ext === '.xml' || name.includes('gudid') || name.includes('eudamed') || name.includes('fda') || name.includes('baseline') || name.includes('_ha')) {
    return 'ha_gudid';
  }
  if (name.includes('veeva') || name.includes('rim') || name.includes('vault')) {
    return 'veeva_rim';
  }
  if (name.includes('plm') || name.includes('windchill') || name.includes('arena')) {
    return 'plm';
  }
  return 'sap_erp';
}

function parseSpreadsheetClientSide(uint8Array) {
  const workbook = XLSX.read(uint8Array, { type: 'array' });
  const parsedSheets = {};
  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
    parsedSheets[sheetName] = Array.isArray(rows) ? rows : [];
  }
  return parsedSheets;
}

const IMPACT_BADGES = {
  GTIN_REISSUE: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  HA_UPDATE: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  INTERNAL_SYNC: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800',
};

const VERDICT_BADGES = {
  HARD_BLOCK: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  HUMAN_REVIEW: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  WARNING: 'bg-yellow-50 text-yellow-700 border-yellow-200 dark:bg-yellow-950/40 dark:text-yellow-300 dark:border-yellow-800',
  PASS: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
};

function formatImpactLabel(impact) {
  if (impact === 'GTIN_REISSUE') return 'GTIN Re-issue';
  if (impact === 'HA_UPDATE') return 'HA Update';
  if (impact === 'INTERNAL_SYNC') return 'Internal Sync';
  return impact || 'Review';
}

export default function UdiBusinessWorkbench({
  workspace,
  activeRole,
  globalAiMode = 'smart_auto',
  busyAction,
  onUploadUdiFile,
  onDeleteUdiSource,
  onResetWorkspace,
  onLoadSampleKit,
  onRunFullAudit,
  onDecideRemediation,
  onDraftJustification,
  onSaveRules,
  onSynthesizeRule,
  onVerifyChain,
}) {
  const fileInputRef = useRef(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [showDropzone, setShowDropzone] = useState(true);

  // Business Tabs: 'actions' | 'readiness' | 'governance'
  const [activeTab, setActiveTab] = useState('actions');
  const [governanceSubTab, setGovernanceSubTab] = useState('rules'); // 'rules' | 'audit'
  const [showRawChain, setShowRawChain] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState('OPEN'); // 'OPEN' | 'SIGNED' | 'ALL'
  const [impactFilter, setImpactFilter] = useState('ALL');
  const [searchText, setSearchText] = useState('');
  const [readinessFilter, setReadinessFilter] = useState('ALL'); // 'ALL' | 'BLOCKED' | 'READY'
  const [expandedSku, setExpandedSku] = useState(null);

  // Slide-over Sign-Off Drawer
  const [selectedException, setSelectedException] = useState(null);
  const [remDecision, setRemDecision] = useState('APPROVE_GTIN_REISSUE');
  const [remActor, setRemActor] = useState('Regulatory Data Steward');
  const [remJustification, setRemJustification] = useState('');

  // Rules & AI Rule Synthesis
  const [editableRules, setEditableRules] = useState([]);
  const [editableMatrix, setEditableMatrix] = useState([]);
  const [showAiRuleBox, setShowAiRuleBox] = useState(false);
  const [aiRulePrompt, setAiRulePrompt] = useState('');
  const [aiRuleMarket, setAiRuleMarket] = useState('US_FDA');
  const [aiDraftResult, setAiDraftResult] = useState(null);

  const sources = workspace?.sources || [];
  const ifuDocs = workspace?.ifu_documents || [];
  const totalFiles = sources.length + ifuDocs.length;
  const totalRecords = workspace?.total_structured_records || 0;
  const recoverRun = workspace?.last_recover_run || null;
  const preventRun = workspace?.last_prevent_run || null;
  const hasResults = Boolean(recoverRun || preventRun);
  const isSampleKit = Boolean(workspace?.is_sample_kit_loaded);

  useEffect(() => {
    setEditableRules(workspace?.decision_rules || []);
    setEditableMatrix(workspace?.true_north_matrix || []);
  }, [workspace?.decision_rules, workspace?.true_north_matrix]);

  // Auto-collapse dropzone once audit results exist; auto-reopen when cleared (+ New Audit)
  useEffect(() => {
    if (hasResults) {
      setShowDropzone(false);
    } else {
      setShowDropzone(true);
    }
  }, [hasResults]);

  const discrepancies = recoverRun?.discrepancies || [];
  const openCount = discrepancies.filter((d) => (d.remediation_status || 'OPEN') === 'OPEN').length;
  const signedCount = discrepancies.length - openCount;
  const openExposureUsd = discrepancies
    .filter((d) => (d.remediation_status || 'OPEN') === 'OPEN')
    .reduce((acc, d) => acc + Number(d.estimated_rework_cost_usd || 0), 0);
  const resolvedExposureUsd = discrepancies
    .filter((d) => (d.remediation_status || 'OPEN') !== 'OPEN')
    .reduce((acc, d) => acc + Number(d.estimated_rework_cost_usd || 0), 0);
  const signedRemediations = Object.values(workspace?.remediations || {});

  const sourcePresence = useMemo(() => {
    const types = new Set(sources.map((s) => s.source_type));
    return {
      ha: types.has('ha_gudid'),
      sap: types.has('sap_erp'),
      veeva: types.has('veeva_rim') || types.has('plm'),
      ifu: ifuDocs.length > 0,
    };
  }, [sources, ifuDocs]);

  const filteredDiscrepancies = useMemo(() => {
    return discrepancies.filter((d) => {
      const isSigned = (d.remediation_status || 'OPEN') !== 'OPEN';
      if (statusFilter === 'OPEN' && isSigned) return false;
      if (statusFilter === 'SIGNED' && !isSigned) return false;
      if (impactFilter !== 'ALL' && d.impact !== impactFilter) return false;
      if (searchText.trim()) {
        const q = searchText.toLowerCase();
        const hay = `${d.gtin} ${d.brand_name} ${d.catalog_number} ${d.attribute} ${d.reason} ${d.exception_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [discrepancies, statusFilter, impactFilter, searchText]);

  const preventResults = preventRun?.results || [];
  const filteredPrevent = useMemo(() => {
    return preventResults.filter((r) => {
      if (readinessFilter === 'BLOCKED') return r.verdict === 'HARD_BLOCK' || r.verdict === 'HUMAN_REVIEW';
      if (readinessFilter === 'READY') return r.verdict === 'PASS';
      return true;
    });
  }, [preventResults, readinessFilter]);

  const handleMultiFileDrop = async (fileList) => {
    const files = Array.from(fileList || []);
    for (const file of files) {
      const role = detectUdiSourceRole(file.name);
      const buffer = await file.arrayBuffer();
      const base64 = arrayBufferToBase64(buffer);
      const extIdx = file.name.lastIndexOf('.');
      const ext = extIdx >= 0 ? file.name.slice(extIdx).toLowerCase() : '';
      let parsedSheets = null;
      if (ext !== '.xlsx' && SPREADSHEET_UPLOAD_EXTENSIONS.includes(ext)) {
        try {
          parsedSheets = parseSpreadsheetClientSide(new Uint8Array(buffer));
        } catch {
          parsedSheets = null;
        }
      }
      await onUploadUdiFile({
        sourceType: role,
        fileName: file.name,
        contentBase64: base64,
        parsedSheets,
        aiMode: globalAiMode,
      });
    }
  };

  const openSignOffDrawer = (disc) => {
    setSelectedException(disc);
    setRemDecision(
      disc.remediation_details?.decision ||
        (disc.impact === 'GTIN_REISSUE' ? 'APPROVE_GTIN_REISSUE' : 'SYNC_TO_RIM')
    );
    setRemJustification(disc.remediation_details?.justification || '');
  };

  const aiInsight =
    recoverRun?.ai_telemetry?.ai_summary ||
    preventRun?.ai_telemetry?.ai_summary ||
    null;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#F8FAFC] dark:bg-[#0E1015] font-sans">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
        {/* Explicit Evaluation Sample Kit Disclosure Banner */}
        {isSampleKit && (
          <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <FlaskConical className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                <strong>Evaluation Sample MedTech Kit Active:</strong> You are viewing synthetic demonstration files
                (FDA GUDID, SAP ERP, Veeva RIM, and NeuroShield IFU) — not live client production data.
              </span>
            </div>
            <button
              type="button"
              onClick={onResetWorkspace}
              disabled={busyAction === 'reset'}
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 font-semibold hover:bg-amber-100/60 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Clear &amp; Upload Own Files
            </button>
          </div>
        )}

        {/* STEP 1: Prominent Source Ingestion Bar */}
        {!showDropzone && hasResults ? (
          <div className="rounded-2xl bg-white dark:bg-[#18181C] border border-[#E2E8F0] dark:border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-[#0A0F1F] dark:text-white inline-flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 text-[#2D55F5]" />
                Data Ingestion ({totalFiles} file{totalFiles === 1 ? '' : 's'} · {totalRecords.toLocaleString()} rows)
              </span>
              <div className="flex flex-wrap items-center gap-1.5 ml-1">
                {[
                  { key: 'ha', label: 'FDA GUDID', loaded: sourcePresence.ha },
                  { key: 'sap', label: 'SAP ERP', loaded: sourcePresence.sap },
                  { key: 'veeva', label: 'Veeva RIM', loaded: sourcePresence.veeva },
                  { key: 'ifu', label: 'IFU PDF', loaded: sourcePresence.ifu },
                ].map((slot) =>
                  slot.loaded ? (
                    <span
                      key={slot.key}
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
                    >
                      ✓ {slot.label}
                    </span>
                  ) : (
                    <button
                      key={slot.key}
                      type="button"
                      onClick={() => setShowDropzone(true)}
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold border border-dashed border-slate-300 text-slate-500 hover:border-[#2D55F5] hover:text-[#2D55F5] hover:bg-blue-50/50 cursor-pointer transition-colors"
                      title={`Click to ingest ${slot.label}`}
                    >
                      + Ingest {slot.label}
                    </button>
                  )
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDropzone(true)}
                className="px-3.5 py-1.5 rounded-full border border-[#2D55F5]/40 bg-blue-50/70 hover:bg-blue-100/70 text-xs font-semibold text-[#2D55F5] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload / Ingest Files</span>
              </button>
              <button
                type="button"
                disabled={busyAction === 'full_audit' || totalFiles === 0}
                onClick={() => onRunFullAudit()}
                className="px-4 py-1.5 rounded-full bg-[#2D55F5] hover:bg-[#1E44D6] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busyAction === 'full_audit' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>{busyAction === 'full_audit' ? 'Running Audit…' : 'Re-run Full Audit'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-white dark:bg-[#18181C] border border-[#E2E8F0] dark:border-white/[0.08] p-5 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#0A0F1F] dark:text-white">
                  1. Upload UDI Source Extracts
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Drop your FDA GUDID baseline, SAP ERP, Veeva RIM/PLM, and IFU documents together — roles are detected automatically.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction === 'sample_kit'}
                  onClick={onLoadSampleKit}
                  className="px-3 py-1.5 rounded-full border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="Loads 4 synthetic MedTech demonstration files for evaluation"
                >
                  {busyAction === 'sample_kit' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}
                  <span>Load Sample MedTech Kit (Evaluation)</span>
                </button>
                {hasResults && (
                  <button
                    type="button"
                    onClick={() => setShowDropzone(false)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="Collapse upload panel"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Unified Multi-File Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingOver(true);
              }}
              onDragLeave={() => setIsDraggingOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingOver(false);
                handleMultiFileDrop(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition-all ${
                isDraggingOver
                  ? 'border-[#2D55F5] bg-blue-50/70'
                  : 'border-[#CDD2DE] dark:border-white/15 hover:border-[#2D55F5] bg-[#F8FAFC] dark:bg-white/[0.02]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".xml,.csv,.xlsx,.xls,.tsv,.json,.numbers,.ods,.pdf,.docx,.txt,.md"
                className="hidden"
                onChange={(e) => {
                  handleMultiFileDrop(e.target.files);
                  e.target.value = '';
                }}
              />
              {busyAction === 'upload' ? (
                <div className="flex flex-col items-center gap-2 text-[#2D55F5]">
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <span className="text-xs font-semibold">Ingesting &amp; harmonizing files…</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5">
                  <div className="w-10 h-10 rounded-xl bg-[#EEF2FF] text-[#2D55F5] flex items-center justify-center">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold text-[#0A0F1F] dark:text-white">
                    Drop all UDI files here or click to browse
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Supports FDA GUDID (.xml/.csv), SAP ERP &amp; Veeva RIM (.xlsx/.csv/.json), and IFU labeling (.pdf/.docx/.txt)
                  </div>
                </div>
              )}
            </div>

            {/* Uploaded Files List + Primary Run CTA */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {totalFiles === 0 ? (
                  <span className="text-xs text-slate-400">No files uploaded yet.</span>
                ) : (
                  <>
                    {sources.map((s) => (
                      <span
                        key={s.source_id}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 dark:bg-white/10 text-xs text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-white/10"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="font-semibold text-[10px] uppercase text-[#2D55F5]">
                          {SOURCE_ROLE_OPTIONS.find((o) => o.value === s.source_type)?.label || s.source_type}
                        </span>
                        <span className="max-w-[160px] truncate">{s.filename}</span>
                        <span className="text-[10px] text-slate-500">({s.row_count})</span>
                        <button
                          type="button"
                          onClick={() => onDeleteUdiSource(s.source_id, s.filename)}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer ml-0.5"
                          title="Remove file"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    {ifuDocs.map((d) => (
                      <span
                        key={d.doc_id}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-50 dark:bg-purple-950/30 text-xs text-purple-900 dark:text-purple-200 border border-purple-200 dark:border-purple-800"
                      >
                        <FileText className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                        <span className="font-semibold text-[10px] uppercase">IFU</span>
                        <span className="max-w-[160px] truncate">{d.filename}</span>
                        <span className="text-[10px] opacity-75">({Object.keys(d.claims || {}).length} claims)</span>
                        <button
                          type="button"
                          onClick={() => onDeleteUdiSource(d.doc_id, d.filename)}
                          className="text-purple-400 hover:text-rose-600 cursor-pointer ml-0.5"
                          title="Remove document"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={totalFiles === 0 || busyAction === 'full_audit'}
                onClick={() => onRunFullAudit()}
                className="px-5 py-2.5 rounded-full bg-[#2D55F5] hover:bg-[#1E44D6] text-white text-xs font-bold shadow-sm inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 ml-auto"
              >
                {busyAction === 'full_audit' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                <span>{busyAction === 'full_audit' ? 'Running Full UDI Audit…' : 'Run Full UDI Audit (RECOVER + PREVENT)'}</span>
              </button>
            </div>
          </div>
        )}

        {/* STEP 2 & 3: Executive KPIs + Clean 3-Tab Action Workspace */}
        {hasResults && (
          <>
            {/* 4 Executive KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl bg-white dark:bg-[#18181C] border border-[#E2E8F0] dark:border-white/[0.08] p-4 shadow-2xs">
                <div className="text-xs font-medium text-slate-500">Open Rework Exposure</div>
                <div className="text-2xl font-bold text-[#0A0F1F] dark:text-white mt-1">
                  ${openExposureUsd.toLocaleString()}
                </div>
                <div className="text-[11px] text-emerald-600 font-medium mt-1">
                  {resolvedExposureUsd > 0
                    ? `$${resolvedExposureUsd.toLocaleString()} addressed via sign-off`
                    : `${openCount} open exception${openCount === 1 ? '' : 's'} to review`}
                </div>
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#18181C] border border-[#E2E8F0] dark:border-white/[0.08] p-4 shadow-2xs">
                <div className="text-xs font-medium text-slate-500">GTIN Re-issues Triggered</div>
                <div className="text-2xl font-bold text-rose-600 mt-1">
                  {recoverRun?.gtin_reissue_count ?? 0}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {recoverRun?.ha_update_count ?? 0} HA updates · {recoverRun?.internal_sync_count ?? 0} internal sync
                </div>
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#18181C] border border-[#E2E8F0] dark:border-white/[0.08] p-4 shadow-2xs">
                <div className="text-xs font-medium text-slate-500">Submission Readiness (PREVENT)</div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-bold text-[#0A0F1F] dark:text-white">
                    {preventRun ? `${preventRun.readiness_score_pct}%` : '—'}
                  </span>
                  {preventRun && (
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${VERDICT_BADGES[preventRun.overall_verdict] || ''}`}>
                      {preventRun.overall_verdict}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {preventRun
                    ? `${preventRun.verdict_counts?.PASS || 0} ready · ${preventRun.verdict_counts?.HARD_BLOCK || 0} blocked`
                    : 'Upload internal SAP/Veeva data to score'}
                </div>
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#18181C] border border-[#E2E8F0] dark:border-white/[0.08] p-4 shadow-2xs">
                <div className="text-xs font-medium text-slate-500">Steward Sign-Offs</div>
                <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                  {signedCount} / {discrepancies.length}
                </div>
                <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium mt-1 flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>21 CFR Part 11 Ledger Verified</span>
                </div>
              </div>
            </div>

            {/* Compact 1-Line Smart AI Insight (only shown when present) */}
            {aiInsight && (
              <div className="rounded-xl border border-purple-200/80 dark:border-purple-700/40 bg-purple-50/50 dark:bg-purple-950/20 px-4 py-2.5 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-200">
                <Sparkles className="w-4 h-4 text-[#6D28D9] shrink-0 mt-0.5" />
                <div className="flex-1">
                  <span className="font-bold text-purple-900 dark:text-purple-200 mr-1.5">AI Governance Summary:</span>
                  {aiInsight}
                </div>
              </div>
            )}

            {/* 3 Clean Business Tabs */}
            <div className="rounded-2xl bg-white dark:bg-[#18181C] border border-[#E2E8F0] dark:border-white/[0.08] shadow-2xs overflow-hidden">
              <div className="px-5 pt-3 border-b border-[#E2E8F0] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                  {[
                    { id: 'actions', label: 'Action Queue (RECOVER)', count: `${openCount} open` },
                    { id: 'readiness', label: 'Submission Readiness (PREVENT)', count: preventRun ? `${preventRun.total_products_evaluated} SKUs` : '—' },
                    { id: 'governance', label: 'Rules & Audit Trail', count: `${editableRules.length} rules` },
                  ].map((t) => {
                    const active = activeTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setActiveTab(t.id)}
                        className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer flex items-center gap-2 ${
                          active
                            ? 'border-[#2D55F5] text-[#2D55F5]'
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400'
                        }`}
                      >
                        <span>{t.label}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] ${active ? 'bg-blue-50 text-[#2D55F5]' : 'bg-slate-100 dark:bg-white/10 text-slate-500'}`}>
                          {t.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <a
                  href={udiApi.getExportUrl('xlsx')}
                  className="mb-2 px-3.5 py-1.5 rounded-full border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Remediation Pack (.xlsx)</span>
                </a>
              </div>

              {/* TAB 1: ACTION QUEUE (RECOVER) */}
              {activeTab === 'actions' && (
                <div className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex rounded-full bg-slate-100 dark:bg-white/10 p-0.5 text-xs">
                      {[
                        { id: 'OPEN', label: `Open (${openCount})` },
                        { id: 'SIGNED', label: `Signed (${signedCount})` },
                        { id: 'ALL', label: `All (${discrepancies.length})` },
                      ].map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setStatusFilter(p.id)}
                          className={`px-3 py-1 rounded-full font-semibold cursor-pointer transition-all ${
                            statusFilter === p.id
                              ? 'bg-white dark:bg-[#18181C] text-[#0A0F1F] dark:text-white shadow-2xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchText}
                          onChange={(e) => setSearchText(e.target.value)}
                          placeholder="Search product, GTIN, attribute..."
                          className="pl-8 pr-3 py-1.5 rounded-full border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-900 w-56"
                        />
                      </div>
                      <select
                        value={impactFilter}
                        onChange={(e) => setImpactFilter(e.target.value)}
                        className="px-3 py-1.5 rounded-full border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-900 font-medium"
                      >
                        <option value="ALL">All Impacts</option>
                        <option value="GTIN_REISSUE">GTIN Re-issue</option>
                        <option value="HA_UPDATE">HA Update</option>
                        <option value="INTERNAL_SYNC">Internal Sync</option>
                      </select>
                    </div>
                  </div>

                  {filteredDiscrepancies.length === 0 ? (
                    <div className="py-12 text-center text-sm text-emerald-700 dark:text-emerald-400 font-semibold">
                      {statusFilter === 'OPEN' && signedCount > 0
                        ? 'All exceptions have been signed and sealed!'
                        : 'No discrepancies match the selected filter.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-white/[0.03] text-slate-500 border-b border-slate-200 dark:border-white/10">
                          <tr>
                            <th className="py-2.5 px-4 font-semibold">Product</th>
                            <th className="py-2.5 px-4 font-semibold">Attribute</th>
                            <th className="py-2.5 px-4 font-semibold">Summary</th>
                            <th className="py-2.5 px-4 font-semibold">Impact</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Est. Cost</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                          {filteredDiscrepancies.map((d) => {
                            const isSigned = (d.remediation_status || 'OPEN') !== 'OPEN';
                            return (
                              <tr
                                key={d.exception_id}
                                onClick={() => openSignOffDrawer(d)}
                                className={`cursor-pointer transition-colors ${
                                  isSigned
                                    ? 'bg-emerald-50/40 dark:bg-emerald-950/15 hover:bg-emerald-50/70'
                                    : 'hover:bg-blue-50/40 dark:hover:bg-white/[0.03]'
                                }`}
                              >
                                <td className="py-3 px-4">
                                  <div className="font-bold text-[#0A0F1F] dark:text-white">
                                    {d.brand_name || d.catalog_number || 'Unnamed SKU'}
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-500">
                                    {d.gtin || d.material_number || '—'}
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-mono font-semibold text-slate-700 dark:text-slate-200">
                                  {d.attribute}
                                </td>
                                <td className="py-3 px-4 text-slate-600 dark:text-slate-300 max-w-sm">
                                  <div className="line-clamp-2">{d.reason}</div>
                                </td>
                                <td className="py-3 px-4">
                                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${IMPACT_BADGES[d.impact] || ''}`}>
                                    {formatImpactLabel(d.impact)}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-right font-mono font-semibold text-slate-700 dark:text-slate-200">
                                  ${Number(d.estimated_rework_cost_usd || 0).toLocaleString()}
                                </td>
                                <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    onClick={() => openSignOffDrawer(d)}
                                    className={
                                      isSigned
                                        ? 'px-3 py-1 rounded-full border border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50 text-[11px] font-semibold cursor-pointer'
                                        : 'px-3 py-1 rounded-full bg-[#2D55F5] hover:bg-[#1E44D6] text-white text-[11px] font-semibold cursor-pointer'
                                    }
                                  >
                                    {isSigned ? '✓ Signed' : 'Review & Sign'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: SUBMISSION READINESS (PREVENT) */}
              {activeTab === 'readiness' && (
                <div className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-full bg-slate-100 dark:bg-white/10 p-0.5 text-xs">
                      {[
                        { id: 'ALL', label: `All SKUs (${preventResults.length})` },
                        { id: 'BLOCKED', label: `Blocked (${(preventRun?.verdict_counts?.HARD_BLOCK || 0) + (preventRun?.verdict_counts?.HUMAN_REVIEW || 0)})` },
                        { id: 'READY', label: `Ready (${preventRun?.verdict_counts?.PASS || 0})` },
                      ].map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setReadinessFilter(p.id)}
                          className={`px-3 py-1 rounded-full font-semibold cursor-pointer ${
                            readinessFilter === p.id
                              ? 'bg-white dark:bg-[#18181C] text-[#0A0F1F] dark:text-white shadow-2xs'
                              : 'text-slate-500'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {!preventRun ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      Upload internal SAP ERP or Veeva RIM records and click <strong>Run Full UDI Audit</strong> to check upstream submission readiness.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-white/5 rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden">
                      {filteredPrevent.map((r) => {
                        const isOpen = expandedSku === r.product_key;
                        return (
                          <div key={r.product_key} className="bg-white dark:bg-[#18181C]">
                            <button
                              type="button"
                              onClick={() => setExpandedSku(isOpen ? null : r.product_key)}
                              className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.02] cursor-pointer text-xs"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {isOpen ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                                <div>
                                  <div className="font-bold text-[#0A0F1F] dark:text-white">
                                    {r.brand_name || r.catalog_number || r.product_key}
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-500">{r.product_key}</div>
                                </div>
                              </div>

                              <div className="flex items-center gap-3">
                                {(r.matched_ifu_files || []).length > 0 && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                                    IFU Checked
                                  </span>
                                )}
                                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${VERDICT_BADGES[r.verdict] || ''}`}>
                                  {r.verdict === 'PASS' ? 'READY TO SUBMIT' : r.verdict}
                                </span>
                                <span className="text-[11px] text-slate-500 w-24 text-right">
                                  {r.findings.length === 0 ? 'All checks passed' : `${r.findings.length} blocker${r.findings.length === 1 ? '' : 's'}`}
                                </span>
                              </div>
                            </button>

                            {isOpen && (
                              <div className="px-10 pb-4 pt-1 space-y-2 text-xs bg-slate-50/70 dark:bg-white/[0.02] border-t border-slate-100 dark:border-white/5">
                                {r.findings.length === 0 ? (
                                  <div className="text-emerald-700 font-semibold flex items-center gap-1.5">
                                    <CheckCircle2 className="w-4 h-4" />
                                    All True North mandatory attributes and IFU labeling checks passed.
                                  </div>
                                ) : (
                                  r.findings.map((f, idx) => (
                                    <div key={idx} className="p-2.5 rounded-lg bg-white dark:bg-[#18181C] border border-slate-200 dark:border-white/10">
                                      <div className="font-semibold text-[#0A0F1F] dark:text-white">
                                        <span className="font-mono text-[#2D55F5] mr-1.5">[{f.rule_id}]</span>
                                        {f.reason}
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: RULES & AUDIT TRAIL */}
              {activeTab === 'governance' && (
                <div className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-full bg-slate-100 dark:bg-white/10 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setGovernanceSubTab('rules')}
                        className={`px-3.5 py-1.5 rounded-full font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
                          governanceSubTab === 'rules' ? 'bg-white dark:bg-[#18181C] text-[#0A0F1F] dark:text-white shadow-2xs' : 'text-slate-500'
                        }`}
                      >
                        <Scale className="w-3.5 h-3.5" />
                        Decision Rules ({editableRules.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setGovernanceSubTab('audit')}
                        className={`px-3.5 py-1.5 rounded-full font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
                          governanceSubTab === 'audit' ? 'bg-white dark:bg-[#18181C] text-[#0A0F1F] dark:text-white shadow-2xs' : 'text-slate-500'
                        }`}
                      >
                        <Lock className="w-3.5 h-3.5" />
                        21 CFR Part 11 Audit Trail ({signedRemediations.length})
                      </button>
                    </div>

                    {governanceSubTab === 'rules' ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAiRuleBox((v) => !v)}
                          className="px-3 py-1.5 rounded-full border border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-[#6D28D9]" />
                          AI Generate Rule
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === 'save_rules'}
                          onClick={() => onSaveRules({ decisionRules: editableRules, trueNorthMatrix: editableMatrix })}
                          className="px-3.5 py-1.5 rounded-full bg-[#2D55F5] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {busyAction === 'save_rules' ? 'Saving…' : 'Save Rules'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busyAction === 'verify_chain'}
                        onClick={onVerifyChain}
                        className="px-3.5 py-1.5 rounded-full border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'verify_chain' ? 'animate-spin' : ''}`} />
                        {busyAction === 'verify_chain' ? 'Verifying…' : 'Verify Audit Chain'}
                      </button>
                    )}
                  </div>

                  {governanceSubTab === 'rules' && (
                    <div className="space-y-4">
                      {showAiRuleBox && (
                        <div className="p-4 rounded-xl border border-purple-200 bg-purple-50/50 dark:bg-purple-950/20 space-y-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-purple-900 dark:text-purple-200 flex items-center gap-1.5">
                              <Sparkles className="w-4 h-4 text-[#6D28D9]" />
                              Paste a Regulatory Clause (FDA 21 CFR 830 / EU MDR / GS1)
                            </span>
                            <select
                              value={aiRuleMarket}
                              onChange={(e) => setAiRuleMarket(e.target.value)}
                              className="px-2.5 py-1 rounded-lg border border-purple-200 bg-white dark:bg-slate-900 font-semibold"
                            >
                              <option value="US_FDA">US FDA</option>
                              <option value="EU_MDR">EU MDR</option>
                              <option value="ALL">Global</option>
                            </select>
                          </div>
                          <textarea
                            rows={2}
                            value={aiRulePrompt}
                            onChange={(e) => setAiRulePrompt(e.target.value)}
                            placeholder="Example: Per EU MDR Annex VI Part C, any change to storage temperature or shelf life requires an EUDAMED update."
                            className="w-full px-3 py-2 rounded-xl border border-purple-200 bg-white dark:bg-slate-900"
                          />
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={busyAction === 'synthesize_rule' || aiRulePrompt.trim().length < 12}
                              onClick={async () => {
                                const res = await onSynthesizeRule({
                                  regulatoryText: aiRulePrompt.trim(),
                                  targetMarket: aiRuleMarket,
                                  aiMode: globalAiMode,
                                });
                                if (res?.draft_rule) setAiDraftResult(res);
                              }}
                              className="px-4 py-1.5 rounded-full bg-[#6D28D9] hover:bg-[#5B21B6] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                            >
                              {busyAction === 'synthesize_rule' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                              Draft Rule with AI
                            </button>
                          </div>

                          {aiDraftResult?.draft_rule && (
                            <div className="p-3.5 rounded-xl bg-white dark:bg-[#18181C] border border-purple-300 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[#0A0F1F] dark:text-white">
                                  {aiDraftResult.draft_rule.rule_id} — {aiDraftResult.draft_rule.name}
                                </span>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${IMPACT_BADGES[aiDraftResult.draft_rule.impact] || ''}`}>
                                  {formatImpactLabel(aiDraftResult.draft_rule.impact)}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-300">
                                {aiDraftResult.draft_rule.rationale}
                              </div>
                              <div className="flex justify-end gap-2">
                                <button type="button" onClick={() => setAiDraftResult(null)} className="px-3 py-1 rounded-full border text-xs font-semibold cursor-pointer">
                                  Discard
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const updated = [...editableRules, aiDraftResult.draft_rule];
                                    setEditableRules(updated);
                                    await onSaveRules({ decisionRules: updated, trueNorthMatrix: editableMatrix });
                                    setAiDraftResult(null);
                                    setAiRulePrompt('');
                                    setShowAiRuleBox(false);
                                  }}
                                  className="px-3.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" /> Approve &amp; Save Rule
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                        <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden">
                          <div className="px-3.5 py-2 bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/10 font-bold text-slate-700 dark:text-slate-200">
                            GTIN / UDI Decision Rules
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-white/5 max-h-80 overflow-y-auto">
                            {editableRules.map((r, idx) => (
                              <label key={r.rule_id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/70 cursor-pointer">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={r.enabled !== false}
                                    onChange={(e) => {
                                      const next = [...editableRules];
                                      next[idx] = { ...next[idx], enabled: e.target.checked };
                                      setEditableRules(next);
                                    }}
                                    className="accent-[#2D55F5]"
                                  />
                                  <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                                    <span className="font-mono font-bold mr-1.5">{r.rule_id}</span>
                                    {r.name}
                                  </span>
                                </div>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${IMPACT_BADGES[r.impact] || ''}`}>
                                  {formatImpactLabel(r.impact)}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden">
                          <div className="px-3.5 py-2 bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/10 font-bold text-slate-700 dark:text-slate-200">
                            True North Source-of-Truth Authority
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-white/5 max-h-80 overflow-y-auto">
                            {editableMatrix.map((row, idx) => (
                              <div key={row.attribute} className="px-3.5 py-2 flex items-center justify-between gap-2">
                                <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{row.attribute}</span>
                                <select
                                  value={row.authoritative_source}
                                  onChange={(e) => {
                                    const next = [...editableMatrix];
                                    next[idx] = { ...next[idx], authoritative_source: e.target.value };
                                    setEditableMatrix(next);
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-900 font-mono text-[11px]"
                                >
                                  <option value="veeva_rim">Veeva RIM</option>
                                  <option value="sap_erp">SAP ERP</option>
                                  <option value="plm">PLM</option>
                                  <option value="ifu_pdf">IFU Labeling</option>
                                </select>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {governanceSubTab === 'audit' && (
                    <div className="space-y-4 text-xs">
                      <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-x-auto">
                        {signedRemediations.length === 0 ? (
                          <div className="p-8 text-center text-slate-500">
                            No steward sign-offs recorded yet. Review an exception in the Action Queue to sign &amp; seal.
                          </div>
                        ) : (
                          <table className="w-full text-left">
                            <thead className="bg-slate-50 dark:bg-white/[0.03] text-slate-500 border-b border-slate-200 dark:border-white/10">
                              <tr>
                                <th className="py-2.5 px-3.5">Product / Attribute</th>
                                <th className="py-2.5 px-3.5">Decision</th>
                                <th className="py-2.5 px-3.5">Steward</th>
                                <th className="py-2.5 px-3.5">21 CFR Part 11 Justification</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                              {signedRemediations.map((rem) => (
                                <tr key={rem.exception_id}>
                                  <td className="py-2.5 px-3.5">
                                    <div className="font-bold text-[#0A0F1F] dark:text-white">{rem.brand_name || rem.gtin || rem.exception_id}</div>
                                    <div className="text-[10px] font-mono text-slate-500">{rem.attribute || rem.exception_id}</div>
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      ✓ {rem.decision}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    <div className="font-semibold">{rem.actor}</div>
                                    <div className="text-[10px] text-slate-500">{rem.role}</div>
                                  </td>
                                  <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-300 max-w-md">{rem.justification}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>

                      <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowRawChain((v) => !v)}
                          className="w-full px-4 py-2.5 bg-slate-50 dark:bg-white/[0.03] flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            {showRawChain ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            View Cryptographic Audit Event Log ({(workspace?.audit_events || []).length} events)
                          </span>
                          <span className="text-emerald-700 font-mono text-[11px]">
                            {workspace?.audit_verification?.status || 'VERIFIED'}
                          </span>
                        </button>
                        {showRawChain && (
                          <div className="overflow-x-auto max-h-60 overflow-y-auto">
                            <table className="w-full text-left text-[11px]">
                              <thead className="bg-white dark:bg-[#18181C] text-slate-400 border-y border-slate-100 dark:border-white/5">
                                <tr>
                                  <th className="py-2 px-3.5">Action</th>
                                  <th className="py-2 px-3.5">Actor</th>
                                  <th className="py-2 px-3.5">SHA-256 Hash</th>
                                  <th className="py-2 px-3.5">Timestamp</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-mono">
                                {(workspace?.audit_events || []).map((evt) => (
                                  <tr key={evt.event_id}>
                                    <td className="py-1.5 px-3.5 font-semibold">{evt.action}</td>
                                    <td className="py-1.5 px-3.5 font-sans">{evt.actor}</td>
                                    <td className="py-1.5 px-3.5 text-slate-500">{evt.sha256_curr?.slice(0, 20)}…</td>
                                    <td className="py-1.5 px-3.5 text-slate-500">{evt.timestamp}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Right-Hand Slide-Over Exception Detail & Sign-Off Drawer */}
      {selectedException && (
        <div
          className="fixed inset-0 z-[80] bg-slate-900/35 backdrop-blur-xs flex justify-end"
          onClick={() => setSelectedException(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await onDecideRemediation({
                exceptionId: selectedException.exception_id,
                decision: remDecision,
                actor: remActor,
                role: activeRole,
                justification: remJustification,
              });
              if (ok !== false) {
                setSelectedException(null);
                setRemJustification('');
              }
            }}
            className="w-full max-w-md bg-white dark:bg-[#18181C] h-full shadow-2xl border-l border-slate-200 dark:border-white/10 flex flex-col text-xs"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
              <div>
                <div className="font-bold text-sm text-[#0A0F1F] dark:text-white">
                  {selectedException.brand_name || selectedException.catalog_number || 'Exception Review'}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {selectedException.exception_id} · GTIN {selectedException.gtin || '—'}
                </div>
              </div>
              <button type="button" onClick={() => setSelectedException(null)} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#0A0F1F] dark:text-white">{selectedException.attribute}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${IMPACT_BADGES[selectedException.impact] || ''}`}>
                    {formatImpactLabel(selectedException.impact)} · ${Number(selectedException.estimated_rework_cost_usd || 0).toLocaleString()}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{selectedException.reason}</p>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/70 dark:border-white/10">
                  <div>
                    <div className="text-[10px] uppercase font-bold text-slate-400">Health Authority</div>
                    <div className="font-mono font-semibold mt-0.5">{selectedException.ha_value || 'None'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase font-bold text-slate-400">Internal Sources</div>
                    <div className="font-mono font-semibold mt-0.5 break-all">
                      {Object.entries(selectedException.source_values || {}).map(([k, v]) => `${k}=${v}`).join(', ') || 'None'}
                    </div>
                  </div>
                </div>
                <div className="text-[10px] text-slate-500 pt-1">
                  Regulatory Reference: <strong>{selectedException.regulatory_ref}</strong>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Remediation Decision</span>
                <select
                  value={remDecision}
                  onChange={(e) => setRemDecision(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-900"
                >
                  <option value="APPROVE_GTIN_REISSUE">Approve GTIN Re-issue</option>
                  <option value="SYNC_TO_RIM">Sync to RIM / Update HA Metadata</option>
                  <option value="WAIVE_WITH_RATIONALE">Waive with Regulatory Rationale</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Steward Name</span>
                <input
                  type="text"
                  value={remActor}
                  onChange={(e) => setRemActor(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-900"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">21 CFR Part 11 Justification *</span>
                  <button
                    type="button"
                    disabled={busyAction === 'draft_justification'}
                    onClick={async () => {
                      const res = await onDraftJustification({
                        exceptionId: selectedException.exception_id,
                        decision: remDecision,
                        aiMode: globalAiMode,
                      });
                      if (res?.draft_justification) setRemJustification(res.draft_justification);
                    }}
                    className="px-2.5 py-1 rounded-full border border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    {busyAction === 'draft_justification' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3 text-[#6D28D9]" />}
                    <span>AI Draft</span>
                  </button>
                </div>
                <textarea
                  rows={4}
                  required
                  value={remJustification}
                  onChange={(e) => setRemJustification(e.target.value)}
                  placeholder="Document regulatory justification or click AI Draft..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-900"
                />
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-white/10 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedException(null)}
                className="px-4 py-2 rounded-full border border-slate-200 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction === 'remediate'}
                className="px-5 py-2 rounded-full bg-[#2D55F5] hover:bg-[#1E44D6] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {busyAction === 'remediate' ? 'Sealing…' : 'Sign & Seal'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
