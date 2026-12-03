import React, { useEffect, useState } from 'react';
import { AlertTriangle, Search, Upload } from 'lucide-react';
import { useRuleEngine } from '../context/RuleEngineContext';
import { api } from '../services/apiClient';

const actions = {
  pipeline: ['Pipeline executed', 'bg-[#EBEEFC] text-[#2D50F4]'],
  rule: ['Rule synthesized', 'bg-[#EAEDF3] text-[#434B60]'],
  quarantine: ['Quarantine resolved', 'bg-[#FEF2E0] text-amber-800'],
};
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function normalizeLog(log) {
  const actionType = log.actionType
    || Object.keys(actions).find(type => actions[type][0].toLowerCase() === log.action?.toLowerCase())
    || (log.runId && log.mode ? 'pipeline' : '');
  return {
    ...log,
    id: log.id || log.runId,
    actionType,
    action: log.action || actions[actionType]?.[0],
    actor: log.actor || log.operator,
    hash: log.hash || log.sha256,
  };
}

function displayTimestamp(timestamp) {
  if (!timestamp) return '—';
  const date = new Date(/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(timestamp) ? `${timestamp}Z` : timestamp);
  return Number.isFinite(date.getTime()) ? `${dateFormat.format(date)} · ${timeFormat.format(date)}` : timestamp;
}

function csvCell(value) {
  const field = String(value ?? '');
  const safeField = /^\s*[=+@-]|^[\t\r\n]/.test(field) ? `'${field}` : field;
  return `"${safeField.replaceAll('"', '""')}"`;
}

