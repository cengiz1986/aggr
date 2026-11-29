const {test}=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript');
const fs=require('node:fs');
const Module=require('node:module');
const src=fs.readFileSync('src/services/gateHistory.ts','utf8');
const compiled=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2019},reportDiagnostics:true});
assert.equal(compiled.diagnostics.length,0);
const m=new Module('gateHistory');m._compile(compiled.outputText,'gateHistory.js');
const {closedRange,convertGateCandles,supportsGateTimeframe}=m.exports;
test('closed ranges never include the ongoing candle',()=>assert.deepEqual(closedRange(0,245000,60,245000),{from:0,to:239}));
test('range caps at 1000 candles',()=>assert.equal(Math.floor((closedRange(0,120000000,60,120000000).to-closedRange(0,120000000,60,120000000).from)/60)+1,1000));
test('real price only, invalid/open rows discarded',()=>{
 const c={time:60,open:1,high:2,low:1,close:1.5,closed:true};
 const data=convertGateCandles([c,{...c,time:120,closed:false},{...c,time:180,high:0},c],'GATEIO:AKE_USDT',60,240,60);
 assert.equal(data.length,1);assert.equal(data[0].priceOnly,true);assert.equal(data[0].close,1.5);assert.equal(data[0].pair,'AKE_USDT');
});
test('timeframes',()=>{assert.equal(supportsGateTimeframe(60),true);assert.equal(supportsGateTimeframe(5),false)});

const {planGatePages,validateGateRows}=m.exports;
test('30600 bars split into 31 bounded non-overlapping requests',()=>{
 const tf=60, end=1800000000, start=end-30600*tf;
 const pages=planGatePages(start*1000,end*1000,tf,end*1000);
 assert.equal(pages.length,31);
 assert.equal(pages.reduce((n,p)=>n+Math.floor((p.to-p.from)/tf)+1,0),30600);
 assert.equal(pages[0].to,end-1);
 assert.equal(pages.at(-1).from,start);
 for(let i=1;i<pages.length;i++) assert.equal(pages[i].to,pages[i-1].from-1);
});
test('history excludes ongoing candle and tolerates empty range',()=>{
 assert.deepEqual(planGatePages(240000,300000,60,245000),[]);
 assert.deepEqual(planGatePages(180000,245000,60,245000),[{from:180,to:239}]);
});
test('Gate catalog rejects empty and undersized responses',()=>{
 assert.throws(()=>validateGateRows([], 'spot'));
 assert.throws(()=>validateGateRows([{id:'AKE_USDT',trade_status:'tradable'}],'spot'));
});
test('contract catalog retains real multiplier, excludes delisting and invalid contracts',()=>{
 const rows=Array.from({length:60},(_,i)=>({name:'TEST'+i+'_USDT',quanto_multiplier:'0.01',in_delisting:false}));
 const data=validateGateRows([...rows,{name:'BAD_USDT',quanto_multiplier:'0'},{name:'OFF_USDT',quanto_multiplier:'1',in_delisting:true}], 'futures');
 assert.equal(data.length,60);assert.equal(data[0].quanto_multiplier,'0.01');
});
test('spot catalog retains exact trading symbols only',()=>{
 const rows=Array.from({length:60},(_,i)=>({id:'TEST'+i+'_USDT',trade_status:'tradable'}));
 assert.equal(validateGateRows([...rows,{id:'OFF_USDT',trade_status:'untradable'}],'spot').length,60);
});
