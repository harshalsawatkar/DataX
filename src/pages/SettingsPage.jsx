import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, Clock, Copy, File, Key, Plug, Plus, RotateCw, Shield, X } from 'lucide-react';
import { api } from '../services/apiClient';

const tabs = [
  ['general', 'Organization & profile', File],
  ['scheduling', 'Pipeline schedules', Clock],
  ['alerts', 'Alerts & webhooks', Bell],
  ['team', 'Team & roles', Shield],
  ['apikeys', 'API keys & secrets', Key],
];
const roles = [
  ['Tenant admin', 'Full control incl. licenses & SIEM'],
  ['Data steward', 'Review and resolve quarantine'],
  ['Security auditor', 'Audit ledger and exports'],
  ['Read-only viewer', 'View workflows and runs'],
];
const presets = [
  ['0 * * * *', 'Hourly · 0 * * * *', 'Every hour at minute 0 UTC.'],
  ['0 0 * * *', 'Daily at midnight · 0 0 * * *', 'Every day at 00:00 UTC.'],
  ['0 8 * * 1', 'Weekly Mon 08:00 UTC', 'Every Monday at 08:00 UTC.'],
];
const regions = [
  ['us-east-2', 'AWS us-east-2 (Ohio)'],
  ['eu-central-1', 'AWS eu-central-1 (Frankfurt)'],
  ['centralindia', 'Azure India Central (Pune)'],
];
const timezones = ['UTC', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Kolkata', 'Asia/Tokyo'];
const languages = ['English (United States)', 'English (United Kingdom)', 'Deutsch (Germany)', 'Français (France)', '日本語 (Japan)'];
const fieldClass = 'min-h-10 w-full rounded-[10px] border border-[#CDD2DE] bg-white px-3 py-2 text-sm font-normal outline-none focus:border-[#2D50F4] focus:ring-1 focus:ring-[#2D50F4] dark:border-slate-600 dark:bg-[#24242C]';
const primaryButton = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#2D50F4] px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50';
const dangerButton = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#F8BFBA] px-3.5 text-sm font-medium text-[#BE302B] hover:bg-red-50 disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-950';
const muted = 'text-[#5F6678] dark:text-slate-300';
const badge = 'rounded-full bg-[#E3F4ED] px-2 py-0.5 text-xs font-medium text-emerald-800';
const softBlue = 'bg-[#EBEEFC] dark:bg-[#2A304A]';
const surface = 'bg-[#F6F7F9] dark:bg-[#25252D]';

function preference(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function Field({ label, children }) {
  return (
    <label className="block min-w-0 space-y-1.5 text-sm font-medium">
      <span className="block">{label}</span>
      {children}
    </label>
  );
}

function Dialog({ title, subtitle, icon: Icon, dismiss, busy, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="settings-dialog-title" onCancel={event => {
      event.preventDefault();
      if (!busy) dismiss();
    }} className="m-auto w-[calc(100%-2rem)] max-w-[520px] overflow-hidden rounded-[24px] bg-white p-0 text-[#0B1120] shadow-2xl backdrop:bg-slate-950/40 dark:bg-[#1D1D24] dark:text-slate-100">
      <div className="flex items-center gap-3.5 border-b border-[#DFE3ED] px-6 py-5 dark:border-white/10">
        {Icon && <span className={`grid size-12 shrink-0 place-items-center rounded-xl ${surface}`}><Icon size={22} /></span>}
        <div className="min-w-0 flex-1">
          <h3 id="settings-dialog-title" className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h3>
          {subtitle && <p className={`mt-0.5 text-xs ${muted}`}>{subtitle}</p>}
        </div>
        <button type="button" aria-label="Close dialog" onClick={dismiss} disabled={busy} className="shrink-0 rounded-lg p-2 hover:bg-slate-500/10 disabled:opacity-50"><X size={16} /></button>
      </div>
      {children}
    </dialog>
  );
}

export default function SettingsPage() {
  const [tab, setTab] = useState(() => {
    const saved = preference('datax_settings_active_tab', 'general');
    return tabs.some(([id]) => id === saved) ? saved : 'general';
  });
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState({});
  const [timezone, setTimezone] = useState(() => preference('datax_timezone_pref', 'UTC'));
  const [language, setLanguage] = useState(() => preference('datax_locale_pref', languages[0]));
  const [notice, setNotice] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState(roles[1][0]);

  useEffect(() => {
    let current = true;
    api.get('/settings/tenant').then(result => {
      if (!result?.settings) throw new Error('Invalid settings response');
      if (current) {
        const saved = result.settings;
        const region = regions.find(([id, label]) => [id, label].includes(saved.data_residency));
        setDraft({ ...saved, data_residency: region?.[0] ?? saved.data_residency });
        setSettings(saved);
      }
    }).catch(() => {
      if (current) setLoadFailed(true);
    });
    return () => { current = false; };
  }, [loadAttempt]);

  function changeTab(id) {
    setTab(id);
    setNotice(null);
    try { localStorage.setItem('datax_settings_active_tab', id); } catch {}
  }

  function edit(key, value) {
    setDraft(previous => ({ ...previous, [key]: value }));
  }

  async function mutate(request, success, apply) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await request();
      apply(result);
      setNotice({ text: success });
    } catch (error) {
      setNotice({ text: error.message || 'The settings could not be updated.', error: true });
    } finally {
      setBusy(false);
    }
  }

  function save(event, fields) {
    event.preventDefault();
    const updates = Object.fromEntries(fields.map(key => [key, draft[key]]));
    if (fields.includes('cron_expression')) {
      const cron = (updates.cron_expression || '').trim().replace(/\s+/g, ' ');
      if (cron.split(' ').length !== 5) {
        setNotice({ text: 'Enter a five-field cron expression in UTC.', error: true });
        return;
      }
      updates.cron_expression = cron;
    }
    mutate(() => api.post('/settings/tenant', updates), 'Settings saved.', result => {
      if (!result?.settings) throw new Error('The server did not confirm the save.');
      setSettings(result.settings);
      if (fields.includes('company_name')) {
        try {
          localStorage.setItem('datax_timezone_pref', timezone);
          localStorage.setItem('datax_locale_pref', language);
        } catch {
          throw new Error('Organization settings saved. This browser could not store your timezone and language preferences.');
        }
      }
    });
  }

  function updateTeam(request, message, membersFrom) {
    mutate(request, message, result => {
      const members = membersFrom(result);
      if (!Array.isArray(members)) throw new Error('The server did not confirm the team update.');
      setSettings(previous => ({ ...previous, team_members: members }));
      setDialog(null);
    });
  }

  const members = settings?.team_members ?? [];
  const key = settings?.api_key;
  const maskedKey = key ? (key.includes('...') || key.length <= 16 ? key : `${key.slice(0, 14)}...${key.slice(-4)}`) : '';
  const savedCron = settings?.cron_expression;
  const cronDescription = savedCron === '0 */6 * * *'
    ? 'Every 6 hours at minute 0 (00:00, 06:00, 12:00, 18:00 UTC).'
    : presets.find(([value]) => value === savedCron)?.[2] ?? (savedCron ? `${savedCron} (UTC)` : 'No schedule configured.');
  const dismiss = () => setDialog(null);
  const noticeBox = notice && (
    <p role={notice.error ? 'alert' : 'status'} className={`rounded-xl px-3.5 py-2.5 text-sm ${notice.error ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800'}`}>{notice.text}</p>
  );

  return (
    <section aria-labelledby="settings-title" className="min-h-[var(--studio-content-height,calc(100vh-7rem))] bg-[#F3F4F8] text-[#0B1120] dark:bg-[#141416] dark:text-slate-100">
      <header className="border-b border-[#DFE3ED] bg-white px-4 py-6 sm:px-8 xl:pt-[68px]">
        <h1 id="settings-title" className="text-[34px] font-bold leading-tight tracking-tight">Settings</h1>
        <p className={`mt-2 text-sm ${muted}`}>Organization details, access control, pipeline schedules and alert channels.</p>
      </header>

      <div className="grid grid-cols-1 items-start gap-6 px-4 py-7 sm:px-8 md:grid-cols-[minmax(170px,17.45%)_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="grid gap-0.5 sm:grid-cols-2 md:grid-cols-1">
          {tabs.map(([id, label, Icon]) => (
            <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => changeTab(id)} className={`flex min-h-[38px] items-center gap-3 rounded-[10px] px-3.5 py-2 text-start text-sm ${tab === id ? `${softBlue} text-[#2D50F4] dark:text-blue-300` : `${muted} hover:bg-slate-500/10`}`}>
              <Icon size={15} className="shrink-0" aria-hidden="true" />{label}
            </button>
          ))}
        </nav>

        <div className="min-w-0 space-y-4 rounded-[20px] border border-[#DFE3ED] bg-white p-5 shadow-sm sm:p-6 dark:border-white/10">
          {notice && !dialog && noticeBox}
          {!settings && (loadFailed ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <p>Couldn’t load settings.</p>
              <button type="button" className={primaryButton} onClick={() => { setLoadFailed(false); setLoadAttempt(attempt => attempt + 1); }}>Retry</button>
            </div>
          ) : <p role="status" className={`text-sm ${muted}`}>Loading settings…</p>)}

          {settings && tab === 'general' && (
            <form className="space-y-[18px]" onSubmit={event => save(event, ['company_name', 'data_residency'])}>
              <h2 className="text-base font-semibold">Organization &amp; profile</h2>
              <div className="grid gap-x-4 gap-y-[18px] lg:grid-cols-2">
                <Field label="Company / organization"><input className={fieldClass} required value={draft.company_name ?? ''} onChange={event => edit('company_name', event.target.value)} /></Field>
                <Field label="Tenant ID"><input readOnly className={`${fieldClass} !bg-[#F6F7F9] dark:!bg-[#25252D] ${muted}`} value={settings.tenant_id ?? ''} /></Field>
                <Field label="Default data residency">
                  <select className={fieldClass} value={draft.data_residency ?? ''} onChange={event => edit('data_residency', event.target.value)}>
                    {!regions.some(([id]) => id === draft.data_residency) && <option value={draft.data_residency ?? ''}>{draft.data_residency || 'Select a region'}</option>}
                    {regions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                  <span className={`block text-xs ${muted}`}>Also available · {regions.filter(([id]) => id !== draft.data_residency).map(([, label]) => label).join(', ')}</span>
                </Field>
                <div className="space-y-1.5 text-sm font-medium"><p>Environment tier</p><span className={badge}>{settings.environment_tier || 'Production enterprise v2.5.0'}</span></div>
                <Field label="Timezone for audit & logs">
                  <select className={fieldClass} value={timezone} onChange={event => setTimezone(event.target.value)}>
                    {[...new Set([...timezones, timezone])].map(value => <option key={value}>{value}</option>)}
                  </select>
                </Field>
                <Field label="Language"><select className={fieldClass} value={language} onChange={event => setLanguage(event.target.value)}>{languages.map(value => <option key={value}>{value}</option>)}</select></Field>
              </div>
              <div className="flex justify-end"><button disabled={busy} className={`${primaryButton} !rounded-full`}>Save changes</button></div>
            </form>
          )}

          {settings && tab === 'scheduling' && (
            <form className="space-y-[18px]" onSubmit={event => save(event, ['cron_expression'])}>
              <div><h2 className="text-base font-semibold">Pipeline scheduling</h2><p className={`mt-0.5 text-xs ${muted}`}>Run cleaning and SAP reconciliation on a recurring cron schedule</p></div>
              <Field label="Cron expression (5-field, UTC)"><input required className={fieldClass} value={draft.cron_expression ?? ''} onChange={event => edit('cron_expression', event.target.value)} /></Field>
              <div className={`flex gap-3 rounded-[14px] p-3.5 text-sm ${softBlue}`}>
                <Clock size={15} className="mt-0.5 shrink-0 text-[#2D50F4] dark:text-blue-300" />
                <div><p className="font-medium text-[#2D50F4] dark:text-blue-300">Current schedule</p><p className={`mt-1 ${muted}`}>{cronDescription}</p></div>
              </div>
              <div className={`flex flex-wrap items-center gap-2 text-xs ${muted}`}>
                <span>Presets</span>
                {presets.map(([value, label]) => <button type="button" key={value} onClick={() => edit('cron_expression', value)} className="rounded-full border border-[#DFE3ED] px-3 py-1.5 hover:bg-slate-500/10 dark:border-white/15">{label}</button>)}
              </div>
              <div className="flex justify-end"><button disabled={busy} className={primaryButton}>Update schedule</button></div>
            </form>
          )}

          {settings && tab === 'alerts' && (
            <form className="space-y-[18px]" onSubmit={event => save(event, ['email_alerts', 'slack_webhook'])}>
              <div><h2 className="text-base font-semibold">Alert channels &amp; escalation</h2><p className={`mt-0.5 text-xs ${muted}`}>Notify on quarantine violations or pipeline circuit-breaker trips</p></div>
              <Field label="Email recipients (comma-separated)"><input className={fieldClass} type="email" multiple value={draft.email_alerts ?? ''} onChange={event => edit('email_alerts', event.target.value)} /></Field>
              <Field label="Slack incoming webhook URL"><input className={fieldClass} type="password" autoComplete="off" placeholder="https://hooks.slack.com/services/..." value={draft.slack_webhook ?? ''} onChange={event => edit('slack_webhook', event.target.value)} /></Field>
              <div className="flex justify-end"><button disabled={busy} className={`${primaryButton} min-w-40`}>Save channels</button></div>
            </form>
          )}

          {settings && tab === 'team' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h2 className="text-base font-semibold">Team &amp; role-based access</h2><p className={`mt-0.5 text-xs ${muted}`}>Permissions for data stewards, pipeline engineers and auditors</p></div>
                <button type="button" disabled={busy} className={primaryButton} onClick={() => { setNotice(null); setDialog('invite'); }}><Plus size={16} /> Invite member</button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                {roles.map(([role, description]) => (
                  <div key={role} className={`rounded-xl p-3 ${softBlue}`}>
                    <h3 className="text-sm font-medium">{role}</h3><p className={`mt-0.5 text-xs ${muted}`}>{description}</p>
                  </div>
                ))}
              </div>
              <div className="relative overflow-x-auto rounded-2xl border border-[#DFE3ED] dark:border-white/10">
                <table className="w-full text-left text-sm">
                  <thead className={`border-b border-[#DFE3ED] text-xs uppercase tracking-wide dark:border-white/10 ${surface} ${muted}`}>
                    <tr>{['Name & email', 'Role', 'Status', ''].map(label => <th scope="col" key={label} className="whitespace-nowrap px-3.5 py-2.5 font-medium">{label || <span className="sr-only">Actions</span>}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-[#DFE3ED] dark:divide-white/10">
                    {members.length === 0 && <tr><td colSpan={4} className={`px-4 py-6 text-center ${muted}`}>No team members listed.</td></tr>}
                    {members.map(member => (
                      <tr key={member.id}>
                        <td className="px-3.5 py-2.5"><p className="font-medium">{member.name}</p><p className={`text-xs ${muted}`}>{member.email}</p></td>
                        <td className="w-1/3 min-w-40 px-3.5 py-2.5"><select className={fieldClass} disabled={busy} aria-label={`Role for ${member.name || member.email}`} value={roles.find(([role]) => role.toLowerCase() === member.role?.toLowerCase())?.[0] || member.role || ''} onChange={event => {
                          const newMembers = members.map(item => item.id === member.id ? { ...item, role: event.target.value } : item);
                          updateTeam(() => api.post('/settings/tenant', { team_members: newMembers }), 'Team role updated.', result => result?.settings?.team_members);
                        }}>
                          {!roles.some(([role]) => role.toLowerCase() === member.role?.toLowerCase()) && <option value={member.role || ''}>{member.role || 'Select a role'}</option>}
                          {roles.map(([role]) => <option key={role}>{role}</option>)}
                        </select></td>
                        <td className="px-3.5 py-2.5"><span className={member.status === 'Active' ? badge : `rounded-full px-2 py-0.5 text-xs ${surface}`}>{member.status || '—'}</span></td>
                        <td className="px-3.5 py-2.5"><button type="button" disabled={busy} className="text-[#2D50F4] hover:underline dark:text-blue-300" onClick={() => { setNotice(null); setDialog({ member }); }}>Remove<span className="sr-only"> {member.name}</span></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {settings && tab === 'apikeys' && (
            <>
              <div><h2 className="text-base font-semibold">API keys &amp; secrets</h2><p className={`mt-0.5 text-xs ${muted}`}>Manage the bearer key configured for pipeline integrations.</p></div>
              <div className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#DFE3ED] p-4 dark:border-white/10 ${surface}`}>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white dark:bg-[#303039]"><Plug size={20} /></span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-medium">Production secret key</p>{key && <span className={badge}>Configured</span>}</div>
                    <p className={`mt-1 break-all text-xs ${muted}`}>{maskedKey || 'No key configured'}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" aria-label="Copy API key" disabled={!key || key.includes('...') || busy} className="grid size-11 place-items-center rounded-xl border border-[#DFE3ED] bg-white hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#303039]" onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(key);
                      setNotice({ text: 'API key copied.' });
                    } catch {
                      setNotice({ text: 'Couldn’t copy the API key.', error: true });
                    }
                  }}><Copy size={15} /></button>
                  <button type="button" disabled={busy} className={dangerButton} onClick={() => { setNotice(null); setDialog('rotate'); }}><RotateCw size={15} /> Roll &amp; rotate</button>
                </div>
              </div>
              <div className="flex gap-3 rounded-[14px] bg-[#FEF2E0] p-3.5 text-sm text-amber-900"><AlertTriangle size={15} className="mt-0.5 shrink-0" /> Update integrations that use this key after rotation.</div>
            </>
          )}
        </div>
      </div>

      {dialog === 'rotate' && (
        <Dialog title="Rotate the production key?" subtitle="Confirmation" icon={Plug} dismiss={dismiss} busy={busy}>
          <div className={`space-y-3 px-6 py-5 text-sm leading-relaxed ${muted}`}>
            <p>This will replace {maskedKey || 'the configured key'}. Update scheduled pipelines and other integrations that use it.</p>
            {noticeBox}
          </div>
          <div className="flex flex-wrap justify-end gap-3 border-t border-[#DFE3ED] px-6 py-3.5 dark:border-white/10">
            <button type="button" autoFocus disabled={busy} className="px-3 text-sm" onClick={dismiss}>Cancel</button>
            <button type="button" disabled={busy} className={dangerButton} onClick={() => mutate(() => api.post('/settings/apikeys/rotate'), 'API key rotated. Update integrations that use it.', result => {
              if (!result?.apiKey) throw new Error('The server did not return a replacement key.');
              setSettings(previous => ({ ...previous, api_key: result.apiKey }));
              dismiss();
            })}><RotateCw size={15} /> {busy ? 'Rotating…' : 'Rotate key'}</button>
          </div>
        </Dialog>
      )}

      {dialog === 'invite' && (
        <Dialog title="Invite team member" dismiss={dismiss} busy={busy}>
          <form className="space-y-4 p-6" onSubmit={event => {
            event.preventDefault();
            updateTeam(() => api.post('/settings/team/invite', { email: inviteEmail.trim(), role: inviteRole }), 'Invitation recorded.', result => result?.team_members);
          }}>
            {noticeBox}
            <Field label="Email address"><input autoFocus required type="email" className={fieldClass} value={inviteEmail} onChange={event => setInviteEmail(event.target.value)} /></Field>
            <Field label="Role assignment"><select className={fieldClass} value={inviteRole} onChange={event => setInviteRole(event.target.value)}>{roles.map(([role]) => <option key={role}>{role}</option>)}</select></Field>
            <div className="flex justify-end gap-3"><button type="button" disabled={busy} onClick={dismiss} className="px-3 text-sm">Cancel</button><button disabled={busy} className={primaryButton}>Invite member</button></div>
          </form>
        </Dialog>
      )}

      {dialog?.member && (
        <Dialog title="Remove team member?" dismiss={dismiss} busy={busy}>
          <div className="space-y-4 p-6 text-sm">
            <p>Remove {dialog.member.name || dialog.member.email} from the team list?</p>
            {noticeBox}
            <div className="flex justify-end gap-3"><button type="button" autoFocus disabled={busy} onClick={dismiss} className="px-3">Cancel</button><button type="button" disabled={busy} className={dangerButton} onClick={() => updateTeam(() => api.delete(`/settings/team/${encodeURIComponent(dialog.member.id)}`), 'Team member removed.', result => result?.team_members)}>Remove member</button></div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
