import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  ShieldCheck,
  GitBranch,
  Scale,
  Lock,
  FolderOpen,
  X,
  Maximize2,
  Minimize2,
  PanelBottom,
  PictureInPicture2,
  GripHorizontal,
  Download,
  RefreshCw,
  Trash2,
  Search,
  Plus,
  XCircle,
  Sparkles,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { udiApi } from '../../services/apiClient';

function AiTelemetryBanner({ telemetry }) {
  if (!telemetry) return null;
  const route = telemetry.route_decision || 'DETERMINISTIC_SUFFICIENT';
  const isLlm = telemetry.engine_used === 'hybrid_llm_gateway';
  const isFallback = telemetry.engine_used === 'deterministic_fallback';

  const badgeStyle = isLlm
    ? 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-700'
    : isFallback
      ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700'
      : 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-white/10 dark:text-slate-200 dark:border-white/15';

  return (
    <div className="rounded-xl border border-purple-200/80 dark:border-purple-500/25 bg-purple-50/50 dark:bg-purple-950/15 px-3.5 py-2.5 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 font-bold text-purple-900 dark:text-purple-200">
            <Sparkles className="w-3.5 h-3.5 text-[#6D28D9]" />
            Smart AI Routing Telemetry
          </span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${badgeStyle}`}>
            {route}
          </span>
          <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-white/80 dark:bg-white/10 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200">
            engine: {telemetry.engine_used}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-slate-600 dark:text-slate-300">
          <span>mode: <strong>{telemetry.effective_mode || telemetry.mode_requested}</strong></span>
          {telemetry.deterministic_confidence != null && (
            <span>
              det. conf: <strong>{Math.round(Number(telemetry.deterministic_confidence) * 100)}%</strong>
              {telemetry.confidence_threshold != null ? ` (thr ${Math.round(Number(telemetry.confidence_threshold) * 100)}%)` : ''}
            </span>
          )}
          <span>LLM calls: <strong>{telemetry.llm_calls ?? 0}</strong></span>
          {telemetry.llm_tokens > 0 && <span>tokens: <strong>{telemetry.llm_tokens}</strong></span>}
        </div>
      </div>
      {telemetry.ai_summary && (
        <div className="text-[11px] text-slate-700 dark:text-slate-200 leading-relaxed">
          {telemetry.ai_summary}
        </div>
      )}
      {Array.isArray(telemetry.ambiguity_reasons) && telemetry.ambiguity_reasons.length > 0 && (
        <div className="text-[10px] text-purple-800 dark:text-purple-300">
          Escalation signals: {telemetry.ambiguity_reasons.join(' · ')}
        </div>
      )}
      {telemetry.llm_fallback_reason && (
        <div className="text-[10px] text-amber-700 dark:text-amber-300 font-mono">
          Fallback note: {telemetry.llm_fallback_reason}
        </div>
      )}
    </div>
  );
}

const IMPACT_STYLES = {
  GTIN_REISSUE: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  HA_UPDATE: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  INTERNAL_SYNC: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800',
};

const VERDICT_STYLES = {
  HARD_BLOCK: 'bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  HUMAN_REVIEW: 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  WARNING: 'bg-yellow-50 text-yellow-700 border-yellow-300 dark:bg-yellow-950/40 dark:text-yellow-300 dark:border-yellow-800',
  PASS: 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
};

export default function UdiTelemetryDrawer({
  isOpen,
  onClose,
  activeTab,
  onChangeTab,
  height: externalHeight,
  onHeightChange,
  workspace,
  activeRole,
  globalAiMode = 'smart_auto',
  onRefreshWorkspace,
  onDeleteSource,
  onSaveRules,
  onSynthesizeRule,
  onDecideRemediation,
  onDraftJustification,
  busyAction,
}) {
  const [windowMode, setWindowMode] = useState('docked'); // 'docked' | 'floating'
  const [internalHeight, setInternalHeight] = useState(320);
  const drawerHeight = externalHeight ?? internalHeight;

  const setDrawerHeight = useCallback(
    (val) => {
      const next = typeof val === 'function' ? val(drawerHeight) : val;
      setInternalHeight(next);
      if (onHeightChange) onHeightChange(next);
    },
    [drawerHeight, onHeightChange]
  );

  const [isMaximized, setIsMaximized] = useState(false);
  const [floatPos, setFloatPos] = useState({ x: 64, y: 96, width: 1120, height: 500 });

  const resizingRef = useRef(false);
  const draggingRef = useRef(false);
  const dragStartRef = useRef({ x: 0, y: 0, startHeight: 320, startX: 64, startY: 96 });

  // Filters for Discrepancy Matrix
  const [filterStatus, setFilterStatus] = useState('ALL'); // 'ALL' | 'OPEN' | 'RESOLVED'
  const [filterImpact, setFilterImpact] = useState('ALL');
  const [filterDrift, setFilterDrift] = useState('ALL');
  const [filterMarket, setFilterMarket] = useState('ALL');
  const [searchText, setSearchText] = useState('');
  const [lastVerifiedAt, setLastVerifiedAt] = useState(null);

  // Editable Rules & Matrix state synced with workspace
  const [editableRules, setEditableRules] = useState([]);
  const [editableMatrix, setEditableMatrix] = useState([]);
  const [showNewRuleForm, setShowNewRuleForm] = useState(false);
  const [newRuleForm, setNewRuleForm] = useState({
    name: '',
    attributes: '',
    regulatory_ref: 'FDA 21 CFR 830.50',
    impact: 'HA_UPDATE',
    severity: 'HIGH',
    rework_cost_usd: 25000,
  });

  // AI Rule Synthesis Panel
  const [showAiRulePanel, setShowAiRulePanel] = useState(false);
  const [aiRulePrompt, setAiRulePrompt] = useState('');
  const [aiRuleMarket, setAiRuleMarket] = useState('US_FDA');
  const [aiDraftResult, setAiDraftResult] = useState(null);

  // Remediation Modal
  const [remediateTarget, setRemediateTarget] = useState(null);
  const [remDecision, setRemDecision] = useState('APPROVE_GTIN_REISSUE');
  const [remActor, setRemActor] = useState('Regulatory Data Steward');
  const [remJustification, setRemJustification] = useState('');

  useEffect(() => {
    setEditableRules(workspace?.decision_rules || []);
    setEditableMatrix(workspace?.true_north_matrix || []);
  }, [workspace?.decision_rules, workspace?.true_north_matrix]);

  const handleResizeStart = useCallback(
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      resizingRef.current = true;
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        startHeight: windowMode === 'floating' ? floatPos.height : drawerHeight,
        startX: floatPos.x,
        startY: floatPos.y,
      };
    },
    [windowMode, floatPos.height, floatPos.x, floatPos.y, drawerHeight]
  );

  const handleHeaderDragStart = useCallback(
    (e) => {
      if (windowMode !== 'floating') return;
      if (e.target.closest('button')) return;
      e.preventDefault();
      draggingRef.current = true;
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        startHeight: floatPos.height,
        startX: floatPos.x,
        startY: floatPos.y,
      };
    },
    [windowMode, floatPos]
  );

  useEffect(() => {
    const onMove = (e) => {
      if (resizingRef.current) {
        const deltaY = dragStartRef.current.y - e.clientY;
        const maxH = Math.round(window.innerHeight * 0.8);
        const nextH = Math.max(200, Math.min(maxH, dragStartRef.current.startHeight + deltaY));
        if (windowMode === 'floating') {
          setFloatPos((prev) => ({ ...prev, height: nextH }));
        } else {
          setDrawerHeight(nextH);
          setIsMaximized(nextH >= maxH - 24);
        }
      } else if (draggingRef.current && windowMode === 'floating') {
        const dx = e.clientX - dragStartRef.current.x;
        const dy = e.clientY - dragStartRef.current.y;
        const maxX = Math.max(20, window.innerWidth - floatPos.width - 20);
        const maxY = Math.max(20, window.innerHeight - 120);
        setFloatPos((prev) => ({
          ...prev,
          x: Math.max(16, Math.min(maxX, dragStartRef.current.startX + dx)),
          y: Math.max(16, Math.min(maxY, dragStartRef.current.startY + dy)),
        }));
      }
    };
    const onUp = () => {
      resizingRef.current = false;
      draggingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [windowMode, floatPos.width, setDrawerHeight]);

  const recoverRun = workspace?.last_recover_run || null;
  const preventRun = workspace?.last_prevent_run || null;
  const discrepancies = recoverRun?.discrepancies || [];
  const openCount = discrepancies.filter((d) => (d.remediation_status || 'OPEN') === 'OPEN').length;
  const resolvedCount = discrepancies.length - openCount;
  const openExposureUsd = discrepancies
    .filter((d) => (d.remediation_status || 'OPEN') === 'OPEN')
    .reduce((acc, d) => acc + Number(d.estimated_rework_cost_usd || 0), 0);
  const resolvedExposureUsd = discrepancies
    .filter((d) => (d.remediation_status || 'OPEN') !== 'OPEN')
    .reduce((acc, d) => acc + Number(d.estimated_rework_cost_usd || 0), 0);
  const signedRemediations = Object.values(workspace?.remediations || {});

  const availableMarkets = useMemo(() => {
    const mkts = new Set(discrepancies.map((d) => d.market).filter(Boolean));
    return ['ALL', ...Array.from(mkts)];
  }, [discrepancies]);

  const filteredDiscrepancies = useMemo(() => {
    return discrepancies.filter((d) => {
      const isResolved = (d.remediation_status || 'OPEN') !== 'OPEN';
      if (filterStatus === 'OPEN' && isResolved) return false;
      if (filterStatus === 'RESOLVED' && !isResolved) return false;
      if (filterImpact !== 'ALL' && d.impact !== filterImpact) return false;
      if (filterDrift !== 'ALL' && d.drift_category !== filterDrift) return false;
      if (filterMarket !== 'ALL' && d.market !== filterMarket) return false;
      if (searchText.trim()) {
        const q = searchText.toLowerCase();
        const hay = `${d.exception_id} ${d.gtin} ${d.catalog_number} ${d.material_number} ${d.brand_name} ${d.attribute} ${d.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [discrepancies, filterStatus, filterImpact, filterDrift, filterMarket, searchText]);

  if (!isOpen) return null;

  const totalFiles = (workspace?.sources?.length || 0) + (workspace?.ifu_documents?.length || 0);
  const remCount = signedRemediations.length;

  const tabs = [
    { id: 'recover', label: 'Discrepancy Matrix', icon: GitBranch, badge: resolvedCount > 0 ? `${openCount} open / ${resolvedCount} signed` : `${discrepancies.length}` },
    { id: 'prevent', label: 'PREVENT Stop-Gate', icon: ShieldCheck, badge: preventRun ? preventRun.overall_verdict : 'Idle' },
    { id: 'rules', label: 'Rules & True North', icon: Scale, badge: `${editableRules.length}` },
    { id: 'audit', label: 'HITL & Audit Ledger', icon: Lock, badge: `${remCount}` },
    { id: 'sources', label: 'Uploaded Sources', icon: FolderOpen, badge: `${totalFiles}` },
  ];

  const containerStyle =
    windowMode === 'floating'
      ? {
          position: 'fixed',
          left: `${floatPos.x}px`,
          top: `${floatPos.y}px`,
          width: `${Math.min(floatPos.width, window.innerWidth - 32)}px`,
          height: `${floatPos.height}px`,
          zIndex: 55,
        }
      : { height: `${drawerHeight}px` };

  const handleAddRule = () => {
    if (!newRuleForm.name.trim() || !newRuleForm.attributes.trim()) return;
    const rule = {
      rule_id: `UDI-C${String(editableRules.length + 1).padStart(2, '0')}`,
      name: newRuleForm.name.trim(),
      category: 'CUSTOM_GOVERNANCE',
      attributes: newRuleForm.attributes.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
      regulatory_ref: newRuleForm.regulatory_ref.trim() || 'Internal Policy',
      condition_type: 'attribute_drift_or_conflict',
      drift_category: 'CHANGED_DRIFT',
      impact: newRuleForm.impact,
      severity: newRuleForm.severity,
      prevent_verdict: newRuleForm.severity === 'CRITICAL' ? 'HARD_BLOCK' : 'WARNING',
      rework_cost_usd: Number(newRuleForm.rework_cost_usd) || 15000,
      enabled: true,
      description: 'Custom UDI governance rule.',
    };
    setEditableRules((prev) => [...prev, rule]);
    setShowNewRuleForm(false);
    setNewRuleForm({ name: '', attributes: '', regulatory_ref: 'FDA 21 CFR 830.50', impact: 'HA_UPDATE', severity: 'HIGH', rework_cost_usd: 25000 });
  };

  return (
    <>
      <div
        style={containerStyle}
        className={`${
          windowMode === 'floating'
            ? 'rounded-2xl shadow-2xl border border-[#CDD2DE] dark:border-white/[0.15]'
            : 'w-full border-t border-[#E2E8F0] dark:border-white/[0.1] shadow-[0_-10px_30px_rgba(15,23,42,0.06)] shrink-0 z-30'
        } bg-white dark:bg-[#141418] flex flex-col overflow-hidden font-sans`}
      >
        {/* Top Resize Handle */}
        <div
          onMouseDown={handleResizeStart}
          className="w-full h-2 cursor-ns-resize flex items-center justify-center hover:bg-blue-50/70 dark:hover:bg-white/[0.04] transition-colors shrink-0"
          title="Drag to resize telemetry drawer"
        >
          <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
        </div>

        {/* Drawer Header Bar */}
        <div
          onMouseDown={handleHeaderDragStart}
          className={`px-4 py-2 border-b border-[#F1F3F7] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2 shrink-0 ${
            windowMode === 'floating' ? 'cursor-move' : ''
          }`}
        >
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {windowMode === 'floating' && <GripHorizontal className="w-3.5 h-3.5 text-slate-400 mr-1" />}
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeTab(t.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all ${
                    active
                      ? 'bg-[#2D55F5] text-white shadow-xs'
                      : 'text-[#5F6678] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {t.badge}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            {recoverRun && (
              <span
                className="hidden xl:inline font-mono text-[11px] px-2.5 py-1 rounded-full bg-blue-50 text-[#2D55F5] border border-blue-200"
                title={resolvedExposureUsd > 0 ? `$${resolvedExposureUsd.toLocaleString()} addressed via steward sign-off` : 'Total open rework exposure'}
              >
                Open Exposure: ${openExposureUsd.toLocaleString()}
                {resolvedExposureUsd > 0 ? ` (−$${resolvedExposureUsd.toLocaleString()} signed)` : ''}
              </span>
            )}
            <a
              href={udiApi.getExportUrl('xlsx')}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-white/10 hover:bg-slate-50 text-[11px] font-semibold flex items-center gap-1"
            >
              <Download className="w-3 h-3 text-emerald-600" />
              <span>.xlsx</span>
            </a>
            <button
              type="button"
              onClick={() => setWindowMode((m) => (m === 'docked' ? 'floating' : 'docked'))}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              title={windowMode === 'docked' ? 'Pop out floating window' : 'Dock to bottom'}
            >
              {windowMode === 'docked' ? <PictureInPicture2 className="w-3.5 h-3.5" /> : <PanelBottom className="w-3.5 h-3.5" />}
            </button>
            {windowMode === 'docked' && (
              <button
                type="button"
                onClick={() => {
                  const maxH = Math.round(window.innerHeight * 0.78);
                  if (isMaximized) {
                    setDrawerHeight(320);
                    setIsMaximized(false);
                  } else {
                    setDrawerHeight(maxH);
                    setIsMaximized(true);
                  }
                }}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                title={isMaximized ? 'Restore height' : 'Maximize'}
              >
                {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
              title="Close telemetry drawer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Drawer Tab Body */}
        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {/* TAB: DISCREPANCY MATRIX */}
          {activeTab === 'recover' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/10">
                    Matched: <strong>{recoverRun ? recoverRun.total_matched_entities : '—'}</strong>
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700">
                    Open: <strong>{openCount}</strong>
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700">
                    Signed: <strong>{resolvedCount}</strong>
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700">
                    GTIN Re-issue: <strong>{recoverRun ? recoverRun.gtin_reissue_count : '—'}</strong>
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700">
                    HA Updates: <strong>{recoverRun ? recoverRun.ha_update_count : '—'}</strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900 font-semibold">
                    <option value="ALL">All Status ({discrepancies.length})</option>
                    <option value="OPEN">Open Only ({openCount})</option>
                    <option value="RESOLVED">Signed / Resolved ({resolvedCount})</option>
                  </select>
                  <div className="relative">
                    <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Filter GTIN, Catalog#, attr..."
                      className="pl-7 pr-2.5 py-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900 text-xs"
                    />
                  </div>
                  <select value={filterImpact} onChange={(e) => setFilterImpact(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900">
                    <option value="ALL">All Impacts</option>
                    <option value="GTIN_REISSUE">GTIN Re-issue</option>
                    <option value="HA_UPDATE">HA Update</option>
                    <option value="INTERNAL_SYNC">Internal Sync</option>
                  </select>
                  <select value={filterDrift} onChange={(e) => setFilterDrift(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900">
                    <option value="ALL">All Drift Types</option>
                    <option value="MISSING_IN_HA">MISSING_IN_HA</option>
                    <option value="MISSING_IN_INTERNAL">MISSING_IN_INTERNAL</option>
                    <option value="CHANGED_DRIFT">CHANGED_DRIFT</option>
                    <option value="CONFLICTING_SOURCES">CONFLICTING_SOURCES</option>
                    <option value="FORMAT_INVALID">FORMAT_INVALID</option>
                  </select>
                  <select value={filterMarket} onChange={(e) => setFilterMarket(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900">
                    {availableMarkets.map((m) => (
                      <option key={m} value={m}>{m === 'ALL' ? 'All Markets' : m}</option>
                    ))}
                  </select>
                </div>
              </div>

              {recoverRun?.ai_telemetry && <AiTelemetryBanner telemetry={recoverRun.ai_telemetry} />}

              {!recoverRun ? (
                <div className="p-8 text-center text-slate-500">
                  Click any upload node on the canvas to attach FDA GUDID / SAP / Veeva / PLM files, then click <strong>Run RECOVER</strong>.
                </div>
              ) : filteredDiscrepancies.length === 0 ? (
                <div className="p-8 text-center text-emerald-600 font-semibold">
                  No discrepancies match the active filters.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-white/10 rounded-xl">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-white/[0.03] text-slate-500 border-b border-slate-200 dark:border-white/10">
                      <tr>
                        <th className="py-2 px-3">Exception</th>
                        <th className="py-2 px-3">GTIN / Product</th>
                        <th className="py-2 px-3">Drift Category</th>
                        <th className="py-2 px-3">Attribute</th>
                        <th className="py-2 px-3">HA vs. Internal</th>
                        <th className="py-2 px-3">Impact</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {filteredDiscrepancies.map((d) => {
                        const isResolved = (d.remediation_status || 'OPEN') !== 'OPEN';
                        return (
                          <tr key={d.exception_id} className={isResolved ? 'bg-emerald-50/45 dark:bg-emerald-950/15' : ''}>
                            <td className="py-2 px-3 font-mono font-semibold">{d.exception_id}</td>
                            <td className="py-2 px-3">
                              <div className="font-mono font-semibold">{d.gtin || '—'}</div>
                              <div className="text-[11px] text-slate-500">{d.brand_name || d.catalog_number || d.material_number || '—'}</div>
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px]">{d.drift_category}</td>
                            <td className="py-2 px-3 font-mono font-semibold">{d.attribute}</td>
                            <td className="py-2 px-3 max-w-xs">
                              <div>HA: <span className="font-mono">{d.ha_value || '—'}</span></div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {Object.entries(d.source_values || {}).map(([k, v]) => `${k}=${v}`).join(' | ') || '—'}
                              </div>
                              {d.ai_advisory && (
                                <div className="mt-0.5 text-[10px] text-purple-700 dark:text-purple-300 flex items-center gap-1" title={d.ai_advisory}>
                                  <Sparkles className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate">{d.ai_advisory}</span>
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${IMPACT_STYLES[d.impact] || ''}`}>
                                {d.impact} · {d.severity}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              {isResolved ? (
                                <div className="space-y-0.5">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300">
                                    ✓ {d.remediation_status}
                                  </span>
                                  {d.remediation_details?.justification && (
                                    <div className="text-[10px] text-slate-500 max-w-[180px] truncate" title={d.remediation_details.justification}>
                                      {d.remediation_details.actor}: {d.remediation_details.justification}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 font-mono">
                                  OPEN
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  setRemediateTarget(d);
                                  setRemDecision(d.remediation_details?.decision || (d.impact === 'GTIN_REISSUE' ? 'APPROVE_GTIN_REISSUE' : 'SYNC_TO_RIM'));
                                  setRemJustification(d.remediation_details?.justification || '');
                                }}
                                className={
                                  isResolved
                                    ? 'px-2.5 py-1 rounded-lg border border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50 text-[11px] font-semibold cursor-pointer'
                                    : 'px-2.5 py-1 rounded-lg bg-[#2D55F5] hover:bg-[#1E44D6] text-white text-[11px] font-semibold cursor-pointer'
                                }
                              >
                                {isResolved ? '✓ Signed (Update)' : 'Remediate'}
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

          {/* TAB: PREVENT STOP-GATE */}
          {activeTab === 'prevent' && (
            <div className="space-y-3">
              {!preventRun ? (
                <div className="p-8 text-center text-slate-500">
                  Upload internal product extracts (and optional True North / IFU PDFs) on the canvas, then click <strong>Run PREVENT Gate</strong>.
                </div>
              ) : (
                <>
                  {preventRun?.ai_telemetry && <AiTelemetryBanner telemetry={preventRun.ai_telemetry} />}

                  <div className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 ${VERDICT_STYLES[preventRun.overall_verdict] || ''}`}>
                    <div className="font-bold font-mono text-sm">
                      Overall Stop-Gate Verdict: {preventRun.overall_verdict}
                    </div>
                    <div className="flex flex-wrap gap-4 font-mono text-[11px]">
                      <span>Readiness: <strong>{preventRun.readiness_score_pct}%</strong></span>
                      <span>Evaluated: <strong>{preventRun.total_products_evaluated}</strong></span>
                      <span>HARD_BLOCK: <strong>{preventRun.verdict_counts?.HARD_BLOCK || 0}</strong></span>
                      <span>HUMAN_REVIEW: <strong>{preventRun.verdict_counts?.HUMAN_REVIEW || 0}</strong></span>
                      <span>PASS: <strong>{preventRun.verdict_counts?.PASS || 0}</strong></span>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 dark:border-white/10 rounded-xl">
                    <table className="w-full text-left">
                      <thead className="bg-slate-50 dark:bg-white/[0.03] text-slate-500 border-b border-slate-200 dark:border-white/10">
                        <tr>
                          <th className="py-2 px-3">Product Key</th>
                          <th className="py-2 px-3">Brand / Catalog</th>
                          <th className="py-2 px-3">Verdict</th>
                          <th className="py-2 px-3">Matched IFU</th>
                          <th className="py-2 px-3">Findings</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {(preventRun.results || []).map((r) => (
                          <tr key={r.product_key}>
                            <td className="py-2 px-3 font-mono font-semibold">{r.product_key}</td>
                            <td className="py-2 px-3">{r.brand_name || r.catalog_number || '—'}</td>
                            <td className="py-2 px-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${VERDICT_STYLES[r.verdict] || ''}`}>
                                {r.verdict}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px]">{(r.matched_ifu_files || []).join(', ') || '—'}</td>
                            <td className="py-2 px-3 space-y-1">
                              {r.findings.length === 0 ? (
                                <span className="text-emerald-600 font-semibold">All True North &amp; IFU checks passed</span>
                              ) : (
                                r.findings.map((f, idx) => (
                                  <div key={idx}><strong className="font-mono">[{f.rule_id}]</strong> {f.reason}</div>
                                ))
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB: RULES & TRUE NORTH */}
          {activeTab === 'rules' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-white">
                  {editableRules.length} Configurable GTIN / UDI Decision Rules &amp; True North Matrix
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAiRulePanel((v) => !v);
                      setShowNewRuleForm(false);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-800 dark:bg-purple-950/40 dark:text-purple-200 dark:border-purple-700 font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#6D28D9]" /> AI Generate Rule
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewRuleForm((v) => !v);
                      setShowAiRulePanel(false);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Rule
                  </button>
                  <button
                    type="button"
                    onClick={() => onSaveRules({ decisionRules: editableRules, trueNorthMatrix: editableMatrix })}
                    disabled={busyAction === 'save_rules'}
                    className="px-3.5 py-1.5 rounded-lg bg-[#2D55F5] text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {busyAction === 'save_rules' ? 'Saving...' : 'Save Configuration'}
                  </button>
                </div>
              </div>

              {showAiRulePanel && (
                <div className="p-4 rounded-xl border border-purple-200 dark:border-purple-700/50 bg-purple-50/50 dark:bg-purple-950/20 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-bold text-purple-900 dark:text-purple-200">
                      <Sparkles className="w-4 h-4 text-[#6D28D9]" />
                      <span>AI Generate Rule from Regulatory Text (Human-in-the-Loop)</span>
                    </div>
                    <select
                      value={aiRuleMarket}
                      onChange={(e) => setAiRuleMarket(e.target.value)}
                      className="px-2.5 py-1 rounded-lg border border-purple-200 bg-white dark:bg-slate-900 text-[11px] font-semibold"
                    >
                      <option value="US_FDA">US FDA (21 CFR 830)</option>
                      <option value="EU_MDR">EU MDR (Annex VI)</option>
                      <option value="ALL">Global (FDA + EU MDR + GS1)</option>
                    </select>
                  </div>
                  <textarea
                    rows={3}
                    value={aiRulePrompt}
                    onChange={(e) => setAiRulePrompt(e.target.value)}
                    placeholder="Paste an FDA 21 CFR 830, EU MDR Annex VI, or GS1 clause — e.g.: 'Per EU MDR Annex VI Part C, any change to storage temperature limits or shelf life exceeding 6 months requires a Health Authority EUDAMED update within 30 days.'"
                    className="w-full px-3 py-2 rounded-xl border border-purple-200 dark:border-purple-700/50 bg-white dark:bg-slate-900 text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      AI drafts a structured rule for your review. Nothing is activated until you approve and save.
                    </span>
                    <button
                      type="button"
                      disabled={busyAction === 'synthesize_rule' || aiRulePrompt.trim().length < 12}
                      onClick={async () => {
                        if (!onSynthesizeRule) return;
                        const res = await onSynthesizeRule({
                          regulatoryText: aiRulePrompt.trim(),
                          targetMarket: aiRuleMarket,
                          aiMode: globalAiMode,
                        });
                        if (res?.draft_rule) {
                          setAiDraftResult(res);
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                    >
                      {busyAction === 'synthesize_rule' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{busyAction === 'synthesize_rule' ? 'Synthesizing…' : 'Draft Rule with AI'}</span>
                    </button>
                  </div>

                  {aiDraftResult?.draft_rule && (
                    <div className="p-3.5 rounded-xl bg-white dark:bg-[#18181C] border border-purple-300 dark:border-purple-700 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[#6D28D9]">{aiDraftResult.draft_rule.rule_id}</span>
                          <span className="font-bold text-slate-900 dark:text-white">{aiDraftResult.draft_rule.name}</span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${IMPACT_STYLES[aiDraftResult.draft_rule.impact] || ''}`}>
                            {aiDraftResult.draft_rule.impact} · {aiDraftResult.draft_rule.severity}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-500">
                          engine: {aiDraftResult.ai_telemetry?.engine_used} · calls: {aiDraftResult.ai_telemetry?.llm_calls ?? 0}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                        <div><span className="text-slate-400">Attributes:</span> <span className="font-mono font-semibold">{(aiDraftResult.draft_rule.attributes || []).join(', ')}</span></div>
                        <div><span className="text-slate-400">Citation:</span> <span className="font-semibold">{aiDraftResult.draft_rule.regulatory_ref}</span></div>
                        <div><span className="text-slate-400">Rework Cost:</span> <span className="font-mono font-semibold">${Number(aiDraftResult.draft_rule.rework_cost_usd || 0).toLocaleString()}</span></div>
                      </div>
                      {aiDraftResult.draft_rule.rationale && (
                        <div className="text-[11px] text-slate-600 dark:text-slate-300">
                          {aiDraftResult.draft_rule.rationale}
                        </div>
                      )}
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setAiDraftResult(null)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold cursor-pointer"
                        >
                          Discard Draft
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = [...editableRules, aiDraftResult.draft_rule];
                            setEditableRules(updated);
                            await onSaveRules({ decisionRules: updated, trueNorthMatrix: editableMatrix });
                            setAiDraftResult(null);
                            setAiRulePrompt('');
                            setShowAiRulePanel(false);
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve &amp; Save Rule
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {showNewRuleForm && (
                <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/40 grid grid-cols-1 md:grid-cols-4 gap-2">
                  <input type="text" placeholder="Rule Name" value={newRuleForm.name} onChange={(e) => setNewRuleForm({ ...newRuleForm, name: e.target.value })} className="px-2.5 py-1.5 rounded-lg border bg-white" />
                  <input type="text" placeholder="Attributes (e.g. sterile, uom)" value={newRuleForm.attributes} onChange={(e) => setNewRuleForm({ ...newRuleForm, attributes: e.target.value })} className="px-2.5 py-1.5 rounded-lg border bg-white" />
                  <select value={newRuleForm.impact} onChange={(e) => setNewRuleForm({ ...newRuleForm, impact: e.target.value })} className="px-2.5 py-1.5 rounded-lg border bg-white">
                    <option value="GTIN_REISSUE">GTIN_REISSUE</option>
                    <option value="HA_UPDATE">HA_UPDATE</option>
                    <option value="INTERNAL_SYNC">INTERNAL_SYNC</option>
                  </select>
                  <button type="button" onClick={handleAddRule} className="px-3 py-1.5 rounded-lg bg-[#2D55F5] text-white font-semibold cursor-pointer">Append</button>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-slate-200 dark:border-white/10 rounded-xl overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-white/[0.03] text-slate-500 border-b border-slate-200 dark:border-white/10">
                      <tr>
                        <th className="py-2 px-2.5">On</th>
                        <th className="py-2 px-2.5">Rule</th>
                        <th className="py-2 px-2.5">Impact</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {editableRules.map((r, idx) => (
                        <tr key={r.rule_id}>
                          <td className="py-2 px-2.5">
                            <input
                              type="checkbox"
                              checked={r.enabled !== false}
                              onChange={(e) => {
                                const next = [...editableRules];
                                next[idx] = { ...next[idx], enabled: e.target.checked };
                                setEditableRules(next);
                              }}
                            />
                          </td>
                          <td className="py-2 px-2.5">
                            <span className="font-mono font-bold mr-1.5">{r.rule_id}</span>
                            <span className="font-semibold">{r.name}</span>
                            {r.ai_generated && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                                AI
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${IMPACT_STYLES[r.impact] || ''}`}>
                              {r.impact}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="border border-slate-200 dark:border-white/10 rounded-xl overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-white/[0.03] text-slate-500 border-b border-slate-200 dark:border-white/10">
                      <tr>
                        <th className="py-2 px-2.5">Attribute</th>
                        <th className="py-2 px-2.5">Mand.</th>
                        <th className="py-2 px-2.5">Authoritative Source</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {editableMatrix.map((row, idx) => (
                        <tr key={row.attribute}>
                          <td className="py-2 px-2.5 font-mono font-semibold">{row.attribute}</td>
                          <td className="py-2 px-2.5">
                            <input
                              type="checkbox"
                              checked={Boolean(row.mandatory)}
                              onChange={(e) => {
                                const next = [...editableMatrix];
                                next[idx] = { ...next[idx], mandatory: e.target.checked };
                                setEditableMatrix(next);
                              }}
                            />
                          </td>
                          <td className="py-2 px-2.5">
                            <select
                              value={row.authoritative_source}
                              onChange={(e) => {
                                const next = [...editableMatrix];
                                next[idx] = { ...next[idx], authoritative_source: e.target.value };
                                setEditableMatrix(next);
                              }}
                              className="px-2 py-1 rounded border bg-slate-50 dark:bg-slate-900 font-mono text-[11px]"
                            >
                              <option value="veeva_rim">veeva_rim</option>
                              <option value="sap_erp">sap_erp</option>
                              <option value="plm">plm</option>
                              <option value="ifu_pdf">ifu_pdf</option>
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB: HITL & AUDIT LEDGER */}
          {activeTab === 'audit' && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/50 flex flex-wrap items-center justify-between gap-2 bg-emerald-50/50 dark:bg-emerald-950/20">
                <div>
                  <div className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                    <span>SHA-256 Merkle Chain: {workspace?.audit_verification?.status || 'SECURE_EMPTY_CHAIN'}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-100 text-emerald-800 border border-emerald-300">
                      {workspace?.audit_verification?.verified_events ?? (workspace?.audit_events || []).length} / {workspace?.audit_verification?.total_events ?? (workspace?.audit_events || []).length} blocks verified
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Head: {workspace?.audit_verification?.merkle_head || 'GENESIS'}
                    {lastVerifiedAt ? ` · Last checked: ${lastVerifiedAt}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyAction === 'verify_chain'}
                  onClick={async () => {
                    await onRefreshWorkspace();
                    setLastVerifiedAt(new Date().toLocaleTimeString());
                  }}
                  className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'verify_chain' ? 'animate-spin' : ''}`} />
                  {busyAction === 'verify_chain' ? 'Verifying…' : 'Verify Chain'}
                </button>
              </div>

              {/* Signed Steward Remediations (21 CFR Part 11) */}
              {signedRemediations.length > 0 && (
                <div className="border border-slate-200 dark:border-white/10 rounded-xl overflow-x-auto">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/10 font-bold text-slate-700 dark:text-slate-200">
                    Signed Steward Remediations ({signedRemediations.length})
                  </div>
                  <table className="w-full text-left">
                    <thead className="bg-slate-50/60 dark:bg-white/[0.02] text-slate-500 border-b border-slate-200 dark:border-white/10">
                      <tr>
                        <th className="py-2 px-3">Exception</th>
                        <th className="py-2 px-3">Product / Attr</th>
                        <th className="py-2 px-3">Decision</th>
                        <th className="py-2 px-3">Steward &amp; Role</th>
                        <th className="py-2 px-3">21 CFR Part 11 Justification</th>
                        <th className="py-2 px-3">Sealed At</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {signedRemediations.map((rem) => (
                        <tr key={rem.exception_id} className="bg-emerald-50/20">
                          <td className="py-2 px-3 font-mono font-semibold">{rem.exception_id}</td>
                          <td className="py-2 px-3">
                            <div className="font-semibold">{rem.brand_name || rem.catalog_number || rem.gtin || '—'}</div>
                            {rem.attribute && <div className="font-mono text-[10px] text-slate-500">{rem.attribute}</div>}
                          </td>
                          <td className="py-2 px-3">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              ✓ {rem.decision}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-semibold">{rem.actor}</div>
                            <div className="text-[10px] text-slate-500">{rem.role}</div>
                          </td>
                          <td className="py-2 px-3 max-w-xs text-slate-700 dark:text-slate-300">{rem.justification}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-500">{rem.decided_at}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="border border-slate-200 dark:border-white/10 rounded-xl overflow-x-auto">
                <div className="px-3 py-2 bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/10 font-bold text-slate-700 dark:text-slate-200">
                  Cryptographic Event Chain ({(workspace?.audit_events || []).length} events)
                </div>
                <table className="w-full text-left">
                  <thead className="bg-slate-50/60 dark:bg-white/[0.02] text-slate-500 border-b border-slate-200 dark:border-white/10">
                    <tr>
                      <th className="py-2 px-3">Event ID</th>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Actor</th>
                      <th className="py-2 px-3">SHA-256 Hash</th>
                      <th className="py-2 px-3">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {(workspace?.audit_events || []).map((evt) => (
                      <tr key={evt.event_id}>
                        <td className="py-2 px-3 font-mono">{evt.event_id}</td>
                        <td className="py-2 px-3 font-mono font-semibold">{evt.action}</td>
                        <td className="py-2 px-3">{evt.actor}</td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-500" title={evt.sha256_curr}>{evt.sha256_curr?.slice(0, 22)}...</td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-500">{evt.timestamp}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: UPLOADED SOURCES */}
          {activeTab === 'sources' && (
            <div className="space-y-3">
              {totalFiles === 0 ? (
                <div className="p-8 text-center text-slate-500">
                  No sources uploaded yet. Click any Upload node on the canvas to upload GUDID XML/CSV, SAP ERP, Veeva RIM, PLM, True North, or IFU PDF files.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(workspace?.sources || []).map((s) => (
                    <div key={s.source_id} className="p-3 rounded-xl border border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase text-[#2D55F5]">{s.source_type}</div>
                        <div className="font-mono font-semibold truncate">{s.filename}</div>
                        <div className="text-[11px] text-slate-500">{s.row_count} rows</div>
                      </div>
                      <button type="button" onClick={() => onDeleteSource(s.source_id, s.filename)} className="text-slate-400 hover:text-rose-600 cursor-pointer p-1">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  {(workspace?.ifu_documents || []).map((d) => (
                    <div key={d.doc_id} className="p-3 rounded-xl border border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase text-purple-600">IFU PDF / DOC</div>
                        <div className="font-mono font-semibold truncate">{d.filename}</div>
                        <div className="text-[11px] text-slate-500">{d.chunk_count} chunks · {Object.keys(d.claims || {}).length} claims</div>
                      </div>
                      <button type="button" onClick={() => onDeleteSource(d.doc_id, d.filename)} className="text-slate-400 hover:text-rose-600 cursor-pointer p-1">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Remediation Sign-Off Modal */}
      {remediateTarget && (
        <div className="fixed inset-0 z-[80] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await onDecideRemediation({
                exceptionId: remediateTarget.exception_id,
                decision: remDecision,
                actor: remActor,
                role: activeRole,
                justification: remJustification,
              });
              if (ok !== false) {
                setRemediateTarget(null);
                setRemJustification('');
              }
            }}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#18181C] border border-slate-200 dark:border-white/10 p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Steward Remediation — {remediateTarget.exception_id}
              </h3>
              <button type="button" onClick={() => setRemediateTarget(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">{remediateTarget.reason}</p>
            <label className="block">
              <span className="font-semibold">Decision</span>
              <select value={remDecision} onChange={(e) => setRemDecision(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900">
                <option value="APPROVE_GTIN_REISSUE">APPROVE_GTIN_REISSUE</option>
                <option value="SYNC_TO_RIM">SYNC_TO_RIM</option>
                <option value="WAIVE_WITH_RATIONALE">WAIVE_WITH_RATIONALE</option>
              </select>
            </label>
            <label className="block">
              <span className="font-semibold">Steward Name</span>
              <input type="text" value={remActor} onChange={(e) => setRemActor(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900" />
            </label>
            <label className="block">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">21 CFR Part 11 Justification *</span>
                <button
                  type="button"
                  disabled={busyAction === 'draft_justification'}
                  onClick={async () => {
                    if (!onDraftJustification || !remediateTarget) return;
                    const res = await onDraftJustification({
                      exceptionId: remediateTarget.exception_id,
                      decision: remDecision,
                      aiMode: globalAiMode,
                    });
                    if (res?.draft_justification) {
                      setRemJustification(res.draft_justification);
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg border border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {busyAction === 'draft_justification' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3 text-[#6D28D9]" />
                  )}
                  <span>{busyAction === 'draft_justification' ? 'Drafting…' : 'AI Draft Justification'}</span>
                </button>
              </div>
              <textarea rows={4} required value={remJustification} onChange={(e) => setRemJustification(e.target.value)} className="mt-1.5 w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900" placeholder="Document regulatory justification or click AI Draft Justification..." />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRemediateTarget(null)} className="px-4 py-2 rounded-full border text-xs font-semibold cursor-pointer">Cancel</button>
              <button type="submit" disabled={busyAction === 'remediate'} className="px-4 py-2 rounded-full bg-[#2D55F5] text-white text-xs font-semibold cursor-pointer">
                {busyAction === 'remediate' ? 'Saving...' : 'Sign & Seal'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
