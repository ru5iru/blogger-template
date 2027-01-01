import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { renderPreview } from './lib/blogger-preview.mjs';
import { validateBloggerExpressions, validateBloggerWidgetSettings } from './lib/blogger-markup.mjs';
import { resolveThemeConfig } from './lib/blogger-config.mjs';

const root=path.resolve(import.meta.dirname,'..');
const out=path.join(root,'blogger/output');
const xml=await fs.readFile(path.join(out,'iamrusiru-blogger.xml'),'utf8');
const data=JSON.parse(await fs.readFile(path.join(out,'content.json'),'utf8'));
const parsed=new JSDOM(xml,{contentType:'text/xml'}).window.document;
const html=options=>new JSDOM(renderPreview(xml,{...data,media:new Map(),localAssets:false,...options}).replace(/<style>[\s\S]*?<\/style>/g,'')).window.document;

test('native theme validates without imported content or application dependencies',async()=>{
  validateBloggerExpressions(parsed);
  validateBloggerWidgetSettings(parsed);
  assert.deepEqual(data.posts,[]);
  assert.deepEqual(data.pages,[]);
  assert.doesNotMatch(xml,/@@[A-Z_]+@@|@tailwind|@apply|ru5iru|Rusiru|Omobio|react-dom|supabase|mcp-js|proper-project-planning/);
  assert.equal(parsed.getElementsByTagNameNS('http://www.google.com/2005/gml/b','skin').length,1);
  const manifest=JSON.parse(await fs.readFile(path.join(out,'media-manifest.json'),'utf8'));
  assert.deepEqual(manifest,{});
  const home=html({});
  assert.equal(home.querySelectorAll('h1').length,1);
  assert.equal(home.querySelector('meta[property="og:title"]').content,data.config.title);
});

test('native posts and Pages render their own titles, descriptions, content and metadata',()=>{
  const post={slug:'sample',path:'/2026/11/sample.html',title:'Sample native article',body:'<h2>A useful answer</h2><p>Readable original content.</p>',labels:['Engineering','Testing'],published:'2026-11-09T00:00:00.000Z',updated:'2026-11-09T00:00:00.000Z',date:'November 9, 2026',imageUrl:'https://example.com/cover.jpg'};
  for(const kind of ['post','page']){
    const item={...post,...(kind==='page'?{path:'/p/sample.html',title:'Sample native Page',labels:[]}:{} )};
    const doc=html({kind,post:item,posts:[item],searchDescription:'A unique description from the Blogger editor.'});
    assert.equal(doc.querySelectorAll('h1').length,1);
    assert.equal(doc.querySelector('h1').textContent,item.title);
    assert.equal(doc.querySelector('meta[name="description"]').content,'A unique description from the Blogger editor.');
    assert.equal(doc.querySelector('meta[property="og:description"]').content,'A unique description from the Blogger editor.');
    assert.equal(doc.querySelector('link[rel="canonical"]').href,data.config.blogUrl+item.path);
    assert.match(doc.body.textContent,/Readable original content/);
    assert.equal(doc.querySelectorAll('main .post-content').length,1);
    if(kind==='post') assert.ok(doc.querySelector('[itemtype="https://schema.org/BlogPosting"]'));
  }
});

test('editor snippets preserve code, semantic tables and visible FAQ microdata',async()=>{
  const read=async name=>JSDOM.fragment(await fs.readFile(path.join(out,'editor-templates/snippets',name+'.html'),'utf8'));
  const code=await read('code');assert.equal(code.querySelector('code').textContent,'const message = "Hello, world!";\nconsole.log(message);');assert.ok(code.querySelector('[data-copy-code]'));
  assert.ok((await read('table')).querySelector('thead th[scope="col"]'));
  assert.equal((await read('faq')).querySelectorAll('[itemprop="mainEntity"]').length,2);
});

