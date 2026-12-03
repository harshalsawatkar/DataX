"""
DataX UDI (Unique Device Identification) Regulatory Data Governance Engine
=========================================================================
Supports both client UDI use cases without any hardcoded/mock product data:
  1. RECOVER: Reconcile Health Authority baseline records (FDA GUDID / EUDAMED)
     against current internal enterprise data (SAP ERP, Veeva RIM, PLM),
     detect attribute drift across multi-key identifiers, evaluate GTIN/UDI
     impact rules, and generate prioritized remediation exception packages.
  2. PREVENT: Upstream Regulatory True North mapping & Readiness Stop-Gate
     validating structured records and unstructured IFU PDF documents via
     StructureAwareChunker + HybridVectorStore before regulatory submission.
"""

from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import os
import re
import sys
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import openpyxl
from openpyxl.styles import Font, PatternFill

_ENGINES_DIR = os.path.dirname(os.path.abspath(__file__))
_BACKEND_DIR = os.path.dirname(_ENGINES_DIR)
for _p in (
    _BACKEND_DIR,
    _ENGINES_DIR,
    os.path.join(_BACKEND_DIR, "core"),
    os.path.join(_BACKEND_DIR, "governance"),
    os.path.join(_BACKEND_DIR, "ai_substrate"),
):
    if os.path.isdir(_p) and _p not in sys.path:
        sys.path.insert(0, _p)

try:
    import duckdb  # Optional relational accelerator
except ImportError:
    duckdb = None

try:
    from paths import data_path
    from document_processor import process_universal_upload, _neutralize_cell, sanitize_upload_filename
    from unified_audit_ledger import (
        append_unified_audit_event,
        get_unified_audit_events,
        verify_unified_ledger,
    )
    from chunker import StructureAwareChunker
    from hybrid_store import HybridVectorStore
    from embedder import get_embedder, cosine_similarity
    from llm_gateway import llm_gateway, llm_request_context, LLMUnavailableError, TokenBudgetViolationError
except ImportError:
    from backend.core.paths import data_path
    from backend.governance.document_processor import process_universal_upload, _neutralize_cell, sanitize_upload_filename
    from backend.governance.unified_audit_ledger import (
        append_unified_audit_event,
        get_unified_audit_events,
        verify_unified_ledger,
    )
    from backend.ai_substrate.chunker import StructureAwareChunker
    from backend.ai_substrate.hybrid_store import HybridVectorStore
    from backend.ai_substrate.embedder import get_embedder, cosine_similarity
    try:
        from backend.core.llm_gateway import llm_gateway, llm_request_context, LLMUnavailableError, TokenBudgetViolationError
    except ImportError:
        llm_gateway = None
        llm_request_context = None
        LLMUnavailableError = RuntimeError
        TokenBudgetViolationError = RuntimeError

STORE_PATH = data_path(".udi_store.json")
CATALOG_PATH = os.path.join(_ENGINES_DIR, "udi_rules_catalog.json")

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
VALID_SOURCE_TYPES = {"ha_gudid", "sap_erp", "veeva_rim", "plm", "ifu_pdf", "true_north"}
VALID_DECISIONS = {"APPROVE_GTIN_REISSUE", "SYNC_TO_RIM", "WAIVE_WITH_RATIONALE"}
READ_ONLY_ROLES = {"AUDITOR", "READ-ONLY AUDITOR", "VIEWER", "READ_ONLY", "GUEST"}
VALID_AI_MODES = {"deterministic", "smart_auto", "deep_llm"}


# -----------------------------------------------------------------------------
# Governed Smart AI Router & LLM Gateway Adapter
# -----------------------------------------------------------------------------
def _normalize_ai_mode(ai_mode: Optional[str]) -> str:
    m = str(ai_mode or "smart_auto").strip().lower()
    if m in VALID_AI_MODES:
        return m
    if m in {"auto", "smart", "hybrid"}:
        return "smart_auto"
    if m in {"llm", "deep", "ai", "force_llm"}:
        return "deep_llm"
    if m in {"off", "none", "rule_only", "rules"}:
        return "deterministic"
    return "smart_auto"


def _normalize_threshold(threshold: Optional[float]) -> float:
    try:
        val = float(threshold if threshold is not None else 0.85)
    except (TypeError, ValueError):
        val = 0.85
    return round(max(0.50, min(0.99, val)), 2)


def _resolve_effective_node_ai(
    global_mode: str,
    global_threshold: float,
    node_ai_configs: Optional[Dict[str, Dict[str, Any]]],
    target_node_types: Tuple[str, ...],
) -> Tuple[str, float, List[str]]:
    """Resolve effective AI mode & confidence threshold from global setting + per-node overrides."""
    eff_mode = _normalize_ai_mode(global_mode)
    eff_threshold = _normalize_threshold(global_threshold)
    overrides: List[str] = []

    if not isinstance(node_ai_configs, dict) or not node_ai_configs:
        return eff_mode, eff_threshold, overrides

    matched_cfgs: List[Tuple[str, Dict[str, Any]]] = []
    for nid, cfg in node_ai_configs.items():
        if not isinstance(cfg, dict):
            continue
        ntype = str(cfg.get("nodeType") or cfg.get("type") or "").strip().lower()
        if not ntype or ntype in target_node_types:
            matched_cfgs.append((str(nid), cfg))

    if not matched_cfgs:
        return eff_mode, eff_threshold, overrides

    # Apply per-node config: explicit disable -> deterministic; explicit deep_llm -> deep_llm; threshold -> strictest
    mode_priority = {"deterministic": 0, "smart_auto": 1, "deep_llm": 2}
    explicit_modes: List[str] = []
    any_disabled = False
    any_enabled_override = False
    thresholds: List[float] = []

    for nid, cfg in matched_cfgs:
        if cfg.get("aiEnabled") is False:
            any_disabled = True
            overrides.append(f"{nid}:disabled")
            continue
        n_mode = cfg.get("aiMode")
        if n_mode:
            norm_m = _normalize_ai_mode(n_mode)
            explicit_modes.append(norm_m)
            any_enabled_override = True
            overrides.append(f"{nid}:{norm_m}")
        if cfg.get("aiConfidenceThreshold") is not None:
            thresholds.append(_normalize_threshold(cfg.get("aiConfidenceThreshold")))

    if any_disabled and not any_enabled_override:
        eff_mode = "deterministic"
    elif explicit_modes:
        # Respect highest explicit escalation among active stage nodes unless global is forced deterministic
        if eff_mode == "deterministic" and "deep_llm" not in explicit_modes:
            eff_mode = "deterministic"
        else:
            eff_mode = max(explicit_modes, key=lambda m: mode_priority.get(m, 1))

    if thresholds:
        eff_threshold = max(thresholds)

    return eff_mode, eff_threshold, overrides


def _resolve_smart_ai_routing(
    ai_mode: str,
    deterministic_confidence: float,
    threshold: float,
    ambiguity_reasons: List[str],
) -> Dict[str, Any]:
    mode = _normalize_ai_mode(ai_mode)
    thr = _normalize_threshold(threshold)
    conf = round(max(0.0, min(1.0, float(deterministic_confidence))), 3)

    if mode == "deterministic":
        return {
            "mode_requested": mode,
            "confidence_threshold": thr,
            "deterministic_confidence": conf,
            "ambiguity_reasons": ambiguity_reasons,
            "should_invoke_llm": False,
            "route_decision": "FORCED_DETERMINISTIC",
        }
    if mode == "deep_llm":
        return {
            "mode_requested": mode,
            "confidence_threshold": thr,
            "deterministic_confidence": conf,
            "ambiguity_reasons": ambiguity_reasons,
            "should_invoke_llm": True,
            "route_decision": "FORCED_DEEP_LLM",
        }

    # smart_auto: invoke LLM only if deterministic confidence drops below threshold OR ambiguity triggers exist
    should_escalate = (conf < thr) or (len(ambiguity_reasons) > 0)
    return {
        "mode_requested": mode,
        "confidence_threshold": thr,
        "deterministic_confidence": conf,
        "ambiguity_reasons": ambiguity_reasons,
        "should_invoke_llm": should_escalate,
        "route_decision": "SMART_ESCALATED_TO_LLM" if should_escalate else "DETERMINISTIC_SUFFICIENT",
    }


def _strip_json_fences(raw_text: str) -> str:
    txt = str(raw_text or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt, flags=re.IGNORECASE)
        txt = re.sub(r"\s*```$", "", txt)
    return txt.strip()


def _call_udi_llm_json(
    tid: str,
    system_prompt: str,
    user_prompt: str,
    max_tokens: int = 700,
    temperature: float = 0.1,
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    """Governed LLM JSON invocation via DataX llm_gateway with graceful fallback metadata."""
    if llm_gateway is None:
        return None, {
            "ok": False,
            "llm_calls": 0,
            "model": None,
            "tokens": 0,
            "cached": False,
            "latency_ms": 0,
            "fallback_reason": "llm_gateway module unavailable",
        }

    req_id = f"udi_{uuid.uuid4().hex[:10]}"
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]

    try:
        if llm_request_context is not None:
            with llm_request_context(req_id):
                resp = llm_gateway.chat_completion(
                    messages=messages,
                    max_tokens=max_tokens,
                    temperature=temperature,
                    tenant_id=_sanitize_tenant_id(tid),
                    request_id=req_id,
                    timeout=15.0,
                )
        else:
            resp = llm_gateway.chat_completion(
                messages=messages,
                max_tokens=max_tokens,
                temperature=temperature,
                tenant_id=_sanitize_tenant_id(tid),
                request_id=req_id,
                timeout=15.0,
            )

        cleaned = _strip_json_fences(getattr(resp, "content", ""))
        parsed = json.loads(cleaned)
        if not isinstance(parsed, dict):
            raise ValueError("LLM response was valid JSON but not an object.")
        return parsed, {
            "ok": True,
            "llm_calls": 1,
            "model": getattr(resp, "model", None),
            "tokens": int(getattr(resp, "total_tokens", 0) or 0),
            "cached": bool(getattr(resp, "cached", False)),
            "latency_ms": int(getattr(resp, "latency_ms", 0) or 0),
            "fallback_reason": None,
        }
    except (LLMUnavailableError, TokenBudgetViolationError) as e:
        return None, {
            "ok": False,
            "llm_calls": 0,
            "model": None,
            "tokens": 0,
            "cached": False,
            "latency_ms": 0,
            "fallback_reason": str(e),
        }
    except Exception as e:
        return None, {
            "ok": False,
            "llm_calls": 0,
            "model": None,
            "tokens": 0,
            "cached": False,
            "latency_ms": 0,
            "fallback_reason": f"LLM invocation fallback: {str(e)[:180]}",
        }

# Canonical UDI field aliases mapped from real-world FDA GUDID, SAP MARA/MARC/MEAN, Veeva RIM, PLM columns
CANONICAL_FIELD_ALIASES: Dict[str, Tuple[str, ...]] = {
    "gtin": ("gtin", "gtin_14", "gtin14", "primary_di", "primarydi", "udi_di", "device_id", "ean14", "ean_14", "di"),
    "material_number": ("material_number", "matnr", "material", "material_no", "sap_matnr", "sku"),
    "catalog_number": ("catalog_number", "catalog_no", "catalog", "ref", "ref_number", "reference_number", "part_number"),
    "model_number": ("model_number", "version_model_number", "versionorModelNumber".lower(), "model", "model_no"),
    "packaging_level": ("packaging_level", "pkg_level", "uom_level", "package_type", "di_type", "hierarchy_level"),
    "package_quantity": ("package_quantity", "pkg_qty", "quantity", "qty", "device_count", "base_qty", "umrez"),
    "uom": ("uom", "unit_of_measure", "meins", "package_uom", "base_uom"),
    "market": ("market", "target_market", "country", "region", "regulatory_market", "jurisdiction"),
    "brand_name": ("brand_name", "brandname", "brand", "trade_name", "maktx"),
    "device_description": ("device_description", "devicedescription", "description", "product_description", "short_desc"),
    "sterile": ("sterile", "is_sterile", "sterility", "sterilization_status", "devicesterile"),
    "sterilization_method": ("sterilization_method", "sterilizationmethod", "steril_method"),
    "single_use": ("single_use", "singleuse", "is_single_use", "reusable_indicator"),
    "latex_indicator": ("latex_indicator", "labeled_contains_nrl", "labeledcontainsnrl", "latex", "contains_latex", "nrl"),
    "mri_safety": ("mri_safety", "mri_safety_status", "mrisafetystatus", "mr_safety", "mri_status"),
    "gmdn_code": ("gmdn_code", "gmdn", "gmdn_pt_code", "emdn_code", "classification_code"),
    "rx_otc": ("rx_otc", "rx", "otc", "prescription_status"),
    "storage_conditions": ("storage_conditions", "storage_handling", "storagehandling", "storage_temp", "storage"),
    "shelf_life_months": ("shelf_life_months", "shelf_life", "expiration_months"),
    "commercial_status": ("commercial_status", "commercial_distribution_status", "commercialdistributionstatus", "status", "lifecycle_status"),
    "last_updated": ("last_updated", "updated_at", "modified_date", "submission_date", "aedat"),
}

COMPARE_ATTRIBUTES = [
    "sterile",
    "sterilization_method",
    "single_use",
    "package_quantity",
    "uom",
    "packaging_level",
    "latex_indicator",
    "mri_safety",
    "brand_name",
    "catalog_number",
    "model_number",
    "gmdn_code",
    "device_description",
    "rx_otc",
    "storage_conditions",
    "shelf_life_months",
    "commercial_status",
]

SOURCE_LABELS = {
    "ha_gudid": "Health Authority (FDA GUDID / EUDAMED)",
    "sap_erp": "SAP ERP / Material Master",
    "veeva_rim": "Veeva Vault RIM",
    "plm": "Enterprise PLM",
    "ifu_pdf": "Unstructured IFU / Labeling Docs",
    "true_north": "Regulatory True North Matrix",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sanitize_tenant_id(tid: Optional[str]) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_\-]", "", str(tid or ""))[:64]
    return clean or "tenant_enterprise"


def _assert_write_role(role: Optional[str]) -> str:
    raw = str(role or "Regulatory Data Steward").strip()
    norm = raw.upper()
    if norm in READ_ONLY_ROLES or "AUDITOR" in norm or "VIEWER" in norm or "READ" in norm:
        raise PermissionError(
            f"RBAC denied: '{raw}' has read-only access. Steward, Lead Data Engineer, or Compliance Controller role required."
        )
    return raw


