"""Prepare inactive KDOS workflow definitions using existing SSH credential refs.

No secrets are read, no workflow is imported/activated, no command is executed.
The output is a local deployment artifact under the repository outputs directory.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import shlex
import subprocess
import uuid

ROOT = Path(__file__).resolve().parents[2]
JOBS = (
    ('KdosAbnormalTimeoutV1', 'KDOS额外运杂费五自然日超时协调', '*/5 * * * *', 'data-operations/extra-logistics/process-timeouts.sh DUE {{ $execution.id }}', 180),
    ('KdosSalesDeliveriesDailyV1', 'KDOS三ERP统一销货每日核验同步', '10 4 * * *', 'data-operations/sales-deliveries/sync-sales-deliveries.sh REFRESH ALL', 2200),
)


def exported_workflows(output: str) -> list[dict]:
    decoder = json.JSONDecoder()
    for index, char in enumerate(output):
        if char not in '[{':
            continue
        try:
            value, _ = decoder.raw_decode(output[index:])
        except ValueError:
            continue
        records = value if isinstance(value, list) else [value]
        if records and all(isinstance(row, dict) and 'nodes' in row and 'id' in row for row in records):
            return records
    raise ValueError('N8N_WORKFLOW_EXPORT_INVALID')


def build_workflows(template: dict, root: Path = ROOT) -> list[dict]:
    if root != ROOT or str(root) != '/data/automation/code/work/PMC/knweb':
        raise ValueError('N8N_KDOS_WORKSPACE_INVALID')
    candidates = [node for node in template.get('nodes', []) if node.get('type') == 'n8n-nodes-base.ssh']
    if template.get('id') != 'AbnormalCostOrdersDailyV1' or len(candidates) != 1:
        raise ValueError('N8N_SSH_TEMPLATE_INVALID')
    source = candidates[0]
    credentials = source.get('credentials', {})
    if len(credentials) != 1 or not set(credentials) <= {'sshPassword', 'sshPrivateKey'}:
        raise ValueError('N8N_SSH_CREDENTIAL_REFERENCE_INVALID')
    credential_type, reference = next(iter(credentials.items()))
    if not isinstance(reference, dict) or not isinstance(reference.get('id'), str) or not reference['id']:
        raise ValueError('N8N_SSH_CREDENTIAL_REFERENCE_INVALID')
    if any(key not in {'id', 'name'} for key in reference):
        raise ValueError('N8N_SSH_INLINE_CREDENTIAL_FORBIDDEN')
    authentication = source.get('parameters', {}).get('authentication')
    if authentication != ('password' if credential_type == 'sshPassword' else 'privateKey'):
        raise ValueError('N8N_SSH_AUTHENTICATION_INVALID')
    definitions = []
    for job_id, title, cron, command, deadline in JOBS:
        nodes = [
            {'id': str(uuid.uuid4()), 'name': '上海时间调度', 'type': 'n8n-nodes-base.scheduleTrigger', 'typeVersion': 1.2, 'position': [0, 0], 'parameters': {'rule': {'interval': [{'field': 'cronExpression', 'expression': cron}]}}},
            {'id': str(uuid.uuid4()), 'name': '受控人工补跑', 'type': 'n8n-nodes-base.executeWorkflowTrigger', 'typeVersion': 1.1, 'position': [0, 200], 'parameters': {'inputSource': 'passthrough'}},
            {'id': str(uuid.uuid4()), 'name': 'KDOS受控命令', 'type': 'n8n-nodes-base.ssh', 'typeVersion': source.get('typeVersion', 1), 'position': [260, 100], 'parameters': {'resource': 'command', 'operation': 'execute', 'authentication': authentication, 'command': ('=' if '{{' in command else '') + 'cd ' + shlex.quote(str(root)) + ' && ' + command}, 'credentials': {credential_type: dict(reference)}, 'onError': 'stopWorkflow'},
            {'id': str(uuid.uuid4()), 'name': '核对真实退出码', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [520, 100], 'parameters': {'mode': 'runOnceForAllItems', 'jsCode': "const rows = $input.all(); if (!rows.length || rows.some(item => typeof item.json.code !== 'number' || item.json.code !== 0)) throw new Error('KDOS_SCHEDULED_COMMAND_FAILED'); return [{json:{jobId:" + json.dumps(job_id) + ",status:'COMPLETED',finishedAt:new Date().toISOString()}}];"}},
        ]
        connections = {name: {'main': [[{'node': 'KDOS受控命令', 'type': 'main', 'index': 0}]]} for name in ['上海时间调度', '受控人工补跑']}
        connections['KDOS受控命令'] = {'main': [[{'node': '核对真实退出码', 'type': 'main', 'index': 0}]]}
        definitions.append({'id': job_id, 'name': title, 'active': False, 'nodes': nodes, 'connections': connections, 'settings': {'timezone': 'Asia/Shanghai', 'errorWorkflow': 'KdosAbnormalScheduleErrorV1', 'executionOrder': 'v1', 'executionTimeout': deadline, 'saveDataSuccessExecution': 'all', 'saveDataErrorExecution': 'all', 'saveExecutionProgress': False}, 'pinData': {}, 'tags': []})
    # No schedule: deployers must publish its activeVersion on n8n 2.x, along
    # with the two jobs. Only validated IDs enter the command, never error text.
    definitions.append({'id': 'KdosAbnormalScheduleErrorV1', 'name': 'KDOS异常费用新任务失败告警', 'active': False,
        'nodes': [
            {'id': str(uuid.uuid4()), 'name': '新任务失败', 'type': 'n8n-nodes-base.errorTrigger', 'typeVersion': 1, 'position': [0, 0], 'parameters': {}},
            {'id': str(uuid.uuid4()), 'name': '校验任务标识', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [240, 0], 'parameters': {'jsCode': "const row=$input.first().json; const jobId=row.workflow?.id; const executionId=String(row.execution?.id??''); if (!['KdosAbnormalTimeoutV1','KdosSalesDeliveriesDailyV1'].includes(jobId)||!/^\\d{1,20}$/.test(executionId)) throw new Error('KDOS_SCHEDULED_FAILURE_ID_INVALID'); return [{json:{jobId,executionId}}];"}},
            {'id': str(uuid.uuid4()), 'name': '持久故障通知', 'type': 'n8n-nodes-base.ssh', 'typeVersion': source.get('typeVersion', 1), 'position': [480, 0], 'retryOnFail': True, 'maxTries': 3, 'waitBetweenTries': 5000,
             'parameters': {'resource': 'command', 'operation': 'execute', 'authentication': authentication, 'command': '=cd ' + shlex.quote(str(root)) + ' && data-operations/extra-logistics/report-scheduler-failure.sh {{ $json.jobId }} {{ $json.executionId }}'}, 'credentials': {credential_type: dict(reference)}},
            {'id': str(uuid.uuid4()), 'name': '核对告警已落库', 'type': 'n8n-nodes-base.code', 'typeVersion': 2, 'position': [720, 0], 'parameters': {'jsCode': "const rows=$input.all(); if (!rows.length||rows.some(row=>row.json.code!==0)) throw new Error('KDOS_SCHEDULED_FAILURE_REPORT_FAILED'); return [{json:{reported:true}}];"}},
        ], 'connections': {'新任务失败': {'main': [[{'node': '校验任务标识', 'type': 'main', 'index': 0}]]}, '校验任务标识': {'main': [[{'node': '持久故障通知', 'type': 'main', 'index': 0}]]}, '持久故障通知': {'main': [[{'node': '核对告警已落库', 'type': 'main', 'index': 0}]]}},
        'settings': {'timezone': 'Asia/Shanghai', 'executionOrder': 'v1', 'executionTimeout': 240, 'saveDataSuccessExecution': 'all', 'saveDataErrorExecution': 'all'}, 'pinData': {}, 'tags': []})
    return definitions


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    destination = args.output.resolve()
    if not destination.is_relative_to(ROOT / 'outputs') or destination.suffix != '.json':
        raise ValueError('N8N_WORKFLOW_OUTPUT_MUST_BE_LOCAL_OUTPUTS_JSON')
    result = subprocess.run(['docker', 'exec', 'n8n_sqlite', 'n8n', 'export:workflow', '--id=AbnormalCostOrdersDailyV1', '--output=/dev/stdout'], capture_output=True, text=True, check=True, timeout=60)
    records = exported_workflows(result.stdout)
    if len(records) != 1:
        raise ValueError('N8N_SSH_TEMPLATE_INVALID')
    workflows = build_workflows(records[0])
    destination.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(destination.parent, 0o700)
    with destination.open('x', encoding='utf-8') as output:
        os.chmod(destination, 0o600)
        json.dump(workflows, output, ensure_ascii=False, indent=2)
    print(json.dumps({'prepared': len(workflows), 'active': False, 'imported': False, 'output': str(destination)}, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Subprocess failure stdout/stderr could contain private n8n metadata.
        reason = str(error) if isinstance(error, ValueError) and str(error).startswith('N8N_') else 'N8N_WORKFLOW_PREPARE_FAILED'
        raise SystemExit(reason) from None
