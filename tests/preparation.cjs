'use strict';
// Exercise the real submission registry, failure card and preparation watcher.
// File handles stay local and tests submit only stub requests.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const script=name=>fs.readFileSync(require.resolve('../web/'+name+'.js'),'utf8');
const range=(file,start,end)=>file.slice(file.indexOf(start),file.indexOf(end,file.indexOf(start)));
const main=script('main'),library=script('motion/library'),encore=script('encore');
function setup() {
  const calls=[],nodes={};
  const get=key=>nodes[key]??={focus(){calls.push('focus')}};
  const ctx=vm.createContext({
    window:{NaBisSidebar:{showJobs(){calls.push('showJobs')}}},
    FormData:class FormData{},tr:String,i18n:{message:String},options:{},flags:{host:true},
    data:{jobs:[],tv:null},song:null,display:false,guard:fn=>fn,
    poll:async()=>calls.push('poll'),notify:msg=>calls.push(msg),
    command:async(...args)=>calls.push(args),minimize:()=>calls.push('minimize'),
    document:{hidden:false,createElement:()=>({querySelector:get})},
    reduced:{matches:true},cancelAnimationFrame:id=>calls.push(['stop',id]),
    close:id=>{calls.push(['close',id]);ctx.session=null;},
  });
  vm.runInContext(range(main,'const esc =','const icons =')+
    range(library,'const requests =','let origin;')+
    range(main,'let preparation =','async function singResult(')+
    range(encore,'function fail(','function reveal('),ctx);
  ctx.window.NaBisLibrary={failure:ctx.failure,retry:ctx.retry,restoreOrigin(){calls.push('restore')}};
  ctx.window.Encore={fail:ctx.fail,active:id=>ctx.session?.id===id&&!ctx.session.returning,
    close:ctx.close,begin:info=>{calls.push(['begin',info.title]);return 8;}};
  ctx.session={id:7,raf:12,fadeSound:()=>calls.push('fade'),sheet:{style:{}},bg:{style:{}},
    layer:{append(el){calls.push('card')},classList:{add(){}},setAttribute(){}}};
  return {ctx,calls,get};
}

async function test(){
  const job={id:'bad',state:'error',title:'Test',artist:'Test',progress:6,music:true,
    msg:'YouTube Music ограничил доступ к этой записи. <a>'};
  {
    const {ctx,calls}=setup();
    const card=ctx.failure(job);
    assert.match(card,/Не удалось получить запись из YouTube Music/);
    assert.match(card,/Подробнее[\s\S]*&lt;a&gt;[\s\S]*добавь свой файл/);
    assert.doesNotMatch(card,/data-act="retry"|<a>/,'another client cannot replay the request');
    for (const [progress,title] of [[15,'минус'],[18,'вокал'],[63,'звук'],[66,'текст'],[90,'клип']])
      assert.match(ctx.failure({...job,progress}),new RegExp('failureTitle">[^<]*'+title));
    const payload={id:'original',save:true,queue:true,separator:'kim'};
    ctx.trackRequest('bad',payload,'key');
    assert.match(ctx.failure(job),/Попробовать ещё раз/);
    let resolve;
    ctx.window.NaBisFinder={prepare(key,body){
      assert.equal(key,'key');assert.equal(body,payload);
      return new Promise(r=>resolve=r);
    }};
    const pending=ctx.retry(job.id);
    assert.equal(await ctx.retry(job.id),undefined,'ignore a duplicate retry');
    resolve({id:'new'});
    assert.equal((await pending).id,'new');
    assert.deepEqual(calls,[['dismiss','bad']]);
    assert.doesNotMatch(ctx.failure(job),/data-act="retry"/);
  }
  {
    const {ctx,calls,get}=setup();
    const form=new ctx.FormData();
    ctx.trackRequest('bad',form);
    ctx.data.jobs=[job];
    vm.runInContext("preparation={id:'bad',scene:7,display:false,tv:false};",ctx);
    await ctx.followPreparation();
    assert.deepEqual(calls,[['stop',12],'fade','card','focus']);
    assert.equal(ctx.session.sheet.inert,true);
    assert.equal(ctx.session.sheet.style.clipPath,'');
    assert.equal(ctx.fail(7,job),false);
    assert.equal(ctx.fail(6,job),false);
    const button=get('[data-act=retry]');
    ctx.api=async()=>{throw Error('offline')};
    await button.onclick();
    assert.equal(button.disabled,false);
    assert.equal(get('.retryError').textContent,'offline');
    assert.equal(calls.length,4,'failed resubmission must keep the original error and form');
    ctx.api=async(path,payload)=>{
      assert.equal(path,'upload');assert.equal(payload,form);return {id:'next'};
    };
    await button.onclick();
    assert.deepEqual(calls.slice(4),[['dismiss','bad'],['begin','Test'],'poll']);
    assert.equal(vm.runInContext('preparation.id',ctx),'next');
    ctx.pruneRequests(); // The first result can be an earlier poll.
    assert.match(ctx.failure({...job,id:'next'}),/data-act="retry"/);
    ctx.data.jobs=[{id:'next',state:'done'}];
    ctx.pruneRequests();
    assert.doesNotMatch(ctx.failure({...job,id:'next'}),/data-act="retry"/);
  }
  {
    const {ctx,calls,get}=setup();
    ctx.trackRequest('bad',new ctx.FormData());
    ctx.data.jobs=[job];
    vm.runInContext("preparation={id:'bad',scene:7,display:false,tv:false};",ctx);
    await ctx.followPreparation();
    let resolve;
    ctx.api=()=>new Promise(r=>resolve=r);
    const pending=get('[data-act=retry]').onclick();
    const back=get('.failureReturn').onclick;
    await back();await back();
    resolve({id:'new'});
    await pending;
    assert.deepEqual(calls.slice(4),[['close',7],'minimize','restore',['dismiss','bad'],'poll'],
      'return exactly once, with the late retry left in the background');
  }
  console.log('Preparation: stages, escaped details, original request, retry, return and stale responses OK');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