def _load_default_catalog() -> Dict[str, Any]:
    with open(CATALOG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def _load_store() -> Dict[str, Any]:
    if not os.path.exists(STORE_PATH):
        return {}
    try:
        with open(STORE_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_store(store: Dict[str, Any]) -> None:
    os.makedirs(os.path.dirname(STORE_PATH), exist_ok=True)
    tmp_path = f"{STORE_PATH}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(store, f, indent=2, default=str)
    os.replace(tmp_path, STORE_PATH)


def _get_tenant_bucket(store: Dict[str, Any], tid: str) -> Dict[str, Any]:
    safe_tid = _sanitize_tenant_id(tid)
    catalog = _load_default_catalog()
    bucket = store.setdefault(
        safe_tid,
        {
            "sources": [],
            "ifu_documents": [],
            "decision_rules": catalog.get("decision_rules", []),
            "true_north_matrix": catalog.get("true_north_matrix", []),
            "last_recover_run": None,
            "last_prevent_run": None,
            "remediations": {},
            "updated_at": None,
        },
    )
    bucket.setdefault("sources", [])
    bucket.setdefault("ifu_documents", [])
    bucket.setdefault("decision_rules", catalog.get("decision_rules", []))
    bucket.setdefault("true_north_matrix", catalog.get("true_north_matrix", []))
    bucket.setdefault("remediations", {})
    return bucket


def _normalize_header(h: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(h or "").strip().lower()).strip("_")


def _collapse_header(h: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(h or "").strip().lower())


def _normalize_bool_token(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if not s:
        return ""
    low = s.lower()
    if low in {"true", "yes", "y", "1", "sterile", "single use", "single-use", "contains latex", "present"}:
        return "true"
    if low in {"false", "no", "n", "0", "non-sterile", "nonsterile", "reusable", "latex-free", "not present", "absent"}:
        return "false"
    return s


def _normalize_value(attr: str, val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if not s:
        return ""
    if attr in {"sterile", "single_use", "latex_indicator"}:
        return _normalize_bool_token(s)
    if attr == "mri_safety":
        low = s.lower()
        if "conditional" in low:
            return "MR Conditional"
        if "unsafe" in low:
            return "MR Unsafe"
        if "safe" in low:
            return "MR Safe"
        return s
    if attr == "package_quantity":
        try:
            num = float(s)
            return str(int(num)) if num.is_integer() else str(num)
        except ValueError:
            return s
    if attr == "gtin":
        digits = re.sub(r"\D", "", s)
        return digits.zfill(14) if 8 <= len(digits) <= 14 else s
    if attr in {"packaging_level", "market", "uom", "rx_otc", "commercial_status"}:
        return s.upper()
    return s


def _canonicalize_record(raw_row: Dict[str, Any], source_type: str, source_file: str, row_idx: int) -> Dict[str, Any]:
    norm_map = {_normalize_header(k): v for k, v in raw_row.items()}
    collapsed_map = {_collapse_header(k): v for k, v in raw_row.items()}
    canonical: Dict[str, Any] = {
        "_source_type": source_type,
        "_source_file": source_file,
        "_row_index": row_idx,
        "_raw": dict(raw_row),
    }
    for field, aliases in CANONICAL_FIELD_ALIASES.items():
        found_val = ""
        for alias in aliases:
            norm_alias = _normalize_header(alias)
            col_alias = _collapse_header(alias)
            if norm_alias in norm_map and norm_map[norm_alias] not in (None, ""):
                found_val = norm_map[norm_alias]
                break
            if col_alias in collapsed_map and collapsed_map[col_alias] not in (None, ""):
                found_val = collapsed_map[col_alias]
                break
        canonical[field] = _normalize_value(field, found_val)
    return canonical


# -----------------------------------------------------------------------------
# Deterministic GS1 GTIN-14 Check Digit & Format Validators
# -----------------------------------------------------------------------------
def validate_gtin_check_digit(gtin_raw: Any) -> Dict[str, Any]:
    """
    Validates GS1 GTIN (8, 12, 13, or 14 digits) using standard Modulo-10 check digit.
    Returns validation status, normalized 14-digit form, and expected vs actual check digit.
    """
    raw_str = str(gtin_raw or "").strip()
    digits = re.sub(r"\D", "", raw_str)
    if not raw_str:
        return {"valid": False, "reason": "Missing GTIN/DI value", "normalized": ""}
    if digits != raw_str and not re.fullmatch(r"[\d\-\s]+", raw_str):
        return {"valid": False, "reason": f"Non-numeric characters in GTIN '{raw_str}'", "normalized": digits}
    if len(digits) not in (8, 12, 13, 14):
        return {
            "valid": False,
            "reason": f"GTIN length {len(digits)} invalid (expected 8, 12, 13, or 14 digits)",
            "normalized": digits,
        }

    padded = digits.zfill(14)
    body = padded[:-1]
    actual_check = int(padded[-1])
    total = 0
    # GS1 weights from right to left on body (excluding check digit): 3, 1, 3, 1...
    for idx, ch in enumerate(reversed(body)):
        weight = 3 if idx % 2 == 0 else 1
        total += int(ch) * weight
    expected_check = (10 - (total % 10)) % 10
    is_valid = actual_check == expected_check
    return {
        "valid": is_valid,
        "normalized": padded,
        "actual_check_digit": actual_check,
        "expected_check_digit": expected_check,
        "reason": "" if is_valid else f"Invalid GS1 Mod-10 check digit: got {actual_check}, expected {expected_check}",
    }


def _validate_gmdn_code(gmdn_raw: Any) -> Tuple[bool, str]:
    s = str(gmdn_raw or "").strip()
    if not s:
        return True, ""
    if not re.fullmatch(r"\d{5}", s):
        return False, f"Invalid GMDN code '{s}' (expected 5-digit numeric code)"
    return True, ""


def _validate_iso_date(date_raw: Any) -> Tuple[bool, str]:
    s = str(date_raw or "").strip()
    if not s:
        return True, ""
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}(T.*)?", s):
        return True, ""
    return False, f"Non-ISO date format '{s}' (expected YYYY-MM-DD)"


# -----------------------------------------------------------------------------
# Safe XML Parser (FDA GUDID / EUDAMED XML) + IFU PDF Claim Extractor
# -----------------------------------------------------------------------------
def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


def _parse_gudid_xml(raw_bytes: bytes) -> List[Dict[str, Any]]:
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    if re.search(r"<!DOCTYPE|<!ENTITY", text, re.IGNORECASE):
        raise ValueError("Unsafe XML DOCTYPE/ENTITY declaration rejected.")
    root = ET.fromstring(text)

    devices: List[Dict[str, Any]] = []
    device_nodes = [el for el in root.iter() if _strip_ns(el.tag).lower() in {"device", "gudiddevice", "product", "udirecord"}]
    if not device_nodes:
        device_nodes = [root]

    for dev in device_nodes:
        row: Dict[str, Any] = {}
        for child in dev.iter():
            tag = _strip_ns(child.tag)
            val = (child.text or "").strip()
            if val and tag not in row:
                row[tag] = val
            # Check nested identifiers / primaryDI / packageDI
            if tag.lower() in {"deviceid", "primarydi"} and val:
                row["PrimaryDI"] = val
        if row:
            devices.append(row)
    return devices


def _extract_ifu_claims(chunks: List[str], filename: str) -> Dict[str, Any]:
    """
    Extracts structured UDI labeling claims from chunked IFU text using
    StructureAwareChunker + HybridVectorStore provenance.
    """
    full_text = "\n".join(chunks)
    low = full_text.lower()

    claims: Dict[str, Dict[str, Any]] = {}

    def _find_evidence(patterns: List[Tuple[str, str]], attr: str):
        for regex, value in patterns:
            for idx, ch in enumerate(chunks):
                m = re.search(regex, ch, re.IGNORECASE)
                if m:
                    claims[attr] = {
                        "value": value,
                        "snippet": ch[:240],
                        "chunk_index": idx + 1,
                        "source_file": filename,
                    }
                    return

    _find_evidence(
        [
            (r"\bnon[-\s]?sterile\b|\bsupplied\s+non[-\s]?sterile\b", "false"),
            (r"\bsupplied\s+sterile\b|\bsterilized\s+(?:using|by)\b|\bsterile\b", "true"),
        ],
        "sterile",
    )
    _find_evidence(
        [
            (r"\bsingle[-\s]?use\s+only\b|\bdo\s+not\s+reuse\b|\bfor\s+single\s+use\b", "true"),
            (r"\breusable\b|\bmay\s+be\s+reprocessed\b|\bmulti[-\s]?use\b", "false"),
        ],
        "single_use",
    )
    _find_evidence(
        [
            (r"\bcontains\s+natural\s+rubber\s+latex\b|\bmade\s+with\s+natural\s+rubber\s+latex\b", "true"),
            (r"\blatex[-\s]?free\b|\bdoes\s+not\s+contain\s+natural\s+rubber\s+latex\b|\bnot\s+made\s+with\s+natural\s+rubber\s+latex\b", "false"),
        ],
        "latex_indicator",
    )
    _find_evidence(
        [
            (r"\bmr\s+conditional\b|\bmri\s+conditional\b", "MR Conditional"),
            (r"\bmr\s+unsafe\b|\bdo\s+not\s+enter\s+mri\b", "MR Unsafe"),
            (r"\bmr\s+safe\b|\bmri\s+safe\b", "MR Safe"),
        ],
        "mri_safety",
    )

    storage_match = re.search(r"(store\s+(?:at|between|below|in)\s+[^.;\n]{5,80})", full_text, re.IGNORECASE)
    if storage_match:
        claims["storage_conditions"] = {
            "value": storage_match.group(1).strip(),
            "snippet": storage_match.group(0).strip(),
            "chunk_index": 1,
            "source_file": filename,
        }

    # Extract referenced product identifiers inside IFU text so claims link accurately
    gtins = sorted(set(re.findall(r"\b\d{14}\b", full_text)))
    catalogs = sorted(set(re.findall(r"\b(?:CAT|REF|MODEL|SKU)[-#:\s]*([A-Z0-9\-]{3,24})\b", full_text, re.IGNORECASE)))

    # Index chunks into HybridVectorStore to verify retrieval readiness
    store = HybridVectorStore(in_memory=True)
    doc_chunks = StructureAwareChunker(max_chunks_limit=2500).chunk_markdown("\n\n".join(chunks), filename=filename)
    indexed = store.index_document_chunks(doc_chunks or chunks, source_doc=filename)

    return {
        "filename": filename,
        "chunk_count": len(chunks),
        "indexed_chunks": indexed,
        "claims": claims,
        "referenced_gtins": gtins,
        "referenced_identifiers": catalogs,
    }


def _enrich_ifu_with_smart_ai(
    tid: str,
    chunks: List[str],
    filename: str,
    det_info: Dict[str, Any],
    ai_mode: str = "smart_auto",
    ai_confidence_threshold: float = 0.85,
) -> Dict[str, Any]:
    """Evaluate deterministic IFU extraction confidence; escalate to llm_gateway only when ambiguous or forced."""
    claims = dict(det_info.get("claims") or {})
    gtins = list(det_info.get("referenced_gtins") or [])
    identifiers = list(det_info.get("referenced_identifiers") or [])
    full_text = "\n".join(str(c) for c in (chunks or []))

    core_attrs = ("sterile", "sterilization_method", "single_use", "latex_indicator", "mri_safety")
    found_core = sum(1 for a in core_attrs if a in claims)
    det_conf = 0.96 if found_core >= 3 else (0.78 if found_core == 2 else (0.62 if found_core == 1 else 0.45))

    ambiguity_reasons: List[str] = []
    if len(full_text) >= 120 and found_core < 3:
        ambiguity_reasons.append(f"Sparse deterministic IFU extraction ({found_core}/5 core clinical attributes matched)")
    if len(full_text) >= 120 and not gtins and not identifiers:
        ambiguity_reasons.append("No explicit GTIN or Catalog identifier detected in IFU header via regex")

    routing = _resolve_smart_ai_routing(ai_mode, det_conf, ai_confidence_threshold, ambiguity_reasons)
    llm_meta: Dict[str, Any] = {
        "ok": False,
        "llm_calls": 0,
        "model": None,
        "tokens": 0,
        "cached": False,
        "latency_ms": 0,
        "fallback_reason": None,
    }
    engine_used = "deterministic_engine"

    if routing["should_invoke_llm"] and full_text.strip():
        sys_prompt = (
            "You are a Medical Device UDI Regulatory Extraction Engine (FDA 21 CFR 830 / EU MDR). "
            "Extract ONLY explicitly stated claims from the IFU document into strict JSON with keys: "
            "claims (object mapping any of sterile ['true'|'false'], sterilization_method, single_use ['true'|'false'], "
            "latex_indicator ['true'|'false'], mri_safety ['MR_SAFE'|'MR_CONDITIONAL'|'MR_UNSAFE'] to {value, excerpt}), "
            "referenced_gtins (list of 14-digit strings), referenced_identifiers (list of catalog/model strings). "
            "Omit attributes not clearly supported by text."
        )
        usr_prompt = f"Filename: {filename}\n\nIFU Excerpt:\n{full_text[:4500]}"
        parsed_llm, llm_meta = _call_udi_llm_json(tid, sys_prompt, usr_prompt, max_tokens=600, temperature=0.0)
        if parsed_llm:
            engine_used = "hybrid_llm_gateway"
            llm_claims = parsed_llm.get("claims") or {}
            if isinstance(llm_claims, dict):
                for attr, detail in llm_claims.items():
                    if attr not in core_attrs:
                        continue
                    if isinstance(detail, dict) and detail.get("value") not in (None, ""):
                        norm_val = _normalize_value(attr, detail.get("value"))
                        if norm_val and attr not in claims:
                            claims[attr] = {
                                "value": norm_val,
                                "excerpt": str(detail.get("excerpt") or "")[:240],
                                "source_doc": filename,
                                "extraction_method": "llm_gateway",
                            }
            for g in (parsed_llm.get("referenced_gtins") or []):
                gs = re.sub(r"\D", "", str(g))
                if len(gs) == 14 and gs not in gtins:
                    gtins.append(gs)
            for ident in (parsed_llm.get("referenced_identifiers") or []):
                s_id = str(ident).strip()
                if s_id and s_id not in identifiers:
                    identifiers.append(s_id)
        else:
            engine_used = "deterministic_fallback"

    enriched = dict(det_info)
    enriched["claims"] = claims
    enriched["referenced_gtins"] = gtins
    enriched["referenced_identifiers"] = identifiers
    enriched["ai_routing"] = {
        **routing,
        "engine_used": engine_used,
        "llm_calls": llm_meta["llm_calls"],
        "llm_model": llm_meta["model"],
        "llm_tokens": llm_meta["tokens"],
        "llm_cached": llm_meta["cached"],
        "llm_fallback_reason": llm_meta["fallback_reason"],
    }
    return enriched


# -----------------------------------------------------------------------------
# Workspace Management & Ingestion (Zero Mock Data)
# -----------------------------------------------------------------------------
def upload_udi_source(
    tid: str,
    source_type: str,
    file_name: str,
    content_base64: Optional[str] = None,
    parsed_sheets: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    records: Optional[List[Dict[str, Any]]] = None,
    ai_mode: str = "smart_auto",
    ai_confidence_threshold: float = 0.85,
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    _assert_write_role(role)
    norm_type = str(source_type or "").strip().lower()
    if norm_type not in VALID_SOURCE_TYPES:
        raise ValueError(f"Unsupported source_type '{source_type}'. Expected one of: {sorted(VALID_SOURCE_TYPES)}")

    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    source_id = f"udi_src_{uuid.uuid4().hex[:10]}"

    # Direct JSON records upload (for API / REST integrations)
    if records is not None:
        if not isinstance(records, list):
            raise ValueError("records must be a list of objects.")
        clean_name = os.path.basename(str(file_name or f"{norm_type}_api_extract.json"))[:160]
        if norm_type == "true_north":
            return _apply_true_north_rows(store, bucket, tid, clean_name, records, actor, role)

        canonical_rows = [
            _canonicalize_record(r, norm_type, clean_name, idx + 1)
            for idx, r in enumerate(records)
            if isinstance(r, dict)
        ]
        source_entry = {
            "source_id": source_id,
            "source_type": norm_type,
            "source_label": SOURCE_LABELS.get(norm_type, norm_type),
            "filename": clean_name,
            "ext": ".json",
            "row_count": len(canonical_rows),
            "columns": list(records[0].keys()) if records else [],
            "records": canonical_rows,
            "uploaded_at": _now_iso(),
            "uploaded_by": actor,
        }
        bucket["sources"].append(source_entry)
        bucket["updated_at"] = _now_iso()
        _save_store(store)
        append_unified_audit_event(
            module="UDI_GOVERNANCE",
            action="UPLOAD_UDI_SOURCE",
            actor=actor,
            payload={"source_id": source_id, "source_type": norm_type, "filename": clean_name, "row_count": len(canonical_rows)},
            tenant_id=_sanitize_tenant_id(tid),
        )
        return {"status": "success", "source": {k: v for k, v in source_entry.items() if k != "records"}, "workspace": get_udi_workspace(tid)}

    # File-based upload (.xlsx, .xls, .csv, .numbers, .json, .xml, .pdf, .docx, .txt, .md)
    ext = os.path.splitext(str(file_name or ""))[1].lower()
    if ext == ".xml" and content_base64:
        clean_name, _ = sanitize_upload_filename(file_name.replace(".xml", ".json"))
        clean_xml_name = os.path.basename(file_name)[:180]
        raw_b64 = content_base64.split(",")[-1].strip()
        raw_bytes = base64.b64decode(raw_b64, validate=True)
        if len(raw_bytes) > MAX_UPLOAD_BYTES:
            raise ValueError("Uploaded XML file exceeds 20 MB limit.")
        xml_rows = _parse_gudid_xml(raw_bytes)
        canonical_rows = [_canonicalize_record(r, norm_type, clean_xml_name, idx + 1) for idx, r in enumerate(xml_rows)]
        source_entry = {
            "source_id": source_id,
            "source_type": norm_type,
            "source_label": SOURCE_LABELS.get(norm_type, norm_type),
            "filename": clean_xml_name,
            "ext": ".xml",
            "row_count": len(canonical_rows),
            "columns": list(xml_rows[0].keys()) if xml_rows else [],
            "records": canonical_rows,
            "uploaded_at": _now_iso(),
            "uploaded_by": actor,
        }
        bucket["sources"].append(source_entry)
        bucket["updated_at"] = _now_iso()
        _save_store(store)
        append_unified_audit_event(
            module="UDI_GOVERNANCE",
            action="UPLOAD_GUDID_XML",
            actor=actor,
            payload={"source_id": source_id, "source_type": norm_type, "filename": clean_xml_name, "row_count": len(canonical_rows)},
            tenant_id=_sanitize_tenant_id(tid),
        )
        return {"status": "success", "source": {k: v for k, v in source_entry.items() if k != "records"}, "workspace": get_udi_workspace(tid)}

    parsed = process_universal_upload(
        filename=file_name,
        content_base64=content_base64,
        parsed_sheets=parsed_sheets,
        file_role="reference_doc" if norm_type == "ifu_pdf" else "source_data",
    )

    if norm_type == "ifu_pdf" or parsed.get("detected_role") == "reference_doc":
        chunks = parsed.get("text_chunks") or []
        if not chunks:
            # Fallback if tabular IFU extract was provided
            for srows in (parsed.get("sheets") or {}).values():
                for r in srows:
                    chunks.append(" ".join(f"{k}: {v}" for k, v in r.items() if v))
        det_ifu_info = _extract_ifu_claims(chunks, parsed["filename"])
        ifu_info = _enrich_ifu_with_smart_ai(
            tid=tid,
            chunks=chunks,
            filename=parsed["filename"],
            det_info=det_ifu_info,
            ai_mode=ai_mode,
            ai_confidence_threshold=ai_confidence_threshold,
        )
        ifu_entry = {
            "doc_id": source_id,
            "source_type": "ifu_pdf",
            "filename": parsed["filename"],
            "ext": parsed["ext"],
            "chunk_count": ifu_info["chunk_count"],
            "claims": ifu_info["claims"],
            "referenced_gtins": ifu_info["referenced_gtins"],
            "referenced_identifiers": ifu_info["referenced_identifiers"],
            "ai_routing": ifu_info["ai_routing"],
            "chunks": chunks[:500],
            "uploaded_at": _now_iso(),
            "uploaded_by": actor,
        }
        bucket["ifu_documents"].append(ifu_entry)
        bucket["updated_at"] = _now_iso()
        _save_store(store)
        append_unified_audit_event(
            module="UDI_GOVERNANCE",
            action="UPLOAD_IFU_DOCUMENT",
            actor=actor,
            payload={
                "doc_id": source_id,
                "filename": parsed["filename"],
                "claims_extracted": list(ifu_info["claims"].keys()),
                "ai_route_decision": ifu_info["ai_routing"]["route_decision"],
                "engine_used": ifu_info["ai_routing"]["engine_used"],
            },
            tenant_id=_sanitize_tenant_id(tid),
        )
        return {"status": "success", "ifu_document": {k: v for k, v in ifu_entry.items() if k != "chunks"}, "workspace": get_udi_workspace(tid)}

    # Flatten tabular sheets into rows
    all_rows: List[Dict[str, Any]] = []
    for srows in (parsed.get("sheets") or {}).values():
        all_rows.extend([r for r in srows if isinstance(r, dict)])

    if norm_type == "true_north":
        return _apply_true_north_rows(store, bucket, tid, parsed["filename"], all_rows, actor, role)

    canonical_rows = [
        _canonicalize_record(r, norm_type, parsed["filename"], idx + 1)
        for idx, r in enumerate(all_rows)
    ]
    source_entry = {
        "source_id": source_id,
        "source_type": norm_type,
        "source_label": SOURCE_LABELS.get(norm_type, norm_type),
        "filename": parsed["filename"],
        "ext": parsed["ext"],
        "row_count": len(canonical_rows),
        "columns": parsed.get("columns", []),
        "records": canonical_rows,
        "uploaded_at": _now_iso(),
        "uploaded_by": actor,
    }
    bucket["sources"].append(source_entry)
    bucket["updated_at"] = _now_iso()
    _save_store(store)
    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="UPLOAD_UDI_SOURCE",
        actor=actor,
        payload={"source_id": source_id, "source_type": norm_type, "filename": parsed["filename"], "row_count": len(canonical_rows)},
        tenant_id=_sanitize_tenant_id(tid),
    )
    return {"status": "success", "source": {k: v for k, v in source_entry.items() if k != "records"}, "workspace": get_udi_workspace(tid)}


def _apply_true_north_rows(
    store: Dict[str, Any],
    bucket: Dict[str, Any],
    tid: str,
    filename: str,
    rows: List[Dict[str, Any]],
    actor: str,
    role: str,
) -> Dict[str, Any]:
    matrix: List[Dict[str, Any]] = []
    for r in rows:
        norm = {_normalize_header(k): v for k, v in r.items()}
        attr = str(norm.get("attribute") or norm.get("udi_attribute") or norm.get("field") or "").strip().lower()
        if not attr:
            continue
        auth_src = str(norm.get("authoritative_source") or norm.get("source_of_truth") or "veeva_rim").strip().lower()
        prec_raw = norm.get("precedence_order") or norm.get("precedence") or auth_src
        precedence = [p.strip().lower() for p in re.split(r"[,>|/]", str(prec_raw)) if p.strip()]
        markets_raw = norm.get("markets") or norm.get("market") or "US_FDA,EU_MDR"
        markets = [m.strip().upper() for m in re.split(r"[,;/]", str(markets_raw)) if m.strip()]
        matrix.append({
            "attribute": attr,
            "label": str(norm.get("label") or attr.replace("_", " ").title()),
            "regulatory_ref": str(norm.get("regulatory_ref") or norm.get("regulatory_requirement") or "FDA 21 CFR 830"),
            "mandatory": _normalize_bool_token(norm.get("mandatory", "true")) == "true",
            "markets": markets or ["US_FDA"],
            "authoritative_source": auth_src,
            "precedence_order": precedence or [auth_src],
            "gtin_trigger_on_change": _normalize_bool_token(norm.get("gtin_trigger_on_change") or norm.get("gtin_trigger") or "false") == "true",
        })
    if not matrix:
        raise ValueError("True North upload contained no valid 'attribute' mappings.")

    bucket["true_north_matrix"] = matrix
    bucket["updated_at"] = _now_iso()
    _save_store(store)
    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="UPDATE_TRUE_NORTH_MATRIX",
        actor=actor,
        payload={"filename": filename, "attribute_count": len(matrix)},
        tenant_id=_sanitize_tenant_id(tid),
    )
    return {"status": "success", "true_north_count": len(matrix), "workspace": get_udi_workspace(tid)}


def get_udi_workspace(tid: str) -> Dict[str, Any]:
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    safe_tid = _sanitize_tenant_id(tid)

    sources_summary = [
        {
            "source_id": s["source_id"],
            "source_type": s["source_type"],
            "source_label": s.get("source_label", s["source_type"]),
            "filename": s["filename"],
            "ext": s.get("ext", ""),
            "row_count": s.get("row_count", 0),
            "columns": s.get("columns", []),
            "uploaded_at": s.get("uploaded_at"),
            "uploaded_by": s.get("uploaded_by"),
        }
        for s in bucket.get("sources", [])
    ]
    ifu_summary = [
        {
            "doc_id": d["doc_id"],
            "filename": d["filename"],
            "chunk_count": d.get("chunk_count", 0),
            "claims": d.get("claims", {}),
            "referenced_gtins": d.get("referenced_gtins", []),
            "referenced_identifiers": d.get("referenced_identifiers", []),
            "uploaded_at": d.get("uploaded_at"),
        }
        for d in bucket.get("ifu_documents", [])
    ]

    counts_by_type: Dict[str, int] = {}
    for s in bucket.get("sources", []):
        st = s["source_type"]
        counts_by_type[st] = counts_by_type.get(st, 0) + s.get("row_count", 0)

    audit_events = get_unified_audit_events(tenant_id=safe_tid, limit=50, module="UDI_GOVERNANCE")
    audit_verification = verify_unified_ledger(tenant_id=safe_tid)

    history_summary = [
        {
            "snapshot_id": h["snapshot_id"],
            "name": h.get("name", "Saved UDI Audit"),
            "notes": h.get("notes", ""),
            "saved_at": h.get("saved_at"),
            "saved_by": h.get("saved_by", "Regulatory Data Steward"),
            "is_sample_kit": bool(h.get("is_sample_kit", False)),
            "file_count": h.get("file_count", 0),
            "total_records": h.get("total_records", 0),
            "total_discrepancies": h.get("total_discrepancies", 0),
            "open_discrepancies": h.get("open_discrepancies", 0),
            "signed_discrepancies": h.get("signed_discrepancies", 0),
            "open_exposure_usd": h.get("open_exposure_usd", 0),
            "gtin_reissue_count": h.get("gtin_reissue_count", 0),
            "prevent_verdict": h.get("prevent_verdict"),
            "readiness_score_pct": h.get("readiness_score_pct"),
            "filenames": h.get("filenames", []),
        }
        for h in bucket.get("audit_history", [])
    ]

    return {
        "tenant_id": safe_tid,
        "sources": sources_summary,
        "ifu_documents": ifu_summary,
        "record_counts_by_source": counts_by_type,
        "total_structured_records": sum(counts_by_type.values()),
        "is_sample_kit_loaded": bool(bucket.get("is_sample_kit_loaded", False)),
        "decision_rules": bucket.get("decision_rules", []),
        "true_north_matrix": bucket.get("true_north_matrix", []),
        "last_recover_run": bucket.get("last_recover_run"),
        "last_prevent_run": bucket.get("last_prevent_run"),
        "remediations": bucket.get("remediations", {}),
        "audit_history": history_summary,
        "audit_events": audit_events,
        "audit_verification": audit_verification,
        "updated_at": bucket.get("updated_at"),
    }


def delete_udi_source(tid: str, source_id: str, actor: str = "Regulatory Data Steward", role: str = "Regulatory Data Steward") -> Dict[str, Any]:
    _assert_write_role(role)
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    before = len(bucket["sources"]) + len(bucket["ifu_documents"])
    bucket["sources"] = [s for s in bucket["sources"] if s.get("source_id") != source_id]
    bucket["ifu_documents"] = [d for d in bucket["ifu_documents"] if d.get("doc_id") != source_id]
    after = len(bucket["sources"]) + len(bucket["ifu_documents"])
    if before == after:
        raise ValueError(f"Source '{source_id}' not found.")
    if after == 0:
        bucket["is_sample_kit_loaded"] = False
    bucket["updated_at"] = _now_iso()
    _save_store(store)
    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="DELETE_UDI_SOURCE",
        actor=actor,
        payload={"source_id": source_id},
        tenant_id=_sanitize_tenant_id(tid),
    )
    return {"status": "success", "workspace": get_udi_workspace(tid)}


def reset_udi_workspace(tid: str, actor: str = "Regulatory Data Steward", role: str = "Regulatory Data Steward") -> Dict[str, Any]:
    _assert_write_role(role)
    store = _load_store()
    safe_tid = _sanitize_tenant_id(tid)
    existing = store.get(safe_tid) or {}
    catalog = _load_default_catalog()
    store[safe_tid] = {
        "sources": [],
        "ifu_documents": [],
        "is_sample_kit_loaded": False,
        "decision_rules": existing.get("decision_rules") or catalog.get("decision_rules", []),
        "true_north_matrix": existing.get("true_north_matrix") or catalog.get("true_north_matrix", []),
        "last_recover_run": None,
        "last_prevent_run": None,
        "remediations": {},
        "audit_history": existing.get("audit_history", []),
        "updated_at": _now_iso(),
    }
    _save_store(store)
    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="RESET_UDI_WORKSPACE",
        actor=actor,
        payload={"tenant_id": safe_tid},
        tenant_id=safe_tid,
    )
    return {"status": "success", "workspace": get_udi_workspace(tid)}


