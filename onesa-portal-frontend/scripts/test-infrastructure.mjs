/** Production UI with isolated API fixtures. */
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const origin = "http://127.0.0.1:3367", proxyKey = "synthetic-infrastructure-proxy";
let role = "administrator", observations = 0;
const api = http.createServer((request, response) => {
  response.setHeader("content-type", "application/json"); response.setHeader("cache-control", "no-store");
  const send = (status, body) => response.writeHead(status).end(JSON.stringify(body));
  if (request.headers["x-portal-proxy-key"] !== proxyKey) return send(403, {error:{message:"Synthetic proxy required"}});
  if (request.url === "/api/v1/auth/me") return send(200, {user:{id:"00000000-0000-4000-8000-000000000001",email:"synthetic@example.invalid",role},csrf:"synthetic-csrf"});
  if (request.url === "/api/v1/admin/infrastructure") observations++;
  if (request.url === "/api/v1/admin/dashboard") return send(200,{enquiries:null,partnerships:null,applications:null,documents:null,drafts:null,published:null,pendingJobs:null,releaseReady:false,publicationEnabled:false,publicationStage:"launch"});
  return send(404,{error:{message:"Unknown synthetic route"}});
});
api.listen(8367,"127.0.0.1"); await once(api,"listening");
let child, browser;
try {
  child=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","-p","3367"],{env:{PATH:process.env.PATH,NODE_ENV:"production",PUBLIC_ORIGIN:origin,SITE_URL:origin,BACKEND_URL:"http://127.0.0.1:8367",PROXY_SHARED_KEY:proxyKey,NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","pipe","pipe"]});
  let startup=""; for(const stream of [child.stdout,child.stderr])stream.on("data",data=>{startup=(startup+data).slice(-2000);});
  let ready=false;
  for(let i=0;i<80;i++){if(child.exitCode!==null)throw Error(startup);try{if((await fetch(origin+"/admin")).ok){ready=true;break;}}catch{}await delay(250);}
  assert(ready,"Isolated frontend did not start");
  browser=await chromium.launch();
  await mkdir("test-results/infrastructure",{recursive:true});
  for (const width of [320, 390, 1280]) for (role of ["owner", "administrator"]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto(origin + "/admin?section=Infrastructure");
    await expect(page.getByRole("heading", { name: "Infrastructure", exact: true })).toBeVisible();
    const link = page.getByRole("link", { name: /^Open IT Infrastructure\s?, opens in a new tab$/ });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "https://it-infrastructure.onesa.eu");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(page.getByText("Not observed")).toHaveCount(0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Horizontal overflow at ${width}px`);
    const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    assert.deepEqual(audit.violations.filter(item => ["serious", "critical"].includes(item.impact)), []);
    await page.screenshot({ path: `test-results/infrastructure/${width}.png`, fullPage: true });
    await context.close();
  }
  role = "viewer";
  const page = await browser.newPage();
  await page.goto(origin + "/admin?section=Infrastructure");
  await expect(page.locator("#workspace-heading")).toHaveText("Queues and exceptions");
  await expect(page.getByRole("button", { name: "Infrastructure", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Open IT Infrastructure/ })).toHaveCount(0);
  assert.equal(observations, 0, "The Portal requested infrastructure observations it does not display");
  console.log("Infrastructure link, desktop/mobile layout, accessibility and role visibility passed.");
} finally {
  await browser?.close();
  if(child&&child.exitCode===null){child.kill("SIGTERM");await once(child,"exit");}
  await new Promise(resolve=>api.close(resolve));
}

await import('./test-infrastructure-logout.mjs');
