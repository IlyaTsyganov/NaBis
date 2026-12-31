'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
class Element {
  constructor(){this.children=[];this.dataset={};this.events={};this.classList={add(){},toggle(){}};}
  setAttribute(name,value){this[name]=value;}
  addEventListener(name,fn){this.events[name]=fn;}
  append(node){this.children.push(node);}
  prepend(node){this.children.unshift(node);}
  querySelector(){return this.path ||= new Element();}
}
const sent=[], events={};
const bridge={postMessage:s=>sent.push(s),addEventListener:(name,fn)=>events[name]=fn};
const document={body:new Element(),documentElement:new Element(),events:{},
  createElement:()=>new Element(),addEventListener(name,fn){this.events[name]=fn;}};
const win={NaBisNative:true,chrome:{webview:bridge}};
vm.runInNewContext(fs.readFileSync(require.resolve('../web/window.js'),'utf8'),
  {window:win,document,tr:s=>s,i18n:{lang:'ru',onChange(){}}});
const bar=document.body.children[0];
assert.equal(bar.id,'windowBar'); assert.equal(bar.children.length,4);
bar.children[1].events.click(); bar.children[2].events.click(); bar.children[3].events.click();
assert.deepEqual(sent,['window:language:ru','window:state','window:minimize','window:maximize','window:close']);
for (const theme of ['light','dark','system','window:close']) win.NaBisWindowTheme(theme);
assert.deepEqual(sent.slice(5),['window:theme:light','window:theme:dark']);
events.message({data:{type:'window-state',maximized:true}});
assert.equal(bar.children[2].title,'Восстановить окно');
assert(bar.children[2].path.d.includes('M8 5'));
const grip=document.body.children.find(e=>e.className==='windowGrip grip-se');
grip.events.pointerdown({button:0,isPrimary:true,preventDefault(){}});
assert.equal(sent.at(-1),'window:resize:se');
grip.events.pointerdown({button:2,isPrimary:true,preventDefault(){throw Error('secondary button');}});
let prevented=false;
document.events.selectstart({target:{closest:()=>null},preventDefault(){prevented=true;}});
assert(prevented);
document.events.selectstart({target:{closest:()=>({id:'query'})},preventDefault(){throw Error('search selection disabled');}});

const studio=fs.readFileSync(require.resolve('../web/motion/studio.js'),'utf8');
const density=Function('window',studio.slice(studio.indexOf('  function renderDensity('),studio.indexOf('  let renderer'))+';return renderDensity;')({devicePixelRatio:1});
assert.equal(density(1920,1080),1.5);
assert.equal(density(1920,1080,2),2);
assert(density(3840,2160)>=1);
assert(density(3840,2160)**2*3840*2160<=12000001);
console.log('Native caption commands, restore state, sizing grips, search selection and high-resolution budget OK');

// WKWebView owns its real traffic lights and edge hit testing.
{
  const messages=[], listeners={}, classes=new Set();
  const macDoc={...document,body:new Element(),documentElement:new Element(),events:{}};
  macDoc.documentElement.classList={
    add:name=>classes.add(name),
    toggle:(name,on)=>on?classes.add(name):classes.delete(name),
  };
  const macWindow={webkit:{messageHandlers:{nabisWindow:{postMessage:value=>messages.push(value)}}},
    addEventListener:(type,fn)=>listeners[type]=fn};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/window.js'),'utf8'),
    {document:macDoc, window:macWindow,tr:s=>s,i18n:{lang:'ru',onChange(){}}});
  assert.deepEqual(messages,['language:ru','state']);
  assert.equal(macWindow.NaBisMusicSite, undefined);
  for (const theme of ['dark','light','system','window:close']) macWindow.NaBisWindowTheme(theme);
  assert.deepEqual(messages.slice(2),['theme:dark','theme:light']);
  assert(classes.has('mac-window') && classes.has('native-window'));
  assert.deepEqual(macDoc.body.children.map(c=>c.id),['windowBar','startupCover']);
  assert.equal(macDoc.body.children[0].children.length,0);
  const label = new Element();
  const appDoc = {...macDoc, body:new Element(), events:{}, getElementById:id=>id==='appVersion'?label:null};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/window.js'),'utf8'),
    {document:appDoc, window:{...macWindow,addEventListener(){}},tr:s=>s,i18n:{lang:'ru',onChange(){}}});
  assert.deepEqual(appDoc.body.children[0].children,[label]);
  assert.equal(appDoc.body.children[0]['aria-hidden'],undefined);
  listeners['nabis-fullscreen']({detail:true});
  assert(classes.has('native-fullscreen'));
  macDoc.fullscreenElement={};
  listeners['nabis-fullscreen']({detail:false});
  assert(classes.has('native-fullscreen'));
  macDoc.fullscreenElement=null;
  macDoc.events.fullscreenchange();
  assert(!classes.has('native-fullscreen'));
  console.log('Mac caption, startup cover, AppKit and document fullscreen OK');
}

// A preparation failure can be copied on the host, even without clipboard access.
async function diagnosticTest() {
  const main = fs.readFileSync(require.resolve('../web/main.js'),'utf8');
  const copied = [];
  const doc = {createElement() {
    const el = new Element();
    el.append = (...nodes)=>el.children.push(...nodes);
    return el;
  }};
  const ctx = {document:doc,tr:s=>s,navigator:{clipboard:{writeText:async s=>copied.push(s)}}};
  vm.runInNewContext(main.slice(main.indexOf('function addDiagnostic('),main.indexOf('function render()')),ctx);
  const line = 'NaBis 1.6.0 | stage=source | reason=LOGIN_REQUIRED | action=sing';
  const parent = new Element();
  ctx.addDiagnostic(parent,'https://example.org/');
  assert.equal(parent.children.length,0);
  ctx.addDiagnostic(parent,line);
  const [button,details] = parent.children[0].children;
  const field = details.children[1];
  assert(field.readOnly);
  assert.equal(field.value,line);
  await button.events.click();
  assert.deepEqual(copied,[line]);
  delete ctx.navigator.clipboard;
  field.focus = ()=>{};
  field.select = ()=>copied.push('selected');
  await button.events.click();
  assert(details.open);
  assert.equal(copied.at(-1),'selected');
  console.log('Preparation log copy and manual selection OK');
}
diagnosticTest().catch(error=>{console.error(error);process.exitCode=1;});
