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
