import React, { useEffect, useState } from 'react';
import { FileText, Lock } from 'lucide-react';
import { api } from '../services/apiClient';

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const number = new Intl.NumberFormat('en-US');
const gradient = 'bg-[#0B1120] bg-gradient-to-r from-[#283573] via-[#10152B] to-[#0B1120]';
const panel = 'rounded-[20px] border border-[#DFE3ED] bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#1E1E24]';
const riskRealizationRate = 0.15;
const investigationHoursPerAnomaly = 0.25;
const referencePaybackDays = 12;
const controls = [
  { key: 'volume', label: 'Monthly transaction volume', initial: 750000, min: 100000, max: 5000000, step: 50000, format: value => `${number.format(value)} records` },
  { key: 'anomalyRate', label: 'Legacy anomaly rate', initial: 1.2, min: 0.1, max: 10, step: 0.1, format: value => `${value}%` },
  { key: 'transactionValue', label: 'Average value per transaction', initial: 650, min: 50, max: 5000, step: 25, format: value => currency.format(value) },
  { key: 'hourlyRate', label: 'Blended engineering rate', initial: 150, min: 50, max: 400, step: 10, format: value => `${currency.format(value)} / h` },
];
const initialInputs = Object.fromEntries(controls.map(control => [control.key, control.initial]));
const highlights = [
  ['Dual-pipeline shadow reconciliation', 'Runs alongside legacy pipelines and measures exact parity before cutover.'],
  ['Mathematical consensus guard', 'Agent scores are clamped within ±2.5 of deterministic baselines, with fatal-flaw gates for PII and null rates.'],
  ['Non-destructive remediation', 'Compensating adjustments, ontology mapping and durable quarantine with cryptographic audit chains.'],
];

function projectAnnualValue({ volume, anomalyRate, transactionValue, hourlyRate }) {
  const annualAnomalies = volume * (anomalyRate / 100) * 12;
  const risk = Math.round(annualAnomalies * transactionValue * riskRealizationRate);
  const hours = Math.round(annualAnomalies * investigationHoursPerAnomaly);
  const payroll = Math.round(hours * hourlyRate);
  return { risk, hours, payroll, total: risk + payroll };
}

const referenceAnnualValue = projectAnnualValue(initialInputs).total;

