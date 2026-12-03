import base64
import csv
import io
import json
import os
import sys
import uuid

import openpyxl
import pytest

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_BACKEND = os.path.join(_ROOT, "backend")
for _p in (_ROOT, _BACKEND, os.path.join(_BACKEND, "engines"), os.path.join(_BACKEND, "governance"), os.path.join(_BACKEND, "core"), os.path.join(_BACKEND, "ai_substrate")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import udi_governance_engine as udi
from unified_audit_ledger import verify_unified_ledger


def _b64_csv(rows):
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
    writer.writeheader()
    writer.writerows(rows)
    return base64.b64encode(buf.getvalue().encode("utf-8")).decode("ascii")


def _new_tenant():
    return f"test_udi_{uuid.uuid4().hex[:8]}"


def test_gtin14_mod10_check_digit():
    # Valid GS1 GTIN-14: 00884521000125 -> body 0088452100012 -> check digit?
    # Let's compute exact valid GTIN-14:
    # 1088452100001 -> weights from right: 1*3 + 0*1 + 0*3 + 0*1 + 0*3 + 1*1 + 2*3 + 5*1 + 4*3 + 8*1 + 8*3 + 0*1 + 1*3 = 3+0+0+0+0+1+6+5+12+8+24+0+3 = 62 -> (10 - 2) = 8
    valid = udi.validate_gtin_check_digit("10884521000018")
    assert valid["valid"] is True
    assert valid["normalized"] == "10884521000018"

    corrupted = udi.validate_gtin_check_digit("10884521000019")
    assert corrupted["valid"] is False
    assert "Mod-10" in corrupted["reason"]

    short = udi.validate_gtin_check_digit("12345")
    assert short["valid"] is False


def test_empty_workspace_has_zero_mock_data():
    tid = _new_tenant()
    ws = udi.get_udi_workspace(tid)
    assert ws["sources"] == []
    assert ws["ifu_documents"] == []
    assert ws["total_structured_records"] == 0
    assert ws["last_recover_run"] is None
    assert ws["last_prevent_run"] is None
    assert len(ws["decision_rules"]) == 12
    assert len(ws["true_north_matrix"]) >= 10


def test_recover_all_five_drift_categories_and_gtin_triggers():
    tid = _new_tenant()

    # Valid GTINs:
    # 0081111100001 -> right-to-left: 1*3 + 0*1 + 0*3 + 0*1 + 0*3 + 1*1 + 1*3 + 1*1 + 1*3 + 1*1 + 8*3 + 0*1 + 0*3 = 3+1+3+1+3+1+24 = 36 -> check=4 => 00811111000014
    # 0081111100002 -> +3 => sum 39 -> check=1 => 00811111000021
    # 0081111100003 -> +6 => sum 42 -> check=8 => 00811111000038
    # 0081111100004 -> +9 => sum 45 -> check=5 => 00811111000045
    ha_rows = [
        # 1. CHANGED_DRIFT (sterile changed false -> true -> GTIN_REISSUE)
        {
            "PrimaryDI": "00811111000014",
            "CatalogNumber": "CAT-101",
            "PackagingLevel": "EACH",
            "Market": "US_FDA",
            "BrandName": "CardioFlow Stent",
            "Sterile": "false",
            "SingleUse": "true",
            "PackageQuantity": "1",
            "GMDNCode": "47772",
        },
        # 2. CONFLICTING_SOURCES (SAP vs Veeva disagree on package_quantity)
        {
            "PrimaryDI": "00811111000021",
            "CatalogNumber": "CAT-102",
            "PackagingLevel": "BOX",
            "Market": "US_FDA",
            "BrandName": "SurgiCath",
            "Sterile": "true",
            "SingleUse": "true",
            "PackageQuantity": "5",
            "GMDNCode": "35123",
        },
        # 3. MISSING_IN_INTERNAL (orphaned in HA)
        {
            "PrimaryDI": "00811111000038",
            "CatalogNumber": "CAT-ORPHAN",
            "PackagingLevel": "EACH",
            "Market": "US_FDA",
            "BrandName": "Legacy Valve",
            "Sterile": "true",
            "SingleUse": "true",
            "PackageQuantity": "1",
            "GMDNCode": "40111",
        },
    ]

    sap_rows = [
        {
            "GTIN": "00811111000014",
            "MATNR": "MAT-101",
            "CatalogNumber": "CAT-101",
            "PackagingLevel": "EACH",
            "Market": "US_FDA",
            "BrandName": "CardioFlow Stent",
            "Sterile": "true",  # Changed!
            "SingleUse": "true",
            "PackageQuantity": "1",
            "GMDNCode": "47772",
        },
        {
            "GTIN": "00811111000021",
            "MATNR": "MAT-102",
            "CatalogNumber": "CAT-102",
            "PackagingLevel": "BOX",
            "Market": "US_FDA",
            "BrandName": "SurgiCath",
            "Sterile": "true",
            "SingleUse": "true",
            "PackageQuantity": "10",  # SAP says 10
            "GMDNCode": "35123",
        },
        # 4. MISSING_IN_HA + 5. FORMAT_INVALID (bad GTIN check digit)
        {
            "GTIN": "00811111000049",  # Should end in 5, not 9!
            "MATNR": "MAT-104",
            "CatalogNumber": "CAT-104",
            "PackagingLevel": "EACH",
            "Market": "US_FDA",
            "BrandName": "NeuroGuide Wire",
            "Sterile": "true",
            "SingleUse": "true",
            "PackageQuantity": "1",
            "GMDNCode": "12345",
        },
    ]

    veeva_rows = [
        {
            "GTIN": "00811111000021",
            "CatalogNumber": "CAT-102",
            "PackagingLevel": "BOX",
            "Market": "US_FDA",
            "BrandName": "SurgiCath",
            "Sterile": "true",
            "SingleUse": "true",
            "PackageQuantity": "5",  # Veeva says 5 -> conflicts with SAP 10
            "GMDNCode": "35123",
        }
    ]

    udi.upload_udi_source(tid, "ha_gudid", "gudid.csv", content_base64=_b64_csv(ha_rows))
    udi.upload_udi_source(tid, "sap_erp", "sap.csv", content_base64=_b64_csv(sap_rows))
    udi.upload_udi_source(tid, "veeva_rim", "veeva.csv", content_base64=_b64_csv(veeva_rows))

    res = udi.run_udi_recover_reconciliation(tid)
    cats = {d["drift_category"] for d in res["discrepancies"]}
    assert {"CHANGED_DRIFT", "CONFLICTING_SOURCES", "MISSING_IN_INTERNAL", "MISSING_IN_HA", "FORMAT_INVALID"}.issubset(cats)

    sterile_disc = next(d for d in res["discrepancies"] if d["attribute"] == "sterile" and d["drift_category"] == "CHANGED_DRIFT")
    assert sterile_disc["impact"] == "GTIN_REISSUE"
    assert sterile_disc["severity"] == "CRITICAL"
    assert res["estimated_rework_exposure_usd"] > 0

    # Export multi-tab Excel, CSV, JSON
    xlsx_bytes, x_name, _ = udi.export_udi_discrepancy_report(tid, "xlsx")
    assert x_name.endswith(".xlsx")
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes))
    assert set(["Executive Summary", "Attribute Discrepancies", "GTIN Trigger Impact", "Remediation Action Plan"]).issubset(set(wb.sheetnames))

    csv_bytes, c_name, _ = udi.export_udi_discrepancy_report(tid, "csv")
    assert c_name.endswith(".csv")
    assert b"Exception ID" in csv_bytes

    json_bytes, j_name, _ = udi.export_udi_discrepancy_report(tid, "json")
    assert j_name.endswith(".json")
    parsed_json = json.loads(json_bytes.decode("utf-8"))
    assert len(parsed_json["discrepancies"]) == len(res["discrepancies"])

    # Remediation + Merkle Ledger Verification
    rem_res = udi.decide_udi_remediation(
        tid=tid,
        exception_id=sterile_disc["exception_id"],
        decision="APPROVE_GTIN_REISSUE",
        actor="QA Lead",
        role="Compliance Controller",
        justification="Sterilization change confirmed under ECR-2026-09.",
    )
    assert rem_res["remediation"]["decision"] == "APPROVE_GTIN_REISSUE"

    ledger_check = verify_unified_ledger(tenant_id=tid)
    assert ledger_check["valid"] is True
    assert "UDI_GOVERNANCE" in ledger_check["modules_covered"]


