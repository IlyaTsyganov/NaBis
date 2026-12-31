'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const events={},tip={style:{},offsetWidth:110,offsetHeight:32,setAttribute(){}};
let timer, tour=false;
const listen=(event,fn)=>events[event]=fn;
const env={
  document:{createElement:()=>tip,body:{append(){}},addEventListener:listen},
  window:{addEventListener:listen,NaBisGuide:{active:()=>tour}},
  innerWidth:680,innerHeight:540,clamp:(v,a,b)=>Math.max(a,Math.min(v,b)),
  $:()=>null,i18n:{onChange:fn=>listen('language',fn)},
  setTimeout:fn=>timer=fn,clearTimeout:()=>timer=null,
};
vm.runInNewContext(fs.readFileSync(require.resolve('../web/motion/tips.js'),'utf8'),env);
function control(name,kind='button') {
  return {
    isConnected:true,textContent:'',title:name,clientWidth:38,scrollWidth:38,
    getAttribute(k){return k==='aria-label'?name:this[k];},
    hasAttribute(k){return k in this;},removeAttribute(k){delete this[k];},
    querySelector(){return null;},contains(el){return this===el;},
    matches(s){return s===kind||s.includes(':hover');},
    closest(s){return s.startsWith('button')?this:null;},
    getClientRects(){return [this.getBoundingClientRect()];},
    getBoundingClientRect(){return {width:38,left:638,top:486,bottom:524};},
  };
}
const enter=target=>events.pointerover({type:'pointerover',target});
const leave=target=>events.pointerout({target,relatedTarget:null});
const nav=control('Мои песни');
const slot={offsetWidth:0,querySelector:()=>({offsetWidth:80})};
nav.querySelector=s=>s==='.captionSlot'?slot:null;
enter(nav);timer();
assert.equal(tip.textContent,'Мои песни');
assert.equal(tip.hidden,false);
assert.equal(nav.title,undefined);
assert(parseFloat(tip.style.left)+tip.offsetWidth<=672);
assert(parseFloat(tip.style.top)+tip.offsetHeight<=486);
leave(nav);assert(tip.hidden);assert.equal(nav.title,'Мои песни');
slot.offsetWidth=88;enter(nav);timer();assert(tip.hidden);
const find=control('Найти');find.textContent='Найти';
find.querySelector=s=>s==='span'?{getClientRects:()=>[]}:null;
enter(find);timer();assert(!tip.hidden);assert.equal(tip.textContent,'Найти');
events.resize();assert(tip.hidden);
const field=control('Поиск','input');field.type='text';field.placeholder='Песня, исполнитель, слова или ссылка';
enter(field);timer();assert.equal(tip.textContent,field.placeholder);
events.input();assert(tip.hidden);
const source=control('Источник','select');source.selectedOptions=[{textContent:'Все источники'}];
enter(source);timer();assert.equal(tip.textContent,'Источник · Все источники');
events.language();assert(tip.hidden);
const copy=control('Скопировать адрес и порт');
copy.id='copyAddress';
copy.getBoundingClientRect=()=>({left:430,right:466,top:200,bottom:236,width:36,height:36});
env.document.documentElement={dir:'ltr'};
env.$=id=>id==='content'?{querySelector:()=>({getBoundingClientRect:()=>({bottom:292})})}:null;
enter(copy);timer();assert(parseInt(tip.style.left)>466);leave(copy);
env.innerWidth=500;
enter(copy);timer();assert(parseInt(tip.style.top)>292);leave(copy);
env.innerWidth=680;
tour=true;enter(find);timer();assert(tip.hidden);
tour=false;enter(find);leave(find);assert.equal(timer,null);
console.log('Compact captions, fields, edge positioning, tour and cancellation OK');
