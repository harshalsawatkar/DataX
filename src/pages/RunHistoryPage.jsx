import React, { useEffect, useState } from 'react';
import { ArrowLeft, PlayCircle, Search } from 'lucide-react';
import { useNavigation } from '../context/NavigationContext';
import { useRuleEngine } from '../context/RuleEngineContext';

const filters = [
  ['all', 'All executions'],
  ['success', 'Clean success'],
  ['remediated', 'Auto-remediated'],
];
const statuses = {
  success: ['Clean success', 'bg-[#E3F4ED] text-emerald-800'],
  remediated: ['Auto-remediated', 'bg-[#EBEEFE] text-[#2D50F4]'],
  quarantine: ['Quarantine held', 'bg-[#FEF2E0] text-amber-800'],
};
const formatNumber = new Intl.NumberFormat('en-US');
const tableColumns = ['Run ID', 'Workflow', 'Trigger', 'Volume', 'Target doc #', 'Duration', 'Status'];

function runStatus(run) {
  if (run.statusType && Object.hasOwn(statuses, run.statusType)) return run.statusType;
  if (run.quarantined > 0) return 'quarantine';
  if (run.autoFixed > 0) return 'remediated';
  if (['Clean Core Posted', 'Completed', 'Clean success'].includes(run.status)) return 'success';
  return null;
}

function runDate(run) {
  const timestamp = run.timestampIso || run.timestamp;
  if (!timestamp) return new Date(NaN);
  // Older server runs store UTC without a timezone suffix.
  return new Date(/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(timestamp) ? `${timestamp}Z` : timestamp);
}

function mean(values) {
  const numbers = values.filter(Number.isFinite);
  return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null;
}