export default function ExecutiveRoiPage() {
  const [metrics, setMetrics] = useState(null);
  const [inputs, setInputs] = useState(initialInputs);
  const [sealStatus, setSealStatus] = useState('');

  useEffect(() => {
    let current = true;
    api.get('/executive/metrics')
      .then(data => { if (current) setMetrics(data); })
      .catch(() => {});
    return () => { current = false; };
  }, []);

  const projection = projectAnnualValue(inputs);
  const paybackDays = Math.ceil(referenceAnnualValue * referencePaybackDays / projection.total);
  const modelTiles = [
    ['Annual risk mitigated', currency.format(projection.risk), 'Inverted signs, null keys and calculation mismatches', 'text-emerald-800 dark:text-emerald-300'],
    ['DevOps payroll saved', currency.format(projection.payroll), `${number.format(projection.hours)} investigation hours automated`, 'text-[#2D50F4] dark:text-blue-300'],
    ['Time to payback', `${number.format(paybackDays)} days`, 'Estimated breakeven on deployment', 'text-amber-800 dark:text-amber-300'],
    ['Total annual value', currency.format(projection.total), 'Balance sheet + engineering efficiency', 'text-[#D2FF38]'],
  ];
  const kpis = [
    ['Balance sheet risk prevented', metrics?.financial_risk_prevented_usd == null ? '—' : currency.format(metrics.financial_risk_prevented_usd)],
    ['DevOps hours saved', metrics?.engineering_hours_saved == null ? '—' : `${number.format(metrics.engineering_hours_saved)} h`, metrics?.devops_cost_saved_usd == null ? '' : `${currency.format(metrics.devops_cost_saved_usd)} direct payroll value`],
    ['Reconciliation parity', metrics?.parity_percentage == null ? '—' : `${number.format(metrics.parity_percentage)}%`],
    ['Incident MTTR', metrics?.mean_time_to_remediation_sec == null ? '—' : `${metrics.mean_time_to_remediation_sec} s`],
  ];

  async function copySeal() {
    try {
      await navigator.clipboard.writeText(metrics.cryptographic_merkle_seal);
      setSealStatus('Seal copied');
    } catch {
      setSealStatus('Could not copy seal');
    }
  }

  return (
    <section aria-labelledby="report-title" className="min-h-full bg-[#F3F4F8] text-[#0B1120] dark:bg-[#141416] dark:text-slate-100">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DFE3ED] bg-white px-4 py-6 sm:px-8 xl:pt-[68px]">
        <div className="max-w-[690px]">
          <h1 id="report-title" className="text-[34px] font-bold leading-tight tracking-tight">Executive ROI &amp; regulatory value</h1>
          <p className="mt-2 text-sm text-[#434B60] dark:text-slate-300">Business outcomes from dual-pipeline shadow reconciliation, rule-based error gating and Merkle audit chains.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <button type="button" onClick={copySeal} disabled={!metrics?.cryptographic_merkle_seal} className="inline-flex items-center gap-2 rounded-xl border border-[#CDD2DE] bg-white px-4 py-2.5 text-sm font-medium shadow-sm enabled:hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#1E1E24]">
            <Lock size={16} /> <span aria-live="polite">{sealStatus || 'Export cryptographic seal'}</span>
          </button>
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-xl bg-[#2D50F4] px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700">
            <FileText size={16} /> Print / save PDF
          </button>
        </div>
      </header>
      <div className="space-y-6 px-4 py-7 sm:px-8">
        <section aria-label="Executive metrics" className={`${gradient} grid gap-6 rounded-[24px] px-6 py-6 text-white sm:grid-cols-2 xl:grid-cols-4 xl:px-11`}>
          {kpis.map(([label, value, detail], index) => (
            <div key={label}>
              <p className="text-xs text-[#A6AEC2]">{label}</p>
              <p className={`mt-1 text-[34px] font-bold leading-tight tracking-tight ${index === 0 ? 'text-[#D2FF38]' : ''}`}>{value}</p>
              {detail && <p className="mt-1.5 text-xs text-[#A6AEC2]">{detail}</p>}
            </div>
          ))}
        </section>

        <section className={panel}>
          <h2 className="text-lg font-semibold">ROI &amp; payback model</h2>
          <p className="mt-0.5 text-xs text-[#5F6678]">Adjust operating parameters to project annual value for your lakehouse</p>
          <div className="mt-4 grid items-start gap-5 lg:grid-cols-[3fr_2fr]">
            <div className="space-y-4 rounded-2xl bg-[#F6F7F9] p-[18px] dark:bg-[#262A40]">
              {controls.map(({ key, label, min, max, step, format }) => {
                const fill = (inputs[key] - min) / (max - min) * 100;
                return (
                  <label key={key} className="block">
                    <span className="flex flex-wrap items-center justify-between gap-1 text-sm">
                      <span>{label}</span><span className="text-xs font-medium text-[#2D50F4] dark:text-blue-300">{format(inputs[key])}</span>
                    </span>
                    <input
                      type="range" min={min} max={max} step={step} value={inputs[key]}
                      aria-label={label} aria-valuetext={format(inputs[key])}
                      onChange={event => setInputs(previous => ({ ...previous, [key]: Number(event.target.value) }))}
                      className="mt-2 block h-2 w-full cursor-pointer appearance-none rounded-full focus-visible:ring-2 focus-visible:ring-[#2D50F4] focus-visible:ring-offset-4 [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#2D50F4] [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#2D50F4]"
                      style={{ background: `linear-gradient(to right, #2D50F4 ${fill}%, #EAEDF3 ${fill}%)` }}
                    />
                  </label>
                );
              })}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {modelTiles.map(([label, value, detail, color], index) => {
                const featured = index === 3;
                return (
                  <div key={label} className={`rounded-2xl p-[18px] ${featured ? gradient : 'border border-[#DFE3ED] bg-white shadow-sm dark:border-white/10'}`}>
                    <p className={`text-sm ${featured ? 'text-[#A6AEC2]' : 'text-[#434B60] dark:text-slate-300'}`}>{label}</p>
                    <p className={`mt-1 break-words text-[28px] font-semibold leading-tight tracking-tight ${color}`}>{value}</p>
                    <p className={`mt-2 text-xs ${featured ? 'text-[#A6AEC2]' : 'text-[#5F6678]'}`}>{detail}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {!!metrics?.regulatory_certifications?.length && (
          <section aria-label="Regulatory controls" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {metrics.regulatory_certifications.map(({ framework, status, controls: description }) => (
              <article key={framework} className={panel}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">{framework}</h2>
                  {status && <span className={`rounded-full px-2 py-1 text-xs capitalize ${status === 'COMPLIANT' ? 'bg-[#E3F4ED] text-emerald-800' : 'bg-[#EAEDF3] text-[#434B60]'}`}>{status.toLowerCase()}</span>}
                </div>
                <p className="mt-2 text-sm text-[#434B60] dark:text-slate-300">{description}</p>
              </article>
            ))}
          </section>
        )}

        <section className={panel}>
          <h2 className="text-lg font-semibold">Why CDOs choose DataX over legacy alternatives</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {highlights.map(([label, detail]) => (
              <div key={label}>
                <h3 className="text-sm font-medium text-[#2D50F4] dark:text-blue-300">{label}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#434B60] dark:text-slate-300">{detail}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}
