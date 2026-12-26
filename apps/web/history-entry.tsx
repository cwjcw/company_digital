import {createRoot} from 'react-dom/client';
import {ExpenseHistory} from './src/modules/abnormal-expense/ExpenseHistory';
window.addEventListener('beforeprint',()=>document.querySelector('main')?.scrollTo(0,0));
const data=JSON.parse(document.getElementById('records')!.textContent!);
createRoot(document.getElementById('root')!).render(<ExpenseHistory records={data}/>);
