import { chromium } from '@playwright/test';
const b = await chromium.launch(); const p = await b.newPage();
p.on('console', m => m.type()==='error' && console.log('CONSOLE', m.text().slice(0,500)));
p.on('pageerror', e => console.log('PAGEERR', e.message.slice(0,800), e.stack?.slice(0,600)));
for (const r of process.argv.slice(2)) { console.log('==', r); await p.goto((process.env.BASE||'http://localhost:3001')+r, {waitUntil:'load'}); await p.waitForTimeout(1500); }
await b.close();
