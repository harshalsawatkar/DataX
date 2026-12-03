import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  Briefcase,
  GitBranch,
  Sparkles,
  ShieldCheck,
  Plus,
  Bookmark,
  History,
  X,
  Trash2,
  RotateCcw,
  Loader2,
  FlaskConical,
} from 'lucide-react';
import { useNavigation } from '../context/NavigationContext';
import { useToast } from '../context/ToastContext';
import { udiApi } from '../services/apiClient';
import UdiTemplateGallery from '../components/udi/UdiTemplateGallery';
import UdiBusinessWorkbench from '../components/udi/UdiBusinessWorkbench';
import UdiCanvasStudio from '../components/udi/UdiCanvasStudio';
import UdiTelemetryDrawer from '../components/udi/UdiTelemetryDrawer';

const UDI_ROLES = [
  'Compliance Controller',
  'Regulatory Data Steward',
  'Lead Data Engineer',
  'Read-Only Auditor',
];

export default function UdiGovernancePage() {
  const { navigateTo } = useNavigation();
  const toast = useToast();

  const [viewMode, setViewMode] = useState('gallery'); // 'gallery' | 'business' | 'canvas'
  const [pipelineName, setPipelineName] = useState('Full UDI Governance Lifecycle (RECOVER + PREVENT)');
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [activeConfigNodeId, setActiveConfigNodeId] = useState(null);

  const [isTelemetryOpen, setIsTelemetryOpen] = useState(false);
  const [telemetryTab, setTelemetryTab] = useState('recover');
  const [telemetryHeight, setTelemetryHeight] = useState(320);

  const [activeRole, setActiveRole] = useState('Compliance Controller');
  const [globalAiMode, setGlobalAiMode] = useState('smart_auto');
  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [saveAuditName, setSaveAuditName] = useState('');

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const ws = await udiApi.getWorkspace();
      setWorkspace(ws);
    } catch (err) {
      toast.error(err.message || 'Failed to load UDI workspace.', 'Workspace Error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const initRef = useRef(false);
  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;
    loadWorkspace();
  }, [loadWorkspace]);

  const handleSelectTemplate = (tmpl) => {
    setPipelineName(tmpl.name);
    setNodes((tmpl.nodes || []).map((n) => ({ ...n, config: { ...(n.config || {}) } })));
    setEdges((tmpl.edges || []).map((e) => ({ ...e })));
    setTelemetryTab(tmpl.mode === 'prevent' ? 'prevent' : 'recover');
    setViewMode('business');
    setIsTelemetryOpen(false);
    toast.success(
      `Opened "${tmpl.name}" in Business View. Drop your UDI files or load the Sample Evaluation Kit to begin.`,
      'Workspace Ready'
    );
  };

  const handleStartFromScratch = () => {
    setPipelineName('Custom UDI Governance Pipeline');
    setNodes([]);
    setEdges([]);
    setViewMode('canvas');
    setIsTelemetryOpen(false);
    toast.info('Click "Browse node library" or press Add Node to assemble your UDI flow.', 'Blank Canvas Ready');
  };

  const handleBuildWithAi = (generated) => {
    setPipelineName(generated.name || 'AI Generated UDI Pipeline');
    setNodes(generated.nodes || []);
    setEdges(generated.edges || []);
    setViewMode('canvas');
    setIsTelemetryOpen(false);
    toast.success(
      `Generated ${generated.nodes?.length || 0} connected UDI nodes. Click any Upload node to attach data.`,
      'AI Pipeline Constructed'
    );
  };

  const handleUploadUdiFile = async ({
    sourceType,
    fileName,
    contentBase64,
    parsedSheets = null,
    aiMode = globalAiMode,
    aiConfidenceThreshold = 0.85,
  }) => {
    setBusyAction('upload');
    try {
      const res = await udiApi.uploadSource({
        sourceType,
        fileName,
        contentBase64,
        parsedSheets,
        aiMode,
        aiConfidenceThreshold,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      setWorkspace(res.workspace);
      const ifuRoute = res?.ifu_document?.ai_routing?.route_decision;
      toast.success(
        `Ingested "${fileName}" into ${sourceType.toUpperCase()}${ifuRoute ? ` (${ifuRoute})` : ''}.`,
        'Source Uploaded'
      );
    } catch (err) {
      toast.error(err.message || `Failed to upload ${fileName}`, 'Upload Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleDeleteUdiSource = async (sourceId, filename) => {
    setBusyAction('delete');
    try {
      const res = await udiApi.deleteSource(sourceId);
      setWorkspace(res.workspace);
      toast.info(`Removed "${filename}" from workspace.`, 'Source Removed');
    } catch (err) {
      toast.error(err.message || 'Failed to delete source.', 'Delete Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleRunRecover = async ({
    targetMarket = 'ALL',
    fuzzyThreshold = 0.86,
    aiMode = globalAiMode,
    aiConfidenceThreshold = 0.85,
    nodeAiConfigs = null,
  } = {}) => {
    setBusyAction('recover');
    try {
      const res = await udiApi.runRecover({
        targetMarket,
        fuzzyThreshold,
        aiMode,
        aiConfidenceThreshold,
        nodeAiConfigs,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      await loadWorkspace();
      setTelemetryTab('recover');
      setIsTelemetryOpen(true);
      const route = res?.ai_telemetry?.route_decision;
      toast.success(
        `Matched ${res.total_matched_entities} entities · ${res.total_discrepancies} discrepancies (${res.gtin_reissue_count} GTIN re-issues)${route ? ` · AI: ${route}` : ''}.`,
        'RECOVER Complete'
      );
    } catch (err) {
      toast.error(err.message || 'RECOVER reconciliation failed.', 'RECOVER Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleRunPrevent = async ({
    targetMarket = 'US_FDA',
    strictnessMode = 'STRICT',
    aiMode = globalAiMode,
    aiConfidenceThreshold = 0.85,
    nodeAiConfigs = null,
  } = {}) => {
    setBusyAction('prevent');
    try {
      const res = await udiApi.runPreventGate({
        targetMarket,
        strictnessMode,
        aiMode,
        aiConfidenceThreshold,
        nodeAiConfigs,
        actor: 'Regulatory Data Steward',
      });
      await loadWorkspace();
      setTelemetryTab('prevent');
      setIsTelemetryOpen(true);
      const route = res?.ai_telemetry?.route_decision;
      toast.success(
        `Verdict: ${res.overall_verdict} · Readiness Score: ${res.readiness_score_pct}% (${res.total_products_evaluated} products)${route ? ` · AI: ${route}` : ''}.`,
        'PREVENT Stop-Gate Complete'
      );
    } catch (err) {
      toast.error(err.message || 'PREVENT readiness gate failed.', 'PREVENT Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleSynthesizeRule = async ({ regulatoryText, targetMarket = 'US_FDA', aiMode = globalAiMode }) => {
    setBusyAction('synthesize_rule');
    try {
      const res = await udiApi.synthesizeRule({
        regulatoryText,
        targetMarket,
        aiMode,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      const eng = res?.ai_telemetry?.engine_used || 'deterministic_parser';
      toast.success(
        `Drafted rule ${res.draft_rule?.rule_id} (${res.draft_rule?.impact}) via ${eng}. Review and approve to append.`,
        'AI Rule Draft Ready'
      );
      return res;
    } catch (err) {
      toast.error(err.message || 'Failed to synthesize UDI rule.', 'Rule Synthesis Error');
      return null;
    } finally {
      setBusyAction('');
    }
  };

  const handleDraftJustification = async ({ exceptionId, decision, aiMode = globalAiMode }) => {
    setBusyAction('draft_justification');
    try {
      const res = await udiApi.draftJustification({
        exceptionId,
        decision,
        aiMode,
        actor: 'Regulatory Data Steward',
      });
      const eng = res?.ai_telemetry?.engine_used || 'deterministic_template';
      toast.info(`Drafted 21 CFR Part 11 rationale via ${eng}. Review before signing.`, 'AI Copilot Draft Ready');
      return res;
    } catch (err) {
      toast.error(err.message || 'Failed to draft justification.', 'Copilot Error');
      return null;
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveRules = async ({ decisionRules, trueNorthMatrix }) => {
    setBusyAction('save_rules');
    try {
      const res = await udiApi.updateRules({
        decisionRules,
        trueNorthMatrix,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      setWorkspace(res.workspace);
      toast.success('Updated UDI Decision Rules & True North Authority Matrix.', 'Configuration Saved');
    } catch (err) {
      toast.error(err.message || 'Failed to save UDI rules.', 'Save Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleVerifyChain = async () => {
    setBusyAction('verify_chain');
    try {
      const ws = await udiApi.getWorkspace();
      setWorkspace(ws);
      const av = ws?.audit_verification || {};
      if (av.valid !== false) {
        toast.success(
          `SHA-256 Merkle Chain intact: ${av.verified_events ?? av.total_events ?? 0} verified block(s), 0 tampering detected.`,
          'Merkle Chain Verified'
        );
      } else {
        toast.error(
          `Tampering detected in ${av.tampered_events || 1} audit block(s)!`,
          'Audit Integrity Alert'
        );
      }
      return ws;
    } catch (err) {
      toast.error(err.message || 'Failed to verify Merkle audit ledger.', 'Verification Error');
      return null;
    } finally {
      setBusyAction('');
    }
  };

  const handleDecideRemediation = async ({ exceptionId, decision, actor, role, justification }) => {
    setBusyAction('remediate');
    try {
      const res = await udiApi.decideRemediation({
        exceptionId,
        decision,
        actor,
        role,
        justification,
      });
      setWorkspace(res.workspace);
      toast.success(`Signed & sealed ${decision} for ${exceptionId} in Merkle Audit Ledger.`, 'Remediation Sealed');
      return true;
    } catch (err) {
      toast.error(err.message || 'Failed to record remediation.', 'Remediation Error');
      return false;
    } finally {
      setBusyAction('');
    }
  };

  const handleRunFullAudit = async () => {
    setBusyAction('full_audit');
    try {
      const nodeAiConfigs = {};
      for (const n of nodes) {
        nodeAiConfigs[n.id] = {
          nodeType: n.type,
          title: n.title,
          aiEnabled: n.config?.aiEnabled !== false,
          aiMode: n.config?.aiMode || globalAiMode || 'smart_auto',
          aiConfidenceThreshold: Number(n.config?.aiConfidenceThreshold ?? 0.85),
        };
      }
      const res = await udiApi.runFullAudit({
        targetMarket: 'ALL',
        preventMarket: 'US_FDA',
        strictnessMode: 'STRICT',
        fuzzyThreshold: 0.86,
        aiMode: globalAiMode,
        aiConfidenceThreshold: 0.85,
        nodeAiConfigs,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      if (res?.workspace) {
        setWorkspace(res.workspace);
      } else {
        await loadWorkspace();
      }
      const sum = res?.audit_summary || {};
      toast.success(
        `Full Audit complete: ${sum.total_discrepancies ?? 0} discrepancies (${sum.gtin_reissue_count ?? 0} GTIN re-issues) · PREVENT: ${sum.prevent_verdict || 'N/A'}.`,
        'Full UDI Audit Complete'
      );
    } catch (err) {
      toast.error(err.message || 'Full UDI audit failed.', 'Audit Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleLoadSampleKit = async () => {
    setBusyAction('sample_kit');
    try {
      const res = await udiApi.loadSampleKit({
        aiMode: globalAiMode,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      setWorkspace(res.workspace);
      toast.info(
        'Loaded 4-file Evaluation Sample MedTech Kit (synthetic demonstration data). Click "Run Full UDI Audit" to inspect.',
        'Evaluation Sample Kit Loaded'
      );
    } catch (err) {
      toast.error(err.message || 'Failed to load Evaluation Sample Kit.', 'Sample Kit Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleResetWorkspace = async () => {
    setBusyAction('reset');
    try {
      const res = await udiApi.resetWorkspace({
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      setWorkspace(res.workspace);
      toast.info('Workspace cleared. Drop your own UDI extracts to start a fresh audit.', 'Workspace Cleared');
    } catch (err) {
      toast.error(err.message || 'Failed to clear workspace.', 'Reset Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveAuditHistory = async (customName = '') => {
    setBusyAction('save_history');
    try {
      const res = await udiApi.saveHistory({
        name: customName.trim() || undefined,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      setWorkspace(res.workspace);
      setIsSaveModalOpen(false);
      setSaveAuditName('');
      toast.success(`Saved "${res.snapshot?.name || 'UDI Audit'}" to Audit History.`, 'Audit Saved');
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not save audit to history.', 'Save Error');
      return false;
    } finally {
      setBusyAction('');
    }
  };

  const handleNewAudit = async () => {
    const hasActiveData =
      (workspace?.sources?.length || 0) > 0 ||
      (workspace?.ifu_documents?.length || 0) > 0 ||
      Boolean(workspace?.last_recover_run) ||
      Boolean(workspace?.last_prevent_run);

    setBusyAction('new_audit');
    try {
      if (hasActiveData) {
        await udiApi.saveHistory({
          actor: 'Regulatory Data Steward',
          role: activeRole,
        });
      }
      const res = await udiApi.resetWorkspace({
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      setWorkspace(res.workspace);
      toast.success(
        hasActiveData
          ? 'Previous audit archived to History. Fresh empty pipeline is ready for new files.'
          : 'Fresh empty UDI pipeline is ready for new files.',
        'New UDI Audit Ready'
      );
    } catch (err) {
      toast.error(err.message || 'Failed to start new audit.', 'New Audit Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleRestoreHistory = async (snapshotId, name) => {
    setBusyAction('restore_history');
    try {
      const res = await udiApi.restoreHistory(snapshotId, {
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      setWorkspace(res.workspace);
      setIsHistoryOpen(false);
      toast.success(`Restored "${name}" into the active workspace.`, 'Audit Restored');
    } catch (err) {
      toast.error(err.message || 'Failed to restore audit snapshot.', 'Restore Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleDeleteHistory = async (snapshotId) => {
    setBusyAction('delete_history');
    try {
      const res = await udiApi.deleteHistory(snapshotId);
      setWorkspace(res.workspace);
      toast.info('Removed snapshot from Audit History.', 'History Deleted');
    } catch (err) {
      toast.error(err.message || 'Failed to delete history snapshot.', 'Delete Error');
    } finally {
      setBusyAction('');
    }
  };

  const auditHistory = workspace?.audit_history || [];
  const hasActivePipelineData =
    (workspace?.sources?.length || 0) > 0 ||
    (workspace?.ifu_documents?.length || 0) > 0 ||
    Boolean(workspace?.last_recover_run) ||
    Boolean(workspace?.last_prevent_run);

  return (
    <>
      {viewMode === 'gallery' ? (
        <UdiTemplateGallery
          onSelectTemplate={handleSelectTemplate}
          onStartFromScratch={handleStartFromScratch}
          onBuildWithAi={handleBuildWithAi}
          onBackToWorkflows={() => navigateTo('workflows')}
        />
      ) : viewMode === 'business' ? (
        <div className="h-[var(--studio-content-height,calc(100vh-4rem))] w-full flex flex-col overflow-hidden bg-[#F8FAFC] dark:bg-[#0E1015] font-sans">
          {/* Clean Top Mode Bar */}
          <div className="w-full bg-white dark:bg-[#18181C] border-b border-[#E3E6EE] dark:border-white/[0.08] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0 z-30">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setViewMode('gallery')}
                className="w-8 h-8 rounded-full border border-[#E3E6EE] dark:border-white/[0.1] hover:bg-slate-50 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
                title="Back to UDI Templates"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-[#0A0F1F] dark:text-white truncate">
                  {pipelineName}
                </h2>
              </div>
            </div>

            {/* Segmented Mode Switcher: Business View | Pipeline Architect */}
            <div className="inline-flex items-center rounded-full bg-slate-100 dark:bg-white/10 p-0.5 border border-slate-200 dark:border-white/10">
              <button
                type="button"
                onClick={() => setViewMode('business')}
                className="px-3.5 py-1 rounded-full text-xs font-bold bg-white dark:bg-[#18181C] text-[#2D55F5] shadow-2xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Briefcase className="w-3.5 h-3.5" />
                Business View
              </button>
              <button
                type="button"
                onClick={() => setViewMode('canvas')}
                className="px-3.5 py-1 rounded-full text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" />
                Pipeline Architect
              </button>
            </div>

            {/* Compact Right Controls: + New Audit, Save, History, Smart AI, Role */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                disabled={busyAction === 'new_audit'}
                onClick={handleNewAudit}
                className="px-3 py-1.5 rounded-full bg-[#0A0F1F] dark:bg-white hover:opacity-90 text-white dark:text-[#0A0F1F] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                title="Archive current results to History and empty the pipeline for a new audit"
              >
                {busyAction === 'new_audit' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>New Audit</span>
              </button>

              {hasActivePipelineData && (
                <button
                  type="button"
                  disabled={busyAction === 'save_history'}
                  onClick={() => setIsSaveModalOpen(true)}
                  className="px-3 py-1.5 rounded-full border border-slate-200 dark:border-white/15 bg-white dark:bg-[#18181C] hover:bg-slate-50 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  title="Save current pipeline & results to History"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#2D55F5]" />
                  <span>Save</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsHistoryOpen(true)}
                className="px-3 py-1.5 rounded-full border border-slate-200 dark:border-white/15 bg-white dark:bg-[#18181C] hover:bg-slate-50 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                title="Open saved UDI Audit History"
              >
                <History className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                <span>History</span>
                {auditHistory.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-blue-50 text-[#2D55F5]">
                    {auditHistory.length}
                  </span>
                )}
              </button>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-purple-200 bg-purple-50/70 dark:bg-purple-950/30 text-purple-900 dark:text-purple-200">
                <Sparkles className="w-3.5 h-3.5 text-[#6D28D9]" />
                <select
                  value={globalAiMode}
                  onChange={(e) => setGlobalAiMode(e.target.value)}
                  className="bg-transparent font-semibold text-[11px] focus:outline-none cursor-pointer"
                  title="Smart AI Execution Mode"
                >
                  <option value="smart_auto">Smart Auto AI</option>
                  <option value="deterministic">Deterministic</option>
                  <option value="deep_llm">Deep AI (LLM)</option>
                </select>
              </div>
              <div className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-200 dark:border-white/15 bg-white dark:bg-[#18181C]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#2D55F5]" />
                <select
                  value={activeRole}
                  onChange={(e) => setActiveRole(e.target.value)}
                  className="bg-transparent font-semibold text-[11px] focus:outline-none cursor-pointer"
                >
                  {UDI_ROLES.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <UdiBusinessWorkbench
            workspace={workspace}
            activeRole={activeRole}
            globalAiMode={globalAiMode}
            busyAction={busyAction}
            onUploadUdiFile={handleUploadUdiFile}
            onDeleteUdiSource={handleDeleteUdiSource}
            onResetWorkspace={handleResetWorkspace}
            onLoadSampleKit={handleLoadSampleKit}
            onRunFullAudit={handleRunFullAudit}
            onDecideRemediation={handleDecideRemediation}
            onDraftJustification={handleDraftJustification}
            onSaveRules={handleSaveRules}
            onSynthesizeRule={handleSynthesizeRule}
            onVerifyChain={handleVerifyChain}
          />
        </div>
      ) : (
        <div className="h-[var(--studio-content-height,calc(100vh-4rem))] w-full flex flex-col overflow-hidden bg-[#F8FAFC] dark:bg-[#0E1015] font-sans">
          <UdiCanvasStudio
            pipelineName={pipelineName}
            nodes={nodes}
            edges={edges}
            onNodesChange={setNodes}
            onEdgesChange={setEdges}
            onApplyAiDraft={handleBuildWithAi}
            onOpenTemplateGallery={() => setViewMode('gallery')}
            onSwitchToBusinessView={() => setViewMode('business')}
            workspace={workspace}
            activeRole={activeRole}
            onRoleChange={setActiveRole}
            globalAiMode={globalAiMode}
            onGlobalAiModeChange={(nextMode) => {
              setGlobalAiMode(nextMode);
              const labels = {
                smart_auto: 'Smart Auto (Deterministic first, escalates on ambiguity)',
                deterministic: 'Deterministic Only (0 LLM calls)',
                deep_llm: 'Deep AI (Governed LLM Gateway enabled)',
              };
              toast.info(`Global UDI AI Mode set to ${labels[nextMode] || nextMode}.`, 'AI Routing Updated');
            }}
            onUploadUdiFile={handleUploadUdiFile}
            onDeleteUdiSource={handleDeleteUdiSource}
            onRunRecover={handleRunRecover}
            onRunPrevent={handleRunPrevent}
            onOpenTelemetryTab={(tabId) => {
              setTelemetryTab(tabId);
              setIsTelemetryOpen(true);
            }}
            isTelemetryOpen={isTelemetryOpen}
            onToggleTelemetry={() => setIsTelemetryOpen((v) => !v)}
            busyAction={busyAction}
            loading={loading}
            onNotify={({ type = 'info', title = '', message = '' }) => {
              toast[type]?.(message, title) || toast.info(message, title);
            }}
            activeConfigNodeId={activeConfigNodeId}
            onSetActiveConfigNodeId={setActiveConfigNodeId}
          />

          <UdiTelemetryDrawer
            isOpen={isTelemetryOpen}
            onClose={() => setIsTelemetryOpen(false)}
            activeTab={telemetryTab}
            onChangeTab={setTelemetryTab}
            height={telemetryHeight}
            onHeightChange={setTelemetryHeight}
            workspace={workspace}
            activeRole={activeRole}
            globalAiMode={globalAiMode}
            onRefreshWorkspace={handleVerifyChain}
            onDeleteSource={handleDeleteUdiSource}
            onSaveRules={handleSaveRules}
            onSynthesizeRule={handleSynthesizeRule}
            onDecideRemediation={handleDecideRemediation}
            onDraftJustification={handleDraftJustification}
            busyAction={busyAction}
          />
        </div>
      )}

      {/* Save Audit to History Modal */}
      {isSaveModalOpen && (
        <div
          className="fixed inset-0 z-[85] bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 font-sans"
          onClick={() => setIsSaveModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveAuditHistory(saveAuditName);
            }}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#18181C] border border-slate-200 dark:border-white/10 p-5 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0A0F1F] dark:text-white flex items-center gap-1.5">
                <Bookmark className="w-4 h-4 text-[#2D55F5]" />
                Save Current Audit to History
              </h3>
              <button type="button" onClick={() => setIsSaveModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-200">Audit Name (optional)</span>
              <input
                type="text"
                autoFocus
                value={saveAuditName}
                onChange={(e) => setSaveAuditName(e.target.value)}
                placeholder="e.g. Q4 2026 NeuroShield FDA GUDID Reconciliation"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-900"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setIsSaveModalOpen(false)} className="px-4 py-2 rounded-full border font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction === 'save_history'}
                className="px-4 py-2 rounded-full bg-[#2D55F5] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {busyAction === 'save_history' ? 'Saving…' : 'Save Snapshot'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Saved Audit History Slide-Over Drawer */}
      {isHistoryOpen && (
        <div
          className="fixed inset-0 z-[85] bg-slate-900/35 backdrop-blur-xs flex justify-end font-sans"
          onClick={() => setIsHistoryOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-[#18181C] h-full shadow-2xl border-l border-slate-200 dark:border-white/10 flex flex-col text-xs"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#0A0F1F] dark:text-white flex items-center gap-1.5">
                  <History className="w-4 h-4 text-[#2D55F5]" />
                  Saved UDI Audit History ({auditHistory.length})
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Restore any previous pipeline, uploaded files, and sign-offs in one click.
                </p>
              </div>
              <button type="button" onClick={() => setIsHistoryOpen(false)} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {auditHistory.length === 0 ? (
                <div className="py-12 text-center text-slate-500 space-y-2">
                  <History className="w-7 h-7 mx-auto text-slate-300" />
                  <div className="font-semibold text-slate-700 dark:text-slate-300">No saved audits yet</div>
                  <p className="text-[11px] max-w-xs mx-auto">
                    Click <strong>Save</strong> to bookmark the current audit, or click <strong>+ New Audit</strong> to automatically archive it before starting fresh.
                  </p>
                </div>
              ) : (
                auditHistory.map((item) => (
                  <div
                    key={item.snapshot_id}
                    className="p-3.5 rounded-2xl border border-slate-200 dark:border-white/10 bg-[#F8FAFC] dark:bg-white/[0.02] space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-[#0A0F1F] dark:text-white truncate">{item.name}</div>
                        <div className="text-[10px] font-mono text-slate-500 mt-0.5">{item.saved_at}</div>
                      </div>
                      {item.is_sample_kit && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1 shrink-0">
                          <FlaskConical className="w-2.5 h-2.5" />
                          Sample
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <span>{item.file_count} files</span>
                      <span>·</span>
                      <span>${Number(item.open_exposure_usd || 0).toLocaleString()} open</span>
                      <span>·</span>
                      <span>{item.signed_discrepancies}/{item.total_discrepancies} signed</span>
                      {item.prevent_verdict && (
                        <>
                          <span>·</span>
                          <span className="font-semibold">{item.prevent_verdict}</span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-white/10">
                      <button
                        type="button"
                        disabled={busyAction === 'delete_history'}
                        onClick={() => handleDeleteHistory(item.snapshot_id)}
                        className="text-slate-400 hover:text-rose-600 inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === 'restore_history'}
                        onClick={() => handleRestoreHistory(item.snapshot_id, item.name)}
                        className="px-3.5 py-1.5 rounded-full bg-[#2D55F5] hover:bg-[#1E44D6] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Open / Restore
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
