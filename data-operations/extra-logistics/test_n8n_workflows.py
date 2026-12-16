import json
import unittest
import subprocess
from pathlib import Path
from n8n_workflows import build_workflows, exported_workflows


class InactiveWorkflowPreparationTests(unittest.TestCase):
    def template(self):
        return {'id': 'AbnormalCostOrdersDailyV1', 'nodes': [{'type': 'n8n-nodes-base.ssh', 'typeVersion': 1, 'parameters': {'authentication': 'password', 'command': 'SYNTHETIC_PRIVATE_OLD_COMMAND'}, 'credentials': {'sshPassword': {'id': 'synthetic-reference', 'name': '合成SSH引用'}}}]}

    def test_has_exactly_two_inactive_single_schedules_and_authoritative_commands(self):
        workflows = build_workflows(self.template())
        self.assertEqual([w['id'] for w in workflows], ['KdosAbnormalTimeoutV1', 'KdosSalesDeliveriesDailyV1','KdosAbnormalScheduleErrorV1'])
        for workflow in workflows[:2]:
            self.assertFalse(workflow['active'])
            self.assertEqual(workflow['settings']['timezone'], 'Asia/Shanghai')
            self.assertEqual(workflow['settings']['errorWorkflow'], 'KdosAbnormalScheduleErrorV1')
            self.assertEqual(workflow['settings']['saveDataSuccessExecution'],'all')
            self.assertEqual(sum(n['type'] == 'n8n-nodes-base.scheduleTrigger' for n in workflow['nodes']), 1)
            command = next(n for n in workflow['nodes'] if n['type'] == 'n8n-nodes-base.ssh')
            self.assertEqual(command['credentials']['sshPassword']['id'], 'synthetic-reference')
            check = next(n for n in workflow['nodes'] if n['type'] == 'n8n-nodes-base.code')
            self.assertIn("typeof item.json.code !== 'number' || item.json.code !== 0", check['parameters']['jsCode'])
            self.assertNotIn('continueOnFail', command)
        encoded = json.dumps(workflows)
        self.assertNotIn('SYNTHETIC_PRIVATE_OLD_COMMAND', encoded)
        self.assertIn('process-timeouts.sh DUE {{ $execution.id }}', encoded)
        self.assertTrue(workflows[0]['nodes'][2]['parameters']['command'].startswith('='))
        self.assertIn('sync-sales-deliveries.sh REFRESH ALL', encoded)
        error=workflows[2]
        self.assertFalse(error['active'])
        self.assertFalse(any(n['type']=='n8n-nodes-base.scheduleTrigger' for n in error['nodes']))
        self.assertEqual(error['nodes'][0]['type'],'n8n-nodes-base.errorTrigger')
        self.assertIn('executionId',error['nodes'][1]['parameters']['jsCode'])
        self.assertIn('report-scheduler-failure.sh',error['nodes'][2]['parameters']['command'])
        self.assertNotIn('error.message',encoded)

    def test_rejects_ambiguous_or_inline_credentials_and_wrong_workspace(self):
        template = self.template()
        template['nodes'][0]['credentials']['sshPassword']['password'] = 'synthetic-secret'
        with self.assertRaisesRegex(ValueError, 'INLINE_CREDENTIAL_FORBIDDEN'):
            build_workflows(template)
        with self.assertRaisesRegex(ValueError, 'WORKSPACE_INVALID'):
            build_workflows(self.template(), Path('/tmp'))
        template = self.template()
        template['nodes'].append(template['nodes'][0])
        with self.assertRaisesRegex(ValueError, 'SSH_TEMPLATE_INVALID'):
            build_workflows(template)

    def test_executes_actual_error_guard_and_ssh_exit_guard_without_sending_notifications(self):
        workflows=build_workflows(self.template())
        guard=workflows[2]['nodes'][1]['parameters']['jsCode']
        check=workflows[0]['nodes'][-1]['parameters']['jsCode']
        script="""
const [guard,check]=JSON.parse(process.argv[1]);
const assert=require('node:assert/strict');
const execute=(code,row)=>new Function('$input',code)({first:()=>({json:row}),all:()=>[{json:row}]});
assert.deepEqual(execute(guard,{workflow:{id:'KdosAbnormalTimeoutV1'},execution:{id:123},error:{message:'SYNTHETIC_PRIVATE_ERROR'}}),[{json:{jobId:'KdosAbnormalTimeoutV1',executionId:'123'}}]);
for(const row of [{workflow:{id:'unrelated'},execution:{id:123}},{workflow:{id:'KdosAbnormalTimeoutV1'},execution:{id:'123;touch /tmp/forbidden'}},{}])assert.throws(()=>execute(guard,row),/ID_INVALID/);
assert.throws(()=>execute(check,{code:1}),/COMMAND_FAILED/);
assert.throws(()=>execute(check,{}),/COMMAND_FAILED/);
assert.equal(execute(check,{code:0})[0].json.status,'COMPLETED');
"""
        subprocess.run(['node','-e',script,json.dumps([guard,check])],check=True,capture_output=True,text=True,timeout=10)

    def test_parses_cli_banner_without_printing_or_copying_unknown_properties(self):
        template = self.template()
        parsed = exported_workflows('n8n startup banner\n' + json.dumps([template]))
        self.assertEqual(parsed, [template])
        with self.assertRaisesRegex(ValueError, 'EXPORT_INVALID'):
            exported_workflows('private failure that is not a workflow')


if __name__ == '__main__':
    unittest.main()
