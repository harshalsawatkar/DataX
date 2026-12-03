import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Check,
  X,
  Move,
  Hand,
  Maximize2,
  Sparkles,
  GitBranch,
  Play,
  Plus,
  Upload,
  ShieldCheck,
  PanelBottom,
  Send,
  Database,
  Loader2,
  Trash2,
  ArrowRight,
  FileText,
} from 'lucide-react';
import AddNodeCatalogModal from '../cleanflow/modals/AddNodeCatalogModal';
import UdiNodeConfigModal from './UdiNodeConfigModal';
import { synthesizeUdiPipelineFromPrompt } from './UdiTemplateGallery';

import sourceIcon from '../../assets/icons/source.png';
import targetIcon from '../../assets/icons/target.png';
import quarantineIcon from '../../assets/icons/quarantine.png';
import connectIcon from '../../assets/icons/connect.png';
import sandboxIcon from '../../assets/icons/sandbox.png';
import liveIcon from '../../assets/icons/live.png';
import packIcon from '../../assets/icons/pack.png';

const UDI_RBAC_ROLES = [
  'Compliance Controller',
  'Regulatory Data Steward',
  'Lead Data Engineer',
  'Read-Only Auditor',
];

const GLOBAL_AI_MODES = [
  { id: 'smart_auto', label: 'Smart Auto', title: 'Deterministic first; escalates to LLM only when ambiguous' },
  { id: 'deterministic', label: 'Deterministic', title: '100% deterministic rules only (0 LLM calls)' },
  { id: 'deep_llm', label: 'Deep AI', title: 'Always invoke governed LLM Gateway for enrichment & advisories' },
];

