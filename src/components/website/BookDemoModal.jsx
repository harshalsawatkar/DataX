import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Building2, ChevronDown, Layers2, Mail, UserRound, X } from 'lucide-react';
import './BookDemoModal.css';

const interests = [
  ['DataX Decision Intelligence', 'DataX Decision Intelligence (SAP BW → S/4HANA → Data)'],
  ['DataGlow Continuum', 'DataGlow Continuum (Data Readiness & Quality Index)'],
  ['Ontologies & Knowledge Graphs', 'Enterprise Ontologies & Knowledge Graphs'],
  ['Comprehensive Enterprise Suite', 'Comprehensive Enterprise Suite'],
];

function DemoField({ label, icon: Icon, children }) {
  return (
    <label className="demo-field">
      <span>{label}</span>
      <span className="demo-field-control">
        <Icon aria-hidden="true" className="demo-field-icon" size={14} />
        {children}
      </span>
    </label>
  );
}

function DemoDialog({ onClose, securityReview }) {
  const dialog = useRef(null);
  const nameInput = useRef(null);
  const confirmation = useRef(null);
  const titleId = useId();
  const descriptionId = useId();
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    nameInput.current?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (submitted) confirmation.current?.focus();
  }, [submitted]);

  function dismiss() {
    dialog.current.close();
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      className="demo-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={event => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div className="demo-dialog-top">
        <span className="demo-dialog-eyebrow">Executive briefing &amp; architecture review</span>
        <button type="button" className="demo-dialog-close" aria-label="Close demo form" onClick={dismiss}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <h2 id={titleId}>{submitted ? 'Demo form complete' : 'Book a Data X demo'}</h2>
      <p id={descriptionId} className="demo-dialog-description">
        {submitted
          ? 'This form is a preview. No booking was created.'
          : 'Connect with our enterprise solution architects to discuss your SAP modernization, Ontologies & Knowledge Graphs, and DataX Decision Intelligence implementation.'}
      </p>

      {submitted ? (
        <button type="button" ref={confirmation} className="demo-dialog-submit" onClick={dismiss}>Close</button>
      ) : (
        <form className="demo-form" onSubmit={event => {
          event.preventDefault();
          setSubmitted(true);
        }}>
          <DemoField label="Full name" icon={UserRound}>
            <input ref={nameInput} name="name" autoComplete="name" placeholder="Sarah Jenkins" required />
          </DemoField>
          <DemoField label="Corporate email" icon={Mail}>
            <input name="email" type="email" autoComplete="email" placeholder="sarah.jenkins@enterprise.com" required />
          </DemoField>
          <DemoField label="Company / organization" icon={Building2}>
            <input name="company" autoComplete="organization" placeholder="Global Supply Logistics Corp" required />
          </DemoField>
          <DemoField label="Primary interest" icon={Layers2}>
            <select name="interest" defaultValue={securityReview ? 'Security review' : interests[0][0]}>
              {securityReview && <option>Security review</option>}
              {interests.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <ChevronDown aria-hidden="true" className="demo-field-chevron" size={14} />
          </DemoField>
          <button type="submit" className="demo-dialog-submit">
            Schedule technical briefing <ArrowRight size={15} aria-hidden="true" />
          </button>
        </form>
      )}
    </dialog>
  );
}

export default function BookDemoModal({ isOpen, onClose, securityReview = false }) {
  return isOpen ? <DemoDialog onClose={onClose} securityReview={securityReview} /> : null;
}