export default function AuditLogViewerPage() {
  const { activeThread, tenantId } = useRuleEngine();
  const threadId = activeThread?.id;
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!threadId) return;
    let current = true;
    api.get(`/threads/${encodeURIComponent(threadId)}/audit-logs`, { tenantId })
      .then(data => {
        if (!current) return;
        const logs = !data.isSample && Array.isArray(data.auditLogs) ? data.auditLogs.map(normalizeLog) : [];
        setResult({ threadId, tenantId, logs });
      })
      .catch(() => {
        if (current) setResult({ threadId, tenantId, logs: [], failed: true });
      });
    return () => { current = false; };
  }, [threadId, tenantId]);

  const activeResult = result?.threadId === threadId && result?.tenantId === tenantId ? result : null;
  const logs = activeResult?.logs ?? [];
  const query = search.trim().toLowerCase();
  const filteredLogs = logs.filter(log =>
    (filter === 'all' || log.actionType === filter) &&
    [log.action, log.actor, log.targetSystem, log.hash].some(value => String(value ?? '').toLowerCase().includes(query))
  );
  const hasDataGap = filteredLogs.some(log => !log.action || !log.actor || !log.targetSystem || !log.hash || !log.status);
  const emptyMessage = !threadId ? 'Select a workflow to view audit events'
    : !activeResult ? 'Loading audit events…'
      : activeResult.failed ? 'Unable to load audit events'
        : logs.length ? 'No audit events match your filters' : 'No audit events recorded';

  function exportCSV() {
    const headers = ['Timestamp', 'Action', 'Actor', 'Role', 'Target system', 'SHA-256 hash', 'Status'];
    const rows = filteredLogs.map(log => [log.timestamp, log.action, log.actor, log.actorRole, log.targetSystem, log.hash, log.status]);
    const body = [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `datax_audit_ledger_${Date.now()}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section aria-labelledby="report-title" className="min-h-full bg-[#F3F4F8] text-[#0B1120] dark:bg-[#141416] dark:text-slate-100">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DFE3ED] bg-white px-4 py-6 sm:px-8 xl:pt-[68px]">
        <div>
          <h1 id="report-title" className="text-[34px] font-bold leading-tight tracking-tight">Audit trail &amp; lineage</h1>
          <p className="mt-2 text-sm text-[#434B60] dark:text-slate-300">Tamper-evident record of pipeline runs, rule changes and data steward remediation.</p>
        </div>
        <button type="button" disabled={!filteredLogs.length} onClick={exportCSV} className="inline-flex items-center gap-2 rounded-xl border border-[#CDD2DE] bg-white px-4 py-2.5 text-sm font-medium shadow-sm enabled:hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#1E1E24]">
          <Upload size={16} /> Export auditor CSV
        </button>
      </header>

      <div className="space-y-6 px-4 py-7 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex w-full items-center gap-2 rounded-[10px] border border-[#CDD2DE] bg-white px-3.5 focus-within:border-[#2D50F4] sm:w-[380px] dark:border-white/10 dark:bg-[#1E1E24]">
            <Search size={16} className="shrink-0 text-[#434B60] dark:text-slate-300" />
            <input type="search" aria-label="Search by action, actor or hash" placeholder="Search by action, actor or hash..." value={search} onChange={event => setSearch(event.target.value)} className="w-full bg-transparent py-2.5 text-sm outline-none placeholder:text-[#434B60] dark:placeholder:text-slate-400" />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-[#5F6678]">Action</span>
            <div className="flex flex-wrap rounded-full bg-[#EAEDF3] p-1 dark:bg-[#1E1E24]">
              {['all', ...Object.keys(actions)].map(value => (
                <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={`rounded-full px-3.5 py-1.5 text-sm ${filter === value ? 'bg-white text-[#2D50F4] shadow-sm' : 'text-[#434B60] hover:text-[#0B1120] dark:text-slate-300'}`}>
                  {actions[value]?.[0] || 'All'}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-[#DFE3ED] bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#DFE3ED] bg-[#F6F7F9] text-xs uppercase tracking-wide text-[#5F6678] dark:border-white/10 dark:bg-[#262A40]">
              <tr>{['Timestamp', 'Action', 'Actor & role', 'Target system', 'SHA-256 hash', 'Status'].map(label => (
                <th key={label} scope="col" className="whitespace-nowrap px-3.5 py-3 font-medium">{label}</th>
              ))}</tr>
            </thead>
            <tbody className="divide-y divide-[#DFE3ED] dark:divide-white/10">
              {!filteredLogs.length && <tr><td colSpan={6} className="p-8 text-center text-[#5F6678]">{emptyMessage}</td></tr>}
              {filteredLogs.map((log, index) => (
                <tr key={`${log.id ?? log.timestamp}-${index}`} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-3.5 py-3 text-xs">{displayTimestamp(log.timestamp)}</td>
                  <td className="whitespace-nowrap px-3.5 py-3">
                    {log.action ? <span className={`rounded-full px-2 py-1 text-xs ${actions[log.actionType]?.[1] ?? 'bg-[#EAEDF3] text-[#434B60]'}`}>{log.action}</span> : '—'}
                  </td>
                  <td className="min-w-36 px-3.5 py-3">
                    <p className="font-medium">{log.actor || '—'}</p>
                    {log.actorRole && <p className="mt-0.5 text-xs text-[#5F6678]">{log.actorRole}</p>}
                  </td>
                  <td className="w-full min-w-40 px-3.5 py-3">{log.targetSystem || '—'}</td>
                  <td className="whitespace-nowrap px-3.5 py-3 text-xs text-[#5F6678]" title={log.hash}>
                    {log.hash?.length > 22 ? `${log.hash.slice(0, 8)}…${log.hash.slice(-6)}` : log.hash || '—'}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-3">
                    {log.status ? <span className={`rounded-full px-2 py-1 text-xs ${/^verified$/i.test(log.status) ? 'bg-[#E3F4ED] text-emerald-800' : 'bg-[#EAEDF3] text-[#434B60]'}`}>{log.status}</span> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {hasDataGap && (
          <aside className="flex items-start gap-3 rounded-[14px] border border-[#FAD39E] bg-[#FFF3E2] p-4 text-sm">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-800" aria-hidden="true" />
            <div><p className="font-medium text-amber-800">Data gap</p><p className="mt-1 text-[#434B60]">A dash marks metadata unavailable for that audit event.</p></div>
          </aside>
        )}
      </div>
    </section>
  );
}
