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
