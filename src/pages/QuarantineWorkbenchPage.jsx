import { INITIAL_QUARANTINE_RECORDS } from '../data/quarantineSamples';
import React, { useState, useEffect } from 'react';
import { useNavigation } from '../context/NavigationContext';
import { api } from '../services/apiClient';
import { addNotification } from '../services/notificationService';
import {
  Search,
  Check,
  AlertTriangle,
  RotateCcw,
  Trash2,
  Copy,
  ChevronDown,
  ArrowRight,
  GitBranch,
  ShieldAlert,
  Terminal,
  Layers,
  Sparkles,
  ExternalLink
} from 'lucide-react';

export default function QuarantineWorkbenchPage() {
  const { navigateTo } = useNavigation();
  const [records, setRecords] = useState(INITIAL_QUARANTINE_RECORDS);
  const [selectedRecordId, setSelectedRecordId] = useState(INITIAL_QUARANTINE_RECORDS[0].id);
  const [activeViewTab, setActiveViewTab] = useState('tree'); // 'tree' | 'json'
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.hash.split('?')[1]).get('record') || '');
  const [severityFilter, setSeverityFilter] = useState('All'); // 'All' | 'Critical' | 'Warning'
  const [copiedJson, setCopiedJson] = useState(false);
  const [workflowDropdownOpen, setWorkflowDropdownOpen] = useState(false);
  const [actionNotice, setActionNotice] = useState(null);

  const filteredRecords = records.filter(r => {
    if (severityFilter !== 'All' && r.severity !== severityFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        r.recordId.toLowerCase().includes(q) ||
        r.ruleName.toLowerCase().includes(q) ||
        r.failedField.toLowerCase().includes(q) ||
        r.observedValue.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const selectedRecord = filteredRecords.find(record => record.id === selectedRecordId) ?? filteredRecords[0];
  const recordJson = selectedRecord ? JSON.stringify({
      record_id: selectedRecord.rawRecordId,
      pipeline: 'SAP BW → S/4HANA Clean Core',
      severity: selectedRecord.severity.toUpperCase(),
      failed_rule: selectedRecord.ruleName,
      expression: selectedRecord.astExpression,
      field: selectedRecord.failedField,
      observed_value: selectedRecord.observedValue === 'EMPTY_STRING' ? '' : selectedRecord.observedValue,
      exposure_usd: parseFloat(selectedRecord.exposureUsd.replace(/[^0-9.]/g, '')),
      isolated_at: '2026-11-10T10:35:51Z',
      source_payload: selectedRecord.sourcePayload,
      sha256: selectedRecord.sha256
    }, null, 2) : '';

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(recordJson);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      setActionNotice('Could not copy JSON. Select the text to copy it manually.');
    }
  };

  const handleShowPathOnCanvas = () => {
    if (!selectedRecord) return;
    navigateTo(`canvas?trace=${encodeURIComponent(selectedRecord.rawRecordId)}`);
  };

  const handleRouteToFinance = () => {
    setActionNotice(`Record ${selectedRecord.recordId} successfully routed to Finance Lead for verification.`);
    addNotification({
      title: 'Routed to Finance Lead',
      description: `${selectedRecord.recordId} placed in AP Lead verification queue ($${selectedRecord.exposureUsd}).`,
      type: 'success',
      link: '#quarantine'
    });
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handleApplyReversal = () => {
    setActionNotice(`Clean Core Credit Reversal applied to ${selectedRecord.recordId}. Line staged to RMA ledger.`);
    addNotification({
      title: 'Clean Core Reversal Executed',
      description: `Counterfactual repair applied to ${selectedRecord.recordId}.`,
      type: 'success',
      link: '#quarantine'
    });
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handlePurge = () => {
    const recId = selectedRecord.id;
    setRecords(prev => prev.filter(r => r.id !== recId));
    setActionNotice(`Record ${selectedRecord.recordId} purged from dead-letter queue and alert sent.`);
    if (records.length > 1) {
      const next = records.find(r => r.id !== recId);
      if (next) setSelectedRecordId(next.id);
    }
    setTimeout(() => setActionNotice(null), 3500);
  };

  return (
    <section className="min-h-[var(--studio-content-height)] w-full bg-[#F3F4F8] font-sans">
        {/* Action Notice Toast */}
        {actionNotice && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs font-semibold text-emerald-900 flex items-center justify-between shadow-xs animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center gap-2">
              <Check className="w-4 h-4 text-emerald-600" />
              <span>{actionNotice}</span>
            </div>
            <button
              onClick={() => setActionNotice(null)}
              className="text-emerald-700 hover:text-emerald-950 font-bold"
            >
              ✕
            </button>
          </div>
        )}

        {/* Top Header Row matching Main.png */}
        <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-8 py-6">
          <div>
            <h1 className="text-3xl sm:text-[34px] font-bold text-[#0A0F1F] tracking-tight">
              Quarantine workbench
            </h1>
            <p className="text-sm text-[#474E61] mt-2 max-w-3xl">
              Review isolated records, trace the exact rule that failed and remediate safely, without blind edits.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              onClick={() => setRecords(INITIAL_QUARANTINE_RECORDS)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
              <span>Refresh queue</span>
            </button>
          </div>
        </header>
        <div className="px-4 py-7 sm:px-8 space-y-6">

        {/* Search & Severity Filter Bar matching Main.png */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-[380px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search by record ID, rule or field..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 shadow-2xs transition-all"
            />
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-xs font-medium text-slate-500 mr-1">Severity</span>
            <div className="inline-flex rounded-full bg-[#EBEDF3] p-1">
              {['All', 'Critical', 'Warning'].map((sev) => (
                <button
                  key={sev}
                  onClick={() => setSeverityFilter(sev)}
                  className={`px-3 py-1 rounded-full text-sm font-semibold transition-all cursor-pointer ${
                    severityFilter === sev
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 2-Column Main Split View matching Main.png & Main-1.png */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,31fr)_minmax(0,69fr)] gap-4">
          {/* Left Column: Isolated Records List (Col span 4) */}
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
            <div className="p-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <span className="text-xs font-bold text-slate-800">
                Isolated records · {filteredRecords.length}
              </span>
              <span className="text-[10px] font-mono text-slate-400 font-medium">
                fsync DLQ
              </span>
            </div>

            <div className="divide-y divide-slate-200 max-h-[535px] overflow-y-auto">
              {filteredRecords.map((r) => {
                const isSelected = selectedRecord?.id === r.id;
                return (
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    key={r.id}
                    onClick={() => setSelectedRecordId(r.id)}
                    className={`block w-full text-left p-3.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#EBEFFF] border-l-4 border-l-blue-600'
                        : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 font-mono text-[11px]">
                          {r.recordId}
                        </span>
                        <span className={`px-2 py-0.2 rounded-full text-[10px] font-semibold border ${
                          r.severity === 'Critical'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}>
                          {r.severity}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400">
                        {r.time}
                      </span>
                    </div>

                    <p className="text-xs text-slate-700 font-medium mt-1 truncate">
                      {r.ruleName}
                    </p>

                    <div className="flex items-center justify-between text-[11px] font-mono mt-1 text-slate-400">
                      <span>Field: {r.failedField}</span>
                      <span className="text-rose-600 font-bold">{r.observedValue}</span>
                    </div>
                  </button>
                );
              })}

              {filteredRecords.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-400">
                  No quarantine records match this search or severity filter.
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Root-cause diagnosis & Remediation (Col span 8) */}
          {selectedRecord && (
            <div className="min-w-0 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-2xs space-y-5">
              {/* Header: Title + Subtitle + Toggle Pill */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-2 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900 leading-tight">
                    Root-cause diagnosis · {selectedRecord.recordId}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Upstream ETL failure localization and rule evaluation tree
                  </p>
                </div>

                {/* Tab Pill Toggle: [ Root-cause tree ] [ Raw JSON ] */}
                <div className="inline-flex rounded-full bg-[#EBEDF3] p-1 self-start">
                  <button
                    aria-pressed={activeViewTab === 'tree'}
                    onClick={() => setActiveViewTab('tree')}
                    className={`px-3 py-1.5 rounded-full text-sm font-semibold transition-all cursor-pointer ${
                      activeViewTab === 'tree'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Root-cause tree
                  </button>
                  <button
                    aria-pressed={activeViewTab === 'json'}
                    onClick={() => setActiveViewTab('json')}
                    className={`px-3 py-1.5 rounded-full text-sm font-semibold transition-all cursor-pointer ${
                      activeViewTab === 'json'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Raw JSON
                  </button>
                </div>
              </div>

              {/* VIEW 1: ROOT-CAUSE TREE matching Main.png */}
              {activeViewTab === 'tree' && (
                <div className="space-y-4">
                  {/* 3 Metric Boxes: Exposure at risk, AI confidence, Regulatory scope */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
                    <div className="md:col-span-4 bg-[#EBEFFF] rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
                      <span className="text-xs font-medium text-slate-500 block">Exposure at risk</span>
                      <div className="text-2xl font-bold text-rose-600 mt-1">
                        {selectedRecord.exposureUsd}
                      </div>
                    </div>

                    <div className="md:col-span-4 bg-[#EBEFFF] rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
                      <span className="text-xs font-medium text-slate-500 block">AI confidence</span>
                      <div className="text-2xl font-bold text-blue-600 mt-1">
                        {selectedRecord.aiConfidence}
                      </div>
                    </div>

                    <div className="md:col-span-4 bg-[#EBEFFF] rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
                      <span className="text-xs font-medium text-slate-500 block">Regulatory scope</span>
                      <div className="text-xl lg:text-2xl font-bold text-slate-900 mt-1">
                        {selectedRecord.regulatoryScope}
                      </div>
                      <p className="text-[10px] text-slate-500 mt-0.5 leading-tight">
                        {selectedRecord.regulatoryDetail}
                      </p>
                    </div>
                  </div>

                  {/* Dark Rule Evaluation Node */}
                  <div className="bg-[#0B1120] bg-gradient-to-r from-[#283573] via-[#10152B] to-[#0B1120] text-white rounded-2xl p-4 text-xs space-y-1.5 shadow-sm">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#A8B1C7] font-medium">Rule evaluation node</span>
                      <span className="text-[#C9FB34] font-semibold">Deterministic rule match</span>
                    </div>
                    <div className="text-[#C9FB34] text-sm break-words pt-1">
                      {selectedRecord.astExpression}
                    </div>
                    <p className="text-[#A8B1C7] text-[11px] pt-0.5">
                      {selectedRecord.astDetail}
                    </p>
                  </div>

                  {/* Amber Upstream ETL Failure Hypothesis */}
                  <div className="bg-amber-50/70 border border-amber-200/90 rounded-2xl p-4 flex items-start gap-3">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">Upstream ETL failure hypothesis</h4>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        {selectedRecord.hypothesis}
                      </p>
                    </div>
                  </div>

                  {/* Green Recommended Action */}
                  <div className="bg-emerald-50/70 border border-emerald-200/90 rounded-2xl p-4 flex items-start gap-3">
                    <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">Recommended action</h4>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        {selectedRecord.recommendedAction}
                      </p>
                    </div>
                  </div>

                  {/* Bottom Action Buttons Bar matching Main.png */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={handleShowPathOnCanvas}
                        className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                        title="View visual canvas trace for this isolated record"
                      >
                        <GitBranch className="w-3.5 h-3.5 text-slate-500" />
                        <span>Show path on canvas</span>
                      </button>

                      <button
                        onClick={handleRouteToFinance}
                        className="px-4 py-2 rounded-xl bg-[#2D55F5] hover:bg-[#2045DC] text-white text-xs font-semibold shadow-2xs hover:shadow transition-all cursor-pointer flex items-center gap-1.5"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                        <span>Route to finance lead</span>
                      </button>

                      <button
                        onClick={handleApplyReversal}
                        className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                        <span>Apply clean core reversal</span>
                      </button>
                    </div>

                    <button
                      onClick={handlePurge}
                      className="px-3.5 py-2 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Purge &amp; alert</span>
                    </button>
                  </div>
                </div>
              )}

              {/* VIEW 2: RAW JSON matching Main-1.png */}
              {activeViewTab === 'json' && (
                <div className="space-y-4">
                  <div className="bg-[#0B1120] text-[#A8B1C7] font-mono text-xs rounded-2xl p-5 overflow-x-auto shadow-sm leading-relaxed max-h-[500px] overflow-y-auto">
                    <pre>
{recordJson}
                    </pre>
                  </div>

                  <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                    <button
                      onClick={handleCopyJson}
                      className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                    >
                      {copiedJson ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Copied JSON!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-slate-500" />
                          <span>Copy JSON</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        </div>
    </section>
  );
}
