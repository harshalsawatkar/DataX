import React, { useState, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  X,
  Upload,
  FileSpreadsheet,
  FileText,
  Trash2,
  Database,
  Loader2,
  Send,
  Sliders,
  ShieldCheck,
  Download,
} from 'lucide-react';
import { arrayBufferToBase64, SPREADSHEET_UPLOAD_EXTENSIONS } from '../../services/clientTempStorage';
import { udiApi } from '../../services/apiClient';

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

const UDI_SOURCE_ROLES = [
  { value: 'ha_gudid', label: 'Health Authority Baseline (FDA GUDID / EUDAMED)', accept: '.xml,.csv,.xlsx,.xls,.tsv,.json,.numbers,.ods' },
  { value: 'sap_erp', label: 'SAP ERP Material Master', accept: '.csv,.xlsx,.xls,.tsv,.json,.numbers,.ods' },
  { value: 'veeva_rim', label: 'Veeva Vault RIM', accept: '.csv,.xlsx,.xls,.tsv,.json,.numbers,.ods' },
  { value: 'plm', label: 'Enterprise PLM', accept: '.csv,.xlsx,.xls,.tsv,.json,.numbers,.ods' },
  { value: 'ifu_pdf', label: 'Unstructured IFU / Labeling Document', accept: '.pdf,.docx,.pptx,.txt,.md' },
  { value: 'true_north', label: 'True North Regulatory Matrix', accept: '.csv,.xlsx,.xls,.json' },
];

