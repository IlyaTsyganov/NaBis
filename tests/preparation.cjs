'use strict';
// Exercise the real submission registry, failure card and preparation watcher.
// File handles stay local and tests submit only stub requests.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const script=name=>fs.readFileSync(require.resolve('../web/'+name+'.js'),'utf8');
const range=(file,start,end)=>file.slice(file.indexOf(start),file.indexOf(end,file.indexOf(start)));
const main=script('main'),library=script('motion/library'),encore=script('encore');
function setup(guest=false) {
  const calls=[],nodes={};
  const get=key=>nodes[key]??={focus(){calls.push('focus')}};
  const ctx=vm.createContext({
    window:{NaBisSidebar:{showJobs(){calls.push('showJobs')}}},
    FormData:class FormData{},tr:String,i18n:{message:String},options:{},guest,flags:{host:!guest},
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

function fileDrops() {
  const events={}, fields={artist:{value:'',dataset:{}},title:{value:'',dataset:{}}};
  for (const [name,accept] of Object.entries({audio:'.mp3,.mp4',video:'.mp4',minus:'.mp3',lyrics:'.txt,.lrc'})) {
    fields[name]={name,accept,type:'file',files:[],labels:[{querySelector:()=>({textContent:name})}],
      dispatchEvent(e){if(e.type==='change')this.onchange?.();}};
  }
  const details={open:false},names={trackFile:{},lyricsFile:{},minusFile:{},videoFile:{}};
  const form={elements:fields,querySelector:key=>key==='details' && details}, warnings=[];
  fields.audio.click=()=>assert.fail('Only explicit activation of the file input should open the native picker');
  class Transfer {
    files=[];
    types=['Files'];
    items={add:file=>this.files.push(file)};
  }
  const ctx=vm.createContext({
    $:id=>id==='files'?form:names[id]??{hidden:false},flags:{host:true},preparation:null,
    document:{addEventListener:(k,fn)=>{events[k]=fn;}},window:{NaBisGuide:{active:()=>false}},
    DataTransfer:Transfer,Event,tr:String,notify:msg=>warnings.push(msg),
  });
  vm.runInContext(range(library,'function guess(', '// One menu'),ctx);
  ctx.selectFile();
  assert.equal(fields.audio.files.length,0);
  assert.equal(details.open,false);
  ctx.selectFile(null,true);
  assert.equal(details.open,true);
  ctx.selectFile({name:'Artist - Song.mp3'});
  assert.equal(names.trackFile.textContent,'Artist - Song.mp3');
  const drop=(name,...files)=>{
    const dataTransfer=new Transfer();
    files.forEach(name=>dataTransfer.items.add({name}));
    const target={closest:s=>s==='#files label'?{control:fields[name]}:s==='#files'?form:null};
    let prevented=false;
    events.drop({target,dataTransfer,preventDefault(){prevented=true;}});
    assert(prevented);
  };
  drop('lyrics','words.LRC');
  assert.equal(fields.lyrics.files[0].name,'words.LRC');
  drop('lyrics','words.txt');
  drop('video','video.mp4');
  drop('minus','back.mp3');
  drop('audio','wrong.txt');
  drop('lyrics','wrong.mp3');
  drop('lyrics','a.txt','b.txt');
  assert.equal(warnings.length,3);
  assert.equal(fields.audio.files[0].name,'Artist - Song.mp3');
  assert.equal(fields.lyrics.files[0].name,'words.txt');
  assert.equal(names.lyricsFile.textContent,'words.txt');
  assert.equal(names.videoFile.textContent,'video.mp4');
  assert.equal(names.minusFile.textContent,'back.mp3');
  fields.lyrics.disabled=true;
  drop('lyrics','other.lrc');
  assert.equal(fields.lyrics.files[0].name,'words.txt');
  assert.equal(fields.video.files[0].name,'video.mp4');
  assert.equal(fields.minus.files[0].name,'back.mp3');
  assert.equal(fields.artist.value,'Artist');
  assert.equal(fields.title.value,'Song');
  fields.title.value='Manual';
  drop('audio','Band - New.mp3');
  assert.equal(fields.artist.value,'Band');
  assert.equal(fields.title.value,'Manual');
  assert.equal(names.trackFile.textContent,'Band - New.mp3');
}

async function test(){
  fileDrops();
  const job={id:'bad',state:'error',title:'Test',artist:'Test',progress:6,music:true,
    msg:'YouTube Music ограничил доступ к этой записи. <a>'};
  {
    const {ctx}=setup(true);
    for (const progress of [6,12,24,63,71]) {
      const card=ctx.failure({...job,progress});
      assert.match(card,/Подробнее/);
      assert.doesNotMatch(card,/data-act="recover"|data-act="retry"|свой файл|добавь готовый минус|другую модель|Освободи место/);
    }
    ctx.trackRequest('bad',{id:'result'},'recording');
    assert.match(ctx.failure(job),/data-act="retry"/,'the submitting guest may retry an online recording');
    assert.doesNotMatch(ctx.failure({...job,id:'another'}),/data-act="retry"/);
  }
  {
    const {ctx,calls}=setup();
    const card=ctx.failure(job);
    assert.match(card,/Не удалось получить запись из YouTube Music/);
    assert.match(card,/Подробнее[\s\S]*&lt;a&gt;[\s\S]*добавь свой файл/);
    assert.doesNotMatch(card,/data-act="retry"|<a>/,'another client cannot replay the request');
    for (const [progress,title] of [[15,'минус'],[18,'вокал'],[63,'звук'],[66,'текст'],[90,'клип']])
      assert.match(ctx.failure({...job,progress}),new RegExp('failureTitle">[^<]*'+title));
    for (const [progress,msg] of [
      [18,'Не удалось загрузить модель с GitHub. Проверь соединение и место на диске.'],
      [66,'Не удалось загрузить модель с Hugging Face. Проверь соединение и место на диске.'],
      [18,'Файл модели загружен не полностью. Повтори попытку.'],
    ]) {
      for (const mode of ['stage','task']) {
        const html=ctx.failure({...job,progress,msg},mode);
        assert.match(html,/failureTitle">Не удалось загрузить модель</);
        assert(html.includes(msg));
        assert.doesNotMatch(html,/Освободи место|сохранить звук|Проверь язык/);
      }
    }
    const disk=ctx.failure({...job,progress:63,msg:'Не удалось записать звук. Проверь место на диске.'});
    assert.match(disk,/Не удалось сохранить звук/);
    assert.match(disk,/Освободи место/);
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
