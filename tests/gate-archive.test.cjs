const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript'),Module=require('node:module');
const js=ts.transpileModule(fs.readFileSync('src/services/gateHistory.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2019}}).outputText;
const m=new Module('gateHistory');m._compile(js,'gateHistory.js');
const {canUseArchive,fetchArchivePage}=m.exports;
test('only verified market, timeframe and month are eligible',()=>{
 assert.equal(canUseArchive('GATEIO:AKE_USDT',60,1790812800,1790872799),true);
 assert.equal(canUseArchive('GATEIO:AKE_USDT-SPOT',60,1790812800,1790872799),false);
 assert.equal(canUseArchive('GATEIO:AKE_USDT',15,1790812800,1790872799),false);
 assert.equal(canUseArchive('GATEIO:AKE_USDT',60,1793491200,1793551199),false);
 assert.equal(canUseArchive('GATEIO:AKE_USDT',60,1790812800,1790872800),false);
});
test('archive adapter rejects partial page',async()=>{
 const orig=global.fetch;
 try{global.fetch=async()=>({ok:true,json:async()=>({complete:false,candles:[]})});
 await assert.rejects(fetchArchivePage(1790812800,1790812919),/Incomplete/);
 }finally{global.fetch=orig}
});