def test_prevent_stop_gate_and_ifu_contradiction():
    tid = _new_tenant()

    # Upload SAP extract stating device is NON-STERILE and LATEX-FREE
    sap_rows = [
        {
            "GTIN": "00811111000014",
            "MATNR": "MAT-201",
            "CatalogNumber": "CAT-201",
            "PackagingLevel": "EACH",
            "Market": "US_FDA",
            "BrandName": "OrthoAnchor",
            "Sterile": "false",
            "SingleUse": "true",
            "PackageQuantity": "1",
            "LatexIndicator": "false",
            "MRISafety": "MR Conditional",
            "GMDNCode": "47772",
            "RxOTC": "RX",
        }
    ]
    udi.upload_udi_source(tid, "sap_erp", "sap_products.csv", content_base64=_b64_csv(sap_rows))

    # Upload IFU text contradicting SAP (IFU says SUPPLIED STERILE & CONTAINS NATURAL RUBBER LATEX)
    ifu_text = (
        "# Instructions for Use - OrthoAnchor\n\n"
        "Catalog REF CAT-201 / UDI 00811111000014\n\n"
        "## Sterility\n"
        "Device is supplied sterile by EtO sterilization. Single-use only.\n\n"
        "## Warnings\n"
        "Caution: This product contains natural rubber latex which may cause allergic reactions.\n"
        "MR Conditional up to 3.0 Tesla.\n"
    )
    udi.upload_udi_source(
        tid,
        "ifu_pdf",
        "ortho_ifu.txt",
        content_base64=base64.b64encode(ifu_text.encode("utf-8")).decode("ascii"),
    )

    gate = udi.run_udi_prevent_gate(tid, target_market="US_FDA", strictness_mode="STRICT")
    assert gate["overall_verdict"] == "HARD_BLOCK"
    assert gate["verdict_counts"]["HARD_BLOCK"] == 1
    assert gate["readiness_score_pct"] == 0.0

    # Clean product via webhook payload check -> PASS
    tid_clean = _new_tenant()
    clean_gate = udi.run_udi_prevent_gate(
        tid_clean,
        product_records=[
            {
                "GTIN": "00811111000014",
                "CatalogNumber": "CAT-900",
                "PackagingLevel": "EACH",
                "PackageQuantity": "1",
                "Sterile": "true",
                "SingleUse": "true",
                "LatexIndicator": "false",
                "MRISafety": "MR Safe",
                "BrandName": "CleanScope",
                "GMDNCode": "47772",
                "RxOTC": "RX",
            }
        ],
        target_market="US_FDA",
    )
    assert clean_gate["overall_verdict"] == "PASS"
    assert clean_gate["readiness_score_pct"] == 100.0
    assert clean_gate["ai_telemetry"]["route_decision"] == "DETERMINISTIC_SUFFICIENT"
    assert clean_gate["ai_telemetry"]["llm_calls"] == 0


