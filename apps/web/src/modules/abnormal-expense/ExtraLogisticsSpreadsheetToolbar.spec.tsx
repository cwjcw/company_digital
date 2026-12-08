import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { blankPlatformQuery } from '../../shared/platform-table';
import { ExtraLogisticsSpreadsheetToolbar } from './ExtraLogisticsSpreadsheetToolbar';
vi.mock('../../api',()=>({api:vi.fn()}));
const imported=vi.fn(async()=>{});
function page(){return render(<App><ExtraLogisticsSpreadsheetToolbar query={{...blankPlatformQuery(),search:'当前筛选'}} onImported={imported}/></App>);}
beforeEach(()=>{localStorage.setItem('sessionUser',JSON.stringify({sub:'synthetic',isSystemAdmin:true,permissions:['*']}));vi.mocked(api).mockReset();imported.mockClear();});
afterEach(()=>{cleanup();localStorage.clear();vi.restoreAllMocks();});
describe('main expense Excel authoring controls',()=>{
  it('hides import without granting write authority to a reader',()=>{localStorage.setItem('sessionUser',JSON.stringify({sub:'synthetic',permissions:['extra-logistics-expenses:*:read']}));page();expect(screen.queryByRole('button',{name:'导入'})).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'下载导入模板'})).toBeInTheDocument();});
  it('downloads an actual server template with the current query and selected mode',async()=>{
    vi.mocked(api).mockResolvedValue(new Blob(['synthetic workbook']));vi.stubGlobal('URL',Object.assign(URL,{createObjectURL:vi.fn(()=> 'blob:synthetic'),revokeObjectURL:vi.fn()}));vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
    page();fireEvent.click(screen.getByRole('button',{name:'下载导入模板'}));fireEvent.click(await screen.findByText('更新已有数据模板'));
    await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalled());const path=vi.mocked(api).mock.calls[0]![0];expect(path).toContain('/template?mode=UPDATE');expect(new URLSearchParams(path.split('?')[1]).get('search')).toBe('当前筛选');
  });
  it('previews before confirmation and refreshes only after a successful confirm',async()=>{
    vi.mocked(api).mockImplementation(async path=>path.endsWith('/import-preview')?{previewId:'synthetic-preview',total:2,errors:[]} as never:{created:1,updated:1} as never);
    const result=page(),input=result.container.querySelector('input[type="file"]')!;fireEvent.change(input,{target:{files:[new File(['synthetic'],'expenses.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})]}});
    await screen.findByText('导入预览');expect(vi.mocked(api).mock.calls.some(([path])=>path.endsWith('/import-confirm'))).toBe(false);fireEvent.click(screen.getByRole('button',{name:'确认导入'}));await waitFor(()=>expect(imported).toHaveBeenCalledTimes(1));expect(vi.mocked(api)).toHaveBeenCalledWith('/abnormal-expense/extra-logistics/import-confirm',expect.objectContaining({method:'POST',body:JSON.stringify({previewId:'synthetic-preview'})}));
  });
  it('blocks confirmation of an invalid uploaded batch',async()=>{
    vi.mocked(api).mockResolvedValue({total:1,errors:[{row:2,reason:'并发版本已变更'}]} as never);const result=page(),input=result.container.querySelector('input[type="file"]')!;fireEvent.change(input,{target:{files:[new File(['other'],'invalid.xlsx')]}});await screen.findByText('并发版本已变更');expect(screen.getByRole('button',{name:'确认导入'})).toBeDisabled();expect(imported).not.toHaveBeenCalled();
  });
});
