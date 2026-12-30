import {test} from 'node:test';
import assert from 'node:assert/strict';

// Runs both in the isolated toolbar and in the real studio fixture. Rounded,
 // masked layers rotate around their centre. Include outlines, receive spread
 // and active focus, not just the icon or the layout box of the button.
export function ringProbe(){
  const compact=document.body.classList.contains('compact');
  const number=s=>parseFloat(s)||0;
  const round=n=>Math.round(n*1000)/1000;
  const rect=n=>{const r=n.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom].map(round)};
  const visible=n=>!!n&&n.getClientRects().length>0&&n.getBoundingClientRect().width>0&&getComputedStyle(n).visibility==='visible';
  const alpha=s=>!['transparent','rgba(0, 0, 0, 0)'].includes(s)&&!/, 0\)$/.test(s);
  const spread=s=>{
    const outline=s.outlineStyle==='none'||!alpha(s.outlineColor)?0:Math.max(0,number(s.outlineOffset)+number(s.outlineWidth));
    if(s.boxShadow==='none')return outline;
    const shadows=s.boxShadow.split(/,(?![^()]*\))/).filter(x=>!x.includes('inset')&&!/rgba\([^)]*, 0\)/.test(x));
    return Math.max(outline,...shadows.map(x=>{
      const [dx=0,dy=0,blur=0,size=0]=Array.from(x.matchAll(/(-?[\d.]+)px/g),m=>Number(m[1]));
      return Math.max(Math.abs(dx),Math.abs(dy))+size+blur*1.5;
    }));
  };
  const controls=[],issues=[];
  const selectors=['#toggle-sidebar','#thread-options','#blueprint-toggle','#jump-team','#open-commands','#desk-theme','#monitor','#toggle-inspector','#access-fallback','#hud-expand'];
  for(const selector of selectors){
    const n=document.querySelector(selector);if(!visible(n))continue;
    const [x,y,r,b]=rect(n);
    const hit=document.elementFromPoint((x+r)/2,(y+b)/2);
    controls.push({id:n.id,rect:[x,y,r,b],hit:n.contains(hit)||n.closest('label')?.contains(hit)||false});
    if(x<-.5||y<-.5||r>innerWidth+.5||b>innerHeight+.5||r-x<22)issues.push(n.id+' clipped/undersized');
    if(!controls.at(-1).hit)issues.push(n.id+' covered by '+(hit?.id||hit?.localName));
  }
  const nodes=[...document.querySelectorAll('#connections .agent-node')].map(n=>{
    const mark=n.querySelector('b'),r=mark.getBoundingClientRect(),s=getComputedStyle(mark);
    const bounds=n.getBoundingClientRect(),ns=getComputedStyle(n);
    const cx=r.left+r.width/2,cy=r.top+r.height/2;
    const scale=Math.max(r.width/(mark.offsetWidth||1),r.height/(mark.offsetHeight||1));
    let radius=Math.max(r.width,r.height)/2+scale*spread(s);
    const layers=[];
    for(const part of ['::before','::after']){
      const p=getComputedStyle(mark,part);
      if(['none','normal'].includes(p.content)||p.display==='none'||+p.opacity===0)continue;
      const matrix=new DOMMatrixReadOnly(p.transform==='none'?undefined:p.transform);
      const zoom=Math.max(Math.hypot(matrix.a,matrix.b),Math.hypot(matrix.c,matrix.d));
      const expansion=spread(p);
      const width=number(p.width)+(p.boxSizing==='border-box'?0:number(p.borderLeftWidth)+number(p.borderRightWidth));
      const height=number(p.height)+(p.boxSizing==='border-box'?0:number(p.borderTopWidth)+number(p.borderBottomWidth));
      const dx=number(p.left)+number(s.borderLeftWidth)+width/2-mark.offsetWidth/2+matrix.e;
      const dy=number(p.top)+number(s.borderTopWidth)+height/2-mark.offsetHeight/2+matrix.f;
      const outer=(Math.max(width,height)/2+expansion)*zoom+Math.max(Math.abs(dx),Math.abs(dy));
      radius=Math.max(radius,outer*scale);
      layers.push({part,r:round(outer*scale),animation:p.animationName,opacity:round(+p.opacity)});
    }
    let edge=[cx-radius,cy-radius,cx+radius,cy+radius];
    if(spread(ns)>0){
      const halo=spread(ns);
      edge=[Math.min(edge[0],bounds.left-halo),Math.min(edge[1],bounds.top-halo),Math.max(edge[2],bounds.right+halo),Math.max(edge[3],bounds.bottom+halo)];
    }
    const box=edge.map(round),isVisible=visible(n)&&visible(mark);
    if(isVisible){
      for(let parent=mark.parentElement;parent;parent=parent.parentElement){
        const rule=getComputedStyle(parent);
        if(rule.overflowX==='visible'&&rule.overflowY==='visible')continue;
        const b=parent.getBoundingClientRect();
        if(rule.overflowX!=='visible'&&(edge[0]<b.left-.51||edge[2]>b.right+.51)||
           rule.overflowY!=='visible'&&(edge[1]<b.top-.51||edge[3]>b.bottom+.51))issues.push(n.dataset.agent+' clipped by '+(parent.id||parent.className||parent.tagName));
      }
      if(edge[0]<-.51||edge[1]<-.51||edge[2]>innerWidth+.51||edge[3]>innerHeight+.51)issues.push(n.dataset.agent+' outside viewport');
      const target=document.elementFromPoint(cx,cy);
      if(!n.contains(target))issues.push(n.dataset.agent+' obscured by '+(target?.id||target?.localName));
      for(const control of controls){
        const [x,y,r,b]=control.rect;
        if(Math.min(r,edge[2])-Math.max(x,edge[0])>.5&&Math.min(b,edge[3])-Math.max(y,edge[1])>.5)issues.push('ring overlaps '+control.id);
      }
    }
    return {id:n.dataset.agent,state:n.dataset.ring,phase:n.dataset.ringPhase||'',name:n.getAttribute('aria-label'),
      hit:rect(n),visible:isVisible,edge:box,layers,focus:n.matches(':focus-visible'),focusWidth:Math.max(number(s.outlineWidth),number(ns.outlineWidth)),
      animations:mark.getAnimations({subtree:true}).filter(a=>a.playState==='running').map(a=>a.animationName||a.transitionProperty)};
  });
  const gaps=nodes.slice(1).map((n,i)=>round(n.edge[compact?1:0]-nodes[i].edge[compact?3:2]));
  for(let i=0;i<controls.length;i++)for(let j=i+1;j<controls.length;j++){
    const a=controls[i],b=controls[j],p=a.rect,q=b.rect;
    if(Math.min(p[2],q[2])-Math.max(p[0],q[0])>.51&&Math.min(p[3],q[3])-Math.max(p[1],q[1])>.51)issues.push(a.id+' overlaps '+b.id);
  }
  return {nodes,controls,gaps,issues,compact,width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
    host:rect(document.getElementById('connections')),bar:rect(document.querySelector('.toolbar'))};
}
export function checkRings(info){
  assert.equal(info.nodes.length,3);
  assert.deepEqual(info.nodes.map(n=>n.id),['codex','workbuddy','antigravity']);
  assert.ok(info.nodes.every(n=>n.visible),'three circles not visible at '+info.width);
  assert.ok(info.gaps.every(n=>n>=6),'outer edge separation '+JSON.stringify(info.gaps)+' at '+info.width);
  for(const {id,hit:[x,y,r,b],name} of info.nodes){
    const min=info.compact?44:info.width<=720?36:40;
    assert.ok(r-x>=min-.1&&b-y>=min-.1,id+' hit target '+(r-x)+'×'+(b-y)+' at '+info.width);
    assert.match(name,new RegExp(id+' 详情','i'));
  }
  assert.deepEqual(info.issues,[],JSON.stringify(info));
  const ids=info.controls.map(c=>c.id);
  for(const key of info.compact?['hud-expand']:['toggle-sidebar','open-commands','desk-theme','monitor','toggle-inspector'])assert.ok(ids.includes(key),'Missing '+key);
}
export function registerRingTests(fixture){
  test('顶栏思考环 · 两侧运行、三环接收峰值和窄窗按钮都可达',async t=>{
    const {page,wait,calls,size}=await fixture(t);
    await wait('#connections [data-agent=codex]');
    for(const width of [1440,1000,760,720,520,390,375,350]){
      await page.setViewportSize({width,height:785});
      await page.evaluate(()=>{
        const group=[...document.querySelectorAll('#connections .agent-node')];
        for(const [i,n] of group.entries()){
          n.classList.remove('receiving');n.classList.toggle('active',i!==1);
          n.dataset.ring=i===1?'idle':'running';delete n.dataset.ringPhase;
        }
      });
      const sides=await page.evaluate(ringProbe);checkRings(sides);
      const idle=await page.locator('#connections [data-ring=idle] b').evaluate(mark=>{
        const s=getComputedStyle(mark,'::before');
        return [s.maskImage,s.backgroundImage,s.borderTopStyle,s.borderTopWidth,s.animationName];
      });
      assert.deepEqual(idle,['none','none','solid','1px','none'],'空闲时应保留细框，避免首次绘制不必要的渐变和遮罩');
      const submitted=await page.locator('#connections [data-ring=idle] b').evaluate(mark=>{
        const item=mark.parentElement;item.dataset.ring='done';
        try{
          const s=getComputedStyle(mark,'::before'),dot=getComputedStyle(mark,'::after');
          return [s.maskImage,s.backgroundImage,s.backgroundColor,s.borderTopStyle,s.borderTopWidth,s.borderTopColor,
             dot.backgroundColor,dot.content,s.animationName];
        }finally{item.dataset.ring='idle'}
      });
      assert.deepEqual(submitted,['none','none','rgba(0, 0, 0, 0)','solid','2px','rgb(7, 133, 100)','rgb(7, 133, 100)','""','none'],
        '已完成静态绿环应保留透明中心和实色绿点');
      const fixed=sides.nodes.map(n=>n.hit);
      await page.locator('#connections [data-agent=workbuddy]').hover();
      await page.evaluate(()=>{
        for(const n of document.querySelectorAll('#connections .agent-node')){
          n.dataset.ring='running';n.classList.add('active','receiving');
        }
        for(const a of document.querySelector('#connections').getAnimations({subtree:true})){
          if(a.animationName?.includes('receive')){a.pause();a.currentTime=196}
        }
      });
      const three=await page.evaluate(ringProbe);checkRings(three);
      assert.ok(await page.evaluate(()=>[...document.querySelectorAll('#connections .agent-node b')].every(b=>{
        const turn=Number(getComputedStyle(b,'::before').zIndex);
        return turn>Number(getComputedStyle(b.querySelector('img')).zIndex)&&Number(getComputedStyle(b,'::after').zIndex)>turn;
      })),'旋转层应在同一按钮的静态头像上方，接收脉冲在环外独立绘制');
      assert.deepEqual(three.nodes.map(n=>n.hit),fixed);
      await size();
    }
    assert.equal(calls.length,0);
  });
  test('顶栏思考环 · 键盘聚焦、减效、后台和悬浮切换仍保留原按钮',async t=>{
    const {page,wait,calls}=await fixture(t,{width:390,height:780});
    await wait('#connections [data-agent=codex]');
    await page.focus('#monitor');await page.keyboard.press('Tab');
    const focus=await page.evaluate(ringProbe);checkRings(focus);
    assert.ok(focus.nodes[0].focus&&focus.nodes[0].focusWidth>=1.5);
    await page.evaluate(()=>{
      for(const n of document.querySelectorAll('#connections .agent-node')){n.dataset.ring='running';n.classList.add('active')}
    });
    assert.equal(await page.evaluate(()=>document.querySelector('#connections').getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations===Infinity&&a.playState==='running').length),3);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>document.documentElement.hasAttribute('data-motion-paused'));
    assert.equal(await page.evaluate(()=>document.querySelector('#connections').getAnimations({subtree:true}).filter(a=>a.playState==='running').length),0);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-motion-paused'));
    assert.equal(await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      try{document.dispatchEvent(new Event('visibilitychange'));return document.querySelector('#connections').getAnimations({subtree:true}).filter(a=>a.playState==='running').length}
      finally{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))}
    }),0);
    await page.evaluate(()=>window.setAgentDeskMonitor(true));await wait('.compact #connections [data-agent=codex]');
    for(const [width,height] of [[96,332],[84,240]]){
      await page.setViewportSize({width,height});checkRings(await page.evaluate(ringProbe));
    }
    await page.setViewportSize({width:390,height:780});
    await page.evaluate(()=>window.setAgentDeskMonitor(false));await wait('#connection-slot .agent-node');
    checkRings(await page.evaluate(ringProbe));assert.equal(calls.length,0);
  });
}
