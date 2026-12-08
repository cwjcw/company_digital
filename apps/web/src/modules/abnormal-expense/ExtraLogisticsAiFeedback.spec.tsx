import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { ExtraLogisticsAiFeedback } from './ExtraLogisticsAiFeedback';
vi.mock('../../api',()=>({api:vi.fn()}));
const expense='019b0000-0000-7000-8000-000000000002';
function page(){return render(<App><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ExtraLogisticsAiFeedback expenseId={expense} version={3}/></QueryClientProvider></App>);}
beforeEach(()=>{localStorage.setItem('sessionUser',JSON.stringify({sub:'synthetic',permissions:['*'],isSystemAdmin:true}));vi.mocked(api).mockReset();});
afterEach(()=>{cleanup();localStorage.clear();});
describe('read-only AI questions and frozen decision record',()=>{
  it('lists concrete missing information and does not label it as a technical error',async()=>{
    vi.mocked(api).mockResolvedValue({feedback:{state:'SUCCESS',outcome:'NEEDS_INFORMATION',questions:['请补充谁负责核对本次发货地址及其实际行为。','请提供当时沟通原件。'],verifiedFacts:'仅有原始合成描述，履职事实尚待核实。',basicSkill:{decision:'UNKNOWN',skill:'地址核对',basis:'缺少岗位职责证据',deviation:'未核实',causality:'未核实'}},record:null});
    page();await screen.findByText('AI需要补充本单信息');expect(screen.getByText('请提供当时沟通原件。')).toBeInTheDocument();expect(screen.getByText('请补充谁负责核对本次发货地址及其实际行为。')).toBeInTheDocument();expect(screen.getByText('岗位基本技能核实：尚不能确认')).toBeInTheDocument();expect(screen.queryByText('AI技术故障')).not.toBeInTheDocument();
  });
  it('distinguishes both historical metrics from unknown same-cause repetition and preserves incomplete counts',async()=>{
    vi.mocked(api).mockResolvedValue({feedback:{state:'SUCCESS',outcome:'SUGGESTION',historyAnalysis:{available:true,total_count_interpretation:'全部异常大类的正式历史责任次数。',category_count_interpretation:'当前额外运杂费大类的责任次数。',same_cause_analysis:'同原因整改与告知尚未证实。',same_cause_confirmed_count:null}},record:{inputVersion:1,currentVersion:3,queriedAt:'2026-12-07T10:00:00Z',finishedAt:'2026-12-07T10:01:00Z',statistics:{available:true,scope:'全部年份、排除当前单、按责任单号去重',coverage:{status:'PARTIAL',note:'旧记录尚未全部核实'},subjects:[{id:'subject',type:'PERSONNEL',name:'合成责任人',totalResponsibilityCount:null,verifiedTotalCount:7,categoryResponsibilityCount:null,verifiedCategoryCount:3}]},referencesAvailable:false,references:[]}});
    page();await screen.findByText(/实际同原因重复责任：尚未核实/);fireEvent.click(screen.getByText(/AI判责记录：提交版本1/));await screen.findByText('已核实 7（覆盖未完整）');expect(screen.getByText('已核实 3（覆盖未完整）')).toBeInTheDocument();expect(screen.getByText('历史责任总次数')).toBeInTheDocument();expect(screen.getByText('该类责任次数')).toBeInTheDocument();expect(screen.getByText(/历史引用内容受独立明细/)).toBeInTheDocument();expect(screen.queryByText('该次判责未引用历史责任记录。')).not.toBeInTheDocument();
  });
  it('shows technical failure without business questions and keeps unpriced cost unknown',async()=>{
    vi.mocked(api).mockResolvedValue({feedback:{state:'FAILED',message:'AI读取授权发生变化，本次未应用。'},record:{inputVersion:2,currentVersion:2,statistics:{available:false,reason:'统计快照读取受限'},referencesAvailable:false,references:[],technical:{modelId:'synthetic-model',inputTokens:150,outputTokens:100,costAmount:null,costCurrency:null,priceVersion:null,errorCode:'AI_AUTHORIZATION_CHANGED'}}});
    page();await screen.findByText('AI读取授权发生变化，本次未应用。');expect(screen.queryByText('AI需要补充本单信息')).not.toBeInTheDocument();fireEvent.click(screen.getByText(/AI判责记录：提交版本2/));fireEvent.click(await screen.findByText('管理员技术追溯'));await screen.findByText(/模型调用费用：缺少可核实价格，尚未计算/);
  });
  it('does not query AI fields when the user lacks both independent field permissions',()=>{
    localStorage.setItem('sessionUser',JSON.stringify({sub:'synthetic',permissions:['extra-logistics-expenses:*:read']}));page();expect(vi.mocked(api)).not.toHaveBeenCalled();
  });
});