def save_udi_audit_snapshot(
    tid: str,
    name: Optional[str] = None,
    notes: str = "",
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    """Save the current UDI pipeline sources, RECOVER/PREVENT results, and steward sign-offs into persistent Audit History."""
    _assert_write_role(role)
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)

    sources = bucket.get("sources", [])
    ifu_docs = bucket.get("ifu_documents", [])
    recover = bucket.get("last_recover_run")
    prevent = bucket.get("last_prevent_run")
    if not sources and not ifu_docs and not recover and not prevent:
        raise ValueError("Workspace is empty — upload sources or run an audit before saving to history.")

    snapshot_id = f"hist_{uuid.uuid4().hex[:10]}"
    discs = (recover or {}).get("discrepancies", [])
    open_discs = [d for d in discs if (d.get("remediation_status") or "OPEN") == "OPEN"]
    signed_discs = [d for d in discs if (d.get("remediation_status") or "OPEN") != "OPEN"]
    open_exp = sum(int(d.get("estimated_rework_cost_usd") or 0) for d in open_discs)
    filenames = [s.get("filename", "") for s in sources] + [d.get("filename", "") for d in ifu_docs]
    default_name = (
        f"Sample MedTech Audit · {datetime.now(timezone.utc).strftime('%d %b %H:%M UTC')}"
        if bucket.get("is_sample_kit_loaded")
        else f"UDI Audit ({len(filenames)} files) · {datetime.now(timezone.utc).strftime('%d %b %H:%M UTC')}"
    )
    clean_name = str(name or "").strip()[:120] or default_name

    snapshot = {
        "snapshot_id": snapshot_id,
        "name": clean_name,
        "notes": str(notes or "").strip()[:300],
        "saved_at": _now_iso(),
        "saved_by": actor,
        "is_sample_kit": bool(bucket.get("is_sample_kit_loaded", False)),
        "file_count": len(filenames),
        "total_records": sum(int(s.get("row_count") or 0) for s in sources),
        "total_discrepancies": len(discs),
        "open_discrepancies": len(open_discs),
        "signed_discrepancies": len(signed_discs),
        "open_exposure_usd": open_exp,
        "gtin_reissue_count": int((recover or {}).get("gtin_reissue_count") or 0),
        "prevent_verdict": (prevent or {}).get("overall_verdict"),
        "readiness_score_pct": (prevent or {}).get("readiness_score_pct"),
        "filenames": filenames,
        # Full deep copy for faithful restore
        "state": json.loads(json.dumps({
            "sources": sources,
            "ifu_documents": ifu_docs,
            "is_sample_kit_loaded": bool(bucket.get("is_sample_kit_loaded", False)),
            "last_recover_run": recover,
            "last_prevent_run": prevent,
            "remediations": bucket.get("remediations", {}),
        })),
    }

    history = bucket.setdefault("audit_history", [])
    history.insert(0, snapshot)
    bucket["audit_history"] = history[:30]
    bucket["updated_at"] = _now_iso()
    _save_store(store)

    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="SAVE_UDI_AUDIT_SNAPSHOT",
        actor=actor,
        payload={"snapshot_id": snapshot_id, "name": clean_name, "file_count": len(filenames)},
        tenant_id=_sanitize_tenant_id(tid),
    )
    return {
        "status": "success",
        "snapshot": {k: v for k, v in snapshot.items() if k != "state"},
        "workspace": get_udi_workspace(tid),
    }


