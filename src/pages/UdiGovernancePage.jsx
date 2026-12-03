import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigation } from '../context/NavigationContext';
import { useToast } from '../context/ToastContext';
import { udiApi } from '../services/apiClient';
import UdiTemplateGallery from '../components/udi/UdiTemplateGallery';
import UdiCanvasStudio from '../components/udi/UdiCanvasStudio';
import UdiTelemetryDrawer from '../components/udi/UdiTelemetryDrawer';

export default function UdiGovernancePage() {
  const { navigateTo } = useNavigation();
  const toast = useToast();

  const [viewMode, setViewMode] = useState('gallery'); // 'gallery' | 'canvas'
  const [pipelineName, setPipelineName] = useState('UDI Governance Pipeline');
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [activeConfigNodeId, setActiveConfigNodeId] = useState(null);

  const [isTelemetryOpen, setIsTelemetryOpen] = useState(false);
  const [telemetryTab, setTelemetryTab] = useState('recover');
  const [telemetryHeight, setTelemetryHeight] = useState(320);

  const [activeRole, setActiveRole] = useState('Compliance Controller');
  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState('');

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
    setViewMode('canvas');
    setIsTelemetryOpen(false);
    toast.success(
      `Opened "${tmpl.name}". Click any upload node to attach your GUDID, SAP, Veeva, PLM, or IFU files.`,
      'Template Loaded'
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

  const handleUploadUdiFile = async ({ sourceType, fileName, contentBase64, parsedSheets = null }) => {
    setBusyAction('upload');
    try {
      const res = await udiApi.uploadSource({
        sourceType,
        fileName,
        contentBase64,
        parsedSheets,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      setWorkspace(res.workspace);
      toast.success(`Ingested "${fileName}" into ${sourceType.toUpperCase()}.`, 'Source Uploaded');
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

  const handleRunRecover = async ({ targetMarket = 'ALL', fuzzyThreshold = 0.86 } = {}) => {
    setBusyAction('recover');
    try {
      const res = await udiApi.runRecover({
        targetMarket,
        fuzzyThreshold,
        actor: 'Regulatory Data Steward',
        role: activeRole,
      });
      await loadWorkspace();
      setTelemetryTab('recover');
      setIsTelemetryOpen(true);
      toast.success(
        `Matched ${res.total_matched_entities} entities · ${res.total_discrepancies} discrepancies (${res.gtin_reissue_count} GTIN re-issues).`,
        'RECOVER Complete'
      );
    } catch (err) {
      toast.error(err.message || 'RECOVER reconciliation failed.', 'RECOVER Error');
    } finally {
      setBusyAction('');
    }
  };

  const handleRunPrevent = async ({ targetMarket = 'US_FDA', strictnessMode = 'STRICT' } = {}) => {
    setBusyAction('prevent');
    try {
      const res = await udiApi.runPreventGate({
        targetMarket,
        strictnessMode,
        actor: 'Regulatory Data Steward',
      });
      await loadWorkspace();
      setTelemetryTab('prevent');
      setIsTelemetryOpen(true);
      toast.success(
        `Verdict: ${res.overall_verdict} · Readiness Score: ${res.readiness_score_pct}% (${res.total_products_evaluated} products).`,
        'PREVENT Stop-Gate Complete'
      );
    } catch (err) {
      toast.error(err.message || 'PREVENT readiness gate failed.', 'PREVENT Error');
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

  return (
    <>
      {viewMode === 'gallery' ? (
        <UdiTemplateGallery
          onSelectTemplate={handleSelectTemplate}
          onStartFromScratch={handleStartFromScratch}
          onBuildWithAi={handleBuildWithAi}
          onBackToWorkflows={() => navigateTo('workflows')}
        />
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
            workspace={workspace}
            activeRole={activeRole}
            onRoleChange={setActiveRole}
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
            onRefreshWorkspace={handleVerifyChain}
            onDeleteSource={handleDeleteUdiSource}
            onSaveRules={handleSaveRules}
            onDecideRemediation={handleDecideRemediation}
            busyAction={busyAction}
          />
        </div>
      )}
    </>
  );
}
