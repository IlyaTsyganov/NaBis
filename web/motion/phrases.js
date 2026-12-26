// Play the supplied MIDI as motion only. All positions are functions of scene
// time, so frames can be dropped, scrubbed or restarted without a stuck note.
window.EncorePhrases = (() => {
  'use strict';
  const ease=x=>(x=Math.max(0,Math.min(1,x)),x*x*(3-2*x));
  const parts={};
  for(const [name,score] of Object.entries(EncoreScores)){
    const tick=score.tempo/(1e6*score.ppq);
    const notes=score.notes.map(([start,duration,channel,pitch,v])=>({
      start:start*tick, duration:duration*tick, channel, pitch, velocity:v/127
    }));
    const bends=score.bends.map(([start,channel,value])=>({start:start*tick,channel,value:value/8192}));
    parts[name]={notes,bends,length:score.end*tick,beat:score.tempo/1e6};
  }

  // Smooth travel before and after the key stop. Retain the full attack on
  // short staccato notes, even at frame rates below the MIDI resolution.
  function pressure(age,duration,velocity){
    const stroke=.014+.018*(1-velocity);
    return ease(age/stroke)*ease((duration+.029-age)/.046);
  }

  function frame(name,t){
    const part=parts[name], elapsed=t-EncoreTurn.arrival;
    const time=elapsed<0?elapsed:elapsed%part.length;
    const keys=[],levels=[],accents=[],kit=[],wheel=[];
    let energy=0,attack=0;
    for(const n of part.notes){
      if(n.start>time)break;
      const age=time-n.start;
      if(age>n.duration+.35)continue;
      const force=n.velocity;
      const pulse=force*ease(age/.016)*Math.exp(-age*8);
      const volume=force*ease(age/.038)*Math.exp(-Math.max(0,age-n.duration)*14);
      const press=pressure(age,n.duration,force);
      keys[n.pitch]=Math.max(keys[n.pitch]||0,press);
      levels[n.channel]=Math.max(levels[n.channel]||0,volume);
      accents[n.channel]=Math.max(accents[n.channel]||0,pulse);
      if(n.channel===10)kit[n.pitch]=pulse;
      attack=Math.max(attack,pulse);
      energy+=volume;
    }
    for(const b of part.bends){
      if(b.start>time)break;
      wheel[b.channel]=b.value;
    }
    return {time,elapsed,keys,levels,accents,kit,wheel,attack,
            energy:1-Math.exp(-energy*.65),phase:Math.max(time,0)/part.length};
  }

  // Circular motion between consecutive onsets, including the last rest.
  // The initial approach has no preceding strike or flash.
  function interval(name,notes,t){
    const length=parts[name].length, elapsed=t-EncoreTurn.arrival;
    const time=elapsed<0?elapsed:elapsed%length;
    let i=0;
    while(i<notes.length&&notes[i].start<=time+1e-10)i++;
    const next=notes[i%notes.length];
    const current=i?notes[i-1]:notes.at(-1);
    const until=next.start-time+(i===notes.length?length:0);
    const age=!i&&elapsed<length?Infinity:Math.max(0,time-current.start+(i?0:length));
    return {current,next,age,until};
  }

  const hands=[parts.drums.notes.filter(n=>n.pitch===40),
               parts.drums.notes.filter(n=>n.pitch===46||n.pitch===49)];
  function drums(t,side){
    const {current,next,age,until}=interval('drums',hands[side<0?0:1],t);
    const rise=Math.min(.14,(age+until)*.56);
    const fall=Math.min(.13,(age+until)*.44);
    const lift=ease(Math.min(age/rise,until/fall));
    return {height:lift*(.18+.82*next.velocity),age,velocity:current.velocity,
            crash:current.pitch===49,approach:next.pitch===49?ease(1-until/.18):0};
  }

  // E string. Alternate bow direction, distributing the available hair
  // between short attacks and long notes. Balance total travel at the seam.
  const strokes=parts.violin.notes;
  const travel=strokes.map(n=>(.10+n.duration)*(.65+.35*n.velocity));
  const total=[0,0];
  travel.forEach((v,i)=>total[i%2]+=v);
  let position=0;
  strokes.forEach((n,i)=>{
    n.from=position;
    position+=(i%2?-1:1)*travel[i]*Math.min(...total)/total[i%2]*63;
    n.to=position;
  });
  const centre=(Math.min(...strokes.map(n=>n.from))+Math.max(...strokes.map(n=>n.from)))/2;
  function violin(t){
    const {current:n,age,until}=interval('violin',strokes,t);
    const length=Math.min(Math.max(.295,n.duration+.035),age+until);
    const u=Math.min(1,age/length);
    const vibrato=n.duration>.35?ease((age-.11)/.17)*ease((n.duration-age)/.11):0;
    return {offset:n.from+(n.to-n.from)*ease(u)-centre, pitch:n.pitch,
            finger:pressure(age,n.duration,n.velocity),
            vibrato:vibrato?Math.sin(33*age)*vibrato:0};
  }

  // The supplied guitar voicings are simultaneous three-string chords.
  // Spread only the physical contact of the pick across the strings.
  const chords=[];
  for(const n of parts.guitar.notes){
    if(chords.at(-1)?.start!==n.start)chords.push({start:n.start,notes:[]});
    chords.at(-1).notes.push(n);
  }
  for(const chord of chords)chord.notes.sort((a,b)=>a.pitch-b.pitch);
  function guitar(t){return interval('guitar',chords,t)}

  // A single C trumpet plays the monophonic lead. The accompanying brass
  // and pitch wheel affect the breath gesture, never extra valve presses.
  const lead=parts.trumpet.notes.filter(n=>n.channel===6);
  const valves={64:3,65:1,68:6,70:1};
  function trumpet(t){
    const {current,age}=interval('trumpet',lead,t);
    return {mask:valves[current.pitch],press:pressure(age,current.duration,current.velocity)};
  }
  return {frame,drums,violin,guitar,trumpet,ease,pressure,
          duration:name=>parts[name].length};
})();
