// Silent gestures. Read the scene clock directly so skipped frames, an early
// departure or reuse of a cached model cannot shift the next performance.
window.EncorePhrases = (() => {
  'use strict';
  function ease(x){
    x=Math.max(0,Math.min(1,x));
    return x*x*(3-2*x);
  }

  // Each pair gives a written MIDI pitch (0 = rest) and a duration in ticks.
  // Compile the small loops once, including the previous fingering at the seam.
  function melody(seconds,notes){
    const ticks=[];
    let previous=notes.at(-1)[0];
    for(const [pitch,length=1] of notes){
      const event={pitch,previous,start:ticks.length,length};
      for(let i=0;i<length;i++)ticks.push(event);
      previous=pitch;
    }
    return t=>{
      const time=t-EncoreTurn.arrival;
      const beat=Math.max(0,time)/seconds%ticks.length;
      const {pitch,previous,start,length}=ticks[Math.floor(beat)];
      const age=(beat-start)*seconds;
      const remaining=length*seconds-age;
      const press=time<0||!pitch?0:ease(age/.04)*ease(remaining/.055);
      const first=start===0&&time<length*seconds;
      return {pitch,previous:first?0:previous,age,press,beat};
    };
  }

  // Beethoven, WoO 59, right hand. L. Nohl, Neue Briefe Beethovens (1867).
  const keys=melody(.17,[
    [76],[75], [76],[75],[76],[71],[74],[72],
    [69,2],[0],[60],[64],[69], [71,2],[0],[64],[68],[71], [72,2],[0],[64]
  ]);

  // French song, theme of Mozart's K.265, first edition (Vienna, 1785).
  // Right-hand reduction. The bellows change direction once per line.
  const accordion=melody(.36,[
    [60],[60],[67],[67],[69],[69],[67,2], [65],[65],[64],[64],[62],[62],[60,2]
  ]);

  // Good Morning to All, Hill sisters, Song Stories for the Kindergarten
  // (1893). Transposed to written F for trumpet. Bits 0..2 = valves 1..3.
  const morning=melody(.125,[
    [60,3],[60],[62,4],[60,4],[65,4],[64,8],
    [60,3],[60],[62,4],[60,4],[67,4],[65,8],
    [60,3],[60],[72,4],[69,4],[65,4],[64,4],[62,4],
    [70,3],[70],[69,4],[65,4],[67,4],[65,8]
  ]);
  const valves={0:0,60:0,62:5,64:3,65:1,67:0,69:3,70:1,72:0};
  function trumpet(t){
    const {pitch,previous,age}=morning(t);
    return {from:valves[previous],to:valves[pitch],blend:ease(age/.065)};
  }

  // Ravel, Boléro, snare ostinato, Durand (Paris, 1929).
  // Two bars in 3/4. Each eighth is either one stroke or a triplet.
  const hits=[0,3,4,5,6,9,10,11,12,15, 18,21,22,23,24,27,28,29,30,31,32,33,34,35];
  const tick=60/72/6;
  function drums(t,side){
    const time=t-EncoreTurn.arrival;
    const hand=side===-1?0:1;
    const first=hits[hand]*tick;
    if(time<first)return {height:.85*ease((first-time)/.32),age:Infinity};
    const beat=time/tick%36;
    // Find this stick's neighbours, wrapping into the adjacent bar pair.
    let i=hand;
    while(i<hits.length&&hits[i]<=beat)i+=2;
    const last=i<2?hits.at(i-2)-36:hits[i-2];
    const next=i>=hits.length?hits[hand]+36:hits[i];
    const interval=(next-last)*tick, age=(beat-last)*tick;
    const phase=age/interval;
    const height=Math.min(1,interval/.64)*ease(Math.min(phase/.57,(1-phase)/.43));
    return {height,age};
  }

  // Beethoven, Op. 67, I, opening of the first violin part (Breitkopf &
  // Härtel, 1809). Three articulated up-bow pulses and a sustained return
  // on the D string. Give the tied D a longer hold than the first fermata.
  const eighth=.35;
  function violin(t){
    const beat=Math.max(0,t-EncoreTurn.arrival)/eighth%20;
    const second=beat>=9, local=second?beat-9:beat;
    if(local<1)return {stroke:0,pitch:0};
    if(local<4){
      const n=Math.floor(local-1);
      // Constant speed in the middle, equal acceleration at both ends.
      const u=local-1-n, ramp=.31;
      const end=Math.min(u,1-u);
      const travel=end<ramp?end*end/(2*ramp):(end-ramp/2);
      const pulse=travel/(1-ramp);
      return {stroke:(n+(u<.5?pulse:1-pulse))/3,pitch:second?65:67};
    }
    return {stroke:1-ease((local-4)/(second?7:5)),pitch:second?62:63};
  }
  return {keys,accordion,trumpet,drums,violin};
})();