export default function RunHistoryPage() {
  const { navigateTo } = useNavigation();
  const { runHistory: runs = [], refreshRunHistory, runHistoryStatus } = useRuleEngine();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  useEffect(() => {
    refreshRunHistory();
  }, [refreshRunHistory]);

  const historyUnavailable = runHistoryStatus === 'error';
  const historyLoading = runHistoryStatus === 'loading' && !runs.length;
  const query = search.trim().toLowerCase();
  const filteredRuns = runs.filter(run =>
    (filter === 'all' || filter === runStatus(run)) &&
    [run.id, run.workflow, run.thread].some(value => String(value ?? '').toLowerCase().includes(query))
  );

  const weekStart = new Date();
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - (weekStart.getDay() + 6) % 7);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(label => ({ label, clean: 0, remediated: 0 }));
  let weekRunCount = 0;
  for (const run of runs) {
    const date = runDate(run);
    if (!(date >= weekStart && date < weekEnd)) continue;
    weekRunCount += 1;
    const day = days[(date.getDay() + 6) % 7];
    day.clean += Number(run.clean) || 0;
    day.remediated += Number(run.autoFixed) || 0;
  }
  const maxVolume = Math.max(...days.map(day => day.clean + day.remediated));
  const health = mean(runs.map(run => run.health == null ? NaN : Number(run.health)));
  const duration = mean(runs.map(run => run.elapsedMs == null ? parseFloat(run.duration) : Number(run.elapsedMs) / 1000));
  const workflows = new Set(runs.map(run => run.threadId || run.workflow || run.thread).filter(Boolean)).size;
  const cards = [
    ['Runs recorded', !runs.length && (historyLoading || historyUnavailable) ? '—' : formatNumber.format(runs.length), runs.length ? `Across ${workflows} ${workflows === 1 ? 'workflow' : 'workflows'}` : historyLoading ? 'Loading history…' : historyUnavailable ? 'History unavailable' : 'No runs yet'],
    ['Mean data health', health === null ? '—' : `${health.toFixed(1)}%`, health === null ? 'No health scores' : 'Across recorded runs'],
    ['S/4HANA writeback', '—', runs.length ? 'No writeback telemetry' : 'No runs yet'],
    ['Avg execution time', duration === null ? '—' : `${duration.toFixed(1)} s`, duration === null ? 'No telemetry' : 'Across recorded runs'],
  ];

  return (
    <section aria-labelledby="report-title" className="min-h-full bg-[#F3F4F8] text-[#0B1120] dark:bg-[#141416] dark:text-slate-100">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DFE3ED] bg-white px-4 py-6 sm:px-8 xl:pt-[68px]">
        <div>
          <h1 id="report-title" className="text-[34px] font-bold leading-tight tracking-tight">Runs &amp; analytics</h1>
          <p className="mt-2 text-sm text-[#434B60] dark:text-slate-300">Execution history, health and S/4HANA dispatch logs across every workflow.</p>
        </div>
        <button type="button" onClick={() => navigateTo('workflows')} className="inline-flex items-center gap-2 self-center px-4 py-2.5 text-sm font-medium hover:text-[#2D50F4]">
          <ArrowLeft size={16} /> Back to workflows
        </button>
      </header>

      <div className="space-y-6 px-4 py-7 sm:px-8">
        {historyUnavailable && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <span>Couldn’t refresh run history.</span>
            <button type="button" className="font-medium underline" onClick={refreshRunHistory}>Retry</button>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {cards.map(([label, value, detail]) => (
            <div key={label} className="rounded-2xl border border-[#DFE3ED] bg-[#EBEEFC] p-[18px] shadow-sm dark:border-white/10 dark:bg-[#262A40]">
              <p className="text-sm text-[#434B60] dark:text-slate-300">{label}</p>
              <p className="mt-1.5 text-[28px] font-bold tracking-tight">{value}</p>
              <p className="mt-1 text-xs text-[#5F6678]">{detail}</p>
            </div>
          ))}
        </div>

        <section className="rounded-[20px] border border-[#DFE3ED] bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#1E1E24]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Weekly run volume &amp; health</h2>
              <p className="mt-1 text-xs text-[#5F6678]">Clean rows vs auto-remediated rows</p>
            </div>
            <div className="flex items-center gap-3 text-xs text-[#434B60] dark:text-slate-300">
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#2D50F4]" />Clean</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#C6D0FF]" />Auto-remediated</span>
            </div>
          </div>
          {!maxVolume ? (
            <div className="flex min-h-44 flex-col items-center justify-center gap-2 rounded-2xl bg-[#F6F7F9] p-4 text-center dark:bg-[#262A40]">
              <PlayCircle size={30} className="mb-2 text-[#2D50F4]" aria-hidden="true" />
              <p className="text-sm font-medium">{historyLoading ? 'Loading run history…' : historyUnavailable ? 'Weekly volume unavailable' : weekRunCount ? 'No clean or auto-remediated rows this week' : 'No runs recorded this week'}</p>
              {!weekRunCount && !historyLoading && !historyUnavailable && <p className="text-xs text-[#5F6678]">Run a dry run or start a live workflow to populate daily volume.</p>}
            </div>
          ) : (
            <ul className="grid grid-cols-7 gap-2 pt-4">
              {days.map(day => (
                <li key={day.label} className="flex flex-col items-center gap-1.5 text-xs text-[#5F6678]">
                  <div className="flex h-52 w-full max-w-12 flex-col justify-end" title={`${day.clean} clean, ${day.remediated} auto-remediated`} role="img" aria-label={`${day.label}: ${day.clean} clean, ${day.remediated} auto-remediated`}>
                    {day.remediated > 0 && <span className="mb-0.5 rounded bg-[#C6D0FF]" style={{ height: `${day.remediated / maxVolume * 100}%` }} />}
                    {day.clean > 0 && <span className="rounded bg-[#2D50F4]" style={{ height: `${day.clean / maxVolume * 100}%` }} />}
                  </div>
                  {day.label}
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-0.5 rounded-full bg-white p-1 text-sm" aria-label="Filter executions">
            {filters.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={`rounded-full px-3.5 py-1.5 ${filter === value ? 'bg-[#EBEEFC] text-[#2D50F4] shadow-sm' : 'text-[#434B60] hover:bg-slate-50 dark:text-slate-300'}`}>
                {label}
              </button>
            ))}
          </div>
          <label className="flex w-full items-center gap-2 rounded-full border border-[#CDD2DE] bg-white px-3.5 focus-within:border-[#2D50F4] sm:w-[300px] dark:border-white/10 dark:bg-[#1E1E24]">
            <Search size={16} className="shrink-0 text-[#434B60] dark:text-slate-300" />
            <input type="search" aria-label="Search run ID or workflow" placeholder="Search run ID or workflow..." value={search} onChange={event => setSearch(event.target.value)} className="w-full bg-transparent py-2.5 text-sm outline-none placeholder:text-[#434B60] dark:placeholder:text-slate-400" />
          </label>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-[#DFE3ED] bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#EBEEFC] text-xs uppercase dark:bg-[#262A40]">
              <tr>{tableColumns.map(label => <th key={label} scope="col" className="whitespace-nowrap px-3.5 py-3 font-medium">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-[#DFE3ED] dark:divide-white/10">
              {!filteredRuns.length && (
                <tr><td colSpan={tableColumns.length} className="px-4 py-8 text-center">
                  <p className="font-medium">{historyLoading ? 'Loading run history…' : runs.length ? 'No runs match your filters' : historyUnavailable ? 'Run history unavailable' : 'No pipeline runs yet'}</p>
                  {!runs.length && !historyLoading && !historyUnavailable && <p className="mt-2 text-xs text-[#5F6678]">Run a dry run or a live stream from a connected workflow to see history here.</p>}
                </td></tr>
              )}
              {filteredRuns.map(run => {
                const [status, color] = statuses[runStatus(run)] ?? [run.status || '—', 'bg-[#EAEDF3] text-[#434B60]'];
                const volume = run.volume ?? run.rows ?? run.records;
                const trigger = run.trigger ?? (run.isDryRun === true ? 'Dry run' : run.isDryRun === false ? 'Live' : '—');
                return (
                  <tr key={run.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-xs">{run.id}</td>
                    <td className="w-full px-3.5 py-2.5 font-medium">{run.workflow || run.thread || '—'}</td>
                    <td className="whitespace-nowrap px-3.5 py-2.5">{trigger}</td>
                    <td className="px-3.5 py-2.5 text-xs tabular-nums">{typeof volume === 'number' ? formatNumber.format(volume) : volume ?? '—'}</td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-xs">{run.targetDoc || run.docNo || '—'}</td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-xs tabular-nums">{run.duration || '—'}</td>
                    <td className="whitespace-nowrap px-3.5 py-2.5"><span className={`rounded-full px-2 py-1 text-xs ${color}`}>{status}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
