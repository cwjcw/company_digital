export const FINANCE_DAILY_MAX_ATTEMPTS = 4;
export const FINANCE_DAILY_RETRY_DELAY_SECONDS = 300;
export const FINANCE_DAILY_STAGE_TIMEOUT_SECONDS = 930;

const recoverableCodes = new Set([
  'E10_SOURCE_DRIFT',
  'E10_COVERAGE_MISMATCH',
  'E10_READ_TIMEOUT',
  'E10_CONNECTION_INTERRUPTED'
]);

export function canRetryFinanceDailyFailure(summary: unknown): boolean {
  if (!summary || typeof summary !== 'object') return false;
  const value = summary as Record<string, unknown>;
  return value.retryable === true && typeof value.code === 'string' && recoverableCodes.has(value.code)
    && value.published !== true && value.publishedLedger !== true && value.watermarkAdvanced !== true;
}

export function parseFinanceFailureSummary(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
  } catch { return undefined; }
}

export type FinanceStageResult={id:string;status:'SUCCESS'|'FAILED';details?:Record<string,unknown>};
export type FinanceDailyAttemptResult={status:'SUCCESS'|'FAILED';attempts:number;balanceRunId?:string;movementRunId?:string;failure?:{stage:'BALANCE_REFRESH'|'MOVEMENT_REFRESH';runId?:string;details?:Record<string,unknown>;retryable:boolean}};

function errorDetails(error:unknown, fallbackCode:string):Record<string,unknown>{
 const value=error&&typeof error==='object'?error as Record<string,unknown>:{};
 const cause=value.cause&&typeof value.cause==='object'?value.cause as Record<string,unknown>:{};
 const code=typeof value.code==='string'?value.code:typeof cause.code==='string'?cause.code:fallbackCode;
 const details=value.details&&typeof value.details==='object'?value.details as Record<string,unknown>:{};
 return {...details,code,retryable:value.retryable===true||details.retryable===true,
  ...(typeof value.runId==='string'?{runId:value.runId}:{}),
  ...(typeof value.sqlState==='string'?{sqlState:value.sqlState}:typeof cause.code==='string'?{sqlState:cause.code}:{}),
  ...(typeof value.message==='string'?{message:value.message.slice(0,300)}:{})};
}

/** One budget unit is one daily pipeline attempt. A successful balance stage is retained across ledger retries. */
export async function executeFinanceDailyAttempts(options:{
 maxAttempts:number;retryDelayMs:number;mode:'FULL'|'INCREMENTAL';
 refreshBalance:(attempt:number,mode:'FULL'|'INCREMENTAL')=>Promise<FinanceStageResult>;
 refreshLedger:(balanceRunId:string,attempt:number,mode:'FULL'|'INCREMENTAL')=>Promise<FinanceStageResult>;
 onFailure:(failure:NonNullable<FinanceDailyAttemptResult['failure']>,attempt:number,finalAttempt:boolean)=>Promise<void>;
 onAttemptStarting?:(attempt:number)=>Promise<void>;
 recoveryBalanceRunId?:string;
 wait:(milliseconds:number)=>Promise<void>;
}):Promise<FinanceDailyAttemptResult>{
 let balanceRunId:string|undefined=options.recoveryBalanceRunId,movementRunId:string|undefined;
 for(let attempt=1;attempt<=options.maxAttempts;attempt++){
  await options.onAttemptStarting?.(attempt);
  if(!balanceRunId){
   let balance:FinanceStageResult;
   try{balance=await options.refreshBalance(attempt,options.mode);}catch(error){const details=errorDetails(error,'FINANCE_BALANCE_REFRESH_FAILED');balance={id:String(details.runId??''),status:'FAILED',details};}
   if(balance.status!=='SUCCESS'){
    const failure={stage:'BALANCE_REFRESH' as const,runId:balance.id||undefined,details:balance.details,retryable:canRetryFinanceDailyFailure(balance.details)};
    const finalAttempt=!failure.retryable||attempt===options.maxAttempts;await options.onFailure(failure,attempt,finalAttempt);
    if(finalAttempt)return {status:'FAILED',attempts:attempt,failure};
    await options.wait(options.retryDelayMs);continue;
   }
   balanceRunId=balance.id;
  }
  let ledger:FinanceStageResult;
  try{ledger=await options.refreshLedger(balanceRunId,attempt,options.mode);}catch(error){const details=errorDetails(error,'FINANCE_MOVEMENT_REFRESH_FAILED');ledger={id:String(details.runId??''),status:'FAILED',details:{...details,publishedBalance:true,publishedLedger:false}};}
  if(ledger.status==='SUCCESS')return {status:'SUCCESS',attempts:attempt,balanceRunId,movementRunId:ledger.id};
  movementRunId=ledger.id||undefined;
  const failure={stage:'MOVEMENT_REFRESH' as const,runId:movementRunId,details:ledger.details,retryable:canRetryFinanceDailyFailure(ledger.details)};
  const finalAttempt=!failure.retryable||attempt===options.maxAttempts;await options.onFailure(failure,attempt,finalAttempt);
  if(finalAttempt)return {status:'FAILED',attempts:attempt,balanceRunId,movementRunId,failure};
  await options.wait(options.retryDelayMs);
 }
 return {status:'FAILED',attempts:options.maxAttempts,balanceRunId,movementRunId,failure:{stage:'MOVEMENT_REFRESH',runId:movementRunId,retryable:false}};
}
