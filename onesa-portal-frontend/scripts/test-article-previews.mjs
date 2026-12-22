// Exercise production HTML and image bytes against synthetic public CMS data.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import sharp from 'sharp';

const id = 'efd5b937-dcd1-4c4b-b349-ffcc55b53d43';
const media = await sharp({create:{width:60,height:40,channels:3,background:'red'}}).png().toBuffer();
let available = true;
const backend = createServer((req,res) => {
  if (req.url === '/api/v1/public/files/' + id + '/download') {
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.authorization, undefined);
    res.writeHead(available ? 200 : 404, {'content-type':'image/png'});
    return res.end(available ? media : null);
  }
  const [,locale,slug] = req.url.match(/^\/api\/v1\/public\/content\/article\/(en|de)\/([^/]+)$/) || [];
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify(slug ? {id,kind:'article',locale,slug,title:'Sample',summary:'News',
    updated_at:'2026-12-14T12:00:00Z',body:'Story',metadata:slug==='photo'?{imageId:id,imageAlt:'Photo'}:{}} :
    {items:[],total:0,release_ready:true}));
});
const reserve = createServer();
for (const server of [backend,reserve]) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
}
const port = reserve.address().port;
reserve.close();
await once(reserve,'close');
const local = 'http://127.0.0.1:' + port;
const child = spawn(process.execPath,["../scripts/start-frontend.mjs"],{
  stdio:'inherit',env:{FRONTEND_PORT:String(port),PATH:process.env.PATH,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',
    PUBLIC_RELEASE_ENABLED:'true',SITE_URL:'https://onesa.eu',BACKEND_URL:'http://127.0.0.1:'+backend.address().port}});
try {
  for (let i=0;i<100;i++) {
    if (await fetch(local+'/favicon.ico').catch(()=>null)) break;
    await delay(100);
  }
  for (const locale of ['en','de']) {
    for (const [slug,key] of [['photo',id],['plain',null],['onesa-joins-nvidia-inception','inception'],
      ['smart-factories-in-germany','factory'],['onesa-web-summit-2026','lisbon']]) {
      const page = await fetch(local+'/'+locale+'/news/'+slug,{headers:{'user-agent':'facebookexternalhit/1.1'}});
      assert.equal(page.status,200);
      const head = (await page.text()).split('</head>')[0];
      const folder = key === id ? 'articles' : 'covers';
      const path = key ? '/social/'+folder+'/'+key+'.jpg' : '/social/onesa-social-card.png';
      for (const tag of ['og:image','twitter:image']) {
        assert.equal(head.split('"'+tag+'" content="').length,2);
        assert.ok(head.includes('"'+tag+'" content="https://onesa.eu'+path+'"'),tag+' '+slug);
      }
      const response = await fetch(local+path,{redirect:'manual',headers:{cookie:'test=synthetic'}});
      assert.equal(response.status,200,path);
      const {width,height,format} = await sharp(await response.arrayBuffer()).metadata();
      assert.deepEqual([width,height,format],[1200,630,key?'jpeg':'png']);
      console.log('PASS',locale,slug,path);
    }
  }
  available = false;
  const fallback = await fetch(local+'/social/articles/'+id+'.jpg',{redirect:'manual'});
  assert.equal(fallback.headers.get('location'),'https://onesa.eu/social/onesa-social-card.png');
  assert.equal((await fetch(local+'/social/articles/invalid.jpg')).status,404);
} finally {
  child.kill();
  backend.close();
}