def test_smart_ai_routing_and_per_node_overrides(monkeypatch):
    tid = _new_tenant()
    ha_rows = [
        {
            "PrimaryDI": "00811111000021",
            "CatalogNumber": "CAT-202",
            "PackagingLevel": "BOX",
            "Market": "US_FDA",
            "BrandName": "SurgiCath",
            "Sterile": "true",
            "SingleUse": "true",
            "PackageQuantity": "5",
            "GMDNCode": "35123",
        }
    ]
    sap_rows = [{**ha_rows[0], "PackageQuantity": "10"}]
    veeva_rows = [{**ha_rows[0], "PackageQuantity": "5"}]
    udi.upload_udi_source(tid, "ha_gudid", "ha.csv", content_base64=_b64_csv(ha_rows))
    udi.upload_udi_source(tid, "sap_erp", "sap.csv", content_base64=_b64_csv(sap_rows))
    udi.upload_udi_source(tid, "veeva_rim", "veeva.csv", content_base64=_b64_csv(veeva_rows))

    # 1. Forced deterministic -> 0 LLM calls
    det_res = udi.run_udi_recover_reconciliation(tid, ai_mode="deterministic")
    assert det_res["ai_telemetry"]["route_decision"] == "FORCED_DETERMINISTIC"
    assert det_res["ai_telemetry"]["llm_calls"] == 0

    # 2. Smart Auto with mocked llm_gateway escalates because SAP vs Veeva conflict lowers confidence below 0.85
    class _FakeResp:
        content = json.dumps({
            "executive_summary": "SAP and Veeva conflict on package_quantity (10 vs 5) triggers a GS1 GTIN reissue review.",
            "advisories": {},
        })
        model = "gpt-4o-mini"
        total_tokens = 142
        cached = False
        latency_ms = 210

    monkeypatch.setattr(udi.llm_gateway, "chat_completion", lambda **kwargs: _FakeResp())
    smart_res = udi.run_udi_recover_reconciliation(tid, ai_mode="smart_auto", ai_confidence_threshold=0.85)
    assert smart_res["ai_telemetry"]["route_decision"] == "SMART_ESCALATED_TO_LLM"
    assert smart_res["ai_telemetry"]["engine_used"] == "hybrid_llm_gateway"
    assert smart_res["ai_telemetry"]["llm_calls"] == 1
    assert "package_quantity" in smart_res["ai_telemetry"]["ai_summary"]

    # 3. Per-node AI disable override forces deterministic even when global is smart_auto
    node_off_res = udi.run_udi_recover_reconciliation(
        tid,
        ai_mode="smart_auto",
        node_ai_configs={"rules-node-1": {"nodeType": "rules", "aiEnabled": False}},
    )
    assert node_off_res["ai_telemetry"]["route_decision"] == "FORCED_DETERMINISTIC"
    assert node_off_res["ai_telemetry"]["llm_calls"] == 0
    assert "rules-node-1:disabled" in node_off_res["ai_telemetry"]["node_overrides_applied"]


