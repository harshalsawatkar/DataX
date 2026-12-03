import React from 'react';
import { ArrowDown, ArrowRight, Check, KeyRound, Layers, LockKeyhole, ScanLine, ShieldCheck, UsersRound } from 'lucide-react';
import './SecurityPage.css';

const sections = [
  ['security-gateway', 'AI privacy gateway'],
  ['security-access', 'Access & secrets'],
  ['security-audit', 'Audit evidence'],
];

const controls = [
  [UsersRound, 'Role-based access', 'Separate permissions for admins, data stewards, operators and auditors. Review identity-provider setup for your deployment.'],
  [KeyRound, 'Scoped API keys', 'Create keys with selected scopes and an expiry date. Rotate keys when integrations or access requirements change.'],
  [Layers, 'Workspace separation', 'Workflow catalogs, run history and settings are organized by workspace. Rate limiting helps manage request volume.'],
  [LockKeyhole, 'Credential sources', 'Configure credentials through environment variables, mounted Kubernetes secrets or HashiCorp Vault, depending on your deployment.'],
  [ScanLine, 'Local sensitive-data detection', 'Pattern matching and format validation help identify personal data and secrets before supported requests are forwarded.'],
  [ShieldCheck, 'Review before writeback', 'Use sandbox runs to preview rule outcomes and quarantine exceptions. Configure human review gates where the workflow requires approval.'],
];

const evidence = [
  'Recorded workflow runs and selected governance events produce audit records.',
  'SHA-256 chain verification can flag inconsistencies in the recorded chain.',
  'Configured SIEM forwarding supports Splunk HEC, Syslog and webhooks for supported events.',
  'Export workflow audit entries as CSV for your reviewers.',
];

const records = [
  { label: 'Rule reviewed', actor: 'steward · #1041', lines: ['prev 9f2c07…', 'hash 41ab9c…'] },
  { label: 'Run completed', actor: 'operator · #1042', lines: ['prev 41ab9c…', 'hash d70e3a…'] },
  { label: 'Hash mismatch detected', actor: '#1043', lines: ['expected b3185e…', 'found 7ac012…', 'Integrity check flagged this entry'], flagged: true },
];

function FlowArrow() {
  return (
    <span className="security-flow-arrow" aria-hidden="true">
      <ArrowRight className="hidden md:block" size={20} />
      <ArrowDown className="md:hidden" size={20} />
    </span>
  );
}

export default function SecurityPage({ activeSection, onRequestReview }) {
  return (
    <div className="security-page">
      <div className="security-intro">
        <header className="security-hero security-container">
          <span className="landing-volt-bg rounded-full px-2.5 py-0.5 text-xs font-semibold">Security &amp; trust</span>
          <h1 className="landing-hero-h1">Check what leaves.<br /><span className="volt-span">Keep a record of<br className="hidden sm:block" /> what changes.</span></h1>
          <p>DataX helps teams modernize SAP and other enterprise data flows with validation rules, quarantine and audit evidence. Its privacy gateway helps protect sensitive data in supported AI requests.</p>
          <nav aria-label="Security topics" className="security-topics">
            {sections.map(([id, label]) => (
              <a key={id} href={`#${id}`} aria-current={(activeSection || sections[0][0]) === id ? 'location' : undefined}>{label}</a>
            ))}
          </nav>
        </header>

        <section id="security-gateway" className="security-container security-band">
          <h2>Keep secrets and personal data out of your AI</h2>
          <p className="security-section-lead">Send supported chat and embedding requests through the DataX privacy gateway. It inspects request content and applies policy before sending content to a configured model provider.</p>
          <div className="security-flow">
            <article className="security-panel"><h3>Your app or agent</h3><p>Sends a supported AI request through the gateway.</p></article>
            <FlowArrow />
            <article className="security-panel security-flow-gateway">
              <h3>DataX gateway</h3><p>Checks the request against the configured policy.</p>
              <ul className="security-chips" aria-label="Policy actions">{['Block', 'Mask', 'Tokenize', 'Allow'].map(action => <li key={action}>{action}</li>)}</ul>
            </article>
            <FlowArrow />
            <article className="security-panel"><h3>Model provider</h3><p>Receives the content the policy permits. Responses can restore tokens when reversible tokenization is enabled.</p></article>
          </div>

          <figure className="security-example">
            <div className="security-example-grid">
              <div className="security-panel"><h3>What you sent</h3><p>Draft a reply to <mark>buyer@example.com</mark> about invoice 88213. The card ending in <mark>4242</mark> was declined.</p></div>
              <div className="security-panel"><h3>What the provider saw</h3><p>Draft a reply to <code>[EMAIL_1]</code> about invoice 88213. The card ending in 4242 was declined.</p></div>
            </div>
            <figcaption>Illustrative example. Token values, audit records and response restoration depend on your gateway configuration.</figcaption>
          </figure>

          <ul className="security-policy">
            {[
              ['Prompt injection', 'Block'],
              ['Secrets and keys', 'Block'],
              ['SSNs and card numbers', 'Tokenize'],
              ['Emails and phones', 'Tokenize'],
            ].map(([label, action]) => <li key={label} className="security-panel"><span>{label}</span><strong>{action}</strong></li>)}
          </ul>
          <p className="security-note">Example policy. Choose how the gateway handles detected data in supported requests.</p>
        </section>
      </div>

      <section id="security-access" className="security-access security-band">
        <div className="security-container">
          <h2>Control who does what, and where secrets live</h2>
          <p className="security-section-lead">Give teams access to the workflows they manage, configure credential sources, and review sensitive changes before deployment.</p>
          <div className="security-control-grid">
            {controls.map(([Icon, title, description]) => (
              <article className="security-control" key={title}>
                <span className="security-control-icon" aria-hidden="true"><Icon size={19} /></span>
                <h3>{title}</h3><p>{description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="security-audit" className="security-audit security-band">
        <div className="security-container security-audit-grid">
          <div>
            <h2>Evidence auditors can check</h2>
            <ul className="security-checks">
              {evidence.map(item => <li key={item}><Check size={19} aria-hidden="true" />{item}</li>)}
            </ul>
            <ul className="security-chips security-evidence-chips" aria-label="Audit evidence types">
              {['Run history', 'Audit records', 'Hash checks', 'CSV exports'].map(label => <li key={label}>{label}</li>)}
            </ul>
            <p className="security-note">Review the available controls and evidence with your auditors.</p>
          </div>
          <figure className="security-ledger security-panel">
            <figcaption className="sr-only">Example audit chain with an integrity check that found a hash mismatch</figcaption>
            <ol>
              {records.map(({ label, actor, lines, flagged }) => (
                <li key={label} className={flagged ? 'security-ledger-flagged' : undefined}>
                  <div><strong>{label}</strong><span>{actor}</span></div>
                  {lines.map(line => <p key={line}>{line}</p>)}
                </li>
              ))}
            </ol>
          </figure>
        </div>
      </section>

      <section className="security-cta security-container">
        <h2>Walk your security team through it</h2>
        <p>Review the architecture, data flow and access model with your security team.</p>
        <button type="button" className="landing-demo-button" onClick={onRequestReview}>Request a security review <ArrowRight size={16} aria-hidden="true" /></button>
      </section>
    </div>
  );
}
