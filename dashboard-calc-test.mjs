// Exercise the shipped browser functions in a fresh VM. Only the final DOM
// event wiring is replaced by a test export. All calculation bodies are intact.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const entry=new URL(process.env.DESK_COMPARE_BASE==='2.0'?'../original/agent-desk/dashboard.js':'./dashboard.js',import.meta.url);
const src=readFileSync(entry,'utf8');
const cut=src.indexOf("document.addEventListener('agent-desk:usage-open'");
assert.ok(cut>0);
function mount(fail=false){
 const control=()=>({dataset:{},options:[],replaceChildren(...options){this.options=options},querySelectorAll(){return this.options.filter(x=>x.dataset.job)},
   append(x){this.options.push(x);x.remove=()=>this.options.splice(this.options.indexOf(x),1)}});
 const origin=control();
 let csv;
 const localStorage={getItem(){if(fail)throw Error('blocked');return null},setItem(){if(fail)throw Error('blocked')}};
 const scope={console,localStorage,window:{localStorage,setTimeout:()=>1},document:{getElementById:()=>origin,body:{appendChild(){},removeChild(){}},createElement:()=>({click(){}})},
  Option:class{constructor(text,value){this.text=text;this.value=value;this.dataset={}}},
  URL:{createObjectURL(blob){csv=blob;return 'blob:test'}},Blob};
 const obj=runInNewContext(src.slice(0,cut)+'return {state,normalizeRows,summarizeRows,priceCharges,applyGlobalFilters,buildDailySeries,buildTableRecords,formatUsd,fillFilter,applyApiPayload,escapeCsvCell,exportCurrentCsv};})()',scope,{timeout:1500});
 obj.state.dom={workspace:control(),modelFilter:control(),projectFilter:control(),dateStart:{},dateEnd:{}};
 obj.csv=()=>csv.text();obj.origin=origin;
 return obj;
}
const raw=(source='codex',id='same',missing=0,date='2026-02-01')=>[date,source,'sample','工程',id,100,20,10,40,4,.003,missing,2,0,null,null];
const setup=()=>{const f=mount();f.state.rows=f.normalizeRows([raw(),raw('agy')]);return f};
test('浏览器禁用本地存储时用量界面仍可初始化',()=>assert.equal(mount(true).state.source,'all'));
test('三个提供商同名会话不能混账，已有前缀不重复加',()=>{
 const f=setup(),r=f.normalizeRows([raw(),raw('agy'),raw('workbuddy','workbuddy:same')]);
 assert.deepEqual(Array.from(r,x=>x.sessionId),['codex:same','agy:same','workbuddy:same']);
 assert.equal(f.summarizeRows(r).sessions.size,3);
});
test('无会话编号的不同记录不合并成一次调用',()=>{
 const f=setup(),r=f.normalizeRows([raw('agy',''),raw('agy','')]);
 assert.equal(f.buildTableRecords(r,'sessions').length,2);
});
test('同名不同来源模型及项目在跨来源汇总时保留独立计数',()=>{
 const f=setup(),a=f.summarizeRows(f.state.rows);
 assert.equal(a.models.size,2);assert.equal(a.projects.size,2);
 assert.equal(f.buildTableRecords(f.state.rows,'overview')[0].modelCount,2);
});
test('数字缺价量不超过总量，旧版布尔缺价指代整行',()=>{
 const f=mount();for(const v of [true,3500])assert.equal(f.normalizeRows([raw('codex','sid',v)])[0].unpricedCount,170);
});
test('混合计价只按有价 Token 计算单价，缺价时不声称精确平均费用',()=>{
 const f=mount(),a=f.summarizeRows(f.normalizeRows([raw('codex','sid',20)]));
 assert.equal(a.blendedPerMillion,20);assert.equal(a.avgCostPerCall,null);
});
test('全部缺价不显示免费，也不显示虚假每百万均价',()=>{
 const f=mount(),x=raw('workbuddy','sid',170);x[10]=0;
 assert.equal(f.summarizeRows(f.normalizeRows([x])).blendedPerMillion,null);
});
test('没有缓存单价及缺失定价表的部分分开跟踪',()=>{
 const f=mount(),r=f.priceCharges([[0,1,2,3,4],[1,4,3,2,1]],{plans:[{rates:[1,null,null,2]}]});
 assert.deepEqual([...r.missing],[4,5,5,1]);assert.equal(r.output,8e-6);
});
test('不完整的费用明细不会中断整个页面',()=>{
 const f=mount();assert.equal(f.priceCharges([[0,1,2,3,4],null],{plans:[{rates:[1,2,3,4]}]}),null);
});
test('微小的非零费用不会被格式化为零美元',()=>assert.equal(mount().formatUsd(.0000001),'<$0.0001'));
test('多任务关联冲突可单独筛选，不归到任一任务',()=>{
 const f=mount();f.state.rows=f.normalizeRows([raw('codex','codex:a'),raw('codex','codex:b')]);
 f.state.ledger={'codex:a':null,'codex:b':{task:'x',status:'stopped',role:'复查'}};
 for(const [origin,expected] of [['ambiguous',1],['failed',1],['恢复',1],['job:x',1],['desk',1]]){
  f.state.origin=origin;f.applyGlobalFilters();assert.equal(f.state.filteredRows.length,expected,origin);
 }
});
test('汇总表可搜索中文状态且不泄漏未确认的归属',()=>{
 const f=mount();const rows=f.normalizeRows([raw('codex','codex:a')]);
 f.state.ledger={'codex:a':{task:'x',status:'stopped',role:'复查'}};
 assert.match(f.buildTableRecords(rows,'sessions')[0].subLabel,/已中止/);
 assert.equal(f.buildTableRecords(rows,'sessions','无此人').length,0);
});
test('跨两月的用量趋势补齐空周，保留缺价数量',()=>{
 const f=mount(),r=f.normalizeRows([raw('agy','a',5,'2026-01-05'),raw('agy','b',15,'2026-03-02')]);
 const points=f.buildDailySeries(r);assert.equal(points.length,9);assert.equal(points.filter(p=>p.totalTokens===0).length,7);
 assert.equal(points.reduce((s,p)=>s+p.unpricedCount,0),20);
});
test('项目末级同名时显示能区分的上级路径',()=>{
 const f=setup(),dom=f.state.dom;f.state.rows[0].project='D:\\a\\app';f.state.rows[1].project='D:\\b\\app';
 f.fillFilter(dom.projectFilter,'project','','全部项目');assert.notEqual(dom.projectFilter.options[1].text,dom.projectFilter.options[2].text);
});
test('筛选项消失以后同步清理内部过滤条件',()=>{
 const f=setup();f.state.modelFilter='之前的模型';
 f.fillFilter(f.state.dom.modelFilter,'model',f.state.modelFilter,'全部模型');assert.equal(f.state.modelFilter,'');
});
test('无快照时清除过期统计，刷新进度消息保留快照',()=>{
 const f=setup();f.applyApiPayload({progress:{running:true}});assert.equal(f.state.rows.length,2);
 f.applyApiPayload({snapshot:null,progress:{running:false}});assert.equal(f.state.rows.length,0);assert.equal(f.state.dom.workspace.dataset.meterReady,'false');
});
test('更新任务列表时即便扫描时间不变也要更新归属，去重并清除失效的任务筛选',()=>{
 const f=mount();const snapshot={scannedAt:'2026-12-28T01:00:00Z',rows:[raw()]};
 f.applyApiPayload({snapshot,ledger:{'codex:same':{task:'123'}},tasks:[{id:'123',prompt:'甲'},{id:'123',prompt:'甲'}]});
 assert.equal(f.origin.options.length,1);
 f.state.origin='job:123';
 f.applyApiPayload({snapshot,ledger:{},tasks:[]});assert.equal(f.state.origin,'all');assert.equal(f.origin.options.length,0);
});
test('导出处理前导空白的公式及换行，负数指标保持数值',()=>{
 const f=mount();for(const s of [' =1+1','  +20','\ntext',' @x'])assert.match(f.escapeCsvCell(s),/^"?'/);
 assert.equal(f.escapeCsvCell(-3),'-3');
});
test('无价账单的导出金额留空并保留积分、任务号和状态',async()=>{
 const f=mount(),r=raw('workbuddy','workbuddy:session',170);r[10]=0;r[15]=2.42;
 f.state.ledger={'workbuddy:session':{task:'desk-task',status:'stopped',role:'复查'}};
 f.state.tableRecords=f.buildTableRecords(f.normalizeRows([r]),'sessions');
 f.exportCurrentCsv();const text=await f.csv();const line=text.split('\r\n')[1];
 assert.equal(line.split(',')[16],'');assert.match(line,/2\.4200/);assert.match(line,/desk-task,已中止,缺价/);
});

test('同一任务同助手同角色的多会话可筛查，同一会话跨日、跨角色及多重归属不算重复',()=>{
 const f=mount(),s=f.state;
 s.rows=f.normalizeRows([raw('codex','a'),raw('codex','a',0,'2026-02-02'),raw('agy','q'),raw('codex','b'),raw('codex','c'),raw('codex','d')]);
 const me={task:'one',role:'并行开发',status:'done'};
 s.ledger={'codex:a':me,'codex:b':me,'agy:q':me,'codex:c':{...me,role:'独立复核'},'codex:d':null};
 s.origin='multi';f.applyGlobalFilters();
 assert.deepEqual(Array.from(s.filteredRows,r=>r.sessionId),['codex:a','codex:a','codex:b']);
 assert.equal(s.meterGroups.multi.tasks.size,1);
 s.dateStart='2026-02-02';f.applyGlobalFilters();assert.equal(s.filteredRows.length,0);
 s.dateStart='';delete s.ledger['codex:b'];f.applyGlobalFilters();assert.equal(s.filteredRows.length,0);
 s.origin='parallel';f.applyGlobalFilters();assert.deepEqual(Array.from(s.filteredRows,r=>r.sessionId),['codex:a','codex:a','agy:q']);
});
