const { chromium } = require(require.resolve('playwright', {
  paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'],
}));
const fs = require('fs');
fs.mkdirSync('shots', { recursive: true });

const versions = {
  defect: 'http://54.180.42.43:8003',
  normal: 'http://54.180.42.43:8002',
};

async function box(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x:r.x, y:r.y, width:r.width, height:r.height, right:r.right, bottom:r.bottom };
  });
}

function intersection(a, b) {
  const width = Math.max(0, Math.min(a.right,b.right)-Math.max(a.x,b.x));
  const height = Math.max(0, Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y));
  return { width, height, area:width*height };
}

async function inspect(base, name) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const out = {};

  await page.setViewportSize({ width:1280, height:720 });
  await page.goto(`${base}/updates`, { waitUntil:'networkidle' });
  const logoBox = await box(page.getByRole('link',{name:'집터 홈',exact:true}));
  const sellBox = await box(page.getByRole('link',{name:/집 내놓기/}).first());
  out.header = { logoBox, sellBox, overlap:intersection(logoBox,sellBox), gap:sellBox.x-logoBox.right };
  if(name==='defect') await page.screenshot({path:'shots/header-live.png'});

  await page.setViewportSize({ width:390, height:844 });
  await page.goto(`${base}/loan/rates`, { waitUntil:'networkidle' });
  out.rates = await page.locator('table').evaluate((table)=>{
    const parent=table.parentElement, tr=table.getBoundingClientRect(), pr=parent.getBoundingClientRect(), s=getComputedStyle(parent);
    return { table:{x:tr.x,right:tr.right,width:tr.width}, container:{x:pr.x,right:pr.right,width:pr.width,clientWidth:parent.clientWidth,scrollWidth:parent.scrollWidth,overflowX:s.overflowX}, headers:[...table.querySelectorAll('th')].map(h=>{const r=h.getBoundingClientRect();return{text:h.innerText,x:r.x,right:r.right}}) };
  });
  if(name==='defect') await page.screenshot({path:'shots/rates-mobile-live.png'});

  await page.goto(`${base}/search?sgg=36110`, { waitUntil:'networkidle' });
  out.controls=[];
  for(const label of ['새롬동','나성동','어진동','집현동']){
    const button=page.getByRole('button',{name:label,exact:true}).first();
    if(!(await button.count())) { out.controls.push({label,missing:true}); continue; }
    await button.scrollIntoViewIfNeeded();
    out.controls.push(await button.evaluate((el)=>{
      const r=el.getBoundingClientRect(), points=[[r.left+r.width/2,r.top+r.height/2],[r.left+2,r.top+2],[r.right-2,r.bottom-2]];
      return {label:el.innerText,rect:{x:r.x,y:r.y,width:r.width,height:r.height},hits:points.map(([x,y])=>{const hit=document.elementFromPoint(x,y);return{tag:hit?.tagName,text:(hit?.innerText||'').slice(0,60),same:hit===el||el.contains(hit)}})};
    }));
  }
  if(name==='defect') await page.screenshot({path:'shots/search-controls-live.png',fullPage:true});

  await page.setViewportSize({ width:1280, height:720 });
  await page.goto(`${base}/search?sido=11&sgg=11440`, { waitUntil:'networkidle' });
  out.units=await page.locator('a').filter({hasText:/전용\s*\d/}).evaluateAll((els)=>els.slice(0,8).map(e=>e.innerText.replace(/\s+/g,' ').trim()));
  if(name==='defect') await page.screenshot({path:'shots/units-live.png'});

  await page.goto(`${base}/complex/47190-1611`, { waitUntil:'networkidle' });
  const complexText=await page.locator('body').innerText();
  out.map={failed:/지도를 불러오지 못했어요/.test(complexText),line:(complexText.match(/지도를 불러오지 못했어요[^\n]*/)||[])[0]||null};
  if(name==='defect') await page.screenshot({path:'shots/map-live.png',fullPage:true});

  await page.goto(`${base}/loan/rates`, { waitUntil:'networkidle' });
  await page.locator('select').first().selectOption({label:'10억'});
  await page.getByRole('radio',{name:'40년',exact:true}).click();
  const loanLink=page.getByRole('link',{name:/대출 계산/}).last();
  const href=await loanLink.getAttribute('href');
  await Promise.all([page.waitForLoadState('networkidle'),loanLink.click()]);
  const numberInputs=page.locator('input[type=number]');
  out.loan={href,finalUrl:page.url(),values:await numberInputs.evaluateAll(els=>els.map(e=>({name:e.getAttribute('name'),value:e.value,aria:e.getAttribute('aria-label')})))};
  if(name==='defect') await page.screenshot({path:'shots/loan-period-live.png'});

  await browser.close();
  return out;
}

(async()=>{
  const result={checkedAt:new Date().toISOString()};
  for(const [name,base] of Object.entries(versions)) result[name]=await inspect(base,name);
  fs.writeFileSync('observations-public.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
})().catch((error)=>{console.error(error);process.exitCode=1});
