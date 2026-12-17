import { canRetryFinanceDailyFailure, executeFinanceDailyAttempts, FINANCE_DAILY_MAX_ATTEMPTS, FINANCE_DAILY_RETRY_DELAY_SECONDS, parseFinanceFailureSummary } from './finance-daily-retry.policy';

describe('finance daily retry policy',()=>{
 it('uses the bounded operational defaults',()=>{expect(FINANCE_DAILY_MAX_ATTEMPTS).toBe(4);expect(FINANCE_DAILY_RETRY_DELAY_SECONDS).toBe(300);});
 it.each(['E10_SOURCE_DRIFT','E10_COVERAGE_MISMATCH','E10_READ_TIMEOUT','E10_CONNECTION_INTERRUPTED'])('retries only a classified unpublished %s attempt',code=>{
  expect(canRetryFinanceDailyFailure({code,retryable:true,published:false,publishedLedger:false,watermarkAdvanced:false})).toBe(true);
 });
 it.each([
  {code:'E10_READ_FAILED',retryable:true,published:false,watermarkAdvanced:false},
  {code:'E10_SOURCE_DRIFT',retryable:false,published:false,watermarkAdvanced:false},
  {code:'E10_SOURCE_DRIFT',retryable:true,published:true,watermarkAdvanced:false},
  {code:'E10_SOURCE_DRIFT',retryable:true,publishedLedger:true,watermarkAdvanced:false},
  {code:'E10_SOURCE_DRIFT',retryable:true,published:false,watermarkAdvanced:true},
  'E10_SOURCE_DRIFT',null
 ])('fails closed for an unclassified or unsafe failure (%p)',value=>expect(canRetryFinanceDailyFailure(value)).toBe(false));
 it('parses only object JSON summaries and ignores free-form error text',()=>{
  expect(parseFinanceFailureSummary('{"code":"E10_SOURCE_DRIFT"}')).toEqual({code:'E10_SOURCE_DRIFT'});
  expect(parseFinanceFailureSummary('database password is hidden')).toBeUndefined();
  expect(parseFinanceFailureSummary('[]')).toBeUndefined();
 });
 it('does not retry a successful first pipeline attempt',async()=>{
  const balance=jest.fn().mockResolvedValue({id:'balance-1',status:'SUCCESS'}),ledger=jest.fn().mockResolvedValue({id:'ledger-1',status:'SUCCESS'});
  const result=await executeFinanceDailyAttempts({maxAttempts:4,retryDelayMs:300000,mode:'INCREMENTAL',refreshBalance:balance,refreshLedger:ledger,onFailure:jest.fn(),wait:jest.fn()});
  expect(result).toMatchObject({status:'SUCCESS',attempts:1,balanceRunId:'balance-1',movementRunId:'ledger-1'});expect(balance).toHaveBeenCalledTimes(1);expect(ledger).toHaveBeenCalledTimes(1);
 });
 it('retries an unpublished balance failure from the durable stage and keeps each failed attempt',async()=>{
  const balance=jest.fn().mockResolvedValueOnce({id:'balance-1',status:'FAILED',details:{code:'E10_SOURCE_DRIFT',retryable:true,published:false,watermarkAdvanced:false}}).mockResolvedValueOnce({id:'balance-2',status:'SUCCESS'});
  const ledger=jest.fn().mockResolvedValue({id:'ledger-2',status:'SUCCESS'}),failure=jest.fn(),wait=jest.fn();
  const result=await executeFinanceDailyAttempts({maxAttempts:4,retryDelayMs:300000,mode:'INCREMENTAL',refreshBalance:balance,refreshLedger:ledger,onFailure:failure,wait});
  expect(result).toMatchObject({status:'SUCCESS',attempts:2,balanceRunId:'balance-2',movementRunId:'ledger-2'});expect(balance).toHaveBeenCalledTimes(2);expect(ledger).toHaveBeenCalledTimes(1);expect(wait).toHaveBeenCalledWith(300000);expect(failure).toHaveBeenCalledWith(expect.objectContaining({runId:'balance-1'}),1,false);
 });
 it('retries only the failed ledger after the balance batch has been published',async()=>{
  const balance=jest.fn().mockResolvedValue({id:'balance-1',status:'SUCCESS'});
  const ledger=jest.fn().mockResolvedValueOnce({id:'ledger-1',status:'FAILED',details:{code:'E10_READ_TIMEOUT',retryable:true,publishedBalance:true,publishedLedger:false,watermarkAdvanced:false}}).mockResolvedValueOnce({id:'ledger-2',status:'SUCCESS'});
  const result=await executeFinanceDailyAttempts({maxAttempts:4,retryDelayMs:300000,mode:'INCREMENTAL',refreshBalance:balance,refreshLedger:ledger,onFailure:jest.fn(),wait:jest.fn()});
  expect(result).toMatchObject({status:'SUCCESS',attempts:2,balanceRunId:'balance-1',movementRunId:'ledger-2'});expect(balance).toHaveBeenCalledTimes(1);expect(ledger).toHaveBeenCalledTimes(2);expect(ledger).toHaveBeenNthCalledWith(2,'balance-1',2,'INCREMENTAL');
 });
 it('reuses a durably recovered successful balance batch after process restart',async()=>{
  const balance=jest.fn(),ledger=jest.fn().mockResolvedValue({id:'ledger-recovered',status:'SUCCESS'});
  const result=await executeFinanceDailyAttempts({maxAttempts:3,retryDelayMs:300000,mode:'INCREMENTAL',recoveryBalanceRunId:'balance-recovered',refreshBalance:balance,refreshLedger:ledger,onFailure:jest.fn(),wait:jest.fn()});
  expect(result).toMatchObject({status:'SUCCESS',balanceRunId:'balance-recovered',movementRunId:'ledger-recovered'});
  expect(balance).not.toHaveBeenCalled();expect(ledger).toHaveBeenCalledWith('balance-recovered',1,'INCREMENTAL');
 });
 it('preserves the underlying poll error code, run ID and SQLSTATE',async()=>{
  const failure=jest.fn(),error=Object.assign(new Error('poll query failed'),{code:'42703',sqlState:'42703',runId:'movement-1'});
  const result=await executeFinanceDailyAttempts({maxAttempts:4,retryDelayMs:300000,mode:'INCREMENTAL',recoveryBalanceRunId:'balance-1',refreshBalance:jest.fn(),refreshLedger:jest.fn().mockRejectedValue(error),onFailure:failure,wait:jest.fn()});
  expect(result).toMatchObject({status:'FAILED',movementRunId:'movement-1',failure:{runId:'movement-1',details:{code:'42703',sqlState:'42703',publishedBalance:true}}});
  expect(failure).toHaveBeenCalledWith(expect.objectContaining({runId:'movement-1',details:expect.objectContaining({code:'42703',sqlState:'42703'})}),1,true);
 });
 it('stops on deterministic errors and caps recoverable failures at four daily attempts',async()=>{
  const nonrecoverable=await executeFinanceDailyAttempts({maxAttempts:4,retryDelayMs:300000,mode:'INCREMENTAL',refreshBalance:jest.fn().mockResolvedValue({id:'bad',status:'FAILED',details:{code:'E10_READ_FAILED',retryable:false}}),refreshLedger:jest.fn(),onFailure:jest.fn(),wait:jest.fn()});
  expect(nonrecoverable).toMatchObject({status:'FAILED',attempts:1});
  const balance=jest.fn().mockResolvedValue({id:'bad',status:'FAILED',details:{code:'E10_SOURCE_DRIFT',retryable:true,published:false,watermarkAdvanced:false}}),wait=jest.fn();
  const exhausted=await executeFinanceDailyAttempts({maxAttempts:4,retryDelayMs:300000,mode:'INCREMENTAL',refreshBalance:balance,refreshLedger:jest.fn(),onFailure:jest.fn(),wait});
  expect(exhausted).toMatchObject({status:'FAILED',attempts:4});expect(balance).toHaveBeenCalledTimes(4);expect(wait).toHaveBeenCalledTimes(3);
 });
});
