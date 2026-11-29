const {chromium}=require('/tmp/cino-browser/node_modules/playwright');
const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
try{const page=await browser.newPage({viewport:{width:1280,height:900}});page.on('pageerror',e=>console.log('page error:',e.message));
await page.goto('http://127.0.0.1:8765/aggr/?archiveResearch=1',{waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>[...document.querySelectorAll('*')].some(n=>n.__vue__?.chart?.chartCache&&n.__vue__.$store.state.app.isExchangesReady),{},{timeout:90000});
const result=await page.evaluate(async()=>{
const find=()=>[...document.querySelectorAll('*')].map(n=>n.__vue__).find(v=>v?.chart?.chartCache);
let v=find(),s=v.$store;const id=v.paneId;s.commit(id+'/SET_TIMEFRAME','60');await s.dispatch('panes/setMarketsForAll',['GATEIO:AKE_USDT']);
await new Promise(r=>setTimeout(r,1000));v=find();const c=v.chart;await c.refreshMarkets();let api=c.getPriceApi();if(!api)throw Error('Native price series missing');let received=0,original=api.setData.bind(api);
api.setData=(data)=>{received=Math.max(received,data.filter(x=>Number.isFinite(x.open)&&Number.isFinite(x.close)).length);return original(data)};
const replay=await c.loadVerifiedResearchArchive();return {replay,received,cache:c.chartCache.chunks.flatMap(x=>x.bars).length,mode:c.archiveResearchMode,gateEnabled:!s.state.exchanges.GATEIO.disabled};
});console.log('REAL_ARCHIVE_NATIVE_RENDER',JSON.stringify(result));assert.equal(result.replay.count,30600);assert.equal(result.cache,30600);assert.equal(result.received,30600);assert.equal(result.replay.renderedRange.from,1790812800);assert.equal(result.replay.renderedRange.to,1792648740);assert.equal(result.mode,true);
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
