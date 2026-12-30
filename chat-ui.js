// Conversation shelf and composer state. Loaded before room.js, initialized after the DOM helpers.
const chatIcons = {
  pause:'M8 5v14m8-14v14',lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3',alert:'M12 3 2 20h20L12 3ZM12 9v5m0 3v.2',
  network:'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4m-6 4v-4h12v4',
  plus:'M5 12h14m-7-7v14',bars:'M4 20V11m8 9V4m8 16V8',
  braces:'M7 6 1.5 12 7 18m10-12 5.5 6-5.5 6M14 3l-4 18',
  review:'M2 3h12v10H7l-4 4v-4H2zM9 17h7l4 4v-4h2V7h-4M6 8l1.5 1.5L11 6',
  flow:'M3 4h6v6H3zM15 14h6v6h-6zM9 7h5a4 4 0 0 1 4 4v3M8 17H3m3-3-3 3 3 3',
  board:'M3 4h18v16H3zM8 8v6m4-6v3m4-3v8',
  box:'m3 7 9-4 9 4v10l-9 4-9-4ZM3 7l9 4 9-4m-9 4v10M8 5l9 4',
  layers:'M12 3 2 8l10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  edit:'M13 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M17 3a2.12 2.12 0 0 1 3 3L10 16l-4 1 1-4Z',
  folder:'M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm0 3h18',
  clip:'M21 11 12 20a6.35 6.35 0 0 1-9-9l9-9a4.24 4.24 0 0 1 6 6l-8 8a2.12 2.12 0 0 1-3-3l8-8',
  image:'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 15 6-6 3 3 4-5 5 6M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  chevron:'m6 9 6 6 6-6', up:'M12 20V4m-7 7 7-7 7 7', down:'M12 4v16m-7-7 7 7 7-7',
  text:'M15 2H5v20h14V6l-4-4ZM14 2v6h5M9 12h6m-6 4h4',close:'m6 6 12 12M18 6 6 18',
  sliders:'M3 7h3m4 0h11M3 17h10m4 0h4M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm7 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  panel:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm4 0v16',
  inspector:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm10 0v16',
  more:'M5 12h.01M12 12h.01M19 12h.01', archive:'M3 4h18v4H3ZM5 8v12h14V8m-9 4h4',
  trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  branch:'M6 3v12m0 0a3 3 0 1 0 0 6 3 3 0 1 0 0-6Zm12-6a3 3 0 1 0 0-6 3 3 0 1 0 0 6Zm0 0c0 7-6 8-9 8',
  back:'M4 12h16M11 5l-7 7 7 7', pin:'M8 3h8M9 3l-1 8-3 3v1h14v-1l-3-3-1-8m-3 12v6',
  copy:'M9 9h11v12H9zM5 15H3V3h12v3', code:'m7 6-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  design:'m12 2 10 6-10 6L2 8zm-10 11 10 6 10-6M2 17l10 6 10-6',
  download:'M12 2v13m-5-5 5 5 5-5M4 15v6h16v-6', check:'M4 12l5 5L20 6',
  restore:'M4 4v6h6m-6 0a9 9 0 1 1 1 7M12 7v6l4 2', arrow:'M6 18 18 6M6 6h12v12'
};
function chatIcon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [key,val] of Object.entries({viewBox:'0 0 24 24',width:17,height:17,fill:'none',stroke:'currentColor','stroke-width':name==='more'?3.7:1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(key,val);
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',chatIcons[name]);svg.append(path);return svg;
}
function chatButton(name,label,action,css){
  const b=node('button',label,css);b.type='button';b.prepend(chatIcon(name));b.onclick=action;return b;
}
function chatTitle(t){
  const prompt=t?.parallel?t.prompt?.split(/\r?\n\r?\n模块分工\r?\n/,1)[0]:t?.prompt;
  return t?.title||t?.flow?.intent||prompt||'无标题对话';
}
// The first reply can put three gradient shaders on the critical paint path.
// Make a bounded set of small textures once. Nothing waits on them to send or
// paint a message. CSS remains the fallback while they are unavailable.
function makeMotionTiles(){
  async function texture(width,height,draw){
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    if(!ctx)throw Error('Canvas 2D unavailable');
    draw(ctx);
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('PNG export failed'))));
  }
  const beams=[['#4354df','#12b2ba'],['#1946bf','#27a8f4'],['#4933c0','#ac7bfa'],['#007858','#28c998']];
  const rings=[
    ['#1946bf','#36bcff'],['#5034c8','#bc8aff'],['#007858','#37d9a3'],
    ['#4b79ff','#7de1ff'],['#8768ff','#e2bcff'],['#0ba779','#82f9cc']
  ];
  return Promise.all([
    texture(256,128,ctx=>{
      for(const y of [0,64]){
        const g=ctx.createLinearGradient(0,y,256,y+(y?60:0));
        g.addColorStop(y ? .07 : 0,'transparent');g.addColorStop(y ? .45 : .17,'black');
        g.addColorStop(y ? .55 : .82,'black');g.addColorStop(y ? .93 : 1,'transparent');
        ctx.fillStyle=g;ctx.fillRect(0,y,256,64);
      }
    }),
    texture(288,192,ctx=>{
      rings.forEach(([from,to],i)=>{
        const x=48+(i%3)*96,y=i<3?48:144,rest=i<3?'#dce2ec':'#3d4758';
        const g=ctx.createConicGradient(-Math.PI/2,x,y);
        g.addColorStop(0,rest);g.addColorStop(.52,rest);g.addColorStop(.82,from);
        g.addColorStop(.995,to);g.addColorStop(1,rest);
        ctx.lineWidth=5.4;ctx.strokeStyle=g;ctx.beginPath();ctx.arc(x,y,44.1,0,Math.PI*2);ctx.stroke();
      });
    }),
    texture(256,32,ctx=>{
      beams.forEach(([a,b],i)=>{
        const g=ctx.createLinearGradient(0,0,256,0);
        g.addColorStop(0,a+'00');g.addColorStop(1/3,a);g.addColorStop(2/3,b);g.addColorStop(1,b+'00');
        ctx.fillStyle=g;ctx.fillRect(0,i*8,256,8);
      });
    })
  ]);
}
// Only animate a fresh visual change. Never schedule the content itself.
const deskMotion=(()=>{
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const forced=matchMedia('(forced-colors: active)');
  const tileNames=['--desk-masks','--desk-rings','--desk-beams'];
  const root=document.documentElement;
  let tiles;
  function freeTiles(){
    if(!tiles)return;
    root.removeAttribute('data-motion-tiles');
    for(const name of tileNames)root.style.removeProperty(name);
    for(const url of tiles.urls)URL.revokeObjectURL(url);
    tiles=null;
  }
  async function prepareTiles(){
    if(tiles||!allowed()||forced.matches)return;
    const job=tiles={urls:[]};
    let timer;
    try{
      const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('Motion texture timeout')),4000)});
      const blobs=await Promise.race([makeMotionTiles(),deadline]);
      if(tiles!==job)return;
      const images=blobs.map(blob=>{
        const img=new Image(),url=URL.createObjectURL(blob);
        job.urls.push(url);img.src=url;return img;
      });
      await Promise.race([Promise.all(images.map(img=>img.decode())),deadline]);
      if(tiles!==job)return;
      tileNames.forEach((key,i)=>root.style.setProperty(key,'url("'+job.urls[i]+'")'));
      root.setAttribute('data-motion-tiles','');
    }catch(error){
      // Revocation during teardown cancels outstanding decodes.
      if(tiles===job){freeTiles();console.warn('动效预绘不可用，已保留原渐变',error.name)}
    }finally{clearTimeout(timer)}
  }
  const live=new Map();
  const watched=new WeakSet();
  const visibility=new IntersectionObserver(entries=>{
    for(const entry of entries){
      const host=entry.target;
      if(!watched.has(host))continue;
      if(!host.isConnected){release(host);continue}
      // A newly shown task shouldn't inherit an offscreen flag from a hidden row.
      host.toggleAttribute('data-motion-away',!!entry.boundingClientRect.height&&!entry.isIntersecting);
    }
  });
  function release(host){
    if(!watched.delete(host))return;
    visibility.unobserve(host);host.removeAttribute('data-motion-away');
  }
  function signal(host,word,active,emphasize=active){
    if(active&&!watched.has(host)){visibility.observe(host);watched.add(host)}
    else if(!active)release(host);
    const text=word.textContent;
    // The real label always stays readable and selectable. Only short public status
    // words have the decorative, aria-hidden sweep. Never duplicate a response body.
    const enable=active&&emphasize&&text.length>0&&text.length<=10;
    const layer=word.querySelector('.desk-glint');
    if(!enable){layer?.remove();return}
    if(layer?.dataset.word===text)return;
    const glint=layer||node('span','','desk-glint');
    glint.setAttribute('aria-hidden','true');glint.dataset.word=text;
    const band=node('span','','desk-band');
    band.dataset.word=text;
    if(word.id==='live-phase'&&text.length<=4){
      glint.style.setProperty('--word-end',text.length+'em');
      glint.replaceChildren(node('i'),node('i'),node('i'),band);
    }else glint.replaceChildren(band);
    if(!layer)word.append(glint);
  }
  const allowed=()=>!document.hidden&&!reduce.matches;
  function sync(){
    document.documentElement.toggleAttribute('data-motion-paused',!allowed());
    if(reduce.matches||forced.matches)freeTiles();
    else if(!document.hidden&&!tiles)void prepareTiles();
    if(!allowed()){for(const a of live.values())a.cancel();live.clear()}
    else for(const wave of document.querySelectorAll('.activity-wave')){
      if(wave.waveRate&&wave.waveRate!==1)applyWaveRate(wave);
    }
  }
  function play(element,frames,duration,easing='cubic-bezier(.2,.7,.22,1)'){
    if(!allowed()||!element?.isConnected||element.hidden||!element.animate)return;
    live.get(element)?.cancel();
    const a=element.animate(frames,{duration,easing});
    live.set(element,a);
    a.onfinish=a.oncancel=()=>{if(live.get(element)===a)live.delete(element)};
    return a;
  }
  function appear(element,distance=3,duration=185){
    play(element,[{opacity:.68,transform:'translateY('+distance+'px)'},{opacity:1,transform:'translateY(0)'}],duration);
  }
  function fade(element,duration=145){play(element,[{opacity:.64},{opacity:1}],duration)}
  function stop(element){live.get(element)?.cancel();live.delete(element)}
  function composerSignal(action,members){
    const beam=document.querySelector('#composer .compose-beam');
    if(!beam||!allowed())return;
    if(action==='focus'&&beam.dataset.action==='send'&&live.has(beam))return;
    beam.dataset.action=action;
    beam.dataset.owner=members?.length===1?members[0]:'team';
    const send=action==='send';
    play(beam,send?[
      {transform:'translateX(0) scaleX(1)',opacity:0},
      {transform:'translateX(105%) scaleX(1.4)',opacity:.58,offset:.45},
      {transform:'translateX(269%) scaleX(.12)',opacity:0}
    ]:[
      {transform:'translateX(-95%)',opacity:0},
      {transform:'translateX(30%)',opacity:.55,offset:.34},
      {transform:'translateX(315%)',opacity:0}
    ],send?265:540,'cubic-bezier(.25,.52,.48,1)');
  }
  function sendFrom(before,members=selected){
    const box=document.querySelector('#composer .compose-box');
    if(!allowed()||!before?.height||!box?.getClientRects().length)return;
    const after=box.getBoundingClientRect(),dy=before.top-after.top;
    composerSignal('send',members);
    const dx=(before.left+before.right-after.left-after.right)/2;
    if(Math.abs(dy)>2||Math.abs(dx)>2){
      // Keep the field usable immediately. On a cold GPU a long first paint must not
      // consume the entire move while the browser is unable to present a frame.
      const a=play(box,[{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'translate(0,0)'}],310,'cubic-bezier(.32,.07,.27,1)');
      if(a){
        a.pause();
        let start=performance.now(),previous=start,elapsed=0;
        const advance=now=>{
          if(live.get(box)!==a)return;
          elapsed+=Math.min(19,Math.max(now-previous,0));previous=now;
          if(elapsed>=310||now-start>=1000||!box.isConnected){stop(box);return}
          a.currentTime=elapsed;requestAnimationFrame(advance);
        };
        requestAnimationFrame(advance);
      }
    }
    const bubble=el('transcript').querySelector('.message.user');
    if(bubble)play(bubble,[{opacity:.43,transform:'translateY(12px)'},{opacity:1,transform:'translateY(0)'}],228);
    if(!el('live-reply').hidden)fade(el('live-reply'),190);
  }
  function pointerFeedback(){
    const pane=document.querySelector('#room-workspace .sidebar');
    const glide=el('shelf-glide');
    let target;
    function leave(){
      target=null;glide.removeAttribute('data-for');
    }
    pane.addEventListener('pointerover',e=>{
      const item=e.target.closest('.studio-links button,.chat-row,.find-box,.sidebar>.new');
      if(e.pointerType==='touch'||!item||!allowed()||item.matches(':disabled,[aria-current=page],:has([aria-current=true])')){leave();return}
      if(item===target)return;
      const child=item.getBoundingClientRect(),parent=pane.getBoundingClientRect();
      const top=child.top-parent.top+pane.scrollTop,left=child.left-parent.left;
      const viewport=item.closest('#history')?.getBoundingClientRect();
      if(viewport&&(child.top<viewport.top||child.bottom>viewport.bottom)){leave();return}
      // Read once on target changes. No work on ordinary mouse movement.
      const old=target?glide.getBoundingClientRect():null;
      target=item;
      glide.style.width=child.width+'px';glide.style.height=child.height+'px';
      glide.style.top=top+'px';glide.style.left=left+'px';
      glide.dataset.for=item.id||item.querySelector('button')?.dataset.task||'find';
      if(old&&Math.abs(old.top-child.top)<child.height*2.8){
        const diff=old.top-child.top;
        play(glide,[{transform:'translateY('+diff+'px)'},{transform:'translateY(0)'}],156);
      }else fade(glide,125);
    });
    pane.addEventListener('pointerleave',leave);
    pane.addEventListener('pointercancel',leave);
    pane.addEventListener('scroll',leave,{capture:true,passive:true});
    pane.addEventListener('click',leave);
    window.addEventListener('resize',leave);
    document.addEventListener('visibilitychange',leave);
    reduce.addEventListener('change',leave);
    document.addEventListener('keydown',e=>{if(e.key==='Tab')leave()});
    let pressed;
    function release(){
      const icon=pressed;pressed=null;
      if(icon?.isConnected&&allowed())play(icon,[{transform:'scale(.9)'},{transform:'scale(1.035)',offset:.65},{transform:'scale(1)'}],165);
    }
    document.addEventListener('pointerdown',e=>{
      if(!allowed()||e.button!==0)return;
      const control=e.target.closest('.studio-links button,#roster button,#send,#model-config>summary,#access-button,.quick-modes button,.desk-controls button,.composer-footer button,#self-preview,#self-confirm,button[data-usage-refresh],#bp-people .bp-member');
      if(!control||control.matches(':disabled'))return;
      pressed=control.querySelector('img,svg')||control.querySelector('span');
      if(pressed)play(pressed,[{transform:'scale(1)'},{transform:'scale(.89)'}],110);
    },true);
    document.addEventListener('pointerup',release,true);
    document.addEventListener('pointercancel',release,true);
    window.addEventListener('blur',release);
  }
  function init(){
    pointerFeedback();
    forced.addEventListener('change',sync);
    window.addEventListener('pagehide',freeTiles);
    window.addEventListener('pageshow',e=>{if(e.persisted)sync()});
    reduce.addEventListener('change',sync);document.addEventListener('visibilitychange',sync);sync();
    document.addEventListener('toggle',e=>{
      if(e.target.tagName!=='DETAILS'||!e.target.open||e.target.closest('[hidden]'))return;
      // The model panel uses transform for centering. Keep its fixed viewport intact.
      if(e.target.id==='model-config'){stop(e.target.closest('.compose-box'));fade(e.target.querySelector('.model-pop'))}
      else if(e.target.matches('#run-log,.run,#team-insights,.event'))appear(e.target.children[1],-3);
    },true);
    const input=el('prompt');
    const rail=node('span','','compose-rail');
    rail.setAttribute('aria-hidden','true');
    rail.append(node('span','','compose-beam'));
    input.closest('.compose-box').append(rail);
    input.addEventListener('focus',()=>composerSignal('focus',selected));
    // Initial programmatic focus lets the user type immediately. The first
    // primary click in an already focused field has no new focus event.
    if(document.activeElement===input)input.addEventListener('pointerdown',function firstPointer(event){
      if(!event.isPrimary||event.button!==0||document.activeElement!==input||!allowed())return;
      input.removeEventListener('pointerdown',firstPointer);
      if(!rail.firstChild.dataset.action)composerSignal('focus',selected);
    });
    input.addEventListener('input',()=>stop(input.closest('.compose-box')));
    let height;
    new ResizeObserver(([entry])=>{
      const h=entry.contentRect.height;
      if(height&&h&&Math.abs(h-height)>14&&document.activeElement===input&&input.value){
        appear(input,Math.sign(h-height)*4,160);
      }
      height=h;
    }).observe(input);
  }
  return {init,play,appear,fade,stop,sendFrom,signal,release};
})();