def test_ai_rule_synthesis_and_justification_copilot(monkeypatch):
    tid = _new_tenant()

    # Deterministic regulatory clause parsing (no LLM)
    synth_det = udi.synthesize_udi_rule_from_text(
        tid=tid,
        regulatory_text="Per EU MDR Annex VI Part C, any change to MRI safety classification or sterility requires a new UDI-DI / GTIN reissue.",
        target_market="EU_MDR",
        ai_mode="deterministic",
    )
    assert synth_det["status"] == "success"
    assert synth_det["requires_human_approval"] is True
    assert synth_det["draft_rule"]["impact"] == "GTIN_REISSUE"
    assert "mri_safety" in synth_det["draft_rule"]["attributes"]
    assert synth_det["ai_telemetry"]["llm_calls"] == 0

    # Mocked LLM rule synthesis
    class _FakeRuleResp:
        content = json.dumps({
            "name": "Cold Chain Storage Drift Rule",
            "description": "Triggers HA update when storage conditions drift across ERP and RIM.",
            "attributes": ["storage_conditions", "shelf_life_months"],
            "drift_categories": ["CHANGED_DRIFT", "CONFLICTING_SOURCES"],
            "impact": "HA_UPDATE",
            "severity": "HIGH",
            "regulatory_ref": "EU MDR Annex VI Part C",
            "rework_cost_usd": 22000,
            "rationale": "Storage condition updates require EUDAMED metadata submission without new GTIN.",
        })
        model = "gpt-4o-mini"
        total_tokens = 180
        cached = False
        latency_ms = 190

    monkeypatch.setattr(udi.llm_gateway, "chat_completion", lambda **kwargs: _FakeRuleResp())
    synth_llm = udi.synthesize_udi_rule_from_text(
        tid=tid,
        regulatory_text="Changes to cold chain storage temperature or shelf life must update EUDAMED within 30 days.",
        target_market="EU_MDR",
        ai_mode="smart_auto",
    )
    assert synth_llm["draft_rule"]["impact"] == "HA_UPDATE"
    assert "storage_conditions" in synth_llm["draft_rule"]["attributes"]
    assert synth_llm["ai_telemetry"]["engine_used"] == "hybrid_llm_gateway"
    assert synth_llm["ai_telemetry"]["llm_calls"] == 1

    # Justification Copilot on an active RECOVER exception
    ha_rows = [{"PrimaryDI": "00811111000014", "CatalogNumber": "CAT-9", "BrandName": "CardioFlex", "Sterile": "false", "SingleUse": "true", "PackageQuantity": "1", "PackagingLevel": "EACH", "Market": "US_FDA"}]
    sap_rows = [{**ha_rows[0], "Sterile": "true"}]
    udi.upload_udi_source(tid, "ha_gudid", "ha.csv", content_base64=_b64_csv(ha_rows))
    udi.upload_udi_source(tid, "sap_erp", "sap.csv", content_base64=_b64_csv(sap_rows))
    rec = udi.run_udi_recover_reconciliation(tid, ai_mode="deterministic")
    exc_id = rec["discrepancies"][0]["exception_id"]

    draft_det = udi.draft_udi_remediation_justification(
        tid=tid,
        exception_id=exc_id,
        decision="APPROVE_GTIN_REISSUE",
        ai_mode="deterministic",
    )
    assert exc_id in draft_det["draft_justification"]
    assert "00811111000014" in draft_det["draft_justification"]
    assert draft_det["ai_telemetry"]["llm_calls"] == 0


