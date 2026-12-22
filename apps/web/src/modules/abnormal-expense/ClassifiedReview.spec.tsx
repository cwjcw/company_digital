import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppealEvidence, JudgmentReview } from './ClassifiedPage';

afterEach(cleanup);
describe('Flash review evidence',()=>{
  it('explains disagreement without presenting either proposal as final',()=>{
    render(<JudgmentReview analysis={{review:true,assessment:{first:'A',second:'B',reasons:['多部门'],differences:['责任性质'],calls:2,cases:1}}}/>);
    expect(screen.getByText(/初判 A 类，复核 B 类/)).toBeTruthy();
    expect(screen.getByText(/待核对.*责任性质.*未生成拟判定/)).toBeTruthy();
    expect(screen.getByText(/多部门/)).toBeTruthy();
    expect(screen.getByText(/申诉改判，仅供参考/)).toBeTruthy();
  });
  it('highlights missing references for an appeal of an earlier A proposal',()=>{
    render(<AppealEvidence check={{highRisk:true,references:[{role:'PMC',clause:'7.2.3',matched:false}]}}/>);
    expect(screen.getByText(/原建议无独立复核记录/)).toBeTruthy();
    expect(screen.getByText(/生管部.*7.2.3.*缺少对应引用/)).toBeTruthy();
    expect(screen.getByText(/可预防性和本岗职责/)).toBeTruthy();
  });
  it('displays evidence for the responsible department and distinguishes technical failure',()=>{
    const {rerender}=render(<JudgmentReview analysis={{assessment:{first:'B',calls:1},findings:[{id:'SOURCE_0',role:'PMC',clause:'7.2.3',quote:'延误改约',cause:'产生等待费'}]}}/>);
    expect(screen.getByText(/生管部.*7.2.3.*延误改约.*产生等待费/)).toBeTruthy();
    rerender(<JudgmentReview analysis={{error:'AI_TIMEOUT',assessment:{calls:2,retried:true}}}/>);
    expect(screen.getByText(/技术故障/)).toBeTruthy();
    expect(screen.getByText(/含自动重试/)).toBeTruthy();
    expect(screen.queryByText(/延误改约/)).toBeNull();
  });
});