// Two seamless periods per strip. Horizontal motion carries the crests past
// the fixed edges without changing path geometry or triggering layout.
function drawActivityWaves(wave,member=false){
  const ns='http://www.w3.org/2000/svg';
  const store=drawActivityWaves.strips??=[];
  const size=member?1:0;
  if(!store[size]){
    // The original cubic periods. Each smooth segment starts with the
    // reflection of its predecessor's last control point.
    const strips=[
      'c 8 0 12 -9 22 -9 s 16 17 27 17 s 14 -13 23 -13 s 13 5 28 5',
      'c 9 0 12 7 23 7 s 17 -14 30 -14 s 13 11 22 11 s 14 -4 25 -4',
      'c 7 0 10 -4 18 -4 s 10 10 19 10 s 15 -14 26 -14 s 17 8 37 8'
    ];
    const round=v=>Math.round(v*100)/100;
    store[size]=strips.map((segment,i)=>{
      const periods=['',''];
      let x=0,y=14,tangent=0;
      for(const part of segment.split(' s ')){
        const values=part.match(/-?\d+/g).map(Number);
        if(values.length===6)tangent=values.splice(0,2)[0];
        const [control,dy,width]=values;
        const count=Math.round(width/(member?6.5:4.8));
        for(let j=0;j<count;j++){
          const t=(j+.5)/count,u=1-t;
          const cx=x+3*u*u*t*tangent+3*u*t*t*control+t*t*t*width;
          const cy=round(y+dy*t*t*(3-2*t));
          const depth=.5+.5*Math.cos(cx*Math.PI/50+i*2.1-.82);
          const ry=round(.74+1.36*depth),rx=round(ry*(member?1.32:.96));
          const arc='a'+rx+' '+ry+' 0 1 0 ',diameter=round(2*rx);
          const rim=' '+cy+arc+diameter+' 0'+arc+'-'+diameter+' 0z';
          for(let k=0;k<2;k++)periods[k]+='M'+round(cx-rx+100*k)+rim;
        }
        x+=width;y+=dy;tangent=width-control;
      }
      return {line:'M0 14 '+segment+' '+segment,dots:periods.join('')};
    });
  }
  // One paint server per wave. Its reflected period and both copies of the
  // particle geometry travel with the existing SVG transforms.
  const id='desk-wave-'+(drawActivityWaves.serial=(drawActivityWaves.serial||0)+1);
  for(const [i,strip] of store[size].entries()){
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 200 28');
    svg.setAttribute('preserveAspectRatio','none');
    const line=document.createElementNS(ns,'path');
    line.setAttribute('class','wave-line');
    line.setAttribute('d',strip.line);
    line.setAttribute('stroke',member?'currentColor':['#425ff0','#04a7c4','#905bea'][i]);
    line.setAttribute('vector-effect','non-scaling-stroke');
    line.setAttribute('fill','none');
    svg.append(line);
    if(i===0){
      const ramp=document.createElementNS(ns,'linearGradient');
      ramp.setAttribute('id',id);
      ramp.setAttribute('gradientUnits','userSpaceOnUse');
      ramp.setAttribute('spreadMethod','reflect');
      ramp.setAttribute('x1','0');ramp.setAttribute('x2','50');
      for(const offset of ['0','1']){
        const stop=document.createElementNS(ns,'stop');
        stop.setAttribute('offset',offset);ramp.append(stop);
      }
      svg.append(ramp);
    }
    const beads=document.createElementNS(ns,'path');
    beads.setAttribute('class','wave-beads');
    beads.setAttribute('d',strip.dots);
    beads.setAttribute('fill','url(#'+id+') currentColor');
    svg.append(beads);wave.append(svg);
  }
}