def test_unified_full_audit_and_evaluation_sample_kit():
    tid = _new_tenant()
    kit_res = udi.load_udi_sample_kit(tid, ai_mode="deterministic")
    assert kit_res["status"] == "success"
    assert kit_res["is_sample_kit"] is True
    assert len(kit_res["loaded_files"]) == 4
    assert kit_res["workspace"]["is_sample_kit_loaded"] is True

    audit = udi.run_udi_full_audit(tid, ai_mode="deterministic")
    assert audit["status"] == "success"
    assert audit["recover"]["total_discrepancies"] >= 5
    assert audit["prevent"]["overall_verdict"] == "HARD_BLOCK"
    assert audit["audit_summary"]["gtin_reissue_count"] >= 2
    assert audit["audit_summary"]["prevent_verdict"] == "HARD_BLOCK"

    # Save snapshot to Audit History, reset workspace (+ New Audit), verify history preserved & restore works
    saved = udi.save_udi_audit_snapshot(tid, name="Q4 NeuroShield Audit")
    snap_id = saved["snapshot"]["snapshot_id"]
    assert saved["snapshot"]["name"] == "Q4 NeuroShield Audit"
    assert len(saved["workspace"]["audit_history"]) == 1

    cleared = udi.reset_udi_workspace(tid)
    assert cleared["workspace"]["sources"] == []
    assert cleared["workspace"]["last_recover_run"] is None
    assert cleared["workspace"]["last_prevent_run"] is None
    assert len(cleared["workspace"]["audit_history"]) == 1  # History preserved across New Audit!

    restored = udi.restore_udi_audit_snapshot(tid, snap_id)
    assert len(restored["workspace"]["sources"]) == 3
    assert restored["workspace"]["last_recover_run"]["total_discrepancies"] == audit["recover"]["total_discrepancies"]

    deleted = udi.delete_udi_audit_snapshot(tid, snap_id)
    assert deleted["workspace"]["audit_history"] == []
