// The last fraction of the incoming spin outlives the translation. No
// oscillation, spring or change of axis at the handoff to the outgoing spin.
(function (scope) {
  'use strict';
  const arrival = 1.32, departure = 1.28, coast = 1.60;
  const tail = 11 * Math.PI / 180;
  const curves = {
    // Rest pose XYZ, axis times entry angle (rad), departure angle, scale
    dj:        [[-.23,.07,-.048],[-2.2,1.6,.41],6.02,.92],
    tape:      [[0,0,0],       [-.62,3.8,.23],     5.96,1.01],
    keys:      [[0,0,0],       [-2.27,-.55,-.13],  5.68,.95],
    vinyl:     [[0,0,0],       [1.53,1.36,.46],    5.72,.935],
    guitar:    [[0,0,.228],    [-3.54,-.48,-.28],  6.03,.938],
    drums:     [[.49,0,0],     [.54,-3.91,.14],    6.28,.848],
    mic:       [[.054,0,0],    [-.58,-4.1,-.36],   6.15,.978],
    violin:    [[-.72,0,.37],  [3.37,.46,-.33],    5.99,.84],
    trumpet:   [[.06,-.49,.093],[-.48,3.19,-.27],  5.76,.98],
    accordion: [[.05,-.15,0],  [.59,2.94,.21],     6.04,.98],
  };
  const tracks = {};
  for (const [name,[pose,vector,travel,scale]] of Object.entries(curves)) {
    const start=Math.hypot(...vector);
    tracks[name]={pose,axis:vector.map(n=>n/start),start,travel,scale};
  }
  function angle(track,seconds,exit,compact=false){
    const power=2.5;
    let remaining;
    if(compact){
      // Ready songs finish their incoming turn at arrival, with no idle coast.
      const u=Math.min(1,Math.max(0,seconds)/arrival);
      remaining=track.start*(1-u)**2.4*(1+1.22*u);
    }else if(seconds<arrival){
      const u=Math.max(0,seconds)/arrival, left=1-u;
      // The linear term matches both velocities at the centre.
      const slope=tail*power*arrival/coast;
      remaining=tail+slope*left+(track.start-tail-slope)*left**2.4*(1+1.22*u);
    }else{
      const left=Math.max(0,1-(seconds-arrival)/coast);
      remaining=tail*left**power;
    }
    // Accelerate in the same direction. If loading finishes early the
    // residual speed carries through without adding a delay to playback.
    return remaining-track.travel*exit*exit*(1.39-.39*exit);
  }
  function createClock(maxStep=1000/30){
    let value=0,last=null;
    return {get value(){return value},step(stamp){
      if(last!==null)value+=Math.min(maxStep,Math.max(0,stamp-last));
      last=stamp;
      return value;
    }};
  }
  scope.EncoreTurn={arrival,departure,coast,tracks,angle,createClock};
})(typeof window==='undefined'?module.exports:window);