export default function UdiNodeConfigModal({
  node,
  workspace,
  onClose,
  onUpdateNode,
  onDeleteNode,
  onUploadUdiFile,
  onDeleteUdiSource,
  onRunRecover,
  onRunPrevent,
  onOpenTelemetryTab,
  isUploading,
}) {
  const fileInputRef = useRef(null);
  const [title, setTitle] = useState(node?.title || '');
  const [udiSourceType, setUdiSourceType] = useState(node?.config?.udiSourceType || 'sap_erp');
  const [targetMarket, setTargetMarket] = useState(node?.config?.targetMarket || 'ALL');
  const [strictnessMode, setStrictnessMode] = useState(node?.config?.strictnessMode || 'STRICT');
  const [fuzzyThreshold, setFuzzyThreshold] = useState(node?.config?.fuzzyThreshold || 0.86);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  if (!node) return null;

  const isUploadNode = node.type === 'file_upload' || node.kind === 'file_upload' || node.type === 'source';
  const isRuleNode = node.type === 'rules' || node.type === 'rag' || node.type === 'vector_matcher';
  const isTargetNode = node.type === 'target' || node.type === 'bigquery';
  const isQuarantineNode = node.type === 'quarantine' || node.type === 'hitl';

  const activeRoleMeta = UDI_SOURCE_ROLES.find((r) => r.value === udiSourceType) || UDI_SOURCE_ROLES[1];

  const matchingSources =
    udiSourceType === 'ifu_pdf'
      ? (workspace?.ifu_documents || []).map((d) => ({
          id: d.doc_id,
          filename: d.filename,
          meta: `${d.chunk_count || 0} chunks · ${Object.keys(d.claims || {}).length} claims`,
        }))
      : (workspace?.sources || [])
          .filter((s) => s.source_type === udiSourceType)
          .map((s) => ({
            id: s.source_id,
            filename: s.filename,
            meta: `${s.row_count || 0} rows`,
          }));

  const handleFilesSelected = async (fileList) => {
    const files = Array.from(fileList || []);
    for (const file of files) {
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
        sourceType: udiSourceType,
        fileName: file.name,
        contentBase64: base64,
        parsedSheets,
        size: file.size,
      });
    }
  };

  const handleSave = () => {
    onUpdateNode(node.id, {
      title: title.trim() || node.title,
      config: {
        ...(node.config || {}),
        udiSourceType,
        targetMarket,
        strictnessMode,
        fuzzyThreshold: Number(fuzzyThreshold),
      },
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 font-sans"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-[#18181C] rounded-2xl border border-[#E2E8F0] dark:border-white/[0.12] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#F1F3F7] dark:border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F0F5FF] dark:bg-[#2D55F5]/20 text-[#2D55F5] flex items-center justify-center">
              {isUploadNode ? <Upload className="w-4 h-4" /> : isRuleNode ? <Sliders className="w-4 h-4" /> : <Database className="w-4 h-4" />}
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#0A0F1F] dark:text-white">{node.title}</h3>
              <p className="text-[11px] text-[#5F6678] dark:text-slate-400">
                {isUploadNode
                  ? 'Upload dynamic UDI source extracts (zero static mock data)'
                  : 'Configure UDI governance node & inspect live telemetry'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
              Node Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-[#CDD2DE] dark:border-white/[0.15] bg-[#F8FAFC] dark:bg-white/[0.04] text-[#0A0F1F] dark:text-white"
            />
          </div>

          {isUploadNode && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">
                  UDI Source System Role
                </label>
                <select
                  value={udiSourceType}
                  onChange={(e) => setUdiSourceType(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#CDD2DE] dark:border-white/[0.15] bg-[#F8FAFC] dark:bg-white/[0.04] text-[#0A0F1F] dark:text-white"
                >
                  {UDI_SOURCE_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingOver(true);
                }}
                onDragLeave={() => setIsDraggingOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingOver(false);
                  handleFilesSelected(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition-all ${
                  isDraggingOver
                    ? 'border-[#2D55F5] bg-blue-50/70'
                    : 'border-[#CDD2DE] dark:border-white/[0.15] hover:border-[#2D55F5] bg-[#F8FAFC] dark:bg-white/[0.02]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={activeRoleMeta.accept}
                  className="hidden"
                  onChange={(e) => {
                    handleFilesSelected(e.target.files);
                    e.target.value = '';
                  }}
                />
                {isUploading ? (
                  <div className="flex flex-col items-center gap-2 text-[#2D55F5]">
                    <Loader2 className="w-6 h-6 animate-spin" />
                    <span className="font-semibold">Parsing &amp; ingesting extract...</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-1.5">
                    <Upload className="w-6 h-6 text-[#2D55F5]" />
                    <div className="font-bold text-[#0A0F1F] dark:text-white">
                      Drop or click to upload {activeRoleMeta.label}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Accepted: {activeRoleMeta.accept}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase">
                  Ingested Files for {udiSourceType.toUpperCase()} ({matchingSources.length})
                </div>
                {matchingSources.length === 0 ? (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] text-slate-500">
                    No files uploaded for this role yet.
                  </div>
                ) : (
                  matchingSources.map((src) => (
                    <div
                      key={src.id}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {udiSourceType === 'ifu_pdf' ? (
                          <FileText className="w-4 h-4 text-[#2D55F5] shrink-0" />
                        ) : (
                          <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                        )}
                        <span className="font-mono font-semibold truncate">{src.filename}</span>
                        <span className="text-[11px] text-slate-500 shrink-0">({src.meta})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteUdiSource(src.id, src.filename)}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer p-1"
                        title="Remove file"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {isRuleNode && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Target Market</label>
                  <select
                    value={targetMarket}
                    onChange={(e) => setTargetMarket(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#CDD2DE] bg-[#F8FAFC] dark:bg-slate-900"
                  >
                    <option value="ALL">All Markets (US FDA + EU MDR)</option>
                    <option value="US_FDA">US FDA (GUDID)</option>
                    <option value="EU_MDR">EU MDR (EUDAMED)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">PREVENT Strictness</label>
                  <select
                    value={strictnessMode}
                    onChange={(e) => setStrictnessMode(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#CDD2DE] bg-[#F8FAFC] dark:bg-slate-900"
                  >
                    <option value="STRICT">STRICT (Hard Block Mandatory Gaps)</option>
                    <option value="ADVISORY">ADVISORY (Warnings Only)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                  Fuzzy Fallback Threshold: {Number(fuzzyThreshold).toFixed(2)}
                </label>
                <input
                  type="range"
                  min="0.70"
                  max="0.98"
                  step="0.02"
                  value={fuzzyThreshold}
                  onChange={(e) => setFuzzyThreshold(e.target.value)}
                  className="w-full"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onOpenTelemetryTab('rules');
                    onClose();
                  }}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Open 12 Rules &amp; True North Matrix
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRunRecover();
                    onClose();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-[#2D55F5] text-white font-semibold cursor-pointer"
                >
                  Run RECOVER Now
                </button>
              </div>
            </div>
          )}

          {(isTargetNode || isQuarantineNode || (!isUploadNode && !isRuleNode)) && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] space-y-2">
                <div className="font-bold text-[#0A0F1F] dark:text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#2D55F5]" />
                  <span>Quick Workbench Actions</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenTelemetryTab('recover');
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white dark:bg-slate-900 font-semibold cursor-pointer"
                  >
                    Discrepancy Matrix
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenTelemetryTab('prevent');
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white dark:bg-slate-900 font-semibold cursor-pointer"
                  >
                    PREVENT Stop-Gate
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenTelemetryTab('audit');
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white dark:bg-slate-900 font-semibold cursor-pointer"
                  >
                    HITL &amp; Merkle Ledger
                  </button>
                  <a
                    href={udiApi.getExportUrl('xlsx')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Excel (.xlsx)
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#F1F3F7] dark:border-white/[0.08] flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              onDeleteNode(node.id);
              onClose();
            }}
            className="px-3 py-1.5 rounded-xl text-rose-600 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete Node
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full border border-[#CDD2DE] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-2 rounded-full bg-[#2D55F5] hover:bg-[#1E44D6] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Save Node
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