def restore_udi_audit_snapshot(
    tid: str,
    snapshot_id: str,
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    """Restore a previously saved Audit History snapshot into the active workspace."""
    _assert_write_role(role)
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    history = bucket.get("audit_history", [])
    target = next((h for h in history if h.get("snapshot_id") == snapshot_id), None)
    if not target or not isinstance(target.get("state"), dict):
        raise ValueError(f"Audit history snapshot '{snapshot_id}' not found.")

    restored_state = json.loads(json.dumps(target["state"]))
    bucket["sources"] = restored_state.get("sources", [])
    bucket["ifu_documents"] = restored_state.get("ifu_documents", [])
    bucket["is_sample_kit_loaded"] = bool(restored_state.get("is_sample_kit_loaded", False))
    bucket["last_recover_run"] = restored_state.get("last_recover_run")
    bucket["last_prevent_run"] = restored_state.get("last_prevent_run")
    bucket["remediations"] = restored_state.get("remediations", {})
    bucket["updated_at"] = _now_iso()
    _save_store(store)

    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="RESTORE_UDI_AUDIT_SNAPSHOT",
        actor=actor,
        payload={"snapshot_id": snapshot_id, "name": target.get("name", "")},
        tenant_id=_sanitize_tenant_id(tid),
    )
    return {
        "status": "success",
        "restored_snapshot": {k: v for k, v in target.items() if k != "state"},
        "workspace": get_udi_workspace(tid),
    }


