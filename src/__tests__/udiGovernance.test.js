import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { API_BASE_URL, udiApi } from '../services/apiClient';
import { resolveScreenFromLocation } from '../context/NavigationContext';
import { getStudioRoute } from '../data/studioRoutes';
import { DIRECTORY_SECTIONS } from '../components/common/navigate/PlatformDirectoryColumn';
import { TEMPLATE_AUTOFILLS, getWorkflowTemplate } from '../data/workflowTemplates';
import { UDI_PIPELINE_TEMPLATES, synthesizeUdiPipelineFromPrompt } from '../components/udi/UdiTemplateGallery';
import { detectUdiSourceRole } from '../components/udi/UdiBusinessWorkbench';

describe('UDI Regulatory Governance Studio Integration', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds correct UDI API URLs and request payloads', async () => {
    fetch.mockResolvedValue({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'success' }),
    });

    await udiApi.getWorkspace();
    expect(fetch.mock.calls[0][0]).toBe(`${API_BASE_URL}/udi/workspace`);
    expect(fetch.mock.calls[0][1].method).toBe('GET');

    await udiApi.runRecover({ targetMarket: 'US_FDA' });
    expect(fetch.mock.calls[1][0]).toBe(`${API_BASE_URL}/udi/recover/run`);
    expect(fetch.mock.calls[1][1].method).toBe('POST');

    await udiApi.runPreventGate({ targetMarket: 'EU_MDR', strictnessMode: 'STRICT' });
    expect(fetch.mock.calls[2][0]).toBe(`${API_BASE_URL}/udi/prevent/gate`);
    expect(fetch.mock.calls[2][1].method).toBe('POST');

    await udiApi.decideRemediation({
      exceptionId: 'EXC_123',
      decision: 'APPROVE_GTIN_REISSUE',
      justification: 'Verified change',
    });
    expect(fetch.mock.calls[3][0]).toBe(`${API_BASE_URL}/udi/remediation/decide`);
    expect(fetch.mock.calls[3][1].method).toBe('POST');

    await udiApi.synthesizeRule({
      regulatoryText: 'Per FDA 21 CFR 830.50, sterility changes require a new GTIN.',
      targetMarket: 'US_FDA',
      aiMode: 'smart_auto',
    });
    expect(fetch.mock.calls[4][0]).toBe(`${API_BASE_URL}/udi/rules/synthesize`);
    expect(fetch.mock.calls[4][1].method).toBe('POST');

    await udiApi.draftJustification({
      exceptionId: 'EXC_123',
      decision: 'APPROVE_GTIN_REISSUE',
      aiMode: 'smart_auto',
    });
    expect(fetch.mock.calls[5][0]).toBe(`${API_BASE_URL}/udi/remediation/draft-justification`);
    expect(fetch.mock.calls[5][1].method).toBe('POST');

    await udiApi.runFullAudit({ aiMode: 'smart_auto' });
    expect(fetch.mock.calls[6][0]).toBe(`${API_BASE_URL}/udi/audit/run`);
    expect(fetch.mock.calls[6][1].method).toBe('POST');

    await udiApi.loadSampleKit({ aiMode: 'smart_auto' });
    expect(fetch.mock.calls[7][0]).toBe(`${API_BASE_URL}/udi/sample-kit/load`);
    expect(fetch.mock.calls[7][1].method).toBe('POST');

    await udiApi.saveHistory({ name: 'Q4 Audit' });
    expect(fetch.mock.calls[8][0]).toBe(`${API_BASE_URL}/udi/history/save`);
    expect(fetch.mock.calls[8][1].method).toBe('POST');

    await udiApi.restoreHistory('hist_123');
    expect(fetch.mock.calls[9][0]).toBe(`${API_BASE_URL}/udi/history/hist_123/restore`);
    expect(fetch.mock.calls[9][1].method).toBe('POST');

    await udiApi.deleteHistory('hist_123');
    expect(fetch.mock.calls[10][0]).toBe(`${API_BASE_URL}/udi/history/hist_123`);
    expect(fetch.mock.calls[10][1].method).toBe('DELETE');

    expect(udiApi.getExportUrl('xlsx')).toBe(`${API_BASE_URL}/udi/export?format=xlsx`);
    expect(udiApi.getExportUrl('csv')).toBe(`${API_BASE_URL}/udi/export?format=csv`);
  });

  it.each(['#udi-studio', '#udi-governance', '#udi'])('resolves %s to udi-studio', (hash) => {
    vi.stubGlobal('window', { location: { hash, pathname: '/' } });
    expect(resolveScreenFromLocation()).toBe('udi-studio');
    expect(getStudioRoute('udi-studio').section).toBe('udi-studio');
  });

  it('registers UDI Governance Studio in PlatformDirectoryColumn', () => {
    const ops = DIRECTORY_SECTIONS.find((s) => s.group === 'OPERATIONS');
    expect(ops).toBeDefined();
    const udiNav = ops.items.find((i) => i.screen === 'udi-studio');
    expect(udiNav).toBeDefined();
    expect(udiNav.label).toBe('UDI Governance Studio');
  });

  it('registers zero-mock-data UDI templates in workflowTemplates', () => {
    const recover = TEMPLATE_AUTOFILLS.udi_recover_reconciliation;
    const prevent = TEMPLATE_AUTOFILLS.udi_prevent_readiness;
    expect(recover).toBeDefined();
    expect(prevent).toBeDefined();
    expect(recover.nodes[0].rowCount).toBe('');
    expect(prevent.nodes[0].rowCount).toBe('');
    expect(getWorkflowTemplate('udi_prevent_readiness').id).toBe('udi_prevent_readiness');
    expect(getWorkflowTemplate('udi_recover_reconciliation').id).toBe('udi_recover_reconciliation');
  });

  it('provides the Unified Slide 6, RECOVER, and PREVENT UDI templates and auto-role detection', () => {
    expect(UDI_PIPELINE_TEMPLATES.map((t) => t.id)).toEqual([
      'udi_full_lifecycle',
      'udi_recover_reconciliation',
      'udi_prevent_readiness',
    ]);
    expect(UDI_PIPELINE_TEMPLATES.map((t) => t.category)).toEqual(['UNIFIED', 'RECOVER', 'PREVENT']);

    const fullDraft = synthesizeUdiPipelineFromPrompt('Full end-to-end UDI governance pipeline');
    expect(fullDraft.mode).toBe('unified');

    const drafted = synthesizeUdiPipelineFromPrompt('Reconcile FDA GUDID against SAP ERP');
    expect(drafted.nodes.some((n) => n.config?.udiSourceType === 'ha_gudid')).toBe(true);
    expect(drafted.nodes.some((n) => n.config?.udiSourceType === 'sap_erp')).toBe(true);
    expect(drafted.mode).toBe('recover');

    const prevDraft = synthesizeUdiPipelineFromPrompt('Validate IFU PDF against True North stop-gate');
    expect(prevDraft.nodes.some((n) => n.config?.udiSourceType === 'ifu_pdf')).toBe(true);
    expect(prevDraft.mode).toBe('prevent');

    expect(detectUdiSourceRole('1_FDA_GUDID_Submitted_Baseline.csv')).toBe('ha_gudid');
    expect(detectUdiSourceRole('2_SAP_ERP_Material_Master.csv')).toBe('sap_erp');
    expect(detectUdiSourceRole('3_Veeva_RIM_Product_Extract.csv')).toBe('veeva_rim');
    expect(detectUdiSourceRole('4_NeuroShield_IFU_Labeling.txt')).toBe('ifu_pdf');
  });
});