// Preserve animation time when a real tool starts or returns.
function tuneWave(wave,phase){
  const rate=phase==='tool'?1.52:['starting','queued'].includes(phase)?0.76:phase==='stream'?1.18:1;
  if(wave.waveRate===rate&&rate===1)return;
  wave.waveRate=rate;
  applyWaveRate(wave);
}
function applyWaveRate(wave){
  const rate=wave.waveRate;
  requestAnimationFrame(()=>{
    if(!wave.isConnected||wave.waveRate!==rate||document.hidden)return;
    for(const a of wave.getAnimations({subtree:true})){
      if(a.animationName==='desk-current'&&a.playbackRate!==rate)a.updatePlaybackRate(rate);
    }
  });
}
function memberWave(){
  const wave=document.createElement('span');
  wave.setAttribute('aria-hidden','true');
  wave.setAttribute('class','activity-wave member-wave');drawActivityWaves(wave,true);
  return wave;
}

const chatState={
  shelf:'current', trash:[], shelfVersion:0, change:0, edit:0, pending:new Set(), restoreTarget:null,
  scrollId:null, scrollFrame:null, pixelPositions:new Map(), inputs:new Set(), saveTimer:0,
  objects:new Set(), reads:new Map(), filesSignature:'', jump:null, draftWarning:false
};
function positionChatMenu(menu,anchor){
  const r=anchor.getBoundingClientRect();
  menu.style.left=Math.max(6,Math.min(innerWidth-menu.offsetWidth-8,r.left))+'px';
  menu.style.top=Math.max(6,Math.min(innerHeight-menu.offsetHeight-8,r.bottom+menu.offsetHeight+6>innerHeight?r.top-menu.offsetHeight-5:r.bottom+5))+'px';
}
function showShelf(view,reset=true){
  if(reset)el('filter-history').value='';
  chatState.shelf=view;
  el('shelf-name').textContent={current:'历史对话',archive:'已归档',trash:'回收站'}[view];
  for(const b of document.querySelectorAll('[data-shelf]')){
    if(b.dataset.shelf==='current')b.hidden=view==='current';
    b.setAttribute('aria-pressed',String(view===b.dataset.shelf));
  }
  fillHistory(recentTasks);
  if(view==='trash')loadTrash();
}
async function loadTrash(){
  const version=++chatState.shelfVersion;
  try{
    const all=await api('history');
    if(chatState.shelf==='trash'&&version===chatState.shelfVersion){
      chatState.trash=all.filter(t=>t.deletedAt);fillHistory(recentTasks);
    }
  }catch(error){
    if(chatState.shelf==='trash'&&version===chatState.shelfVersion){
      el('history').replaceChildren(node('p',error.message,'history-empty'),chatButton('restore','重新读取',loadTrash));
    }
  }
}
const shelfPageSize=64;
const shelfSearch=new WeakMap();
// A receipt may move a conversation to the top while the mouse is down.
// Coalesce list paints only, then let the native click finish on the original row.
let shelfPress=null;
function keepShelfTarget(){
  const flush=()=>{
    const rows=shelfPress?.rows;
    shelfPress=null;
    if(rows)renderShelf(rows);
  };
  el('history').addEventListener('pointerdown',e=>{
    if(e.button===0&&e.isPrimary&&e.target.closest('button[data-task]')){
      shelfPress={id:e.pointerId,rows:shelfPress?.rows};
    }
  },true);
  document.addEventListener('pointerup',e=>{
    const press=shelfPress;
    if(press&&press.id===e.pointerId)requestAnimationFrame(()=>{if(shelfPress===press)flush()});
  },true);
  document.addEventListener('pointercancel',e=>{if(shelfPress?.id===e.pointerId)flush()},true);
  window.addEventListener('blur',flush);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()});
}
// Keep only the first unfiltered page available while a search is in progress.
// A renamed, removed or newly selected item must still pass the full row key.
let shelfPageRows=new WeakMap();
function searchHistory(t){
  if(!shelfSearch.has(t))shelfSearch.set(t,[t.title,t.prompt,t.workspace,t.flowName,labels[t.status],
    ...(t.agents||[]).map(a=>names[a])].join(' ').toLowerCase());
  return shelfSearch.get(t);
}
function renderShelf(tasks){
  if(shelfPress){shelfPress.rows=tasks;return}
  const root=el('history'),view=chatState.shelf;
  const query=el('filter-history').value.toLocaleLowerCase().trim(),q=query.split(/\s+/).filter(Boolean);
  const currentKey=view+'\n'+query,reset=chatState.shelfKey!==currentKey;
  if(reset){chatState.shelfKey=currentKey;chatState.visibleRows=shelfPageSize}
  const candidates=view==='trash'?chatState.trash:tasks.filter(t=>!t.deletedAt&&!!t.archived===(view==='archive'));
  const rows=(q.length?candidates.filter(t=>q.every(term=>searchHistory(t).includes(term))):candidates.slice())
    .sort((a,b)=>Number(view==='current'&&!!b.pinned)-Number(view==='current'&&!!a.pinned)||
      Date.parse(b.deletedAt||b.updatedAt||b.createdAt)-Date.parse(a.deletedAt||a.updatedAt||a.createdAt));
  const nextRows=[],present=reset?[]:Array.from(root.children);
  const old=new Map(present.map(e=>[e.shelfKey,e]));
  const nextPage=q.length?null:new WeakMap();
  const windowRows=rows.slice(0,chatState.visibleRows);
  const pinnedFocus=active&&!windowRows.some(t=>t.id===active)&&rows.find(t=>t.id===active);
  if(pinnedFocus)windowRows.unshift(pinnedFocus);
  const focused=root.contains(document.activeElement)?document.activeElement.dataset:null;
  let group;
  for(const [index,t] of windowRows.entries()){
    const stampAt=t.deletedAt||t.updatedAt||t.createdAt;
    const nextGroup=t===pinnedFocus?'当前对话':t.pinned&&view==='current'?'置顶':historyGroup(stampAt);
    if(group!==nextGroup){
      group=nextGroup;
      const key='group-'+nextRows.length+'-'+group,heading=old.get(key)||node('h3',group);
      heading.shelfKey=key;nextRows.push(heading);
    }
    // A background receipt changes a single conversation. Retain other handlers, DOM and focus.
    const rowKey=JSON.stringify([view,t.id===active,t]);
    const prior=old.get(rowKey)||shelfPageRows.get(t);
    if(prior?.shelfKey===rowKey){
      if(nextPage&&index<shelfPageSize)nextPage.set(t,prior);
      nextRows.push(prior);continue;
    }
    const row=node('div','','chat-row'),b=node('button','','chat-select');
    const title=node('span',chatTitle(t));
    if(t.branchOf)title.prepend(chatIcon('branch'));
    b.type='button'; b.dataset.task=t.id;b.dataset.status=t.status;
    b.title=[chatTitle(t),t.prompt!==chatTitle(t)?t.prompt:'',t.agents.map(a=>names[a]).join('、'),t.workspace,'创建 '+stamp(t.createdAt),t.finishedAt?'完成 '+stamp(t.finishedAt):''].filter(Boolean).join('\n');
    const meta=node('small',view==='trash'?'删除于 '+stamp(stampAt).slice(0,-3):
      [labels[t.status],t.agents.length>1?t.agents.length+' 人':names[t.agents[0]],stamp(stampAt).slice(0,-3)].join(' · '));
    b.append(title,meta);
    b.setAttribute('aria-current',String(t.id===active));
    const more=chatButton('more','',e=>conversationMenu(t,e.currentTarget),'chat-row-menu');
    more.title='更多操作';more.setAttribute('aria-label','对话操作');more.setAttribute('aria-haspopup','true');more.dataset.options=t.id;
    b.onclick=()=>{if(t.deletedAt){conversationMenu(t,more);return;} if(showPage('room'))select(t.id);};
    row.oncontextmenu=e=>{e.preventDefault();conversationMenu(t,more);};
    row.shelfKey=rowKey;row.append(b,more);nextRows.push(row);
    if(nextPage&&index<shelfPageSize)nextPage.set(t,row);
  }
  if(nextPage)shelfPageRows=nextPage;
  if(!rows.length)nextRows.push(node('p',q.length?'没有匹配的对话':({current:'开始对话后，记录会保存在这里。',trash:'回收站为空',archive:'暂无归档对话'})[view],'history-empty'));
  if(rows.length>chatState.visibleRows){
    const more=node('button','再看 '+Math.min(shelfPageSize,rows.length-chatState.visibleRows)+' 条 · 共 '+rows.length+' 条','shelf-page');
    more.type='button';more.id='history-more';
    more.onclick=()=>{
      const next=rows[chatState.visibleRows].id;
      chatState.visibleRows+=shelfPageSize;
      renderShelf(tasks);
      Array.from(root.querySelectorAll('.chat-select')).find(b=>b.dataset.task===next)?.focus();
    };
    nextRows.push(more);
  }
  const before=reset?0:root.scrollTop;
  if(!present.length)root.replaceChildren(...nextRows);
  else{
    const keep=new Set(nextRows);
    for(const item of present)if(!keep.has(item))item.remove();
    for(const [i,item] of nextRows.entries())if(root.children[i]!==item)root.insertBefore(item,root.children[i]||null);
  }
  if(root.scrollTop!==before)root.scrollTop=before;
  if(focused?.task||focused?.options){
    const k=focused.task?'task':'options';
    Array.from(root.querySelectorAll('button')).find(b=>b.dataset[k]===focused[k])?.focus({preventScroll:true});
  }
  const toggle=el('toggle-sidebar');
  if(toggle){
    const busyCount=tasks.filter(t=>!t.deletedAt&&['running','queued'].includes(t.status)).length;
    toggle.dataset.busy=busyCount?String(busyCount):'';
    toggle.title=busyCount?`显示或隐藏对话侧栏（${busyCount} 项进行中）`:'显示或隐藏对话侧栏';
  }
}
function conversationMenu(t,anchor){
  const menu=el('chat-menu');
  const actions=t.deletedAt?(t.cleanupPending?[['purge','重试彻底删除','trash']]:[['restore','恢复对话','restore'],['purge','永久删除','trash']]):
    [['rename','重命名','edit'],[t.pinned?'unpin':'pin',t.pinned?'取消置顶':'置顶','pin'],
      ...(!t.id.startsWith('mcp:')?[['branch','创建分支','branch']]:[]),
      [t.archived?'unarchive':'archive',t.archived?'取消归档':'归档','archive'],['delete','移到回收站','trash']];
  menu.replaceChildren(...actions.map(([action,label,icon])=>{
    const b=chatButton(icon,label,()=>{menu.hidePopover();manageConversation(t,action);});
    b.dataset.action=action;
    return b;
  }));
  menu.showPopover();positionChatMenu(menu,anchor);menu.querySelector('button').focus();
}
function confirmChatAction(action,t){
  const dialog=el('chat-dialog'),input=el('chat-title-input'),confirm=el('chat-confirm');
  const [label,detail,ok]={
    rename:['重命名对话','可用新标题或原始任务内容搜索。','保存'],
    experiment:[t.experiment?'继续独立实验？':'在独立副本中实验？',t.experiment?'会依据当前暂存重新验证，必要时再次消耗助手额度。不会安装。':'沿用分支的旧源码与分工，重新调用所选助手并消耗额度。不会改动原目录，也不会安装。','确认实验'],
    extend:['仅为这条对话追加 '+t.extraNeeded+' 次协作？',t.deskReview?'只补做尚未取得有效结论的评估。未变化的源码和问题会复用成功回执，不修改全局上限。':'剩余次数不足以完成当前分工。协作台会核对项目和需求，未变化的成功模块会复用。此次操作不修改全局上限。','追加并继续'],
    delete:['移到回收站？','可以从回收站恢复对话。项目源文件会保留。','移到回收站'],
    purge:['永久删除这条对话？','对话和这条对话的草稿将无法恢复。项目源文件会保留。','永久删除'],
    handoff:['保留现有草稿？','新对话中已有未发送的内容。将交接内容追加到草稿，保留原有附件和项目选择。','追加到草稿']
  }[action];
  el('chat-dialog-title').textContent=label;
  el('chat-dialog-hint').textContent=(action==='delete'||action==='purge'?'“'+chatTitle(t).slice(0,90)+'”\n':'')+detail;
  input.hidden=action!=='rename';input.value=input.hidden?'':chatTitle(t).slice(0,80);
  confirm.textContent=ok;confirm.dataset.action=action;confirm.disabled=false;
  input.oninput=()=>{confirm.disabled=!input.value.trim();};
  input.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')confirm.click();};
  el('chat-cancel').onclick=()=>dialog.close('cancel');
  confirm.onclick=()=>dialog.close('ok');
  dialog.returnValue='';dialog.showModal();
  if(!input.hidden)input.select();else el('chat-cancel').focus();
  return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='ok'?(input.hidden?true:input.value.trim()):null),{once:true}));
}
async function manageConversation(t,action,index){
  if(chatState.pending.has(t.id))return;
  const original=active;
  const data={id:t.id,action};
  if(index!==undefined)data.index=index;
  if(['rename','delete','purge'].includes(action)){
    const choice=await confirmChatAction(action,t);
    if(!choice)return;
    if(action==='rename')data.title=choice;
  }
  chatState.pending.add(t.id);
  try{
    const result=await api('conversation',data);
    chatState.change++;chatState.shelfVersion++;
    const id=action==='branch'?result.id:t.id;
    const gone=action==='delete'||action==='purge';
    recentTasks=recentTasks.filter(item=>item.id!==id);
    chatState.trash=chatState.trash.filter(item=>item.id!==id);
    taskDetails.delete(id);
    if(!gone){
      const {messages,runs,attachments,artifacts,...summary}=result;
      recentTasks.unshift(summary);cacheChatTask(result);
    }else if(action==='delete')chatState.trash.unshift(result);
    if(action==='purge'){
      releaseDraftFiles(drafts.get(id)?.files||[]);drafts.delete(id);
      workspaces.delete(id);chatState.pixelPositions.delete(id);persistChatText(id,'');
    }
    if(action==='branch'&&original===active){
      showShelf('current');select(id);el('prompt').focus();
    }else if(active===id){
      if(gone||action==='archive')select(null);
      else showTask(result);
    }
    fillHistory(recentTasks);
    if(action==='delete')notice('已移到回收站，可在左侧恢复。');
    if(action==='restore')notice('对话已恢复。');
    if(action==='purge')notice('对话已永久删除。');
    refresh();
  }catch(error){notice(error.message);if(action==='purge')await loadTrash();}
  finally{chatState.pending.delete(t.id);}
}
function cacheChatTask(task){
  const current=taskDetails.get(task.id);
  if(current&&current.revision>task.revision)return current;
  if(taskDetails.size>=6&&!taskDetails.has(task.id)){
    const oldest=[...taskDetails.keys()].find(id=>id!==active);
    taskDetails.delete(oldest);
  }
  taskDetails.set(task.id,task);return task;
}
function chatStorage(op){
  try{return op(window.localStorage);}
  catch(error){
    console.warn('本机草稿保存不可用',error.name);
    if(!chatState.draftWarning){chatState.draftWarning=true;notice('本机存储不可用，关闭窗口前请自行保留草稿。');}
    return null;
  }
}
const chatDraftKey=id=>'agent-desk:chat-text:v1:'+(id||'new');
function persistChatText(id,text){
  chatStorage(store=>text?store.setItem(chatDraftKey(id),text):store.removeItem(chatDraftKey(id)));
}
function readChatText(id){return chatStorage(store=>store.getItem(chatDraftKey(id)))||'';}
function commitChatDraft(){
  clearTimeout(chatState.saveTimer);
  const text=el('prompt').value;
  persistChatText(active,text);
  if(text||draftFiles.length||workspaces.has(active))drafts.set(active,{text,files:draftFiles});
  else drafts.delete(active);
}
function updateChatText(){
  const input=el('prompt');
  if(!CSS.supports('field-sizing','content')){input.style.height='auto';input.style.height=Math.min(input.scrollHeight+2,innerHeight*.22)+'px';}
  updatePromptCounter();
  clearTimeout(chatState.saveTimer);
  chatState.saveTimer=setTimeout(commitChatDraft,240);
  validateSource();
}
function addChatText(text,id=active){
  const current=id===active?el('prompt').value:drafts.get(id)?.text||readChatText(id);
  const merged=[current,text].filter(Boolean).join('\n\n');
  if(merged.length>maxPromptLength)throw new Error('原有草稿与新增内容合计超过 48,000 字，请缩短后重试。');
  if(id===active){
    el('prompt').value=merged;
    el('prompt').dispatchEvent(new Event('input',{bubbles:true}));el('prompt').focus();
  }else drafts.set(id,{...drafts.get(id),text:merged,files:drafts.get(id)?.files||[]});
  persistChatText(id,merged);
}
function sourceRequired(prompt){
  if(/^\s*(?:(?:路径|工程目录|项目目录|文件夹|项目|读取|检查|工作区)\s*[：:]?\s*)?[a-z]:[\\/][^<>"|\r\n]+$/im.test(prompt))return false;
  if(/(?:如何|怎么|怎样|教程|示例|举例|新建|从零|假设|通用建议)/.test(prompt)&&!/(?:当前|这个|本地|我的|本机|现有|已有)(?:项目|工程|仓库|代码|源码)/.test(prompt))return false;
  if(/[\x60"“][a-z]:[\\/][^\r\n"”\x60]+["”\x60]|\x60{3}[\s\S]+\x60{3}/i.test(prompt))return false;
  const subject=/(?:当前|本地|这个|现有|我[的们]|本机|已有|当前的|这份|本)(?:的)?(?:项目|工程|源码|仓库|代码库|代码)|构建脚本|项目源码|(?:this|current|existing|local)\s+(?:project|repo(?:sitory)?|codebase)/i;
  const intent=/检查|分析|审查|核查|审计|复核|排查|找出|查看|读取|修复|审阅|review|audit|inspect|debug|check/i;
  return subject.test(prompt)&&intent.test(prompt);
}
function suggestOutput(prompt,missing){
  const box=el('output-choice');
  if(active||missing||imageGeneration()||workspaces.has(null)||el('goal').value!=='execute'
      ||!prompt||/不(?:要|用|需要)|无需|别(?:做|画|生成)|只(?:读|需|要|想)|如何|怎么|教程|示例代码|讲解|解释|提示词/.test(prompt)){
    box.hidden=true;return;
  }
  const image=canExecute('codex')&&modeValue()==='solo'&&/(?:画一|绘制|生成|制作|帮我画|出一张|设计一张).{0,42}(?:插画|图片|图像|海报|概念图|示意图|照片|头像|封面|壁纸)|(?:画|生成)一张.{1,36}$|^生图/.test(prompt);
  const output=/(?:生成|创建|搭建|开发|实现|做一|制作|导出|写一|保存|整理成|转换?成|打包|交付|新建|做个).{0,50}(?:文件|表格|工作簿|网页|网站|应用|页面|看板|小程序|游戏|项目|幻灯片|演示稿|文档|压缩包|excel|word|xlsx?|docx?|html|pptx?|pdf|csv|zip)/i.test(prompt);
  box.hidden=!image&&!output;
  if(box.hidden)return;
  el('create-output').hidden=!!image;el('suggest-image').hidden=!image;
  el('output-note').textContent=image?'需要图片文件？生成后可在这里预览、下载。':'还没有保存位置。可新建独立目录，也可在下方选择文件夹。';
}
function reviewDraft(){
  return !active&&projectSources.deskReview({prompt:el('prompt').value.trim(),attachments:draftFiles,parallel:el('parallel').checked,generation:imageGeneration()?'image':undefined});
}
function validateSource(){
  const current=taskDetails.get(active);
  const workspace=workspaces.get(active)||current?.workspace;
  const files=draftFiles.map(({file})=>file);
  const attachments=[...(current?.attachments??[]),...(current?.messages??[]).flatMap(m=>m.attachments??[]),...files];
  const prompt=el('prompt').value.trim(),goal=current?.goal||el('goal').value;
  const review=reviewDraft();
  el('review-hint').hidden=!review&&!current?.deskReview;
  if(review)el('review-hint').textContent='只读评估 · '+(workspace?'核对所选协作台源码。选中协作台安装目录或 Codex 总目录时使用内置版本。':'按分工提供内置源码节选。')+'不向助手提供目录或对话记录，本机汇总。';
  if(current?.deskReview)el('review-hint').textContent='只读追问 · 完成后每次只问一人，仅提供本次问题和汇总评估。要写文件或添加材料，请新建任务。';
  const edit=projectSources.needsWorkspace({prompt,workspace,attachments,goal,parallel:el('parallel').checked,generation:imageGeneration()?'image':undefined});
  const missing=!current?.deskReview&&!review&&(edit||(!workspace&&!attachments.length&&sourceRequired(prompt)));
  suggestOutput(prompt,missing||review||current?.deskReview);
  const hint=el('source-needed');
  hint.hidden=!missing;
  if(missing){
    hint.querySelector('div').textContent=edit?'选择要修改的项目':'先提供要检查的工程';
    hint.querySelector('p').textContent=edit?(attachments.length?'已收到参考图。截图可供分析，修改界面还需要源码。':'需要项目源码，选择文件夹或上传工程压缩包。'):'选择本机项目文件夹，或拖入文件夹、ZIP 或源码。材料就绪后再发送。';
    el('source-advice').hidden=!!active||!edit||!attachments.length;
    el('source-advice').textContent=modeValue()==='team'?'仅让主助手看图分析':'仅看图分析';
  }
  const archive=el('archive-hint');
  const isArchive=files.some(projectSources.archive);
  const canCopy=!active&&!imageGeneration()&&!workspace&&!!projectSources.projectArchive(files);
  archive.hidden=!isArchive;
  el('archive-copy').hidden=!canCopy||goal!=='execute';
  archive.querySelector('span').textContent=!isArchive?'':canCopy&&goal==='project'?
    '将从压缩包创建独立可编辑工程。原件与参考图保持不变。':canCopy&&goal==='execute'?
    '当前压缩包仅作参考。要直接修改其中的源码，可以先建立工程副本。':'压缩包解包后仅作参考。导入工程请选择完整项目交付，留空目录，提供一份压缩包，可另附参考图。';
  if(!active&&(draftFiles.length||workspaces.has(null))&&el('web-contract').value===webContract){el('web-contract').value='';updateModulePlan();}
  return missing;
}
function imageGeneration(){return el('generate-image').getAttribute('aria-pressed')==='true';}
function toggleImageMode(on){
  el('generate-image').setAttribute('aria-pressed',String(on));
  el('image-hint').hidden=!on;
  if(on){
    chatState.previousGoal=el('goal').value;
    el('goal').value='project';el('participation').value='solo';selected=['codex'];
    el('prompt').placeholder='描述想生成的画面、尺寸和风格…';
  }else{
    if(chatState.previousGoal&&el('goal').value==='project')el('goal').value=chatState.previousGoal;
    chatState.previousGoal=null;el('prompt').placeholder='输入任务，拖入文件或粘贴截图…';
  }
}
function syncParallel(){
  const image=el('generate-image');
  image.parentElement.hidden=!!active;
  image.disabled=!canExecute('codex');
  if(!active&&imageGeneration()&&(image.disabled||modeValue()!=='solo'||el('goal').value!=='project'||selected[0]!=='codex'))toggleImageMode(false);
  el('image-hint').hidden=!!active||!imageGeneration();
  const team=!active&&modeValue()==='team', project=el('goal').value==='project';
  const parallel=el('parallel');
  if(!active&&(!team||!project))parallel.checked=false;
  el('parallel-option').hidden=!team||!project;
  el('parallel-fields').hidden=!team||!parallel.checked;
  el('team-mode').disabled=parallel.checked;
  parallel.disabled=el('team-mode').checked;
  el('team-settings').hidden=!!active||(!team&&modeValue()!=='smart'&&!selected.includes('workbuddy'));
  el('parallel-option').title=el('team-mode').checked?'请先取消「主助手派活」。':'三位成员同时开发各自模块，随后合并验证。';
  el('team-option').title=parallel.checked?'并行开发时由系统分工。':'由主助手决定是否派活。';
  el('parallel-starter').hidden=parallel.checked;
  el('parallel-starter').disabled=!agentOrder.every(canExecute);
  el('parallel-starter').title=el('parallel-starter').disabled?'三位助手都需可用且允许项目执行。':'预填独立网页的三份文件清单，并使用本机初检';
  el('room-workspace').classList.toggle('planning',team&&parallel.checked);
  if(team&&parallel.checked)updateModulePlan();
}
const webPlan={codex:['engine.js'],antigravity:['index.html','style.css','app.js'],workbuddy:['storage.js','README.md']};
const webContract='新建离线网页，不联网，可双击 index.html 打开。依次加载 engine.js、storage.js、app.js，使用普通脚本。统一状态 {version:1,items:[{id,title,...}]}，业务附加字段由逻辑层提供默认值。engine.js 提供 window.DeskLogic.initial() 返回示例状态、validate(item,state) 返回错误字符串或空串、derive(state) 返回统计对象。storage.js 提供 window.DeskStore.load(seed) 返回状态、save(state) 成功无返回且失败抛错、csv(rows) 将二维数组转为 CSV 字符串。app.js 调用上述接口，处理错误。需求已给接口时以需求为准。';
function modulePlanDraft(){
  const files=Object.fromEntries(agentOrder.map(a=>[a,el('module-'+a).value.split(/[,，、;；\n]/).map(s=>s.trim().replaceAll('\\','/')).filter(Boolean)]));
  const entries=Object.values(files).flat();
  if(!entries.length)return {count:0};
  if(!agentOrder.every(a=>files[a].length))return {error:'请填齐三份文件清单，或清除清单改用自动检测。'};
  const seen=[];
  for(const path of entries){
    if(path.length>400||path.split('/').some(p=>!p||p.startsWith('.')||/[. ]$|[<>:"|?*\x00-\x1f]/.test(p)))return {error:'请使用项目内的相对文件名 · '+path};
    const key=path.normalize('NFC').toLowerCase();
    if(seen.some(s=>s===key||s.startsWith(key+'/')||key.startsWith(s+'/')))return {error:'文件范围冲突 · '+path};
    seen.push(key);
  }
  return {files,count:entries.length};
}
function updateModulePlan(){
  const {count,error,files}=modulePlanDraft();
  const templateFits=agentOrder.every(a=>JSON.stringify(files?.[a])===JSON.stringify(webPlan[a]));
  el('web-contract').disabled=el('web-contract').value===webContract&&!templateFits;
  el('web-contract').title=el('web-contract').disabled?'文件范围变化，网页模板中的默认接口将不会发送。清除清单后可重新填写。':'';
  el('module-feedback').textContent=error||'';
  el('scope-count').textContent=(error?'请检查':count?count+' 个文件':'自动检测冲突')+(!el('web-contract').disabled&&el('web-contract').value.trim()?' · 已约定接口':'');
  el('parallel-preview').textContent=el('local-check').checked?
    '预计 3 次调用 · 三人并行，合并前检查语法与结构。业务功能需另行验证。':
    '预计至少 5 次调用 · 三人并行，主助手集成测试，另一人独立复核。返修会增加用量。';
}
function setModuleFiles(values){
  for(const a of agentOrder)el('module-'+a).value=(values[a]||[]).join('、');
  if(values===webPlan&&!workspaces.has(null)&&!draftFiles.length&&!el('web-contract').value.trim())el('web-contract').value=webContract;
  if(!Object.keys(values).length)el('web-contract').value='';
  updateModulePlan();syncComposerState();
}
function startWebTeam(){
  if(imageGeneration())toggleImageMode(false);
  el('participation').value='team';el('goal').value='project';
  selected=['codex','antigravity','workbuddy'];
  el('team-mode').checked=false;el('parallel').checked=true;el('local-check').checked=true;
  if(!agentOrder.some(a=>el('module-'+a).value.trim()))setModuleFiles(webPlan);
  roster();el('prompt').focus();
}
function parallelPrompt(){
  const details=el('parallel-plan').value.trim();
  const {files}=modulePlanDraft();
  const defaults={codex:'业务逻辑',antigravity:'页面与交互',workbuddy:'数据读写与文档'};
  const shared=el('web-contract').disabled?'':el('web-contract').value.trim();
  if(!details&&!files&&!shared)return {};
  const clauses=details.split(/[，,；;\n。]+/).map(s=>s.trim()).filter(Boolean);
  const plan=Object.fromEntries(selected.map(a=>{
    const match=clauses.filter(x=>x.toLowerCase().includes(a)||a==='antigravity'&&x.includes('反重力'));
    return [a,match.length?match.join('，'):details?'根据下列总分工执行自己负责的独立部分，不得改动他人模块。\n'+details:defaults[a]];
  }));
  const modules=files?selected.map(agent=>({agent,title:plan[agent].slice(0,65),brief:plan[agent],files:files[agent]})):undefined;
  const contract=files?'\n独占文件\n'+selected.map(a=>names[a]+' · '+files[a].join('、')).join('\n'):'';
  return {parallelPlan:plan,modules,suffix:'\n\n模块分工\n'+(details||selected.map(a=>names[a]+' 负责'+plan[a]).join('，'))+contract+(shared?'\n共享接口\n'+shared:'')};
}
function syncChatPanels(){
  const room=el('room-workspace');
  for(const [type,width,button] of [['history',720,'toggle-sidebar'],['inspector',1100,'toggle-inspector']]){
    const open=matchMedia('(max-width: '+width+'px)').matches?room.classList.contains('show-'+type):!room.classList.contains('hide-'+type);
    el(button).setAttribute('aria-expanded',String(open));
  }
}
function closeChatPanels(){
  el('room-workspace').classList.remove('show-history','show-inspector');
  el('panel-scrim').hidden=true;syncChatPanels();
}
function toggleChatPanel(type){
  const room=el('room-workspace');
  const overlay=matchMedia(type==='history'?'(max-width: 720px)':'(max-width: 1100px)').matches;
  if(!overlay){
    room.classList.toggle('hide-'+type);
    el(type==='history'?'toggle-sidebar':'toggle-inspector').setAttribute('aria-expanded',String(!room.classList.contains('hide-'+type)));
    if(!room.classList.contains('hide-'+type))deskMotion.appear(document.querySelector(type==='history'?'.sidebar':'.inspector'),-3);
    return;
  }
  const open=!room.classList.contains('show-'+type);
  closeChatPanels();
  if(open){room.classList.add('show-'+type);el('panel-scrim').hidden=false;deskMotion.appear(document.querySelector(type==='history'?'.sidebar':'.inspector'),-3);}
  syncChatPanels();
}
// The blueprint is a view of the selected conversation. Its code and CSS load on first use.
const deskBlueprint=(()=>{
  let task=null,pending=[],turn=0,instance=null,resources=null,savedTop=0,permissionKey='';
  const panel=()=>el('blueprint-panel'),toggle=()=>el('blueprint-toggle');
  const content=()=>document.querySelector('main > .content');
  function load(){
    if(resources)return resources;
    const css=node('link');
    css.rel='stylesheet';css.href='blueprint.css';
    const ready=new Promise((resolve,reject)=>{
      css.onload=resolve;
      css.onerror=()=>reject(Error('样式加载失败，请重试。'));
      document.head.append(css);
    });
    let timeout;
    const limit=new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('加载超时，请重试。')),6000)});
    resources=Promise.race([Promise.all([import('./blueprint.js'),import('./blueprint-facts.js'),ready]),limit])
      .then(([ui])=>ui)
      .catch(error=>{css.remove();resources=null;throw error})
      .finally(()=>clearTimeout(timeout));
    return resources;
  }
  function close(focus=false){
    ++turn;
    if(!panel()||panel().hidden)return;
    instance?.destroy();instance=null;
    panel().hidden=true;panel().replaceChildren();panel().removeAttribute('aria-busy');
    content().inert=false;
    toggle().setAttribute('aria-expanded','false');
    toggle().querySelector('span').textContent='协作蓝图';
    el('thread-scroll').scrollTop=savedTop;
    if(focus)toggle().focus({preventScroll:true});
  }
  function fail(error){
    console.error('协作蓝图',error);close(true);
    notice('无法打开协作蓝图。'+error.message);
  }
  async function open(){
    if(!task||task.id!==active)return;
    closeChatPanels();
    const id=active,n=++turn;
    savedTop=el('thread-scroll').scrollTop;
    content().inert=true;
    toggle().setAttribute('aria-expanded','true');
    toggle().querySelector('span').textContent='返回对话';
    panel().hidden=false;panel().setAttribute('aria-busy','true');
    panel().textContent='正在打开协作蓝图…';
    try{
      const ui=await load();
      if(turn!==n||active!==id||task?.id!==id)return;
      panel().removeAttribute('aria-busy');
      instance=ui.mount(panel(),{close,latest:()=>task});
      instance.update(task,pending);
    }catch(error){
      if(turn===n)fail(error);
      else console.warn('已关闭的蓝图未能完成加载',error);
    }
  }
  function update(next){
    if(task?.id!==next?.id)close();
    task=next;
    toggle().hidden=!task;
    if(instance)try{instance.update(task,pending)}catch(error){fail(error)}
  }
  function permissions(list=[]){
    const next=list.map(({taskId,agent,expiresAt})=>({taskId,agent,expiresAt}));
    const key=JSON.stringify(next);
    if(key===permissionKey)return;
    pending=next;permissionKey=key;
    if(instance)update(task);
  }
  function init(){
    toggle().onclick=()=>panel().hidden?open():close(true);
    document.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||e.isComposing||e.defaultPrevented||panel().hidden||document.querySelector('dialog[open]'))return;
      if(!panel().contains(e.target)&&e.target!==toggle()&&e.target!==document.body)return;
      e.preventDefault();e.stopPropagation();
      if(!instance?.back())close(true);
    },true);
  }
  return {init,update,permissions,close};
})();