test('a second owner build updates branding, topics, links and metadata while preserving CSS',async()=>{
  const config=structuredClone(data.config);
  config.title='Second Blog';config.author='Second Author';config.blogUrl='https://second-blog.blogspot.com';
  config.branding={prefix:'Second',accent:'Blog',twitterCreator:'@second'};
  config.hero.headingPrefix="Second Author's";config.hero.description='Second owner introduction.';
  config.footer.description='Second owner footer.';config.connect.description='Second owner contact.';
  config.links.github='https://github.com/second-owner';config.links.about='/p/second-about.html';config.links.portfolio='https://example.com/work';config.topics=['Research','Travel'];
  const fixtures=path.join(root,'blogger/test-output');await fs.mkdir(fixtures,{recursive:true});
  await fs.writeFile(path.join(fixtures,'config.json'),JSON.stringify(config));
  execFileSync(process.execPath,['scripts/build-blogger.mjs','--config',path.join(fixtures,'config.json'),'--out',path.join(fixtures,'site')],{cwd:root,stdio:'pipe'});
  const rebuilt=await fs.readFile(path.join(fixtures,'site/iamrusiru-blogger.xml'),'utf8');
  assert.match(rebuilt,/Second owner introduction/);assert.match(rebuilt,/Second owner footer/);assert.match(rebuilt,/Second owner contact/);assert.match(rebuilt,/github.com\/second-owner/);
  assert.match(rebuilt,/search\/label\/Research/);assert.doesNotMatch(rebuilt,/your-blog.blogspot.com|Your name's|Author portrait only/);
  const skin=s=>s.match(/<b:skin><!\[CDATA\[([\s\S]*?)\]\]><\/b:skin>/)[1];
  assert.equal(skin(rebuilt),skin(xml));
  const page=new JSDOM(renderPreview(rebuilt,{config,posts:[],media:new Map()}).replace(/<style>[\s\S]*?<\/style>/g,'')).window.document;
  const links=[...page.querySelectorAll('footer a')];
  assert.equal(links.find(a=>a.textContent.trim()==='About me').getAttribute('href'),config.links.about);
  assert.equal(links.find(a=>a.textContent.trim()==='Portfolio').getAttribute('href'),config.links.portfolio);
  assert.equal(resolveThemeConfig({ ...config,hero:{...config.hero} }).author,'Second Author');
});

test('mobile (?m=1) views preserve canonical head URLs and noindex route matching',()=>{
  const homeMobile=html({requestUrl:data.config.blogUrl+'/?m=1'});
  assert.equal(homeMobile.querySelector('link[rel="author"]').href,data.config.blogUrl+'/p/about.html');
  assert.equal(homeMobile.querySelector('link[rel="icon"]').href,data.config.blogUrl+'/favicon.ico');
  assert.equal(homeMobile.querySelector('form[role="search"]').action,data.config.blogUrl+'/search');
  const privacy={slug:'privacy-policy',path:'/p/privacy-policy.html',title:'Privacy Policy',body:'<p>Policy</p>',labels:[]};
  const privacyMobile=html({kind:'page',post:privacy,posts:[privacy],requestUrl:data.config.blogUrl+privacy.path+'?m=1'});
  assert.equal(privacyMobile.querySelector('meta[name="robots"]').content,'noindex,follow');
  assert.equal(privacyMobile.querySelector('link[rel="canonical"]').href,data.config.blogUrl+privacy.path);
});

test('configurable seo.titleSuffix appends on short native titles and skips over 70 chars',async()=>{
  const config=structuredClone(data.config);
  config.seo.titleSuffix=' | Second Blog';
  const fixtures=path.join(root,'blogger/test-output');await fs.mkdir(fixtures,{recursive:true});
  await fs.writeFile(path.join(fixtures,'suffix-config.json'),JSON.stringify(config));
  execFileSync(process.execPath,['scripts/build-blogger.mjs','--config',path.join(fixtures,'suffix-config.json'),'--out',path.join(fixtures,'suffix-site')],{cwd:root,stdio:'pipe'});
  const rebuilt=await fs.readFile(path.join(fixtures,'suffix-site/iamrusiru-blogger.xml'),'utf8');
  const shortPost={slug:'short',path:'/2026/11/short.html',title:'Short Native Article',body:'<p>Body</p>',labels:[]};
  const shortDoc=new JSDOM(renderPreview(rebuilt,{config,posts:[shortPost],media:new Map(),localAssets:false,kind:'post',post:shortPost}).replace(/<style>[\s\S]*?<\/style>/g,'')).window.document;
  assert.equal(shortDoc.title,'Short Native Article | Second Blog');
  const longPost={slug:'long',path:'/2026/11/long.html',title:'A Very Long Newly Authored Native Article Title That Exceeds Sixty Characters',body:'<p>Body</p>',labels:[]};
  const longDoc=new JSDOM(renderPreview(rebuilt,{config,posts:[longPost],media:new Map(),localAssets:false,kind:'post',post:longPost}).replace(/<style>[\s\S]*?<\/style>/g,'')).window.document;
  assert.equal(longDoc.title,longPost.title);
});

test('Header1 emits no duplicate h1 and commentFormIframeSrc provides anchor text',()=>{
  const home=html({});
  assert.equal(home.querySelectorAll('h1').length,1);
  assert.equal(home.querySelector('#Header1')?.querySelector('h1'),null);
  const B='http://www.google.com/2005/gml/b';
  const commentIncludable=[...parsed.getElementsByTagNameNS(B,'includable')].find(el=>el.getAttribute('id')==='commentFormIframeSrc');
  assert.ok(commentIncludable?.textContent.trim().length>0,'commentFormIframeSrc must provide anchor text');
});

test('inlined fonts and purged/minified CSS retain all responsive and preview classes',async()=>{
  assert.doesNotMatch(xml,/fonts\.googleapis\.com\/css2/);
  assert.match(xml,/@font-face/);
  const skin=parsed.getElementsByTagNameNS('http://www.google.com/2005/gml/b','skin')[0].textContent;
  for(const required of ['md\\:flex-row','lg\\:flex-row','sm\\:block','md\\:text-5xl','hover\\:text-primary','group-hover\\:text-primary']){
    assert.ok(skin.includes(required),'Purged CSS dropped required utility: '+required);
  }
  const rawDesign=await fs.readFile(path.join(root,'blogger/design.css'),'utf8');
  const escapeClass=name=>name.replace(/([^a-zA-Z0-9_-])/g,'\\$1');
  const missing=[];
  for(const previewFile of ['home.html','search.html','label.html','archive.html','error.html']){
    const doc=new JSDOM((await fs.readFile(path.join(out,'preview',previewFile),'utf8')).replace(/<style>[\s\S]*?<\/style>/g,'')).window.document;
    for(const el of doc.querySelectorAll('[class]')){
      for(const cls of el.classList){
        const escaped='.'+escapeClass(cls);
        if(rawDesign.includes(escaped)&&!skin.includes(escaped)) missing.push(previewFile+':'+cls);
      }
    }
  }
  assert.deepEqual([...new Set(missing)],[],'Purged CSS dropped classes present in rendered previews');
  assert.match(skin,/\.comments iframe\{[^}]*min-height:220px/);
  assert.equal(html({kind:'error'}).title,'Page Not Found');
  assert.equal(html({kind:'label'}).title,'Posts tagged: Engineering');
  assert.equal(html({kind:'search'}).title,'Search: TypeScript');
  assert.equal(html({kind:'archive'}).title,'Archive: June 2026');
  assert.ok(html({}).querySelector('[data-menu-toggle] .menu-close-icon'),'Mobile toggle must include close icon');
});