export default function UdiCanvasStudio({
  pipelineName,
  nodes = [],
  edges = [],
  onNodesChange,
  onEdgesChange,
  onApplyAiDraft,
  onOpenTemplateGallery,
  onSwitchToBusinessView,
  workspace,
  activeRole,
  onRoleChange,
  globalAiMode = 'smart_auto',
  onGlobalAiModeChange,
  onUploadUdiFile,
  onDeleteUdiSource,
  onRunRecover,
  onRunPrevent,
  onOpenTelemetryTab,
  isTelemetryOpen,
  onToggleTelemetry,
  busyAction,
  loading,
  onNotify,
  activeConfigNodeId,
  onSetActiveConfigNodeId,
}) {
  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 24, y: 18 });
  const [activeTool, setActiveTool] = useState('move');
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0 });
  const canvasRef = useRef(null);

  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState(null);
  const [draggingNodeId, setDraggingNodeId] = useState(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const dragMovedRef = useRef(false);
  const [drawingEdge, setDrawingEdge] = useState(null);

  const [isAddNodeModalOpen, setIsAddNodeModalOpen] = useState(false);
  const [addNodeSearch, setAddNodeSearch] = useState('');
  const [isRoleDropdownOpen, setIsRoleDropdownOpen] = useState(false);
  const [isAiArchitectOpen, setIsAiArchitectOpen] = useState(false);
  const [aiInput, setAiInput] = useState('');

  const [isSimulatingRun, setIsSimulatingRun] = useState(false);
  const [simStage, setSimStage] = useState(0);
  const [simElapsedMs, setSimElapsedMs] = useState(0);

  const sources = workspace?.sources || [];
  const ifuDocs = workspace?.ifu_documents || [];
  const recoverRun = workspace?.last_recover_run || null;
  const preventRun = workspace?.last_prevent_run || null;
  const totalArtifacts = sources.length + ifuDocs.length;
  const totalRecords = workspace?.total_structured_records || 0;

  const activeConfigNode = useMemo(
    () => nodes.find((n) => n.id === activeConfigNodeId) || null,
    [nodes, activeConfigNodeId]
  );

  const handleFitToWindow = useCallback(() => {
    const el = canvasRef.current;
    if (!el || nodes.length === 0) return;
    const rect = el.getBoundingClientRect();
    const minX = Math.min(...nodes.map((n) => n.x));
    const maxX = Math.max(...nodes.map((n) => n.x + 215));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxY = Math.max(...nodes.map((n) => n.y + 150));
    const graphW = Math.max(400, maxX - minX + 100);
    const graphH = Math.max(260, maxY - minY + 110);
    const nextZoom = Math.min(1.05, Math.max(0.55, Math.min(rect.width / graphW, rect.height / graphH)));
    const nextPanX = Math.round((rect.width - graphW * nextZoom) / 2 - minX * nextZoom + 24);
    const nextPanY = Math.round((rect.height - graphH * nextZoom) / 2 - minY * nextZoom + 12);
    setZoom(Math.round(nextZoom * 100) / 100);
    setPan({ x: nextPanX, y: Math.max(12, nextPanY) });
  }, [nodes]);

  useEffect(() => {
    if (nodes.length > 0) {
      const timer = setTimeout(() => handleFitToWindow(), 100);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [nodes.length, handleFitToWindow]);

  const handleAddNodeFromCatalog = (item) => {
    const newId = `udi-node-${item.type}-${Date.now()}`;
    const lastNode = nodes[nodes.length - 1];
    const nextX = lastNode ? Math.min(1300, lastNode.x + 275) : 70;
    const nextY = lastNode ? lastNode.y : 120;

    const newNode = {
      id: newId,
      type: item.type,
      kind: item.type === 'file_upload' ? 'file_upload' : item.type,
      title: item.name.length > 26 ? `${item.name.slice(0, 26)}…` : item.name,
      system: item.system || item.name,
      x: nextX,
      y: nextY,
      config: { udiSourceType: 'sap_erp', targetMarket: 'ALL', strictnessMode: 'STRICT' },
    };

    onNodesChange([...nodes, newNode]);
    if (lastNode && item.type !== 'file_upload' && item.type !== 'source' && lastNode.type !== 'target' && lastNode.type !== 'quarantine') {
      onEdgesChange([...edges, { id: `e-${lastNode.id}-${newId}`, from: lastNode.id, to: newId }]);
    }
    setSelectedNodeId(newId);
    setIsAddNodeModalOpen(false);
    setAddNodeSearch('');
    onSetActiveConfigNodeId(newId);
  };

  const handleUpdateNode = (nodeId, patch) => {
    onNodesChange(nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)));
  };

  const handleDeleteNode = (nodeId) => {
    onNodesChange(nodes.filter((n) => n.id !== nodeId));
    onEdgesChange(edges.filter((e) => e.from !== nodeId && e.to !== nodeId));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    if (activeConfigNodeId === nodeId) onSetActiveConfigNodeId(null);
  };

  const handleDeleteEdge = (edgeId) => {
    onEdgesChange(edges.filter((e) => e.id !== edgeId));
    setSelectedEdgeId(null);
  };

  const handleCanvasMouseDown = (e) => {
    if (e.target.closest('.workflow-node-card')) return;
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setIsPanning(true);
    panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
  };

  const handleNodeMouseDown = (e, nodeId) => {
    if (activeTool === 'pan') return;
    e.stopPropagation();
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) return;
    setSelectedNodeId(nodeId);
    setDraggingNodeId(nodeId);
    dragMovedRef.current = false;
    dragOffsetRef.current = {
      x: e.clientX / zoom - node.x,
      y: e.clientY / zoom - node.y,
    };
  };

  const handleStartEdge = (e, nodeId) => {
    e.stopPropagation();
    const node = nodes.find((n) => n.id === nodeId);
    if (!node || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const startX = node.x + 215;
    const startY = node.y + 72;
    const curX = (e.clientX - rect.left - pan.x) / zoom;
    const curY = (e.clientY - rect.top - pan.y) / zoom;
    setDrawingEdge({ fromId: nodeId, startX, startY, currentX: curX, currentY: curY });
  };

  const handleCompleteEdge = (e, targetId) => {
    e.stopPropagation();
    if (!drawingEdge || drawingEdge.fromId === targetId) {
      setDrawingEdge(null);
      return;
    }
    const exists = edges.some((ed) => ed.from === drawingEdge.fromId && ed.to === targetId);
    if (!exists) {
      onEdgesChange([...edges, { id: `e-${drawingEdge.fromId}-${targetId}-${Date.now()}`, from: drawingEdge.fromId, to: targetId }]);
    }
    setDrawingEdge(null);
  };

  useEffect(() => {
    const onMove = (e) => {
      if (isPanning) {
        setPan({ x: e.clientX - panStartRef.current.x, y: e.clientY - panStartRef.current.y });
      } else if (draggingNodeId) {
        dragMovedRef.current = true;
        const nextX = Math.round(e.clientX / zoom - dragOffsetRef.current.x);
        const nextY = Math.round(e.clientY / zoom - dragOffsetRef.current.y);
        onNodesChange(nodes.map((n) => (n.id === draggingNodeId ? { ...n, x: nextX, y: nextY } : n)));
      } else if (drawingEdge && canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        setDrawingEdge((prev) =>
          prev
            ? {
                ...prev,
                currentX: (e.clientX - rect.left - pan.x) / zoom,
                currentY: (e.clientY - rect.top - pan.y) / zoom,
              }
            : null
        );
      }
    };
    const onUp = () => {
      setIsPanning(false);
      setDraggingNodeId(null);
      if (drawingEdge) setDrawingEdge(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isPanning, draggingNodeId, drawingEdge, nodes, onNodesChange, pan.x, pan.y, zoom]);

  const buildNodeAiConfigs = useCallback(() => {
    const map = {};
    for (const n of nodes) {
      map[n.id] = {
        nodeType: n.type,
        title: n.title,
        aiEnabled: n.config?.aiEnabled !== false,
        aiMode: n.config?.aiMode || globalAiMode || 'smart_auto',
        aiConfidenceThreshold: Number(n.config?.aiConfidenceThreshold ?? 0.85),
      };
    }
    return map;
  }, [nodes, globalAiMode]);

  const executeCanvasMode = async (mode) => {
    setIsSimulatingRun(true);
    setSimStage(1);
    setSimElapsedMs(0);
    const startTs = Date.now();
    const ticker = setInterval(() => setSimElapsedMs(Date.now() - startTs), 80);

    try {
      await new Promise((r) => setTimeout(r, 240));
      setSimStage(2);
      const nodeAiConfigs = buildNodeAiConfigs();
      const ruleNode = nodes.find((n) => n.type === 'rules' || n.type === 'rag');
      const targetMarket = ruleNode?.config?.targetMarket || (mode === 'recover' ? 'ALL' : 'US_FDA');
      const strictnessMode = ruleNode?.config?.strictnessMode || 'STRICT';
      const fuzzyThreshold = Number(ruleNode?.config?.fuzzyThreshold || 0.86);
      const aiConfidenceThreshold = Number(ruleNode?.config?.aiConfidenceThreshold ?? 0.85);

      if (mode === 'recover') {
        await onRunRecover({
          targetMarket,
          fuzzyThreshold,
          aiMode: globalAiMode,
          aiConfidenceThreshold,
          nodeAiConfigs,
        });
      } else {
        await onRunPrevent({
          targetMarket: targetMarket === 'ALL' ? 'US_FDA' : targetMarket,
          strictnessMode,
          aiMode: globalAiMode,
          aiConfidenceThreshold,
          nodeAiConfigs,
        });
      }
      setSimStage(3);
      await new Promise((r) => setTimeout(r, 220));
      setSimStage(4);
      await new Promise((r) => setTimeout(r, 180));
      onOpenTelemetryTab(mode);
    } finally {
      clearInterval(ticker);
      setIsSimulatingRun(false);
      setSimStage(0);
    }
  };

  const getNode = (id) => nodes.find((n) => n.id === id);

  const isNodeStageActive = (node) => {
    if (!isSimulatingRun) return false;
    if (simStage === 1) return node.type === 'file_upload' || node.type === 'source';
    if (simStage === 2) return node.type === 'rules' || node.type === 'rag';
    if (simStage === 3) return node.type === 'conditional' || node.type === 'router' || node.type === 'hitl';
    if (simStage === 4) return node.type === 'target' || node.type === 'quarantine';
    return false;
  };

  const getNodeMeta = (node, idx) => {
    const active = isNodeStageActive(node);
    const roleType = node.config?.udiSourceType || 'sap_erp';
    const matchingSrc =
      roleType === 'ifu_pdf'
        ? ifuDocs
        : sources.filter((s) => s.source_type === roleType);

    const meta = {
      index: idx + 1,
      category: 'Node',
      statusText: active ? 'Running…' : 'Ready',
      statusClass: active
        ? 'bg-[#EBF0FF] text-[#2D55F5] border-[#2D55F5]/30 animate-pulse'
        : 'bg-slate-100 text-slate-600 border-slate-200',
      dotClass: active ? 'bg-[#2D55F5] animate-ping' : 'bg-slate-400',
      subtitle: node.system || 'Click to configure',
      specs: [],
    };

    if (node.type === 'file_upload' || node.type === 'source') {
      meta.category = roleType === 'ifu_pdf' ? 'IFU Doc' : 'Upload';
      meta.subtitle = node.config?.acceptHint || '.xml · .xlsx · .csv · .pdf';
      if (matchingSrc.length > 0) {
        meta.statusText = `${matchingSrc.length} Loaded`;
        meta.statusClass = 'bg-[#ECFDF3] text-[#027A48] border-[#6CE9A6]/40';
        meta.dotClass = 'bg-[#12B76A]';
      } else {
        meta.statusText = 'Upload file';
        meta.statusClass = 'bg-amber-50 text-amber-800 border-amber-200';
        meta.dotClass = 'bg-amber-500';
      }
      const rows = matchingSrc.reduce((acc, s) => acc + (s.row_count || s.chunk_count || 0), 0);
      meta.specs = [
        { label: 'Role', value: roleType.toUpperCase() },
        { label: roleType === 'ifu_pdf' ? 'Chunks' : 'Rows', value: rows > 0 ? rows.toLocaleString() : 'Empty — click' },
      ];
    } else if (node.type === 'rules' || node.type === 'rag') {
      meta.category = node.type === 'rag' ? 'IFU + Rules' : 'UDI Rules';
      meta.subtitle = `${workspace?.decision_rules?.filter((r) => r.enabled !== false).length || 12} active FDA/GS1 rules`;
      meta.statusText = recoverRun ? `${recoverRun.total_discrepancies} Drift` : preventRun ? preventRun.overall_verdict : 'Armed';
      meta.statusClass = 'bg-[#EFF8FF] text-[#175CD3] border-[#B2DDFF]/50';
      meta.dotClass = 'bg-[#2D55F5]';
      meta.specs = [
        { label: 'True North', value: `${workspace?.true_north_matrix?.length || 12} attrs` },
        { label: 'Records', value: totalRecords > 0 ? totalRecords.toLocaleString() : '—' },
      ];
    } else if (node.type === 'conditional' || node.type === 'router') {
      meta.category = 'Gate';
      meta.subtitle = 'GTIN Trigger · Stop-Gate';
      meta.statusText = preventRun ? preventRun.overall_verdict : recoverRun ? 'Classified' : 'Active';
      meta.statusClass =
        preventRun?.overall_verdict === 'HARD_BLOCK'
          ? 'bg-rose-50 text-rose-700 border-rose-200'
          : 'bg-[#ECFDF3] text-[#027A48] border-[#6CE9A6]/40';
      meta.dotClass = preventRun?.overall_verdict === 'HARD_BLOCK' ? 'bg-rose-500' : 'bg-[#12B76A]';
      meta.specs = [
        { label: 'GTIN Re-issue', value: recoverRun ? `${recoverRun.gtin_reissue_count}` : '—' },
        { label: 'Readiness', value: preventRun ? `${preventRun.readiness_score_pct}%` : '—' },
      ];
    } else if (node.type === 'hitl') {
      meta.category = 'Review';
      meta.subtitle = activeRole;
      const openCount = (recoverRun?.discrepancies || []).filter((d) => d.remediation_status === 'OPEN').length;
      meta.statusText = openCount > 0 ? `${openCount} Open` : 'Clear';
      meta.statusClass = openCount > 0 ? 'bg-[#FEF6EE] text-[#B54708] border-[#FDB022]/40' : 'bg-[#ECFDF3] text-[#027A48] border-[#6CE9A6]/40';
      meta.dotClass = openCount > 0 ? 'bg-[#F79009]' : 'bg-[#12B76A]';
      meta.specs = [
        { label: 'Sign-offs', value: `${Object.keys(workspace?.remediations || {}).length}` },
        { label: 'Audit', value: '21 CFR Part 11' },
      ];
    } else if (node.type === 'target' || node.type === 'bigquery') {
      meta.category = 'Target';
      meta.subtitle = node.system || 'Export / Ledger';
      meta.statusText = recoverRun || preventRun ? 'Ready Export' : 'Ready';
      meta.statusClass = 'bg-[#ECFDF3] text-[#027A48] border-[#6CE9A6]/40';
      meta.dotClass = 'bg-[#12B76A]';
      meta.specs = [
        { label: 'Format', value: 'XLSX / CSV / JSON' },
        { label: 'Merkle', value: workspace?.audit_verification?.valid !== false ? 'VERIFIED' : 'ALERT' },
      ];
    } else if (node.type === 'quarantine') {
      meta.category = 'DLQ';
      meta.subtitle = 'GTIN Re-issue & Hard-Block';
      const held = (recoverRun?.gtin_reissue_count || 0) + (preventRun?.verdict_counts?.HARD_BLOCK || 0);
      meta.statusText = held > 0 ? `${held} Held` : '0 Held';
      meta.statusClass = held > 0 ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-slate-100 text-slate-600 border-slate-200';
      meta.dotClass = held > 0 ? 'bg-rose-500' : 'bg-slate-400';
      meta.specs = [
        { label: 'Exposure', value: recoverRun ? `$${Number(recoverRun.estimated_rework_exposure_usd || 0).toLocaleString()}` : '—' },
        { label: 'Queue', value: `${held} item(s)` },
      ];
    }

    const effectiveNodeAi =
      node.config?.aiEnabled === false
        ? 'AI Off (Det.)'
        : (node.config?.aiMode || globalAiMode || 'smart_auto') === 'deep_llm'
          ? 'Deep AI (LLM)'
          : (node.config?.aiMode || globalAiMode || 'smart_auto') === 'deterministic'
            ? 'Deterministic'
            : 'Smart Auto AI';
    meta.specs = [...meta.specs, { label: 'AI Mode', value: effectiveNodeAi }];
    return meta;
  };

  return (
    <div className="relative flex-1 min-h-0 w-full flex flex-col bg-[#F8FAFC] dark:bg-[#0E1015] select-none overflow-hidden font-sans">
      {/* Top Sub-Header Bar */}
      <div className="w-full bg-white dark:bg-[#18181C] border-b border-[#E3E6EE] dark:border-white/[0.08] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenTemplateGallery}
            className="w-8 h-8 rounded-full border border-[#E3E6EE] dark:border-white/[0.08] bg-white dark:bg-[#18181C] hover:bg-[#F5F6FA] text-[#474E61] dark:text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
            title="Back to UDI Template Gallery"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-bold text-[#0A0F1F] dark:text-white truncate">
                {pipelineName || 'UDI Governance Pipeline'}
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-slate-100 text-slate-700 border-slate-200">
                <span className={`w-1.5 h-1.5 rounded-full ${isSimulatingRun || loading ? 'bg-[#2D55F5] animate-ping' : 'bg-[#127A52]'}`} />
                {isSimulatingRun
                  ? 'Executing'
                  : preventRun
                    ? `PREVENT: ${preventRun.overall_verdict}`
                    : recoverRun
                      ? `RECOVER: ${recoverRun.total_discrepancies} Drift`
                      : nodes.length === 0
                        ? 'Blank canvas'
                        : 'Ready'}
              </span>
            </div>
            <span className="text-[11px] text-[#8E95A9] dark:text-slate-400 font-medium truncate mt-0.5">
              {nodes.length} node(s) · {totalArtifacts} uploaded source(s) · {totalRecords.toLocaleString()} live record(s)
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSwitchToBusinessView && (
            <button
              type="button"
              onClick={onSwitchToBusinessView}
              className="px-3 py-1.5 rounded-full border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[#2D55F5] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              title="Switch to clean 3-step Business Steward Workbench"
            >
              <span>Business View</span>
            </button>
          )}
          {/* Global Smart AI Mode Toggle */}
          <div
            className="inline-flex items-center rounded-full border border-purple-200 dark:border-purple-500/30 bg-purple-50/70 dark:bg-purple-950/30 p-0.5"
            title="Global AI Execution Mode (can be overridden per node)"
          >
            {GLOBAL_AI_MODES.map((m) => {
              const active = globalAiMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  title={m.title}
                  onClick={() => onGlobalAiModeChange && onGlobalAiModeChange(m.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                    active
                      ? 'bg-[#6D28D9] text-white shadow-xs'
                      : 'text-purple-800 dark:text-purple-200 hover:bg-purple-100/80 dark:hover:bg-purple-900/40'
                  }`}
                >
                  {m.id === 'smart_auto' && <Sparkles className="w-3 h-3" />}
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onOpenTemplateGallery}
            className="px-3 py-1.5 rounded-full border border-[#CDD2DE] dark:border-white/[0.12] bg-white dark:bg-[#18181C] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0A0F1F] dark:text-white flex items-center gap-1.5 cursor-pointer"
          >
            <img src={packIcon} alt="Templates" className="w-3.5 h-3.5 object-contain" />
            <span>Templates</span>
          </button>

          {/* RBAC Persona */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsRoleDropdownOpen((v) => !v)}
              className="px-3 py-1.5 rounded-full border border-[#CDD2DE] dark:border-white/[0.12] bg-white dark:bg-[#18181C] text-xs font-semibold text-[#0A0F1F] dark:text-white flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#2D55F5]" />
              <span className="hidden xl:inline">{activeRole}</span>
              <span className="xl:hidden">{activeRole.split(' ')[0]}</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>
            {isRoleDropdownOpen && (
              <div className="absolute right-0 top-full mt-2 w-56 bg-white dark:bg-[#18181C] border border-[#E2E8F0] rounded-2xl shadow-2xl overflow-hidden z-50 p-1">
                {UDI_RBAC_ROLES.map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => {
                      onRoleChange(role);
                      setIsRoleDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between cursor-pointer ${
                      activeRole === role ? 'bg-[#F0F5FF] text-[#2D55F5] font-bold' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span>{role}</span>
                    {activeRole === role && <Check className="w-3.5 h-3.5" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => executeCanvasMode('recover')}
            disabled={isSimulatingRun || busyAction === 'recover'}
            className="px-3.5 py-1.5 rounded-full border border-[#CDD2DE] dark:border-white/[0.15] bg-white dark:bg-[#18181C] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0A0F1F] dark:text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <img src={sandboxIcon} alt="RECOVER" className="w-3.5 h-3.5 object-contain" />
            <span>{busyAction === 'recover' ? 'Running RECOVER…' : 'Run RECOVER'}</span>
          </button>

          <button
            type="button"
            onClick={() => executeCanvasMode('prevent')}
            disabled={isSimulatingRun || busyAction === 'prevent'}
            className="px-4 py-1.5 rounded-full bg-[#2D55F5] hover:bg-[#1E44D6] text-white text-xs font-semibold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <img src={liveIcon} alt="PREVENT" className="w-3.5 h-3.5 object-contain" />
            <span>{busyAction === 'prevent' ? 'Validating…' : 'Run PREVENT Gate'}</span>
          </button>
        </div>
      </div>

      {/* Dotted-Grid Canvas */}
      <div
        ref={canvasRef}
        onMouseDown={handleCanvasMouseDown}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setZoom((z) => Math.min(1.6, Math.max(0.5, Math.round((z - e.deltaY * 0.001) * 100) / 100)));
          }
        }}
        className={`relative flex-1 w-full min-h-0 overflow-hidden ${
          activeTool === 'pan' || isPanning ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
        }`}
        style={{
          backgroundImage: 'radial-gradient(#CBD5E1 1.25px, transparent 1.25px)',
          backgroundSize: '24px 24px',
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      >
        <div className="absolute top-3.5 left-5 z-20 pointer-events-none flex items-center gap-2">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/95 dark:bg-[#18181C]/95 backdrop-blur-md border border-[#E2E8F0] dark:border-white/[0.1] shadow-xs text-xs text-[#5F6678] dark:text-slate-300">
            <Sparkles className="w-3.5 h-3.5 text-[#2D55F5]" />
            <span>
              {nodes.length === 0
                ? 'Blank UDI canvas — add GUDID/SAP/Veeva/IFU upload nodes, GTIN rules, or targets.'
                : 'Click any node to upload GUDID/ERP/RIM/IFU files or configure. Drag ports to connect.'}
            </span>
          </div>
        </div>

        {/* Empty Canvas Start Card */}
        {nodes.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center p-6 pointer-events-none">
            <div className="w-full max-w-xl bg-white/95 dark:bg-[#18181C]/95 backdrop-blur-md rounded-2xl border border-slate-200 dark:border-white/[0.12] shadow-2xl p-8 pointer-events-auto text-center flex flex-col items-center">
              <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-[#2D55F5] mb-4">
                <Sparkles className="w-7 h-7" />
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">Start building your UDI pipeline</h2>
              <p className="text-xs text-slate-500 mt-1.5 max-w-md">
                Add FDA GUDID XML, SAP ERP, Veeva RIM, PLM, True North, or IFU PDF upload nodes, GTIN rules, HITL gates, and exports.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full mt-6 text-left">
                <button
                  type="button"
                  onClick={() => setIsAiArchitectOpen(true)}
                  className="p-4 rounded-xl border-2 border-blue-200 hover:border-[#2D55F5] bg-blue-50/40 transition-all cursor-pointer text-left"
                >
                  <span className="w-8 h-8 rounded-lg bg-[#2D55F5] text-white flex items-center justify-center mb-2">
                    <Sparkles className="w-4 h-4" />
                  </span>
                  <h4 className="text-sm font-bold text-slate-900">Build with AI</h4>
                  <p className="text-xs text-slate-600 mt-1">Describe your RECOVER or PREVENT UDI flow.</p>
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddNodeModalOpen(true)}
                  className="p-4 rounded-xl border-2 border-slate-200 hover:border-slate-400 bg-white transition-all cursor-pointer text-left"
                >
                  <span className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center mb-2">
                    <Plus className="w-4 h-4" />
                  </span>
                  <h4 className="text-sm font-bold text-slate-900">Browse node library</h4>
                  <p className="text-xs text-slate-600 mt-1">Pick Uploaders, Rules, HITL Gates &amp; Targets.</p>
                </button>
              </div>
              <button
                type="button"
                onClick={onOpenTemplateGallery}
                className="mt-5 text-xs font-semibold text-slate-500 hover:text-[#2D55F5] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Or browse UDI templates</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* World Container */}
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            width: '100%',
            height: '100%',
            position: 'absolute',
            left: 0,
            top: 0,
          }}
        >
          <svg className="absolute inset-0 w-[2600px] h-[1400px] pointer-events-none z-10 overflow-visible">
            <defs>
              <marker id="udi-arrow-blue" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 2 L 7 5 L 0 8 z" fill="#3B82F6" />
              </marker>
              <marker id="udi-arrow-gray" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 2 L 7 5 L 0 8 z" fill="#94A3B8" />
              </marker>
            </defs>

            {edges.map((edge) => {
              const fromNode = getNode(edge.from);
              const toNode = getNode(edge.to);
              if (!fromNode || !toNode) return null;
              const startX = fromNode.x + 215;
              const startY = fromNode.y + 72;
              const endX = toNode.x;
              const endY = toNode.y + 72;
              const dx = Math.max(45, Math.abs(endX - startX) * 0.5);
              const pathD = `M ${startX} ${startY} C ${startX + dx} ${startY}, ${endX - dx} ${endY}, ${endX} ${endY}`;
              const midX = (startX + endX) / 2;
              const midY = (startY + endY) / 2;
              const isDlqEdge = toNode.type === 'quarantine';
              const isEdgeSelected = selectedEdgeId === edge.id;

              return (
                <g key={edge.id} className="pointer-events-auto cursor-pointer">
                  <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} onClick={(e) => { e.stopPropagation(); setSelectedEdgeId(edge.id); }} />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={isEdgeSelected ? '#EF4444' : isDlqEdge ? '#CBD5E1' : '#3B82F6'}
                    strokeWidth={isEdgeSelected ? 3 : 2}
                    strokeDasharray={isDlqEdge ? '5 4' : 'none'}
                    strokeLinecap="round"
                    markerEnd={isDlqEdge ? 'url(#udi-arrow-gray)' : 'url(#udi-arrow-blue)'}
                    onClick={(e) => { e.stopPropagation(); setSelectedEdgeId(edge.id); }}
                  />
                  {edge.branch === 'TRUE' && (
                    <g transform={`translate(${startX + 18}, ${startY - 22})`} className="pointer-events-none">
                      <rect width="46" height="17" rx="8.5" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1" />
                      <text x="23" y="11.5" textAnchor="middle" fill="#5F6678" fontSize="9" fontWeight="bold">PASS</text>
                    </g>
                  )}
                  {edge.branch === 'FALSE' && (
                    <g transform={`translate(${startX + 18}, ${startY + 14})`} className="pointer-events-none">
                      <rect width="54" height="17" rx="8.5" fill="#FFFBEB" stroke="#FDE68A" strokeWidth="1" />
                      <text x="27" y="11.5" textAnchor="middle" fill="#B45309" fontSize="9" fontWeight="bold">BLOCK</text>
                    </g>
                  )}
                  {isEdgeSelected && (
                    <g transform={`translate(${midX - 10}, ${midY - 10})`} onClick={(e) => { e.stopPropagation(); handleDeleteEdge(edge.id); }}>
                      <circle cx="10" cy="10" r="10" fill="#EF4444" />
                      <line x1="7" y1="7" x2="13" y2="13" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
                      <line x1="13" y1="7" x2="7" y2="13" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
                    </g>
                  )}
                </g>
              );
            })}

            {drawingEdge && (
              <path
                d={`M ${drawingEdge.startX} ${drawingEdge.startY} C ${drawingEdge.startX + 60} ${drawingEdge.startY}, ${drawingEdge.currentX - 60} ${drawingEdge.currentY}, ${drawingEdge.currentX} ${drawingEdge.currentY}`}
                fill="none"
                stroke="#2D55F5"
                strokeWidth="2.5"
                strokeDasharray="4 4"
                strokeLinecap="round"
              />
            )}
          </svg>

          {/* Visual Node Boxes (Exact FmdCanvasStudio look) */}
          {nodes.map((node, idx) => {
            const meta = getNodeMeta(node, idx);
            const isSelected = selectedNodeId === node.id;
            const isActiveStage = isNodeStageActive(node);

            return (
              <div
                key={node.id}
                onMouseDown={(e) => handleNodeMouseDown(e, node.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (dragMovedRef.current) return;
                  setSelectedNodeId(node.id);
                  onSetActiveConfigNodeId(node.id);
                }}
                style={{
                  transform: `translate(${node.x}px, ${node.y}px)`,
                  width: 215,
                  position: 'absolute',
                  zIndex: isActiveStage ? 35 : isSelected ? 30 : 20,
                }}
                className={`workflow-node-card relative group bg-white dark:bg-[#18181C] rounded-[20px] border transition-all select-none p-3.5 flex flex-col justify-between shadow-2xs ${
                  activeTool === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                } ${
                  isActiveStage
                    ? 'border-[#2D55F5] ring-4 ring-[#2D55F5]/25 shadow-xl scale-[1.02]'
                    : isSelected
                      ? 'border-[#2D55F5] ring-3 ring-[#2D55F5]/20 shadow-lg'
                      : 'border-slate-200/90 dark:border-white/[0.08] hover:border-[#2D55F5]/60 hover:shadow-md'
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteNode(node.id);
                  }}
                  className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-white dark:bg-[#18181C] border border-slate-200 hover:border-rose-400 hover:bg-rose-50 text-slate-400 hover:text-rose-600 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-xs cursor-pointer z-40"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>

                {node.type !== 'source' && node.type !== 'file_upload' && (
                  <div
                    onMouseUp={(e) => handleCompleteEdge(e, node.id)}
                    className="absolute -left-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white dark:bg-[#18181C] border-2 border-slate-300 group-hover:border-[#2D55F5] flex items-center justify-center hover:scale-125 cursor-crosshair z-30"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500 group-hover:bg-[#2D55F5]" />
                  </div>
                )}

                {node.type !== 'target' && node.type !== 'quarantine' && (
                  <div
                    onMouseDown={(e) => handleStartEdge(e, node.id)}
                    className="absolute -right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white dark:bg-[#18181C] border-2 border-slate-300 group-hover:border-[#2D55F5] flex items-center justify-center hover:scale-125 cursor-crosshair z-30"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500 group-hover:bg-[#2D55F5]" />
                  </div>
                )}

                <div className="flex items-center justify-between mb-2 gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-5 h-5 rounded-full bg-[#0A0F1F] dark:bg-white text-white dark:text-[#0A0F1F] text-[10px] font-bold flex items-center justify-center shrink-0">
                      {meta.index}
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">{meta.category}</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border flex items-center gap-1 shrink-0 ${meta.statusClass}`}>
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`} />
                    <span>{meta.statusText}</span>
                  </span>
                </div>

                <div className="flex items-start gap-2.5 my-1.5">
                  <div className="w-10 h-10 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-100 dark:border-white/[0.08] flex items-center justify-center shrink-0">
                    {node.config?.udiSourceType === 'ifu_pdf' ? (
                      <FileText className="w-5 h-5 text-purple-600" />
                    ) : node.type === 'file_upload' ? (
                      <Upload className="w-5 h-5 text-[#2D55F5]" />
                    ) : node.type === 'source' ? (
                      <img src={sourceIcon} alt="Source" className="w-5 h-5 object-contain" />
                    ) : node.type === 'rules' || node.type === 'rag' ? (
                      <ShieldCheck className="w-5 h-5 text-[#2D55F5]" />
                    ) : node.type === 'conditional' || node.type === 'router' ? (
                      <img src={connectIcon} alt="Gate" className="w-5 h-5 object-contain" />
                    ) : node.type === 'hitl' ? (
                      <GitBranch className="w-5 h-5 text-slate-700 dark:text-slate-200" />
                    ) : node.type === 'target' ? (
                      <img src={targetIcon} alt="Target" className="w-5 h-5 object-contain" />
                    ) : node.type === 'quarantine' ? (
                      <img src={quarantineIcon} alt="DLQ" className="w-5 h-5 object-contain" />
                    ) : (
                      <Database className="w-5 h-5 text-slate-600" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white leading-tight truncate">{node.title}</h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5 line-clamp-2">{meta.subtitle}</p>
                  </div>
                </div>

                <div className="border-t border-slate-100 dark:border-white/[0.06] pt-2 mt-1 space-y-1">
                  {meta.specs.map((spec) => (
                    <div key={spec.label} className="flex items-center justify-between text-[11px] leading-tight">
                      <span className="text-slate-400 font-medium">{spec.label}</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200 text-right truncate max-w-[125px]">{spec.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* 4-Stage Execution Progress Bar */}
        {isSimulatingRun && (
          <div className="absolute bottom-3 inset-x-4 sm:inset-x-6 z-40 bg-white/98 dark:bg-[#18181C]/98 backdrop-blur-md rounded-2xl border border-[#CDD2DE] shadow-2xl p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Play className="w-4 h-4 text-[#2D55F5]" />
                <span className="text-sm font-bold">Executing UDI Governance · Stage {simStage} of 4</span>
              </div>
              <span className="font-mono text-xs text-slate-500">{(simElapsedMs / 1000).toFixed(1)} s</span>
            </div>
          </div>
        )}

        {/* Floating Bottom Controls */}
        {!isSimulatingRun && (
          <div className="absolute bottom-3 inset-x-4 sm:inset-x-6 flex items-center justify-between gap-2 pointer-events-none z-30">
            <div className="pointer-events-auto bg-white/95 dark:bg-[#18181C]/95 backdrop-blur-md rounded-2xl border border-[#CDD2DE] dark:border-white/[0.12] shadow-lg px-2.5 py-1.5 flex items-center gap-1.5 text-xs font-semibold">
              <button type="button" onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 100) / 100))} className="w-6 h-6 flex items-center justify-center hover:bg-slate-100 rounded-lg cursor-pointer">–</button>
              <button type="button" onClick={() => { setZoom(0.95); setPan({ x: 24, y: 18 }); }} className="font-mono text-xs px-1 cursor-pointer">{Math.round(zoom * 100)}%</button>
              <button type="button" onClick={() => setZoom((z) => Math.min(1.6, Math.round((z + 0.1) * 100) / 100))} className="w-6 h-6 flex items-center justify-center hover:bg-slate-100 rounded-lg cursor-pointer">+</button>
              <span className="h-3.5 w-px bg-slate-200" />
              <button type="button" onClick={handleFitToWindow} className="w-6 h-6 flex items-center justify-center hover:bg-slate-100 rounded-lg cursor-pointer" title="Fit canvas">
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="pointer-events-auto bg-white/95 dark:bg-[#18181C]/95 backdrop-blur-md rounded-2xl border border-[#CDD2DE] dark:border-white/[0.12] shadow-xl p-1 flex items-center gap-1 overflow-x-auto max-w-[70vw]">
              <button type="button" onClick={() => setActiveTool('move')} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${activeTool === 'move' ? 'bg-[#2D55F5] text-white' : 'hover:bg-slate-100'}`}>
                <Move className="w-3.5 h-3.5" /> <span>Move</span>
              </button>
              <button type="button" onClick={() => setActiveTool('pan')} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${activeTool === 'pan' ? 'bg-[#2D55F5] text-white' : 'hover:bg-slate-100'}`}>
                <Hand className="w-3.5 h-3.5" /> <span>Pan</span>
              </button>
              <span className="h-4 w-px bg-slate-200 mx-0.5" />
              <button type="button" onClick={() => setIsAddNodeModalOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold hover:bg-slate-100 cursor-pointer">
                <Plus className="w-3.5 h-3.5 text-[#2D55F5]" /> <span>Add node</span>
              </button>
              <button type="button" onClick={() => setIsAiArchitectOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-[#6D28D9] bg-[#F5F3FF] border border-[#DDD6FE] cursor-pointer">
                <Sparkles className="w-3.5 h-3.5 text-[#7C3AED]" /> <span>Build with AI</span>
              </button>
              <button type="button" onClick={onToggleTelemetry} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${isTelemetryOpen ? 'bg-[#0A0F1F] text-white' : 'hover:bg-slate-100'}`}>
                <PanelBottom className="w-3.5 h-3.5" /> <span>Telemetry &amp; Workbench</span>
              </button>
            </div>

            <div className="hidden lg:flex pointer-events-auto bg-white/95 dark:bg-[#18181C]/95 backdrop-blur-md rounded-2xl border border-[#CDD2DE] shadow-lg p-2 flex-col gap-1 text-xs">
              <span className="font-semibold text-[10px] flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#127A52] animate-pulse" />
                Canvas radar · {nodes.length} node(s)
              </span>
              <div className="w-36 h-7 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] relative overflow-hidden">
                {nodes.map((n) => (
                  <div
                    key={`radar-${n.id}`}
                    style={{ left: `${Math.max(4, Math.min(138, (n.x / 1450) * 134))}px`, top: `${Math.max(4, Math.min(24, (n.y / 460) * 22))}px` }}
                    className={`absolute w-1.5 h-1.5 rounded-full -translate-x-1/2 -translate-y-1/2 ${
                      selectedNodeId === n.id ? 'bg-[#2D55F5] ring-2 ring-blue-300' : n.type === 'quarantine' ? 'bg-amber-500' : n.type === 'target' ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        <AddNodeCatalogModal
          isOpen={isAddNodeModalOpen}
          onClose={() => setIsAddNodeModalOpen(false)}
          addNodeSearch={addNodeSearch}
          setAddNodeSearch={setAddNodeSearch}
          handleAddNodeFromCatalog={handleAddNodeFromCatalog}
          onOpenAiBuild={() => setIsAiArchitectOpen(true)}
        />

        <UdiNodeConfigModal
          key={activeConfigNode?.id || 'none'}
          node={activeConfigNode}
          workspace={workspace}
          globalAiMode={globalAiMode}
          onClose={() => onSetActiveConfigNodeId(null)}
          onUpdateNode={handleUpdateNode}
          onDeleteNode={handleDeleteNode}
          onUploadUdiFile={onUploadUdiFile}
          onDeleteUdiSource={onDeleteUdiSource}
          onRunRecover={() => executeCanvasMode('recover')}
          onRunPrevent={() => executeCanvasMode('prevent')}
          onOpenTelemetryTab={onOpenTelemetryTab}
          isUploading={busyAction === 'upload'}
        />

        {isAiArchitectOpen && (
          <div className="fixed inset-0 z-[65] bg-slate-900/35 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setIsAiArchitectOpen(false)}>
            <div className="w-full max-w-xl bg-white dark:bg-[#18181C] rounded-2xl border border-[#E2E8F0] shadow-2xl overflow-hidden p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Build UDI Pipeline with AI</h3>
                <button type="button" onClick={() => setIsAiArchitectOpen(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!aiInput.trim()) return;
                  onApplyAiDraft(synthesizeUdiPipelineFromPrompt(aiInput.trim()));
                  setAiInput('');
                  setIsAiArchitectOpen(false);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={aiInput}
                  onChange={(e) => setAiInput(e.target.value)}
                  placeholder="Describe FDA GUDID, SAP ERP, Veeva RIM, IFU PDF, and HITL gate..."
                  className="flex-1 px-3.5 py-2 rounded-xl border border-[#CDD2DE] text-xs"
                />
                <button type="submit" disabled={!aiInput.trim()} className="px-4 py-2 rounded-xl bg-[#2D55F5] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50">
                  <Send className="w-3.5 h-3.5" /> Generate
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