def delete_udi_audit_snapshot(
    tid: str,
    snapshot_id: str,
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    _assert_write_role(role)
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    before = len(bucket.get("audit_history", []))
    bucket["audit_history"] = [h for h in bucket.get("audit_history", []) if h.get("snapshot_id") != snapshot_id]
    if len(bucket["audit_history"]) == before:
        raise ValueError(f"Audit history snapshot '{snapshot_id}' not found.")
    bucket["updated_at"] = _now_iso()
    _save_store(store)
    return {"status": "success", "workspace": get_udi_workspace(tid)}


def update_udi_rules_config(
    tid: str,
    decision_rules: Optional[List[Dict[str, Any]]] = None,
    true_north_matrix: Optional[List[Dict[str, Any]]] = None,
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    _assert_write_role(role)
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    if decision_rules is not None:
        bucket["decision_rules"] = decision_rules
    if true_north_matrix is not None:
        bucket["true_north_matrix"] = true_north_matrix
    bucket["updated_at"] = _now_iso()
    _save_store(store)
    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="UPDATE_RULES_AND_MATRIX",
        actor=actor,
        payload={
            "rule_count": len(bucket["decision_rules"]),
            "true_north_count": len(bucket["true_north_matrix"]),
        },
        tenant_id=_sanitize_tenant_id(tid),
    )
    return {"status": "success", "workspace": get_udi_workspace(tid)}


# -----------------------------------------------------------------------------
# Composite Identity Matcher & GTIN Rule Evaluator
# -----------------------------------------------------------------------------
def _composite_key_candidates(rec: Dict[str, Any]) -> List[Tuple[str, str]]:
    keys: List[Tuple[str, str]] = []
    gtin = rec.get("gtin", "")
    pkg = rec.get("packaging_level", "")
    mkt = rec.get("market", "")
    mat = rec.get("material_number", "")
    cat = rec.get("catalog_number", "")
    mod = rec.get("model_number", "")

    if gtin and pkg and mkt:
        keys.append(("GTIN+PKG+MKT", f"{gtin}|{pkg}|{mkt}"))
    if gtin and pkg:
        keys.append(("GTIN+PKG", f"{gtin}|{pkg}"))
    if gtin:
        keys.append(("GTIN", gtin))
    if mat and cat:
        keys.append(("MATNR+CATALOG", f"{mat}|{cat}"))
    if cat:
        keys.append(("CATALOG", cat))
    if mat:
        keys.append(("MATNR", mat))
    if mod:
        keys.append(("MODEL", mod))
    return keys


def _product_signature_text(rec: Dict[str, Any]) -> str:
    parts = [
        rec.get("brand_name", ""),
        rec.get("catalog_number", ""),
        rec.get("model_number", ""),
        rec.get("device_description", ""),
        rec.get("packaging_level", ""),
    ]
    return " ".join(p for p in parts if p).strip()


def match_udi_records(
    ha_records: List[Dict[str, Any]],
    internal_records: List[Dict[str, Any]],
    fuzzy_threshold: float = 0.86,
) -> List[Dict[str, Any]]:
    """
    Matches Health Authority baseline records against internal records (SAP, Veeva, PLM)
    using prioritized composite keys followed by local ONNX semantic fuzzy fallback.
    """
    # Group internal records into product groups first
    groups: List[Dict[str, Any]] = []
    key_to_group_idx: Dict[str, int] = {}

    def _create_or_attach_internal(rec: Dict[str, Any]):
        for key_type, key_val in _composite_key_candidates(rec):
            lookup = f"{key_type}:{key_val}"
            if lookup in key_to_group_idx:
                g_idx = key_to_group_idx[lookup]
                groups[g_idx]["internal_by_source"].setdefault(rec["_source_type"], []).append(rec)
                for kt, kv in _composite_key_candidates(rec):
                    key_to_group_idx.setdefault(f"{kt}:{kv}", g_idx)
                return
        g_idx = len(groups)
        groups.append({
            "match_id": f"UDI_MATCH_{g_idx + 1:04d}",
            "ha_records": [],
            "internal_by_source": {rec["_source_type"]: [rec]},
            "match_method": "INTERNAL_COMPOSITE",
            "match_confidence": 1.0,
        })
        for kt, kv in _composite_key_candidates(rec):
            key_to_group_idx.setdefault(f"{kt}:{kv}", g_idx)

    for rec in internal_records:
        _create_or_attach_internal(rec)

    unmatched_ha: List[Dict[str, Any]] = []
    for ha_rec in ha_records:
        matched_idx = None
        matched_method = None
        for key_type, key_val in _composite_key_candidates(ha_rec):
            lookup = f"{key_type}:{key_val}"
            if lookup in key_to_group_idx:
                matched_idx = key_to_group_idx[lookup]
                matched_method = key_type
                break
        if matched_idx is not None:
            groups[matched_idx]["ha_records"].append(ha_rec)
            groups[matched_idx]["match_method"] = matched_method
            groups[matched_idx]["match_confidence"] = 1.0
        else:
            unmatched_ha.append(ha_rec)

    # Tier 3: Semantic fuzzy fallback via DataX local ONNX embedder for unmatched HA records
    if unmatched_ha and groups:
        embedder = get_embedder()
        group_sigs: List[Tuple[int, str]] = []
        for idx, grp in enumerate(groups):
            if grp["ha_records"]:
                continue
            sample_rec = next(iter(grp["internal_by_source"].values()))[0]
            sig = _product_signature_text(sample_rec)
            if sig:
                group_sigs.append((idx, sig))

        if group_sigs:
            ha_sigs = [_product_signature_text(h) for h in unmatched_ha]
            ha_vecs = embedder.embed(ha_sigs)
            grp_vecs = embedder.embed([s for _, s in group_sigs])

            for h_idx, ha_rec in enumerate(unmatched_ha):
                best_g_idx = None
                best_sim = 0.0
                if ha_sigs[h_idx]:
                    for pos, (g_idx, _) in enumerate(group_sigs):
                        sim = cosine_similarity(ha_vecs[h_idx], grp_vecs[pos])
                        if sim > best_sim:
                            best_sim = sim
                            best_g_idx = g_idx
                if best_g_idx is not None and best_sim >= fuzzy_threshold and not groups[best_g_idx]["ha_records"]:
                    groups[best_g_idx]["ha_records"].append(ha_rec)
                    groups[best_g_idx]["match_method"] = "SEMANTIC_FUZZY"
                    groups[best_g_idx]["match_confidence"] = round(float(best_sim), 3)
                else:
                    groups.append({
                        "match_id": f"UDI_MATCH_{len(groups) + 1:04d}",
                        "ha_records": [ha_rec],
                        "internal_by_source": {},
                        "match_method": "HA_ONLY",
                        "match_confidence": 1.0,
                    })
        else:
            for ha_rec in unmatched_ha:
                groups.append({
                    "match_id": f"UDI_MATCH_{len(groups) + 1:04d}",
                    "ha_records": [ha_rec],
                    "internal_by_source": {},
                    "match_method": "HA_ONLY",
                    "match_confidence": 1.0,
                })
    else:
        for ha_rec in unmatched_ha:
            groups.append({
                "match_id": f"UDI_MATCH_{len(groups) + 1:04d}",
                "ha_records": [ha_rec],
                "internal_by_source": {},
                "match_method": "HA_ONLY",
                "match_confidence": 1.0,
            })

    return groups


def evaluate_udi_decision_rules(
    attribute: str,
    drift_category: str,
    decision_rules: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Evaluates enabled decision rules to classify GTIN/UDI impact:
      CRITICAL -> GTIN_REISSUE
      HIGH     -> HA_UPDATE
      MEDIUM   -> INTERNAL_SYNC
    """
    matched_rules: List[Dict[str, Any]] = []
    for rule in decision_rules:
        if not rule.get("enabled", True):
            continue
        rule_attrs = [a.lower() for a in rule.get("attributes", [])]
        if attribute.lower() in rule_attrs or rule.get("drift_category") == drift_category:
            if attribute.lower() in rule_attrs or (drift_category in {"MISSING_IN_HA", "MISSING_IN_INTERNAL"} and rule.get("condition_type") == "presence_and_market"):
                matched_rules.append(rule)

    if not matched_rules:
        if drift_category == "FORMAT_INVALID":
            return {
                "impact": "GTIN_REISSUE" if attribute == "gtin" else "HA_UPDATE",
                "severity": "CRITICAL" if attribute == "gtin" else "HIGH",
                "rule_ids": ["UDI-R01" if attribute == "gtin" else "UDI-R08"],
                "regulatory_ref": "FDA 21 CFR 830",
                "rework_cost_usd": 45000 if attribute == "gtin" else 18000,
                "recommended_action": "Correct identifier format and verify GS1 Mod-10 check digit before submission.",
            }
        if drift_category == "CONFLICTING_SOURCES":
            return {
                "impact": "INTERNAL_SYNC",
                "severity": "MEDIUM",
                "rule_ids": [],
                "regulatory_ref": "Enterprise Source-of-Truth Alignment",
                "rework_cost_usd": 8000,
                "recommended_action": "Synchronize conflicting internal enterprise systems using True North source precedence.",
            }
        return {
            "impact": "HA_UPDATE",
            "severity": "HIGH",
            "rule_ids": [],
            "regulatory_ref": "FDA 21 CFR 830.310",
            "rework_cost_usd": 15000,
            "recommended_action": "Review attribute drift and submit updated metadata to Health Authority.",
        }

    severity_rank = {"CRITICAL": 3, "HIGH": 2, "MEDIUM": 1, "LOW": 0}
    top = max(matched_rules, key=lambda r: severity_rank.get(str(r.get("severity", "MEDIUM")).upper(), 1))
    impact = top.get("impact", "HA_UPDATE")
    if drift_category == "CONFLICTING_SOURCES" and impact == "HA_UPDATE":
        impact = "INTERNAL_SYNC"

    action_map = {
        "GTIN_REISSUE": "Assign a new GTIN / Primary DI and submit new UDI record to FDA GUDID / EUDAMED.",
        "HA_UPDATE": "Submit Health Authority metadata correction and align internal RIM/ERP record.",
        "INTERNAL_SYNC": "Harmonize SAP ERP, Veeva RIM, and PLM per True North source precedence.",
    }
    return {
        "impact": impact,
        "severity": top.get("severity", "HIGH"),
        "rule_ids": [r.get("rule_id") for r in matched_rules],
        "regulatory_ref": top.get("regulatory_ref", "FDA 21 CFR 830"),
        "rework_cost_usd": int(top.get("rework_cost_usd", 15000)),
        "recommended_action": action_map.get(impact, top.get("description", "Investigate and remediate.")),
    }


# -----------------------------------------------------------------------------
# RECOVER Reconciliation Engine
# -----------------------------------------------------------------------------
def run_udi_recover_reconciliation(
    tid: str,
    target_market: Optional[str] = None,
    attribute_scope: Optional[List[str]] = None,
    fuzzy_threshold: float = 0.86,
    ai_mode: str = "smart_auto",
    ai_confidence_threshold: float = 0.85,
    node_ai_configs: Optional[Dict[str, Dict[str, Any]]] = None,
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    sources = bucket.get("sources", [])
    if not sources:
        raise ValueError("No UDI data sources uploaded yet. Upload Health Authority and/or internal source extracts first.")

    ha_records: List[Dict[str, Any]] = []
    internal_records: List[Dict[str, Any]] = []
    for src in sources:
        for r in src.get("records", []):
            if target_market and target_market.upper() != "ALL":
                rec_mkt = str(r.get("market") or "").upper()
                if rec_mkt and rec_mkt != target_market.upper():
                    continue
            if src["source_type"] == "ha_gudid":
                ha_records.append(r)
            else:
                internal_records.append(r)

    if not ha_records and not internal_records:
        raise ValueError("No records matched the selected target market filter.")

    rules = bucket.get("decision_rules", [])
    attrs_to_check = [a for a in (attribute_scope or COMPARE_ATTRIBUTES) if a in COMPARE_ATTRIBUTES]
    groups = match_udi_records(ha_records, internal_records, fuzzy_threshold=fuzzy_threshold)

    discrepancies: List[Dict[str, Any]] = []
    matched_products: List[Dict[str, Any]] = []

    def _add_discrepancy(
        group: Dict[str, Any],
        product_ref: Dict[str, Any],
        drift_category: str,
        attribute: str,
        ha_val: str,
        source_values: Dict[str, str],
        reason: str,
    ):
        eval_res = evaluate_udi_decision_rules(attribute, drift_category, rules)
        match_id_val = group["match_id"]
        exc_id = f"EXC_{hashlib.sha256(f'{match_id_val}|{drift_category}|{attribute}'.encode()).hexdigest()[:10].upper()}"
        existing_rem = bucket.get("remediations", {}).get(exc_id)
        discrepancies.append({
            "exception_id": exc_id,
            "match_id": group["match_id"],
            "gtin": product_ref.get("gtin", ""),
            "material_number": product_ref.get("material_number", ""),
            "catalog_number": product_ref.get("catalog_number", ""),
            "model_number": product_ref.get("model_number", ""),
            "brand_name": product_ref.get("brand_name", ""),
            "packaging_level": product_ref.get("packaging_level", ""),
            "market": product_ref.get("market", ""),
            "match_method": group["match_method"],
            "match_confidence": group["match_confidence"],
            "drift_category": drift_category,
            "attribute": attribute,
            "ha_value": ha_val,
            "source_values": source_values,
            "reason": reason,
            "impact": eval_res["impact"],
            "severity": eval_res["severity"],
            "triggered_rules": eval_res["rule_ids"],
            "regulatory_ref": eval_res["regulatory_ref"],
            "estimated_rework_cost_usd": eval_res["rework_cost_usd"],
            "recommended_action": eval_res["recommended_action"],
            "remediation_status": existing_rem["decision"] if existing_rem else "OPEN",
            "remediation_details": existing_rem,
        })

    for grp in groups:
        ha_list = grp["ha_records"]
        int_map = grp["internal_by_source"]
        int_flat = [r for recs in int_map.values() for r in recs]
        ref = (int_flat[0] if int_flat else ha_list[0]) if (int_flat or ha_list) else {}

        # Format validity checks across all records in group
        for rec in ha_list + int_flat:
            if rec.get("gtin"):
                gtin_check = validate_gtin_check_digit(rec["gtin"])
                if not gtin_check["valid"]:
                    _add_discrepancy(
                        grp,
                        rec,
                        "FORMAT_INVALID",
                        "gtin",
                        rec["gtin"] if rec["_source_type"] == "ha_gudid" else "",
                        {rec["_source_type"]: rec["gtin"]},
                        gtin_check["reason"],
                    )
            if rec.get("gmdn_code"):
                ok_gmdn, gmdn_msg = _validate_gmdn_code(rec["gmdn_code"])
                if not ok_gmdn:
                    _add_discrepancy(
                        grp,
                        rec,
                        "FORMAT_INVALID",
                        "gmdn_code",
                        rec["gmdn_code"] if rec["_source_type"] == "ha_gudid" else "",
                        {rec["_source_type"]: rec["gmdn_code"]},
                        gmdn_msg,
                    )
            if rec.get("last_updated"):
                ok_dt, dt_msg = _validate_iso_date(rec["last_updated"])
                if not ok_dt:
                    _add_discrepancy(
                        grp,
                        rec,
                        "FORMAT_INVALID",
                        "last_updated",
                        rec["last_updated"] if rec["_source_type"] == "ha_gudid" else "",
                        {rec["_source_type"]: rec["last_updated"]},
                        dt_msg,
                    )

        # Presence discrepancies
        if int_flat and not ha_list:
            src_vals = {st: recs[0].get("gtin") or recs[0].get("catalog_number") or "ACTIVE" for st, recs in int_map.items()}
            _add_discrepancy(
                grp,
                ref,
                "MISSING_IN_HA",
                "commercial_status",
                "",
                src_vals,
                "Active internal product record has no matching Health Authority baseline submission.",
            )
        elif ha_list and not int_flat:
            ha_rec = ha_list[0]
            _add_discrepancy(
                grp,
                ha_rec,
                "MISSING_IN_INTERNAL",
                "commercial_status",
                ha_rec.get("commercial_status") or "IN_COMMERCIAL_DISTRIBUTION",
                {},
                "Orphaned or discontinued Health Authority record has no active matching internal ERP/RIM record.",
            )
        elif ha_list and int_flat:
            ha_rec = ha_list[0]
            # Attribute-level drift & cross-system conflicts
            for attr in attrs_to_check:
                ha_val = ha_rec.get(attr, "")
                int_vals_by_src: Dict[str, str] = {}
                for src_type, recs in int_map.items():
                    v = recs[0].get(attr, "")
                    if v != "":
                        int_vals_by_src[src_type] = v

                distinct_int = {v for v in int_vals_by_src.values() if v != ""}
                if len(distinct_int) > 1:
                    _add_discrepancy(
                        grp,
                        ref,
                        "CONFLICTING_SOURCES",
                        attr,
                        ha_val,
                        int_vals_by_src,
                        f"Internal systems disagree on '{attr}': {', '.join(f'{k}={v}' for k, v in int_vals_by_src.items())}.",
                    )
                elif len(distinct_int) == 1:
                    int_val = next(iter(distinct_int))
                    if ha_val != "" and int_val != ha_val:
                        _add_discrepancy(
                            grp,
                            ref,
                            "CHANGED_DRIFT",
                            attr,
                            ha_val,
                            int_vals_by_src,
                            f"Internal '{attr}' ({int_val}) drifted from Health Authority baseline ({ha_val}).",
                        )

        matched_products.append({
            "match_id": grp["match_id"],
            "gtin": ref.get("gtin", ""),
            "catalog_number": ref.get("catalog_number", ""),
            "brand_name": ref.get("brand_name", ""),
            "match_method": grp["match_method"],
            "match_confidence": grp["match_confidence"],
            "in_ha": bool(ha_list),
            "internal_sources": sorted(list(int_map.keys())),
        })

    # Optional DuckDB summary aggregation if installed
    category_counts: Dict[str, int] = {}
    impact_counts: Dict[str, int] = {}
    for d in discrepancies:
        category_counts[d["drift_category"]] = category_counts.get(d["drift_category"], 0) + 1
        impact_counts[d["impact"]] = impact_counts.get(d["impact"], 0) + 1

    # Estimate total rework exposure strictly from unique product-impact max or summed triggered costs
    total_rework_usd = sum(d["estimated_rework_cost_usd"] for d in discrepancies)
    open_discs = [d for d in discrepancies if (d.get("remediation_status") or "OPEN") == "OPEN"]
    resolved_discs = [d for d in discrepancies if (d.get("remediation_status") or "OPEN") != "OPEN"]
    open_exposure_usd = sum(d["estimated_rework_cost_usd"] for d in open_discs)
    resolved_exposure_usd = sum(d["estimated_rework_cost_usd"] for d in resolved_discs)

    # Smart AI Routing: evaluate deterministic confidence & ambiguity before deciding on LLM escalation
    eff_mode, eff_threshold, node_overrides = _resolve_effective_node_ai(
        ai_mode,
        ai_confidence_threshold,
        node_ai_configs,
        target_node_types=("rules", "conditional", "target", "hitl", "quarantine"),
    )
    fuzzy_groups = [g for g in groups if float(g.get("match_confidence", 1.0)) < 0.99]
    conflicting_discs = [d for d in discrepancies if d.get("drift_category") == "CONFLICTING_SOURCES"]
    missing_discs = [d for d in discrepancies if d.get("drift_category") in {"MISSING_IN_HA", "MISSING_IN_INTERNAL"}]
    gtin_reissue_discs = [d for d in discrepancies if d.get("impact") == "GTIN_REISSUE"]

    ambiguity_reasons: List[str] = []
    det_conf = 0.98
    if fuzzy_groups:
        min_match_conf = min(float(g.get("match_confidence", 1.0)) for g in fuzzy_groups)
        det_conf = min(det_conf, round(min_match_conf, 3))
        ambiguity_reasons.append(f"{len(fuzzy_groups)} fuzzy product match(es) below 1.00 exact key confidence")
    if conflicting_discs:
        det_conf = min(det_conf, 0.78)
        ambiguity_reasons.append(f"{len(conflicting_discs)} cross-system internal source conflict(s) (SAP vs. Veeva/PLM)")
    if missing_discs:
        det_conf = min(det_conf, 0.82)
        ambiguity_reasons.append(f"{len(missing_discs)} unmatched orphan or missing HA baseline record(s)")

    routing = _resolve_smart_ai_routing(eff_mode, det_conf, eff_threshold, ambiguity_reasons)
    llm_meta = {
        "ok": False,
        "llm_calls": 0,
        "model": None,
        "tokens": 0,
        "cached": False,
        "latency_ms": 0,
        "fallback_reason": None,
    }
    engine_used = "deterministic_engine"
    ai_summary: Optional[str] = None

    if routing["should_invoke_llm"] and discrepancies:
        compact_excs = [
            {
                "exception_id": d["exception_id"],
                "gtin": d["gtin"],
                "catalog_number": d["catalog_number"],
                "attribute": d["attribute"],
                "drift_category": d["drift_category"],
                "ha_value": d["ha_value"],
                "source_values": d["source_values"],
                "impact": d["impact"],
                "severity": d["severity"],
                "rework_cost_usd": d["estimated_rework_cost_usd"],
            }
            for d in discrepancies[:12]
        ]
        sys_prompt = (
            "You are a Senior MedTech UDI Regulatory Compliance Copilot (FDA 21 CFR 830 / GS1 GTIN Allocation Rules). "
            "Given deterministic UDI reconciliation discrepancies, return strict JSON with: "
            "executive_summary (2 concise sentences summarizing top GTIN reissue risks and priority actions), "
            "advisories (object mapping exception_id to a 1-sentence specific remediation recommendation)."
        )
        usr_prompt = (
            f"Target Market: {target_market or 'ALL'}\n"
            f"Total Exposure USD: {total_rework_usd}\n"
            f"Ambiguity Signals: {json.dumps(ambiguity_reasons)}\n"
            f"Discrepancies:\n{json.dumps(compact_excs)}"
        )
        parsed_llm, llm_meta = _call_udi_llm_json(tid, sys_prompt, usr_prompt, max_tokens=650, temperature=0.1)
        if parsed_llm:
            engine_used = "hybrid_llm_gateway"
            ai_summary = str(parsed_llm.get("executive_summary") or "").strip() or None
            advisories = parsed_llm.get("advisories") or {}
            if isinstance(advisories, dict):
                for d in discrepancies:
                    adv = advisories.get(d["exception_id"])
                    if isinstance(adv, str) and adv.strip():
                        d["ai_advisory"] = adv.strip()[:320]
        else:
            engine_used = "deterministic_fallback"
            ai_summary = (
                f"Deterministic rule engine evaluated {len(groups)} product entities and flagged {len(discrepancies)} "
                f"exception(s) ({len(gtin_reissue_discs)} GTIN reissue triggers, ${open_exposure_usd:,} open exposure). "
                f"LLM escalation fell back cleanly to deterministic verdicts."
            )

    ai_telemetry = {
        "mode_requested": _normalize_ai_mode(ai_mode),
        "effective_mode": eff_mode,
        "confidence_threshold": eff_threshold,
        "deterministic_confidence": routing["deterministic_confidence"],
        "route_decision": routing["route_decision"],
        "engine_used": engine_used,
        "llm_calls": llm_meta["llm_calls"],
        "llm_model": llm_meta["model"],
        "llm_tokens": llm_meta["tokens"],
        "llm_cached": llm_meta["cached"],
        "llm_latency_ms": llm_meta["latency_ms"],
        "llm_fallback_reason": llm_meta["fallback_reason"],
        "ambiguity_reasons": ambiguity_reasons,
        "ai_summary": ai_summary,
        "node_overrides_applied": node_overrides,
    }

    run_summary = {
        "run_id": f"rec_{uuid.uuid4().hex[:10]}",
        "executed_at": _now_iso(),
        "executed_by": actor,
        "target_market": target_market or "ALL",
        "total_ha_records": len(ha_records),
        "total_internal_records": len(internal_records),
        "total_matched_entities": len(groups),
        "total_discrepancies": len(discrepancies),
        "open_discrepancies": len(open_discs),
        "resolved_discrepancies": len(resolved_discs),
        "gtin_reissue_count": impact_counts.get("GTIN_REISSUE", 0),
        "ha_update_count": impact_counts.get("HA_UPDATE", 0),
        "internal_sync_count": impact_counts.get("INTERNAL_SYNC", 0),
        "drift_breakdown": category_counts,
        "impact_breakdown": impact_counts,
        "estimated_rework_exposure_usd": total_rework_usd,
        "open_exposure_usd": open_exposure_usd,
        "resolved_exposure_usd": resolved_exposure_usd,
        "ai_telemetry": ai_telemetry,
        "discrepancies": discrepancies,
        "matched_entities": matched_products[:250],
    }

    bucket["last_recover_run"] = run_summary
    bucket["updated_at"] = _now_iso()
    _save_store(store)

    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="RECOVER_RECONCILIATION_RUN",
        actor=actor,
        payload={
            "run_id": run_summary["run_id"],
            "total_entities": len(groups),
            "total_discrepancies": len(discrepancies),
            "gtin_reissue_count": run_summary["gtin_reissue_count"],
            "ai_route_decision": ai_telemetry["route_decision"],
            "engine_used": ai_telemetry["engine_used"],
            "llm_calls": ai_telemetry["llm_calls"],
        },
        tenant_id=_sanitize_tenant_id(tid),
    )
    return run_summary


# -----------------------------------------------------------------------------
# PREVENT Readiness Stop-Gate Engine
# -----------------------------------------------------------------------------
def _resolve_authoritative_value(
    attr: str,
    records_by_source: Dict[str, Dict[str, Any]],
    precedence_order: List[str],
    ifu_claims: Dict[str, Dict[str, Any]],
) -> Tuple[str, str, Dict[str, str]]:
    observed: Dict[str, str] = {}
    for src, rec in records_by_source.items():
        val = rec.get(attr, "")
        if val != "":
            observed[src] = val
    if attr in ifu_claims and ifu_claims[attr].get("value", "") != "":
        observed["ifu_pdf"] = ifu_claims[attr]["value"]

    for src in precedence_order:
        if src in observed:
            return observed[src], src, observed
    if observed:
        first_src = next(iter(observed))
        return observed[first_src], first_src, observed
    return "", "", observed


def run_udi_prevent_gate(
    tid: str,
    product_records: Optional[List[Dict[str, Any]]] = None,
    target_market: str = "US_FDA",
    strictness_mode: str = "STRICT",
    ai_mode: str = "smart_auto",
    ai_confidence_threshold: float = 0.85,
    node_ai_configs: Optional[Dict[str, Dict[str, Any]]] = None,
    actor: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    true_north = bucket.get("true_north_matrix", [])
    rules = [r for r in bucket.get("decision_rules", []) if r.get("enabled", True)]
    ifu_docs = bucket.get("ifu_documents", [])

    # Resolve per-node AI overrides for PREVENT gate & IFU nodes
    eff_mode, eff_threshold, node_overrides = _resolve_effective_node_ai(
        ai_mode,
        ai_confidence_threshold,
        node_ai_configs,
        target_node_types=("file_upload", "rules", "conditional", "quarantine", "target"),
    )
    ifu_llm_calls = 0
    if eff_mode in {"smart_auto", "deep_llm"}:
        for ifu in ifu_docs:
            existing_claims = ifu.get("claims") or {}
            chunks = ifu.get("chunks") or []
            if chunks and (eff_mode == "deep_llm" or len(existing_claims) < 3):
                enriched = _enrich_ifu_with_smart_ai(
                    tid=tid,
                    chunks=chunks,
                    filename=ifu.get("filename", "IFU"),
                    det_info=ifu,
                    ai_mode=eff_mode,
                    ai_confidence_threshold=eff_threshold,
                )
                ifu["claims"] = enriched["claims"]
                ifu["referenced_gtins"] = enriched["referenced_gtins"]
                ifu["referenced_identifiers"] = enriched["referenced_identifiers"]
                ifu["ai_routing"] = enriched["ai_routing"]
                ifu_llm_calls += int(enriched["ai_routing"].get("llm_calls", 0))

    # Build product bundles either from webhook payload OR uploaded internal workspace sources
    product_bundles: List[Dict[str, Any]] = []
    if product_records:
        for idx, raw in enumerate(product_records):
            src_name = str(raw.get("_source_type") or raw.get("source_system") or "api_payload").lower()
            rec = _canonicalize_record(raw, src_name, "prevent_gate_api", idx + 1)
            product_bundles.append({
                "product_key": rec.get("gtin") or rec.get("catalog_number") or rec.get("material_number") or f"PROD_{idx + 1}",
                "records_by_source": {src_name: rec},
                "primary": rec,
            })
    else:
        internal_rows: List[Dict[str, Any]] = []
        for s in bucket.get("sources", []):
            if s["source_type"] != "ha_gudid":
                internal_rows.extend(s.get("records", []))
        if not internal_rows:
            raise ValueError("No internal product records available for PREVENT readiness gate. Upload SAP/Veeva/PLM data or pass productRecords.")
        groups = match_udi_records([], internal_rows)
        for grp in groups:
            by_src = {st: recs[0] for st, recs in grp["internal_by_source"].items() if recs}
            primary = next(iter(by_src.values()))
            product_bundles.append({
                "product_key": primary.get("gtin") or primary.get("catalog_number") or primary.get("material_number") or grp["match_id"],
                "records_by_source": by_src,
                "primary": primary,
            })

    verdict_rank = {"PASS": 0, "WARNING": 1, "HUMAN_REVIEW": 2, "HARD_BLOCK": 3}
    results: List[Dict[str, Any]] = []
    verdict_counts = {"PASS": 0, "WARNING": 0, "HUMAN_REVIEW": 0, "HARD_BLOCK": 0}

    for bundle in product_bundles:
        primary = bundle["primary"]
        by_src = bundle["records_by_source"]
        gtin = primary.get("gtin", "")
        cat = primary.get("catalog_number", "")
        model = primary.get("model_number", "")

        # Match relevant IFU PDF documents (referenced by GTIN/Catalog/Model; only fallback if IFU is generic with no explicit refs)
        merged_ifu_claims: Dict[str, Dict[str, Any]] = {}
        matched_ifu_files: List[str] = []
        for ifu in ifu_docs:
            refs = {str(r).strip().upper() for r in (ifu.get("referenced_gtins", []) + ifu.get("referenced_identifiers", [])) if str(r).strip()}
            is_direct_match = (
                (gtin and gtin.upper() in refs)
                or (cat and cat.upper() in refs)
                or (model and model.upper() in refs)
            )
            if is_direct_match or (not refs and len(ifu_docs) == 1):
                matched_ifu_files.append(ifu["filename"])
                for k, v in (ifu.get("claims") or {}).items():
                    merged_ifu_claims.setdefault(k, v)

        findings: List[Dict[str, Any]] = []
        resolved_true_north: Dict[str, Any] = {}

        # 1. GTIN format check
        if gtin:
            g_res = validate_gtin_check_digit(gtin)
            if not g_res["valid"]:
                findings.append({
                    "rule_id": "UDI-R01",
                    "attribute": "gtin",
                    "verdict": "HARD_BLOCK",
                    "reason": g_res["reason"],
                    "source_values": {k: v.get("gtin", "") for k, v in by_src.items() if v.get("gtin")},
                })

        # 2. True North Completeness + Precedence + Conflict checks
        for tn in true_north:
            attr = tn["attribute"]
            markets = tn.get("markets", ["US_FDA"])
            if target_market != "ALL" and markets and target_market.upper() not in [m.upper() for m in markets]:
                continue

            auth_val, auth_src, observed = _resolve_authoritative_value(
                attr, by_src, tn.get("precedence_order", [tn.get("authoritative_source", "veeva_rim")]), merged_ifu_claims
            )
            resolved_true_north[attr] = {
                "authoritative_value": auth_val,
                "winning_source": auth_src,
                "observed_values": observed,
            }

            if tn.get("mandatory", False) and not auth_val:
                findings.append({
                    "rule_id": "TRUE_NORTH_MANDATORY",
                    "attribute": attr,
                    "verdict": "HARD_BLOCK" if strictness_mode.upper() == "STRICT" else "WARNING",
                    "reason": f"Mandatory True North attribute '{attr}' ({tn.get('regulatory_ref')}) is missing across all sources.",
                    "source_values": observed,
                })
                continue

            distinct_vals = {v for v in observed.values() if v != ""}
            if len(distinct_vals) > 1:
                # Check if IFU PDF contradicts structured ERP/RIM
                if "ifu_pdf" in observed and any(observed[s] != observed["ifu_pdf"] for s in observed if s != "ifu_pdf"):
                    verdict = "HARD_BLOCK" if tn.get("gtin_trigger_on_change") else "HUMAN_REVIEW"
                    findings.append({
                        "rule_id": "UDI-R12",
                        "attribute": attr,
                        "verdict": verdict,
                        "reason": f"IFU PDF claim for '{attr}' ({observed['ifu_pdf']}) contradicts structured system values ({ {k: v for k, v in observed.items() if k != 'ifu_pdf'} }).",
                        "source_values": observed,
                        "ifu_evidence": merged_ifu_claims.get(attr),
                    })
                else:
                    eval_res = evaluate_udi_decision_rules(attr, "CONFLICTING_SOURCES", rules)
                    verdict = "HARD_BLOCK" if eval_res["severity"] == "CRITICAL" else ("HUMAN_REVIEW" if tn.get("gtin_trigger_on_change") else "WARNING")
                    findings.append({
                        "rule_id": eval_res["rule_ids"][0] if eval_res["rule_ids"] else "CONFLICT",
                        "attribute": attr,
                        "verdict": verdict,
                        "reason": f"Cross-system conflict on '{attr}' (True North winner: {auth_src}={auth_val}).",
                        "source_values": observed,
                    })

        # 3. GMDN format check
        if primary.get("gmdn_code"):
            ok_g, g_msg = _validate_gmdn_code(primary["gmdn_code"])
            if not ok_g:
                findings.append({
                    "rule_id": "UDI-R08",
                    "attribute": "gmdn_code",
                    "verdict": "WARNING",
                    "reason": g_msg,
                    "source_values": {"gmdn_code": primary["gmdn_code"]},
                })

        prod_verdict = "PASS"
        for f in findings:
            if verdict_rank.get(f["verdict"], 0) > verdict_rank.get(prod_verdict, 0):
                prod_verdict = f["verdict"]

        verdict_counts[prod_verdict] += 1
        results.append({
            "product_key": bundle["product_key"],
            "gtin": gtin,
            "catalog_number": cat,
            "brand_name": primary.get("brand_name", ""),
            "verdict": prod_verdict,
            "matched_ifu_files": matched_ifu_files,
            "findings_count": len(findings),
            "findings": findings,
            "true_north_resolved": resolved_true_north,
        })

    total = len(results)
    readiness_score = round(((verdict_counts["PASS"] + 0.5 * verdict_counts["WARNING"]) / max(1, total)) * 100.0, 1)
    overall_verdict = "PASS"
    for v in ("HARD_BLOCK", "HUMAN_REVIEW", "WARNING"):
        if verdict_counts[v] > 0:
            overall_verdict = v
            break

    # Smart AI Routing for PREVENT Stop-Gate
    ifu_contradictions = sum(
        1 for r in results for f in r.get("findings", []) if f.get("rule_id") == "UDI-R12"
    )
    sparse_ifus = sum(1 for ifu in ifu_docs if len(ifu.get("claims") or {}) < 3)
    ambiguity_reasons: List[str] = []
    det_conf = 0.97
    if ifu_contradictions > 0:
        det_conf = min(det_conf, 0.76)
        ambiguity_reasons.append(f"{ifu_contradictions} unstructured IFU vs. structured ERP/RIM clinical claim contradiction(s)")
    if verdict_counts["HUMAN_REVIEW"] > 0:
        det_conf = min(det_conf, 0.80)
        ambiguity_reasons.append(f"{verdict_counts['HUMAN_REVIEW']} product(s) routed to HUMAN_REVIEW")
    if sparse_ifus > 0:
        det_conf = min(det_conf, 0.74)
        ambiguity_reasons.append(f"{sparse_ifus} IFU document(s) had sparse deterministic claim extraction")

    routing = _resolve_smart_ai_routing(eff_mode, det_conf, eff_threshold, ambiguity_reasons)
    llm_meta = {
        "ok": False,
        "llm_calls": 0,
        "model": None,
        "tokens": 0,
        "cached": False,
        "latency_ms": 0,
        "fallback_reason": None,
    }
    engine_used = "hybrid_llm_gateway" if ifu_llm_calls > 0 else "deterministic_engine"
    ai_summary: Optional[str] = None

    if routing["should_invoke_llm"] and results:
        compact_findings = [
            {
                "product_key": r["product_key"],
                "brand_name": r["brand_name"],
                "verdict": r["verdict"],
                "matched_ifu_files": r["matched_ifu_files"],
                "findings": [
                    {"rule_id": f.get("rule_id"), "attribute": f.get("attribute"), "verdict": f.get("verdict"), "reason": f.get("reason")}
                    for f in r.get("findings", [])[:5]
                ],
            }
            for r in results[:10]
        ]
        sys_prompt = (
            "You are a UDI Pre-Submission Regulatory Readiness Advisor (FDA GUDID / EU MDR EUDAMED). "
            "Given PREVENT Stop-Gate findings, return strict JSON with: "
            "executive_summary (2 concise sentences explaining readiness blockers and recommended pre-submission fix sequence)."
        )
        usr_prompt = (
            f"Target Market: {target_market} | Strictness: {strictness_mode} | Readiness: {readiness_score}%\n"
            f"Overall Verdict: {overall_verdict}\n"
            f"Results:\n{json.dumps(compact_findings)}"
        )
        parsed_llm, llm_meta = _call_udi_llm_json(tid, sys_prompt, usr_prompt, max_tokens=450, temperature=0.1)
        if parsed_llm:
            engine_used = "hybrid_llm_gateway"
            ai_summary = str(parsed_llm.get("executive_summary") or "").strip() or None
        else:
            engine_used = "deterministic_fallback" if ifu_llm_calls == 0 else "hybrid_llm_gateway"
            ai_summary = (
                f"PREVENT Stop-Gate evaluated {total} SKU(s) for {target_market} ({readiness_score}% ready, verdict: {overall_verdict}). "
                f"Deterministic True North precedence & IFU cross-check rules enforced cleanly."
            )

    ai_telemetry = {
        "mode_requested": _normalize_ai_mode(ai_mode),
        "effective_mode": eff_mode,
        "confidence_threshold": eff_threshold,
        "deterministic_confidence": routing["deterministic_confidence"],
        "route_decision": routing["route_decision"],
        "engine_used": engine_used,
        "llm_calls": int(llm_meta["llm_calls"]) + ifu_llm_calls,
        "llm_model": llm_meta["model"],
        "llm_tokens": llm_meta["tokens"],
        "llm_cached": llm_meta["cached"],
        "llm_latency_ms": llm_meta["latency_ms"],
        "llm_fallback_reason": llm_meta["fallback_reason"],
        "ambiguity_reasons": ambiguity_reasons,
        "ai_summary": ai_summary,
        "node_overrides_applied": node_overrides,
    }

    gate_summary = {
        "gate_id": f"gate_{uuid.uuid4().hex[:10]}",
        "executed_at": _now_iso(),
        "executed_by": actor,
        "target_market": target_market,
        "strictness_mode": strictness_mode,
        "overall_verdict": overall_verdict,
        "readiness_score_pct": readiness_score,
        "total_products_evaluated": total,
        "verdict_counts": verdict_counts,
        "ai_telemetry": ai_telemetry,
        "results": results,
    }

    bucket["last_prevent_run"] = gate_summary
    bucket["updated_at"] = _now_iso()
    _save_store(store)

    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="PREVENT_STOP_GATE_EVALUATION",
        actor=actor,
        payload={
            "gate_id": gate_summary["gate_id"],
            "overall_verdict": overall_verdict,
            "readiness_score_pct": readiness_score,
            "total_products": total,
            "ai_route_decision": ai_telemetry["route_decision"],
            "engine_used": ai_telemetry["engine_used"],
            "llm_calls": ai_telemetry["llm_calls"],
        },
        tenant_id=_sanitize_tenant_id(tid),
    )
    return gate_summary


# -----------------------------------------------------------------------------
# HITL Steward Remediation Workbench
# -----------------------------------------------------------------------------
def decide_udi_remediation(
    tid: str,
    exception_id: str,
    decision: str,
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
    justification: str = "",
) -> Dict[str, Any]:
    _assert_write_role(role)
    clean_decision = str(decision or "").strip().upper()
    if clean_decision not in VALID_DECISIONS:
        raise ValueError(f"Invalid remediation decision '{decision}'. Expected: {sorted(VALID_DECISIONS)}")
    if not str(justification or "").strip():
        raise ValueError("Justification rationale is required for 21 CFR Part 11 audit traceability.")

    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    rem_entry = {
        "exception_id": exception_id,
        "decision": clean_decision,
        "actor": actor,
        "role": role,
        "justification": justification.strip(),
        "decided_at": _now_iso(),
    }
    bucket.setdefault("remediations", {})[exception_id] = rem_entry

    # Reflect decision in cached last_recover_run if present & recalculate open/resolved exposure
    last_rec = bucket.get("last_recover_run")
    if last_rec and isinstance(last_rec.get("discrepancies"), list):
        for d in last_rec["discrepancies"]:
            if d.get("exception_id") == exception_id:
                d["remediation_status"] = clean_decision
                d["remediation_details"] = rem_entry
                rem_entry["gtin"] = d.get("gtin", "")
                rem_entry["catalog_number"] = d.get("catalog_number", "")
                rem_entry["brand_name"] = d.get("brand_name", "")
                rem_entry["attribute"] = d.get("attribute", "")
                rem_entry["estimated_rework_cost_usd"] = d.get("estimated_rework_cost_usd", 0)

        all_discs = last_rec["discrepancies"]
        open_discs = [d for d in all_discs if (d.get("remediation_status") or "OPEN") == "OPEN"]
        resolved_discs = [d for d in all_discs if (d.get("remediation_status") or "OPEN") != "OPEN"]
        last_rec["open_discrepancies"] = len(open_discs)
        last_rec["resolved_discrepancies"] = len(resolved_discs)
        last_rec["open_exposure_usd"] = sum(d.get("estimated_rework_cost_usd", 0) for d in open_discs)
        last_rec["resolved_exposure_usd"] = sum(d.get("estimated_rework_cost_usd", 0) for d in resolved_discs)
        bucket["remediations"][exception_id] = rem_entry

    bucket["updated_at"] = _now_iso()
    _save_store(store)

    audit_evt = append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action=f"REMEDIATION_{clean_decision}",
        actor=actor,
        payload=rem_entry,
        tenant_id=_sanitize_tenant_id(tid),
        metadata={"role": role},
    )
    return {"status": "success", "remediation": rem_entry, "audit_event": audit_evt, "workspace": get_udi_workspace(tid)}


# -----------------------------------------------------------------------------
# AI Rule Synthesis from Regulatory Text & AI 21 CFR Part 11 Justification Copilot
# -----------------------------------------------------------------------------
_SYNTHESIS_ALLOWED_ATTRS = list(COMPARE_ATTRIBUTES) + ["gtin", "commercial_status", "last_updated"]
_SYNTHESIS_ALLOWED_DRIFTS = [
    "CHANGED_DRIFT",
    "CONFLICTING_SOURCES",
    "FORMAT_INVALID",
    "MISSING_IN_HA",
    "MISSING_IN_INTERNAL",
    "IFU_MISMATCH",
]
_SYNTHESIS_ALLOWED_IMPACTS = {"GTIN_REISSUE", "HA_UPDATE", "INTERNAL_SYNC"}
_SYNTHESIS_ALLOWED_SEVERITIES = {"CRITICAL", "HIGH", "MEDIUM"}


def _deterministic_parse_regulatory_rule(
    regulatory_text: str,
    next_rule_id: str,
    target_market: str = "US_FDA",
) -> Dict[str, Any]:
    """Structured regulatory clause parser fallback when running deterministic mode or LLM fallback."""
    txt = str(regulatory_text or "").strip()
    low = txt.lower()

    detected_attrs: List[str] = []
    keyword_attr_map = [
        (("sterile", "sterilization", "eto", "ethylene oxide", "gamma", "e-beam", "autoclave"), "sterile"),
        (("sterilization method", "eto", "ethylene oxide", "gamma", "radiation"), "sterilization_method"),
        (("single-use", "single use", "reusable", "reprocess", "do not reuse"), "single_use"),
        (("latex", "natural rubber", "nrl"), "latex_indicator"),
        (("mri", "mr safe", "mr conditional", "mr unsafe", "magnetic resonance"), "mri_safety"),
        (("package quantity", "quantity", "device count", "pack size", "box of", "carton"), "package_quantity"),
        (("unit of measure", "uom", "packaging level", "hierarchy", "base package"), "packaging_level"),
        (("gtin", "check digit", "gs1", "udi-di", "primary di", "di format"), "gtin"),
        (("gmdn", "emdn", "classification code"), "gmdn_code"),
        (("brand", "trade name"), "brand_name"),
        (("catalog", "ref number", "model number", "version"), "catalog_number"),
        (("storage", "temperature", "cold chain", "refrigerat", "humidity"), "storage_conditions"),
        (("shelf life", "expir", "use by"), "shelf_life_months"),
        (("prescription", "rx", "otc", "over the counter"), "rx_otc"),
        (("commercial distribution", "discontinued", "orphan", "market status"), "commercial_status"),
    ]
    for kws, attr in keyword_attr_map:
        if any(k in low for k in kws) and attr not in detected_attrs:
            detected_attrs.append(attr)

    if not detected_attrs:
        detected_attrs = ["device_description"]

    # Determine impact & severity from regulatory phrasing
    is_gtin_reissue = any(
        w in low
        for w in (
            "new udi-di", "new di", "new gtin", "gtin reissue", "re-issue", "reissue",
            "new device identifier", "allocate a new", "sterile", "single-use", "single use",
            "latex", "mri", "package quantity", "check digit",
        )
    )
    is_internal_sync = any(w in low for w in ("internal", "sync", "erp", "rim", "plm", "harmoniz"))

    if is_gtin_reissue:
        impact = "GTIN_REISSUE"
        severity = "CRITICAL"
        rework_cost = 65000
    elif is_internal_sync:
        impact = "INTERNAL_SYNC"
        severity = "MEDIUM"
        rework_cost = 12000
    else:
        impact = "HA_UPDATE"
        severity = "HIGH"
        rework_cost = 18000

    drift_cats = ["CHANGED_DRIFT", "CONFLICTING_SOURCES"]
    if "gtin" in detected_attrs or "format" in low or "check digit" in low or "gmdn" in low:
        drift_cats = ["FORMAT_INVALID", "CHANGED_DRIFT"]
    if "ifu" in low or "labeling" in low or "instructions for use" in low:
        if "IFU_MISMATCH" not in drift_cats:
            drift_cats.append("IFU_MISMATCH")

    # Detect explicit citation (21 CFR ..., EU MDR ..., GS1 ...)
    ref_match = re.search(
        r"(FDA\s+21\s+CFR\s+[\d\.]+(?:\([a-z0-9]+\))*|21\s+CFR\s+[\d\.]+(?:\([a-z0-9]+\))*|EU\s+MDR\s+(?:Article|Annex)\s+[A-Z0-9\.\s]+|GS1\s+[A-Za-z0-9\s\-]+)",
        txt,
        re.IGNORECASE,
    )
    if ref_match:
        reg_ref = ref_match.group(1).strip()[:80]
    else:
        reg_ref = "EU MDR Annex VI" if "EU" in str(target_market).upper() else "FDA 21 CFR 830.50"

    attr_label = ", ".join(a.replace("_", " ").title() for a in detected_attrs[:2])
    rule_name = f"{attr_label} Regulatory Compliance Trigger"
    desc_excerpt = txt[:240] + ("..." if len(txt) > 240 else "")

    return {
        "rule_id": next_rule_id,
        "name": rule_name,
        "description": desc_excerpt,
        "attributes": detected_attrs[:4],
        "drift_categories": drift_cats,
        "impact": impact,
        "severity": severity,
        "regulatory_ref": reg_ref,
        "rework_cost_usd": rework_cost,
        "enabled": True,
        "ai_generated": True,
        "target_market": target_market,
        "rationale": f"Parsed from regulatory text targeting {', '.join(detected_attrs[:4])} under {reg_ref}.",
    }


def synthesize_udi_rule_from_text(
    tid: str,
    regulatory_text: str,
    target_market: str = "US_FDA",
    ai_mode: str = "smart_auto",
    actor: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    clean_text = str(regulatory_text or "").strip()
    if len(clean_text) < 12:
        raise ValueError("Please paste a regulatory clause or rule requirement (at least 12 characters).")

    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    existing_rules = bucket.get("decision_rules", [])
    existing_ids = {str(r.get("rule_id", "")).upper() for r in existing_rules}
    idx = len(existing_rules) + 1
    next_rule_id = f"UDI-R{idx:02d}"
    while next_rule_id in existing_ids:
        idx += 1
        next_rule_id = f"UDI-R{idx:02d}"

    mode = _normalize_ai_mode(ai_mode)
    fallback_rule = _deterministic_parse_regulatory_rule(clean_text, next_rule_id, target_market)

    llm_meta = {
        "ok": False,
        "llm_calls": 0,
        "model": None,
        "tokens": 0,
        "cached": False,
        "latency_ms": 0,
        "fallback_reason": None,
    }
    engine_used = "deterministic_parser"
    route_decision = "FORCED_DETERMINISTIC" if mode == "deterministic" else "AI_RULE_SYNTHESIS_LLM"
    draft_rule = fallback_rule

    if mode != "deterministic":
        sys_prompt = (
            "You are a Medical Device UDI Regulatory Architect (FDA 21 CFR 830, EU MDR Annex VI, GS1 GTIN Rules). "
            "Convert the user's regulatory clause into a structured executable UDI rule in strict JSON with keys: "
            "name (short rule title), description (clear rule summary), "
            f"attributes (non-empty list chosen strictly from {_SYNTHESIS_ALLOWED_ATTRS}), "
            f"drift_categories (non-empty list chosen strictly from {_SYNTHESIS_ALLOWED_DRIFTS}), "
            "impact (one of GTIN_REISSUE, HA_UPDATE, INTERNAL_SYNC), "
            "severity (one of CRITICAL, HIGH, MEDIUM), "
            "regulatory_ref (exact citation like 'FDA 21 CFR 830.50' or 'EU MDR Annex VI Part C'), "
            "rework_cost_usd (integer 10000..150000), rationale (1 sentence explaining why this impact applies)."
        )
        usr_prompt = f"Target Market: {target_market}\nRegulatory Clause:\n{clean_text[:3000]}"
        parsed_llm, llm_meta = _call_udi_llm_json(tid, sys_prompt, usr_prompt, max_tokens=500, temperature=0.1)
        if parsed_llm:
            engine_used = "hybrid_llm_gateway"
            raw_attrs = [a for a in (parsed_llm.get("attributes") or []) if a in _SYNTHESIS_ALLOWED_ATTRS]
            raw_drifts = [d for d in (parsed_llm.get("drift_categories") or []) if d in _SYNTHESIS_ALLOWED_DRIFTS]
            impact = str(parsed_llm.get("impact") or fallback_rule["impact"]).upper()
            severity = str(parsed_llm.get("severity") or fallback_rule["severity"]).upper()
            try:
                cost = max(5000, min(500000, int(parsed_llm.get("rework_cost_usd") or fallback_rule["rework_cost_usd"])))
            except (TypeError, ValueError):
                cost = fallback_rule["rework_cost_usd"]

            draft_rule = {
                "rule_id": next_rule_id,
                "name": str(parsed_llm.get("name") or fallback_rule["name"]).strip()[:120],
                "description": str(parsed_llm.get("description") or fallback_rule["description"]).strip()[:360],
                "attributes": raw_attrs or fallback_rule["attributes"],
                "drift_categories": raw_drifts or fallback_rule["drift_categories"],
                "impact": impact if impact in _SYNTHESIS_ALLOWED_IMPACTS else fallback_rule["impact"],
                "severity": severity if severity in _SYNTHESIS_ALLOWED_SEVERITIES else fallback_rule["severity"],
                "regulatory_ref": str(parsed_llm.get("regulatory_ref") or fallback_rule["regulatory_ref"]).strip()[:90],
                "rework_cost_usd": cost,
                "enabled": True,
                "ai_generated": True,
                "target_market": target_market,
                "rationale": str(parsed_llm.get("rationale") or fallback_rule["rationale"]).strip()[:280],
            }
        else:
            engine_used = "deterministic_fallback"

    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="AI_SYNTHESIZE_UDI_RULE",
        actor=actor,
        payload={
            "rule_id": draft_rule["rule_id"],
            "name": draft_rule["name"],
            "impact": draft_rule["impact"],
            "engine_used": engine_used,
            "llm_calls": llm_meta["llm_calls"],
        },
        tenant_id=_sanitize_tenant_id(tid),
    )

    return {
        "status": "success",
        "draft_rule": draft_rule,
        "requires_human_approval": True,
        "ai_telemetry": {
            "mode_requested": mode,
            "route_decision": route_decision,
            "engine_used": engine_used,
            "llm_calls": llm_meta["llm_calls"],
            "llm_model": llm_meta["model"],
            "llm_tokens": llm_meta["tokens"],
            "llm_cached": llm_meta["cached"],
            "llm_fallback_reason": llm_meta["fallback_reason"],
        },
    }


def draft_udi_remediation_justification(
    tid: str,
    exception_id: str,
    decision: str = "APPROVE_GTIN_REISSUE",
    ai_mode: str = "smart_auto",
    actor: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    clean_decision = str(decision or "APPROVE_GTIN_REISSUE").strip().upper()
    if clean_decision not in VALID_DECISIONS:
        raise ValueError(f"Invalid decision '{decision}'. Expected: {sorted(VALID_DECISIONS)}")

    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    last_rec = bucket.get("last_recover_run") or {}
    discs = last_rec.get("discrepancies") or []
    exc = next((d for d in discs if d.get("exception_id") == exception_id), None)
    if not exc:
        raise ValueError(f"Exception '{exception_id}' not found in the active RECOVER reconciliation run.")

    gtin = exc.get("gtin") or "N/A"
    cat = exc.get("catalog_number") or exc.get("material_number") or "N/A"
    brand = exc.get("brand_name") or "Device"
    attr = exc.get("attribute") or "attribute"
    ha_val = exc.get("ha_value") or "None"
    src_vals = exc.get("source_values") or {}
    src_str = ", ".join(f"{k}={v}" for k, v in src_vals.items()) or "internal sources"
    reg_ref = exc.get("regulatory_ref") or "FDA 21 CFR 830"
    cost = int(exc.get("estimated_rework_cost_usd") or 0)

    decision_templates = {
        "APPROVE_GTIN_REISSUE": (
            f"Reviewed {exception_id} for {brand} (GTIN {gtin}, Catalog {cat}). Verified drift on '{attr}' "
            f"(HA baseline: {ha_val} vs. internal {src_str}) triggers mandatory new Device Identifier allocation "
            f"under {reg_ref}. Approving GTIN re-issue, label artwork revision, and FDA GUDID/EUDAMED submission "
            f"to mitigate ${cost:,} rework exposure per 21 CFR Part 11."
        ),
        "SYNC_TO_RIM": (
            f"Reviewed {exception_id} for {brand} (GTIN {gtin}, Catalog {cat}). Confirmed '{attr}' variance "
            f"(HA baseline: {ha_val} vs. internal {src_str}) does not alter GTIN identity under {reg_ref}. "
            f"Approving authoritative True North synchronization across SAP ERP / Veeva RIM and targeted "
            f"Health Authority metadata update per 21 CFR Part 11."
        ),
        "WAIVE_WITH_RATIONALE": (
            f"Reviewed {exception_id} for {brand} (GTIN {gtin}, Catalog {cat}) regarding '{attr}' "
            f"(HA baseline: {ha_val} vs. internal {src_str}). Regulatory QA assessment confirms no safety, "
            f"labeling, or GS1 GTIN allocation impact under {reg_ref}; formally waiving exception with documented "
            f"rationale for 21 CFR Part 11 inspection traceability."
        ),
    }
    fallback_text = decision_templates[clean_decision]

    mode = _normalize_ai_mode(ai_mode)
    llm_meta = {
        "ok": False,
        "llm_calls": 0,
        "model": None,
        "tokens": 0,
        "cached": False,
        "latency_ms": 0,
        "fallback_reason": None,
    }
    engine_used = "deterministic_template"
    draft_text = fallback_text

    if mode != "deterministic":
        sys_prompt = (
            "You are a 21 CFR Part 11 Medical Device Regulatory Data Steward Copilot. "
            "Draft a concise, audit-ready remediation justification (2-3 sentences, plain text, no markdown) "
            "citing the exact Exception ID, GTIN, Catalog Number, drifted attribute, Health Authority vs. internal values, "
            "and regulatory citation. Return strict JSON with key: justification."
        )
        usr_prompt = json.dumps({
            "exception_id": exception_id,
            "decision": clean_decision,
            "brand_name": brand,
            "gtin": gtin,
            "catalog_number": cat,
            "attribute": attr,
            "ha_value": ha_val,
            "source_values": src_vals,
            "reason": exc.get("reason", ""),
            "regulatory_ref": reg_ref,
            "estimated_rework_cost_usd": cost,
            "actor": actor,
        })
        parsed_llm, llm_meta = _call_udi_llm_json(tid, sys_prompt, usr_prompt, max_tokens=300, temperature=0.1)
        if parsed_llm and str(parsed_llm.get("justification") or "").strip():
            engine_used = "hybrid_llm_gateway"
            draft_text = str(parsed_llm["justification"]).strip()[:600]
        else:
            engine_used = "deterministic_fallback"

    return {
        "status": "success",
        "exception_id": exception_id,
        "decision": clean_decision,
        "draft_justification": draft_text,
        "ai_telemetry": {
            "mode_requested": mode,
            "engine_used": engine_used,
            "llm_calls": llm_meta["llm_calls"],
            "llm_model": llm_meta["model"],
            "llm_tokens": llm_meta["tokens"],
            "llm_cached": llm_meta["cached"],
            "llm_fallback_reason": llm_meta["fallback_reason"],
        },
    }


# -----------------------------------------------------------------------------
# Unified Full UDI Governance Audit (Slide 6: RECOVER + PREVENT) & Sample Kit
# -----------------------------------------------------------------------------
def run_udi_full_audit(
    tid: str,
    target_market: Optional[str] = "ALL",
    prevent_market: str = "US_FDA",
    strictness_mode: str = "STRICT",
    fuzzy_threshold: float = 0.86,
    ai_mode: str = "smart_auto",
    ai_confidence_threshold: float = 0.85,
    node_ai_configs: Optional[Dict[str, Dict[str, Any]]] = None,
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    """Execute the unified Slide 6 UDI Governance pipeline (RECOVER + PREVENT) in a single call."""
    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    sources = bucket.get("sources", [])
    if not sources:
        raise ValueError("Upload at least one UDI source extract (Health Authority, SAP ERP, Veeva RIM, or PLM) before running the audit.")

    has_internal = any(s.get("source_type") != "ha_gudid" for s in sources)

    recover_res = run_udi_recover_reconciliation(
        tid=tid,
        target_market=target_market,
        fuzzy_threshold=fuzzy_threshold,
        ai_mode=ai_mode,
        ai_confidence_threshold=ai_confidence_threshold,
        node_ai_configs=node_ai_configs,
        actor=actor,
        role=role,
    )

    prevent_res: Optional[Dict[str, Any]] = None
    if has_internal:
        prevent_res = run_udi_prevent_gate(
            tid=tid,
            target_market=prevent_market or "US_FDA",
            strictness_mode=strictness_mode,
            ai_mode=ai_mode,
            ai_confidence_threshold=ai_confidence_threshold,
            node_ai_configs=node_ai_configs,
            actor=actor,
        )

    ws = get_udi_workspace(tid)
    return {
        "status": "success",
        "recover": recover_res,
        "prevent": prevent_res,
        "audit_summary": {
            "total_entities": recover_res.get("total_matched_entities", 0),
            "total_discrepancies": recover_res.get("total_discrepancies", 0),
            "open_discrepancies": recover_res.get("open_discrepancies", 0),
            "gtin_reissue_count": recover_res.get("gtin_reissue_count", 0),
            "open_exposure_usd": recover_res.get("open_exposure_usd", recover_res.get("estimated_rework_exposure_usd", 0)),
            "prevent_verdict": prevent_res.get("overall_verdict") if prevent_res else "NOT_APPLICABLE",
            "readiness_score_pct": prevent_res.get("readiness_score_pct") if prevent_res else None,
            "ai_route_decision": (recover_res.get("ai_telemetry") or {}).get("route_decision"),
        },
        "workspace": ws,
    }


def _find_sample_kit_dir() -> Optional[str]:
    candidates = [
        os.path.join(os.path.dirname(_BACKEND_DIR), "demo_data", "udi_test_kit"),
        os.path.join(_BACKEND_DIR, "demo_data", "udi_test_kit"),
        os.path.join(os.getcwd(), "demo_data", "udi_test_kit"),
    ]
    for path in candidates:
        if os.path.isdir(path):
            return path
    return None


def load_udi_sample_kit(
    tid: str,
    ai_mode: str = "smart_auto",
    actor: str = "Regulatory Data Steward",
    role: str = "Regulatory Data Steward",
) -> Dict[str, Any]:
    """Load the 4-file Evaluation Sample MedTech Kit explicitly labeled as demonstration data."""
    _assert_write_role(role)
    kit_dir = _find_sample_kit_dir()
    if not kit_dir:
        raise ValueError("Evaluation Sample MedTech Kit directory (demo_data/udi_test_kit) was not found on server.")

    kit_manifest = [
        ("ha_gudid", "1_FDA_GUDID_Submitted_Baseline.csv"),
        ("sap_erp", "2_SAP_ERP_Material_Master.csv"),
        ("veeva_rim", "3_Veeva_RIM_Product_Extract.csv"),
        ("ifu_pdf", "4_NeuroShield_IFU_Labeling.txt"),
    ]

    # Reset workspace cleanly first so repeated loads never duplicate records
    reset_udi_workspace(tid=tid, actor=actor, role=role)

    loaded_files: List[Dict[str, str]] = []
    for source_type, fname in kit_manifest:
        fpath = os.path.join(kit_dir, fname)
        if not os.path.isfile(fpath):
            continue
        with open(fpath, "rb") as fh:
            b64 = base64.b64encode(fh.read()).decode("ascii")
        upload_udi_source(
            tid=tid,
            source_type=source_type,
            file_name=fname,
            content_base64=b64,
            ai_mode=ai_mode,
            actor=actor,
            role=role,
        )
        loaded_files.append({"source_type": source_type, "filename": fname})

    if not loaded_files:
        raise ValueError("No sample kit files were found inside demo_data/udi_test_kit.")

    store = _load_store()
    bucket = _get_tenant_bucket(store, tid)
    bucket["is_sample_kit_loaded"] = True
    bucket["updated_at"] = _now_iso()
    _save_store(store)

    append_unified_audit_event(
        module="UDI_GOVERNANCE",
        action="LOAD_EVALUATION_SAMPLE_KIT",
        actor=actor,
        payload={"is_sample_kit": True, "files": [f["filename"] for f in loaded_files]},
        tenant_id=_sanitize_tenant_id(tid),
    )

    return {
        "status": "success",
        "is_sample_kit": True,
        "notice": "Evaluation Sample MedTech Kit loaded (synthetic demonstration data — replace with your own extracts for live audits).",
        "loaded_files": loaded_files,
        "workspace": get_udi_workspace(tid),
    }


# -----------------------------------------------------------------------------
# Multi-Tab Excel / CSV / JSON Remediation Export Generator
# -----------------------------------------------------------------------------
def export_udi_discrepancy_report(tid: str, fmt: str = "xlsx") -> Tuple[bytes, str, str]:
    ws = get_udi_workspace(tid)
    recover = ws.get("last_recover_run") or {}
    prevent = ws.get("last_prevent_run") or {}
    discrepancies = recover.get("discrepancies", [])
    prevent_results = prevent.get("results", [])
    remediations = list((ws.get("remediations") or {}).values())

    clean_fmt = str(fmt or "xlsx").strip().lower()
    if clean_fmt == "json":
        payload = {
            "tenant_id": ws["tenant_id"],
            "exported_at": _now_iso(),
            "recover_summary": {k: v for k, v in recover.items() if k != "discrepancies"},
            "discrepancies": discrepancies,
            "prevent_summary": {k: v for k, v in prevent.items() if k != "results"},
            "prevent_results": prevent_results,
            "remediations": remediations,
        }
        return json.dumps(payload, indent=2, default=str).encode("utf-8"), "udi_remediation_pack.json", "application/json"

    if clean_fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "Exception ID", "GTIN", "Catalog #", "Material #", "Drift Category",
            "Attribute", "HA Value", "Internal Sources", "Impact", "Severity",
            "Triggered Rules", "Rework Cost (USD)", "Remediation Status", "Recommended Action",
        ])
        for d in discrepancies:
            writer.writerow([
                _neutralize_cell(d.get("exception_id", "")),
                _neutralize_cell(d.get("gtin", "")),
                _neutralize_cell(d.get("catalog_number", "")),
                _neutralize_cell(d.get("material_number", "")),
                _neutralize_cell(d.get("drift_category", "")),
                _neutralize_cell(d.get("attribute", "")),
                _neutralize_cell(d.get("ha_value", "")),
                _neutralize_cell(json.dumps(d.get("source_values", {}))),
                _neutralize_cell(d.get("impact", "")),
                _neutralize_cell(d.get("severity", "")),
                _neutralize_cell(", ".join(d.get("triggered_rules", []))),
                d.get("estimated_rework_cost_usd", 0),
                _neutralize_cell(d.get("remediation_status", "OPEN")),
                _neutralize_cell(d.get("recommended_action", "")),
            ])
        return buf.getvalue().encode("utf-8"), "udi_remediation_pack.csv", "text/csv"

    # Multi-tab styled Excel (.xlsx)
    wb = openpyxl.Workbook()
    header_fill = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")

    def _style_headers(sheet):
        for cell in sheet[1]:
            cell.fill = header_fill
            cell.font = header_font

    # Tab 1: Executive Summary
    ws_sum = wb.active
    ws_sum.title = "Executive Summary"
    ws_sum.append(["Metric", "Value"])
    ws_sum.append(["Tenant ID", ws["tenant_id"]])
    ws_sum.append(["Exported At (UTC)", _now_iso()])
    ws_sum.append(["Total Structured Records", ws.get("total_structured_records", 0)])
    ws_sum.append(["RECOVER Total Discrepancies", recover.get("total_discrepancies", 0)])
    ws_sum.append(["GTIN Re-issues Required", recover.get("gtin_reissue_count", 0)])
    ws_sum.append(["HA Metadata Updates", recover.get("ha_update_count", 0)])
    ws_sum.append(["Internal Sync Actions", recover.get("internal_sync_count", 0)])
    ws_sum.append(["Estimated Rework Exposure (USD)", recover.get("estimated_rework_exposure_usd", 0)])
    ws_sum.append(["PREVENT Overall Verdict", prevent.get("overall_verdict", "NOT_RUN")])
    ws_sum.append(["PREVENT Readiness Score (%)", prevent.get("readiness_score_pct", 0)])
    _style_headers(ws_sum)

    # Tab 2: Attribute Discrepancies
    ws_disc = wb.create_sheet("Attribute Discrepancies")
    ws_disc.append([
        "Exception ID", "Match ID", "GTIN", "Catalog #", "Material #", "Packaging Level",
        "Market", "Drift Category", "Attribute", "HA Baseline", "Internal Values", "Reason",
    ])
    for d in discrepancies:
        ws_disc.append([
            _neutralize_cell(d.get("exception_id", "")),
            _neutralize_cell(d.get("match_id", "")),
            _neutralize_cell(d.get("gtin", "")),
            _neutralize_cell(d.get("catalog_number", "")),
            _neutralize_cell(d.get("material_number", "")),
            _neutralize_cell(d.get("packaging_level", "")),
            _neutralize_cell(d.get("market", "")),
            _neutralize_cell(d.get("drift_category", "")),
            _neutralize_cell(d.get("attribute", "")),
            _neutralize_cell(d.get("ha_value", "")),
            _neutralize_cell(json.dumps(d.get("source_values", {}))),
            _neutralize_cell(d.get("reason", "")),
        ])
    _style_headers(ws_disc)

    # Tab 3: GTIN Trigger Impact
    ws_gtin = wb.create_sheet("GTIN Trigger Impact")
    ws_gtin.append(["Exception ID", "GTIN", "Attribute", "Impact", "Severity", "Triggered Rules", "Regulatory Ref", "Rework Cost (USD)"])
    for d in discrepancies:
        ws_gtin.append([
            _neutralize_cell(d.get("exception_id", "")),
            _neutralize_cell(d.get("gtin", "")),
            _neutralize_cell(d.get("attribute", "")),
            _neutralize_cell(d.get("impact", "")),
            _neutralize_cell(d.get("severity", "")),
            _neutralize_cell(", ".join(d.get("triggered_rules", []))),
            _neutralize_cell(d.get("regulatory_ref", "")),
            d.get("estimated_rework_cost_usd", 0),
        ])
    _style_headers(ws_gtin)

    # Tab 4: Remediation Action Plan
    ws_rem = wb.create_sheet("Remediation Action Plan")
    ws_rem.append(["Exception ID", "Impact", "Status", "Recommended Action", "Steward", "Justification", "Decided At"])
    for d in discrepancies:
        det = d.get("remediation_details") or {}
        ws_rem.append([
            _neutralize_cell(d.get("exception_id", "")),
            _neutralize_cell(d.get("impact", "")),
            _neutralize_cell(d.get("remediation_status", "OPEN")),
            _neutralize_cell(d.get("recommended_action", "")),
            _neutralize_cell(det.get("actor", "")),
            _neutralize_cell(det.get("justification", "")),
            _neutralize_cell(det.get("decided_at", "")),
        ])
    _style_headers(ws_rem)

    out = io.BytesIO()
    wb.save(out)
    return (
        out.getvalue(),
        "udi_remediation_pack.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