function initChat(){
  deskBlueprint.init();
  keepShelfTarget();
  for(const limit of [720,1100])matchMedia('(max-width: '+limit+'px)').addEventListener('change',closeChatPanels);
  syncChatPanels();
  for(const item of document.querySelectorAll('[data-icon]'))item.prepend(chatIcon(item.dataset.icon));
  el('prompt').value=readChatText(null);
  updateChatText();
  el('prompt').addEventListener('input',updateChatText);
  el('prompt').addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229||e.key!=='Enter'||e.shiftKey||e.altKey)return;
    e.preventDefault();
    if(!el('send').disabled)el('composer').requestSubmit();
  });
  window.addEventListener('pagehide',commitChatDraft);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)commitChatDraft();});
  el('toggle-sidebar').onclick=()=>toggleChatPanel('history');
  el('toggle-inspector').onclick=()=>toggleChatPanel('inspector');
  el('panel-close').onclick=()=>toggleChatPanel('inspector');
  el('connection-slot').append(el('agent-map'));
  el('toggle-inspector').setAttribute('aria-expanded','false');
  const art=el('home-traces');
  // All 54 curves share two inks. Group neighbouring strokes into opacity bands.
  for(let layer=0;layer<2;layer++)for(let band=0;band<27;band+=6){
    const p=document.createElementNS(art.namespaceURI,'path'),end=Math.min(27,band+6);
    const curves=[];
    for(let i=band;i<end;i++){
      const u=i/26;
      curves.push(layer===0?
        'M 0 '+(83+14*u)+' C 100 '+(29+112*u)+' 143 '+(157-90*u)+' 223 '+(70+5*u)+' S 335 '+(-20+168*u)+' 456 '+(50+34*u):
        'M 0 '+(94-25*u)+' C 118 '+(186-58*u)+' 124 '+(-22+85*u)+' 218 '+(59+19*u)+' S 359 '+(164-78*u)+' 456 '+(35+46*u));
    }
    const mid=(band+end-1)/52;
    p.setAttribute('d',curves.join(' '));p.setAttribute('opacity',String(layer?0.49-0.32*mid:0.82-0.47*mid));
    p.setAttribute('stroke',layer?'url(#wave-soft)':'url(#wave-ink)');art.append(p);
  }
  drawActivityWaves(el('live-wave'));
  el('panel-scrim').onclick=closeChatPanels;
  el('close-models').onclick=()=>{el('model-config').open=false;};
  document.addEventListener('pointerdown',e=>{
    const config=el('model-config');
    if(config.open&&(!config.contains(e.target)||e.target===config))config.open=false;
  });
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229||document.querySelector('dialog[open]'))return;
    if(e.key==='Escape'){el('model-config').open=false;closeChatPanels();}
    if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='i'&&!document.body.classList.contains('compact')){
      e.preventDefault();newTask();
    }
  });
  for(const b of document.querySelectorAll('[data-shelf]'))b.onclick=()=>showShelf(b.dataset.shelf);
  el('filter-history').oninput=()=>fillHistory(recentTasks);
  el('thread-options').onclick=()=>{const task=taskDetails.get(active);if(task)conversationMenu(task,el('thread-options'));};
  el('jump-team').onclick=()=>{
    deskBlueprint.close();
    const panel=el('team-insights');
    if(panel.hidden)return;
    panel.open=true;el('team-caption').focus({preventScroll:true});
    const top=el('modules').hidden?panel:el('modules');
    const region=el('thread-scroll');
    const fits=panel.getBoundingClientRect().bottom-top.getBoundingClientRect().top<=region.clientHeight-12;
    (fits?top:panel).scrollIntoView({block:'start'});
  };
  el('import-menu').addEventListener('toggle',e=>{if(e.newState==='open')positionChatMenu(el('import-menu'),el('more-attachments'));});
  el('import-menu').onclick=e=>{if(e.target.closest('button'))el('import-menu').hidePopover();};
  el('source-project').onclick=()=>el('set-workspace').click();
  el('source-advice').onclick=()=>{
    if(active||el('source-advice').hidden)return;
    if(modeValue()==='team'){
      el('participation').value='solo';selected=selected.slice(0,1);
    }
    el('goal').value='answer';roster();el('prompt').focus();
  };
  el('archive-copy').onclick=()=>{
    if(active||workspaces.has(null)||el('archive-copy').hidden)return;
    el('goal').value='project';roster();el('prompt').focus();
  };
  el('create-output').onclick=()=>{
    if(active||workspaces.has(null))return;
    el('goal').value='project';roster();el('prompt').focus();
  };
  el('suggest-image').onclick=()=>{if(!active&&canExecute('codex')&&!imageGeneration())el('generate-image').click();};
  el('source-upload').onclick=()=>el('add-attachment').click();
  el('unset-workspace').onclick=()=>{workspaces.delete(active);syncWorkspace();if(!active)roster();notice();};
  el('parallel').onchange=roster;
  el('local-check').onchange=roster;
  el('parallel-starter').onclick=startWebTeam;
  el('module-clear').onclick=()=>setModuleFiles({});
  el('module-template').onclick=()=>setModuleFiles(webPlan);
  el('web-contract').oninput=updateModulePlan;
  for(const a of agentOrder)el('module-'+a).oninput=()=>{updateModulePlan();syncComposerState();};
  el('unarchive-active').onclick=()=>{const item=taskDetails.get(active);if(item)manageConversation(item,'unarchive');};
  el('generate-image').onclick=()=>{toggleImageMode(!imageGeneration());roster();el('prompt').focus();};
  const scroll=el('thread-scroll');
  el('latest').onclick=()=>{scroll.scrollTop=scroll.scrollHeight;};
  scroll.onscroll=()=>{el('latest').hidden=!active||bottomGap()<80;};
  window.addEventListener('resize',()=>{
    if(!document.body.classList.contains('compact'))updateChatText();
    if(innerWidth>1100)closeChatPanels();
  });
  el('prompt').focus();
  deskMotion.init();
}
function bottomGap(){
  const root=el('thread-scroll');return root.scrollHeight-root.scrollTop-root.clientHeight;
}
function resetChatSurface(id){
  deskBlueprint.update(null);
  closeChatPanels();
  deskMotion.stop(document.querySelector('#composer .compose-box'));
  deskMotion.stop(el('thread-scroll'));
  const group=el('module-activity');
  if(group.parentElement===el('transcript'))el('live-reply').after(group);
  if(active!==id&&active)chatState.pixelPositions.set(active,bottomGap()<64?'bottom':el('thread-scroll').scrollTop);
  if(chatState.scrollFrame)cancelAnimationFrame(chatState.scrollFrame.id);
  chatState.scrollFrame=null;chatState.scrollId=null;
  el('thread-scroll').style.removeProperty('--reading-tail');
  if(chatState.jump?.id!==id)chatState.jump=null;
  el('chat-location').textContent=id?chatTitle(recentTasks.find(t=>t.id===id)):'新对话';
  for(const name of ['chat-meta','module-activity','thread-options','jump-team','team-insights','latest','task-progress','run-log','branch-parent','input-summary','modules','team-cost','artifacts','taskActions','archive-banner'])el(name).hidden=true;
  resetModuleReplay();
  placeLiveReply();
  el('team-insights').open=false;
  el('run-log').open=false;
  el('model-config').open=false;
  el('budget').hidden=true;
  if(id){el('heading').textContent='协作记录';el('subtitle').textContent='读取对话中…';}
  releasePreviews();
}
function displayChatTask(t,stick,anchor,ending=false){
  el('thread-options').hidden=false;
  el('chat-location').textContent=chatTitle(t);
  el('chat-location').title=chatTitle(t);
  el('run-log').hidden=!t.runs?.length&&!t.plan;
  el('branch-parent').hidden=!t.branchOf;
  if(t.branchOf){
    const source=recentTasks.find(x=>x.id===t.branchOf);
    el('branch-parent').replaceChildren(chatIcon('branch'),document.createTextNode(source?'来自 '+chatTitle(source):'来自其他对话的分支'));
    el('branch-parent').disabled=!source;
    el('branch-parent').onclick=()=>select(t.branchOf);
  }
  el('taskActions').hidden=!['queued','running'].includes(t.status);
  el('input-summary').hidden=!t.inputSummary;
  el('input-summary').textContent=typeof t.inputSummary==='string'?t.inputSummary:t.inputSummary?.text||'';
  el('chat-meta').hidden=false;
  el('chat-meta').textContent=[t.pausing?'暂停中':labels[t.status],t.elapsed&&t.status!=='running'?teamTime(t.elapsed):''].filter(Boolean).join(' · ');
  el('chat-meta').title=el('subtitle').textContent+' · '+el('budget').textContent;
  renderModuleActivity(t);
  placeLiveReply(t);
  renderTeamInsights(t);
  showArtifacts(t);
  const first=chatState.scrollId!==t.id;
  chatState.scrollId=t.id;
  const saved=chatState.pixelPositions.get(t.id);
  const root=el('thread-scroll');
  if((first||!el('taskActions').hidden)&&root.style.getPropertyValue('--reading-tail'))root.style.removeProperty('--reading-tail');
  if(first)updateChatText();
  if(first&&submitting?.id!==null)deskMotion.fade(root,170);
  // Closing the run controls enlarges the viewport. At the bottom the browser
  // clamps scrollTop before the next frame, even if the reply itself did not move.
  // Reserve only the missing space for this reply, never a collapsed document.
  if(ending&&anchor>0&&anchor>root.scrollHeight-root.clientHeight){
    const end=root.firstElementChild.getBoundingClientRect().bottom-root.getBoundingClientRect().top+root.scrollTop;
    const missing=Math.ceil(anchor+root.clientHeight-end);
    if(missing>0&&missing<=80){
      root.style.setProperty('--reading-tail',missing+'px');
      root.scrollTop=anchor;
    }
  }
  let position=root.scrollTop;
  // Several receipts can arrive before paint. Keep pending initial restoration
  // but do not let an earlier bottom-follow move a later pinned member.
  const pending=chatState.scrollFrame;
  if(pending)cancelAnimationFrame(pending.id);
  const initial=first||!!(pending?.initial&&pending.position===position);
  // A live paragraph can wrap in the same turn as its receipt. Follow it in
  // this layout, so the first visible frame and the next frame already agree.
  if(stick&&anchor==null&&!el('live-reply-text').hidden&&active===t.id&&
     !(initial&&typeof saved==='number')&&chatState.jump?.id!==t.id&&!document.body.classList.contains('compact')){
    const bottom=root.scrollHeight-root.clientHeight;
    if(position<bottom){root.scrollTop=bottom;position=root.scrollTop}
  }
  const id=requestAnimationFrame(()=>{
    chatState.scrollFrame=null;
    if(active!==t.id||document.body.classList.contains('compact'))return;
    if(chatState.jump?.id===t.id){
      const target=el(chatState.jump.item);
      if(target){
        if(target.closest('#run-log'))el('run-log').open=true;
        if(target.tagName==='DETAILS')target.open=true;
        target.scrollIntoView({block:'center'});target.classList.add('chat-located');
        setTimeout(()=>target.classList.remove('chat-located'),1700);
      }else notice('该记录已不在当前对话中。');
      chatState.jump=null;
    }else if(initial&&typeof saved==='number'&&root.scrollTop===position)root.scrollTop=saved;
    else if(anchor!=null){
      // Do not race wheel or keyboard scrolling after a render.
      if(root.scrollTop===position)root.scrollTop=anchor;
    }else if((initial||stick)&&root.scrollTop===position)root.scrollTop=root.scrollHeight;
    el('latest').hidden=bottomGap()<80;
  });
  chatState.scrollFrame={id,initial,position};
}
function releasePreviews(){
  for(const ctrl of chatState.reads.values())ctrl.abort();
  chatState.reads.clear();
  for(const url of chatState.objects)URL.revokeObjectURL(url);
  chatState.objects.clear();chatState.filesSignature='';el('artifacts').replaceChildren();
}
async function artifactBlob(file,signal){
  const url=new URL(file.url,location.href);
  const scope=new URL('api/',location.href);
  if(url.origin!==scope.origin||!url.pathname.startsWith(scope.pathname)||url.username||url.password)throw new Error('产物地址不在当前会话的本机服务中。');
  const response=await fetch(url,{headers:{'X-Agent-Desk':'local'},signal,redirect:'error'});
  if(!response.ok)throw new Error('无法读取 '+file.name+'，文件可能已修改或移走。请打开项目核对最新版。');
  return response.blob();
}
async function downloadArtifact(file){
  try{
    const blob=await artifactBlob(file,AbortSignal.timeout(30000)),url=URL.createObjectURL(blob);
    const link=node('a');link.download=file.name;link.href=url;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(error){notice(error.message);}
}
function showArtifacts(t){
  const files=t.artifacts||[],key=JSON.stringify(files);
  if(chatState.filesSignature===key)return;
  releasePreviews();chatState.filesSignature=key;
  el('artifacts').hidden=!files.length;
  for(const file of files){
    const row=node('article','','artifact');
    if(!file.url){row.append(node('span',file.name+' · 仅有名称，未取得文件'));el('artifacts').append(row);continue}
    const b=chatButton('download',file.name,()=>downloadArtifact(file));b.title=file.bundle?'仅含这些改动，不含其他项目文件\n'+file.parts.map(x=>x.path).join('\n'):'下载 '+file.name;
    row.append(b);el('artifacts').append(row);
    if(!/^image\/(?:png|webp|jpeg|gif|avif)$/i.test(file.mime))continue;
    row.append(node('small',file.origin==='codex-session'?'✓ 已比对本次 Codex 生图原件':'已回读图片文件 · 未核对生图来源'));
    const ctrl=new AbortController();chatState.reads.set(row,ctrl);
    artifactBlob(file,AbortSignal.any([ctrl.signal,AbortSignal.timeout(30000)])).then(blob=>{
      if(!row.isConnected||ctrl.signal.aborted)return;
      const img=node('img'),url=URL.createObjectURL(blob);chatState.objects.add(url);
      img.alt=file.name;img.hidden=true;
      img.onerror=()=>{img.replaceWith(node('small','图片暂时无法预览，可下载原件。'));};
      img.onload=()=>{
        if(!row.isConnected||active!==t.id)return;
        // Recheck after decoding, before the image changes the scroll range.
        const follow=bottomGap()<80,view=el('thread-scroll');
        img.hidden=false;
        if(follow)view.scrollTop=view.scrollHeight;
      };
      row.prepend(img);img.src=url;
    }).catch(error=>{if(!ctrl.signal.aborted)row.append(node('small',error.message));})
      .finally(()=>chatState.reads.delete(row));
  }
}
function chatMessageActions(article,task,message,index){
  if(!['answer','user','peer'].includes(message.kind))return;
  const actions=node('div','','chat-message-actions');
  let copyReset=0;
  const copy=chatButton('copy','复制',async()=>{
    try{
      await navigator.clipboard.writeText(message.kind==='user'?message.text:readable(message.text));
      clearTimeout(copyReset);
      copy.dataset.copied='true';
      copy.replaceChildren(chatIcon('check'),document.createTextNode('已复制'));
      deskMotion.appear(copy,-2,135);
      copyReset=setTimeout(()=>{
        delete copy.dataset.copied;
        copy.replaceChildren(chatIcon('copy'),document.createTextNode('复制'));
      },1800);
    }
    catch(error){notice('复制失败，请手动选择消息。'+error.message);}
  });
  actions.append(copy);
  if(index>=0&&!task.id.startsWith('mcp:')){
    const branch=chatButton('branch','从这里分支',()=>manageConversation(task,'branch',index));
    branch.dataset.branchIndex=index;actions.append(branch);
  }
  article.append(actions);
}
