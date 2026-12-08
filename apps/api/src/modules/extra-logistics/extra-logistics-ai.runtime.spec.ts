import { Logger } from '@nestjs/common';
import { ExtraLogisticsAiRuntime } from './extra-logistics-ai.runtime';
const original=process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED;
afterEach(()=>{if(original===undefined)delete process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED;else process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED=original;jest.useRealTimers();jest.restoreAllMocks();});
describe('bounded persistent AI runtime consumer',()=>{
  it('does not process jobs when the production flag is absent',async()=>{
    delete process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED;const processNext=jest.fn(),runtime=new ExtraLogisticsAiRuntime({} as never,{} as never,{processNext} as never,{} as never);
    runtime.onModuleInit();expect(await runtime.tick()).toEqual({skipped:true});expect(processNext).not.toHaveBeenCalled();runtime.onModuleDestroy();
  });
  it('prevents overlapping provider jobs and stops future polls on shutdown',async()=>{
    process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED='true';jest.useFakeTimers();let finish!:(result:{status:string})=>void;
    const pending=new Promise<{status:string}>(resolve=>{finish=resolve;}),processNext=jest.fn(()=>pending),runtime=new ExtraLogisticsAiRuntime({} as never,{} as never,{processNext} as never,{} as never);
    runtime.onModuleInit();const first=runtime.tick();expect(await runtime.tick()).toEqual({skipped:true});jest.advanceTimersByTime(15000);expect(processNext).toHaveBeenCalledTimes(1);finish({status:'SUCCESS'});expect(await first).toEqual({processed:1});runtime.onModuleDestroy();jest.advanceTimersByTime(15000);expect(processNext).toHaveBeenCalledTimes(1);expect(await runtime.tick()).toEqual({skipped:true});
  });
  it('logs a fixed technical code without provider payloads and rejects ordinary runtime-status readers',async()=>{
    process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED='true';const error=jest.spyOn(Logger.prototype,'error').mockImplementation(()=>undefined),processNext=jest.fn().mockRejectedValue(new Error('synthetic-private-provider-detail')),runtime=new ExtraLogisticsAiRuntime({} as never,{} as never,{processNext} as never,{} as never);
    expect(await runtime.tick()).toEqual({processed:0,error:'AI_CONSUMER_UNAVAILABLE'});expect(error).toHaveBeenCalledWith('AI_CONSUMER_UNAVAILABLE');expect(JSON.stringify(error.mock.calls)).not.toContain('synthetic-private-provider-detail');await expect(runtime.status({tenantId:'KAINAN',userId:'ordinary',permissions:[]})).rejects.toMatchObject({status:403});runtime.onModuleDestroy();
  });
});
