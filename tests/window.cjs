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
vm.runInNewContext(fs.readFileSync(require.resolve('../web/window.js'),'utf8'),
  {window:{NaBisNative:true,chrome:{webview:bridge}},document});
const bar=document.body.children[0];
assert.equal(bar.id,'windowBar'); assert.equal(bar.children.length,4);
bar.children[1].events.click(); bar.children[2].events.click(); bar.children[3].events.click();
assert.deepEqual(sent,['window:state','window:minimize','window:maximize','window:close']);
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
