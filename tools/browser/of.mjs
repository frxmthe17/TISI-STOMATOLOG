// Usage: node of.mjs <url-or-path> [name] [--js "code"] [--click "text"] [--width 1440]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const env = Object.fromEntries(fs.readFileSync(new URL('./.env', import.meta.url),'utf8').trim().split('\n').map(l=>l.split('=')));
const args = process.argv.slice(2);
const opt = (k)=>{const i=args.indexOf(k); return i>=0?args[i+1]:undefined};
let target = args[0]; const name = args[1] && !args[1].startsWith('--') ? args[1] : 'shot';
if (!target.startsWith('http')) target = 'https://my.odontoflow.io' + target;
const width = +(opt('--width')||1440);
const OUT = '/home/aidos/dental-saas/research/odontoflow-screens';
const browser = await puppeteer.launch({executablePath:'/usr/bin/chromium', headless:true, userDataDir:'/home/aidos/dental-saas/tools/browser/profile', args:['--no-sandbox','--lang=ru-RU'], defaultViewport:{width, height: width<600?900:900}});
const page = await browser.newPage();
const api = [];
page.on('response', async r => { const u=r.url(); if (/api|graphql|rest|v1/.test(u) && !/\.(js|css|png|svg|woff)/.test(u)) api.push(`${r.request().method()} ${r.status()} ${u}`); });
await page.goto(target, {waitUntil:'networkidle2', timeout:60000});
if (/login/.test(page.url())) {
  const emailSel = 'input[type=email], input[name=email], input[autocomplete=username]';
  await page.waitForSelector(emailSel,{timeout:15000});
  await page.type(emailSel, env.OF_EMAIL);
  await page.type('input[type=password]', env.OF_PASS);
  await Promise.all([page.waitForNavigation({waitUntil:'networkidle2',timeout:30000}).catch(()=>{}), page.keyboard.press('Enter')]);
  await new Promise(r=>setTimeout(r,2500));
  if (!/login/.test(target) && page.url()!==target) await page.goto(target,{waitUntil:'networkidle2'});
}
const click = opt('--click');
if (click) { const ok = await page.evaluate(t=>{const els=[...document.querySelectorAll('button,a,[role=button],[role=tab],li,span,div')].filter(e=>e.children.length<3 && e.innerText && e.innerText.trim()===t); if(els[0]){els[0].click(); return true} return false}, click); console.log('click', click, ok); await new Promise(r=>setTimeout(r,2000)); }
const js = opt('--js'); if (js) { console.log('JS=>', JSON.stringify(await page.evaluate(js)).slice(0,4000)); await new Promise(r=>setTimeout(r,1500)); }
await page.screenshot({path:`${OUT}/${name}.png`, fullPage:true});
const info = await page.evaluate(()=>({url:location.href, title:document.title, text:document.body.innerText.slice(0,3000), links:[...new Set([...document.querySelectorAll('a[href]')].map(a=>a.getAttribute('href')))].slice(0,150)}));
console.log('URL:', info.url, '| TITLE:', info.title); console.log('LINKS:', info.links.join(' ')); console.log('TEXT:\n'+info.text); console.log('API:\n'+[...new Set(api)].filter(l=>!l.startsWith("OPTIONS")&&!l.includes("stats.")).slice(0,25).join('\n'));
await browser.close();
