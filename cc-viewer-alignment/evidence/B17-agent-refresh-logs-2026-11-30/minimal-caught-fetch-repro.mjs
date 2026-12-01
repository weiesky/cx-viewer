import {createServer} from 'node:http';
import {webkit} from '/Users/sky/.npm-global/lib/node_modules/@alipay/aima-cli/node_modules/playwright/index.mjs';
const errors=[];
const server=createServer((req,res)=>{if(req.url.startsWith('/slow'))setTimeout(()=>res.end('ok'),200);else{res.setHeader('content-type','text/html');res.end('<script>fetch("/slow").catch(()=>{});</script>fixture');}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await webkit.launch({headless:true});const page=await browser.newPage();page.on('pageerror',e=>errors.push({message:e.message,stack:e.stack}));
try{for(let n=0;n<15;n++){await page.goto('http://127.0.0.1:'+server.address().port+'/?n='+n);await page.waitForTimeout(15);}await page.waitForTimeout(300);console.log(JSON.stringify({caughtFetchNavigationErrors:errors}));}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
