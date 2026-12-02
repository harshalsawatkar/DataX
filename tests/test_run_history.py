from uuid import uuid4

from starlette.requests import Request
from starlette.responses import Response


def test_execution_history_is_saved_in_the_request_workspace(monkeypatch, tmp_path):
    monkeypatch.setenv("DATAX_VAULT_DIR", str(tmp_path))
    monkeypatch.chdir(tmp_path)

    from backend import service
    import pipeline
    import vault
    from governance import audit_chain
    from resilience import IdempotencyManager

    for store in ("THREADS_STORE_FILE", "RUNS_STORE_FILE", "AUDIT_LOGS_FILE"):
        monkeypatch.setattr(vault, store, str(tmp_path / f"{store}.json"))
    monkeypatch.setattr(pipeline, "idempotency_manager", IdempotencyManager(str(tmp_path / "executions.json")))
    monkeypatch.setattr(pipeline.alert_dispatcher, "evaluate_and_dispatch", lambda outcome: None)
    monkeypatch.setattr(
        audit_chain, "append_block",
        lambda run_id, outcome: {"manifest_hash": "test-manifest", "chain_hash": "test-chain"},
    )

    def request(tenant):
        return Request({"type": "http", "headers": [(b"x-tenant-id", tenant.encode())]})

    workflow_id = f"workflow-{uuid4().hex}"
    workspace = request("tenant_test_history")
    other_workspace = request("tenant_test_other")
    vault.save_threads([{"id": workflow_id, "runCount": 0}], "tenant_test_history")
    payload = {
        "pipelineName": "Run history regression",
        "threadId": workflow_id,
        "executionId": str(uuid4()),
        "source": {"engine": "file_upload", "fileData": [{"PO_NUMBER": "PO-1", "QUANTITY": 2}]},
        "target1": {"engine": "duckdb", "database": "workspace", "table": "results"},
        "rules": [],
    }

    def execute(workspace_request, *, dry_run):
        execution = service.PipelineExecutionRequest(**payload, dryRun=dry_run)
        return service.execute_pipeline(execution, workspace_request, user={"role": "Admin"})

    dry = execute(workspace, dry_run=True)
    live = execute(workspace, dry_run=False)
    assert dry["runId"] != live["runId"]
    assert execute(workspace, dry_run=False)["runId"] == live["runId"]
    other = execute(other_workspace, dry_run=True)
    assert other["runId"] != dry["runId"]

    response = Response()
    runs = service.api_get_runs(workspace, response)["runs"]
    assert response.headers["Cache-Control"] == "no-store"
    assert [run["id"] for run in runs] == [live["runId"], dry["runId"]]
    assert [run["isDryRun"] for run in runs] == [False, True]
    assert [run["id"] for run in service.api_get_runs(other_workspace, Response())["runs"]] == [other["runId"]]
    assert service.api_get_runs(request("tenant_enterprise"), Response())["runs"] == []
    assert service.api_list_threads(workspace)["threads"][0]["runCount"] == 2
    events = service.api_get_thread_audit_logs(workflow_id, workspace)["auditLogs"]
    assert [event["runId"] for event in events] == [live["runId"], dry["runId"]]
