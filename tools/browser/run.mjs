// Usage: node run.mjs steps.json   — steps: [{nav:"/patients"},{click:"Text"},{clickSel:"css"},{type:["css","text"]},{js:"code"},{wait:ms},{shot:"name"},{text:1},{api:1}]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const env = Object.fromEntries(fs.readFileSync(new URL('./.env', import.meta.url),'utf8').trim().split('\n').map(l=>l.split('=')));
const steps = JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const width = +(process.env.W||1440);
const OUT = '/home/aidos/dental-saas/research/odontoflow-screens';
const APIDIR = '/home/aidos/dental-saas/research/odontoflow-api'; fs.mkdirSync(APIDIR,{recursive:true});
const browser = await puppeteer.launch({executablePath:'/usr/bin/chromium', headless:true, userDataDir:'/home/aidos/dental-saas/tools/browser/profile', args:['--no-sandbox'], defaultViewport:{width, height:+(process.env.H||900), isMobile: width<600, hasTouch: width<600}});
const page = await browser.newPage();
let api = [];
page.on('response', async r => { const u=r.url(); if (u.includes('api.odontoflow.io') && r.request().method()!=='OPTIONS') { const m=r.request().method(); let body=''; try{ body = await r.text(); }catch{}; api.push({m, s:r.status(), u, body, req: r.request().postData()}); const f = (m+'_'+u.replace('https://api.odontoflow.io/api/v1/','').replace(/[^a-z0-9]+/gi,'_')).slice(0,120); if (m==='GET' && body) fs.writeFileSync(`${APIDIR}/${f}.json`, body); } });
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
await page.goto('https://my.odontoflow.io/calendar', {waitUntil:'networkidle2', timeout:60000});
if (/login/.test(page.url())) { await page.type('input[type=email], input[name=email]', env.OF_EMAIL); await page.type('input[type=password]', env.OF_PASS); await page.keyboard.press('Enter'); await page.waitForNavigation({waitUntil:'networkidle2'}).catch(()=>{}); await sleep(2000); }
for (const s of steps) {
  try {
  if (s.nav) { await page.evaluate(p=>{ const a=[...document.querySelectorAll('a[href]')].find(a=>a.getAttribute('href')===p); if(a) a.click(); else { history.pushState({},'',p); dispatchEvent(new PopStateEvent('popstate')); } }, s.nav); await sleep(s.w||2500); }
  if (s.goto) { await page.goto('https://my.odontoflow.io'+s.goto,{waitUntil:'networkidle2'}); await sleep(1500); }
  if (s.click) { const box = await page.evaluate((t,idx)=>{const els=[...document.querySelectorAll('*')].filter(e=>e.offsetParent!==null && e.innerText && e.innerText.trim()===t && ![...e.children].some(c=>c.innerText && c.innerText.trim()===t)); const e = els[idx===undefined? 0 : idx]; if(!e) return null; e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2, n:els.length}}, s.click, s.idx); console.log(`click "${s.click}" ->`, box&&box.n); if (box) await page.mouse.click(box.x, box.y); await sleep(s.w||1500); }
  if (s.clickSel) { const ok = await page.evaluate((sel)=>{const e=document.querySelector(sel); if(e){e.click(); return true} return false}, s.clickSel); console.log(`clickSel ${s.clickSel} ->`, ok); await sleep(s.w||1500); }
  if (s.mouse) { await page.mouse.click(s.mouse[0], s.mouse[1]); await sleep(s.w||1500); }
  if (s.type) { await page.click(s.type[0], {clickCount:3}).catch(e=>console.log('type click fail',e.message)); await page.type(s.type[0], s.type[1]); await sleep(500); }
  if (s.key) { await page.keyboard.press(s.key); await sleep(800); }
  if (s.js) { console.log('JS=>', JSON.stringify(await page.evaluate(s.js)).slice(0, s.max||3000)); await sleep(500); }
  if (s.wait) await sleep(s.wait);
  if (s.shot) { await page.screenshot({path:`${OUT}/${s.shot}.png`, fullPage: s.full!==false}); console.log('shot', s.shot, page.url()); }
  if (s.text) { const t = await page.evaluate(()=>document.body.innerText); console.log('--- TEXT', page.url(), '\n'+t.slice(0, s.max||2500)); }
  if (s.dialog) { const t = await page.evaluate(()=>[...document.querySelectorAll('[role=dialog],.modal,.v-dialog,.drawer,[class*=modal],[class*=dialog],[class*=drawer]')].filter(e=>e.offsetParent!==null).map(e=>e.innerText).join('\n####\n')); console.log('--- DIALOG\n'+t.slice(0, s.max||3000)); }
  if (s.api) { console.log('--- API'); for (const a of api) console.log(a.m, a.s, a.u.replace('https://api.odontoflow.io/api/v1',''), a.req? 'REQ:'+a.req.slice(0,600):'' , a.m!=='GET'? 'RES:'+a.body.slice(0,400):''); api=[]; }
  } catch(e) { console.log('STEP ERROR', JSON.stringify(s), e.message); }
}
await browser.close();
