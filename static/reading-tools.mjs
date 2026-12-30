import { ReadingHistory } from './reading-history.mjs';

export function initReadingTools(a) {
  const $=id=>document.getElementById(id), history=new ReadingHistory();
  let navigating=false, secondary=null, loadTask=null, renderTask=null, epoch=0, objectUrl=null;
  const toolbar=document.createElement('div');toolbar.className='reading-tools';
  toolbar.innerHTML='<button class="btn" id="rh-back" disabled>← 읽던 위치</button><button class="btn" id="rh-forward" disabled>앞으로 →</button><button class="btn" id="rm-open">북마크·질문</button><button class="btn" id="pin-current">그림·표 고정</button><button class="btn" id="compare-open">논문 / SI 나란히</button>';
  document.querySelector('#reader .rd-bar').after(toolbar);
  const dock=document.createElement('aside');dock.className='reading-dock';dock.hidden=true;
  dock.innerHTML='<header><strong id="reading-dock-title"></strong><button class="btn" id="reading-dock-close" aria-label="보조 읽기 닫기">닫기</button></header><div id="reading-dock-content"></div>';
  document.querySelector('#reader .rd-well').append(dock);
  const position=()=>a.current() && a.pages().length ? {id:a.current().id,r:$('pages-scroll').scrollTop/Math.max(1,$('pages-scroll').scrollHeight)} : null;
  const buttons=()=>{$('rh-back').disabled=!history.back.length;$('rh-forward').disabled=!history.forward.length;};
  const record=()=>{if(!navigating){history.record(position());buttons();}};
  const move=async direction=>{
    const target=history.move(direction,position());if(!target)return;
    navigating=true;
    try {
      if(a.current()?.id!==target.id){const p=a.papers().find(p=>p.id===target.id);if(!p)throw Error('서재에 없는 논문입니다');if(!await a.open(p))return;}
      $('pages-scroll').scrollTop=target.r*$('pages-scroll').scrollHeight;
    } catch(e){a.toast(e.message,true);} finally{navigating=false;buttons();}
  };
  $('rh-back').onclick=()=>move(-1);$('rh-forward').onclick=()=>move(1);
  const dispose=()=>{epoch++;renderTask?.cancel();renderTask=null;loadTask?.destroy();loadTask=null;secondary=null;if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}};
  const show=(title)=>{dispose();$('reading-dock-title').textContent=title;dock.hidden=false;document.querySelector('#reader .rd-well').classList.add('reading-split');a.hideInspector();};
  $('reading-dock-close').onclick=()=>{dispose();dock.hidden=true;document.querySelector('#reader .rd-well').classList.remove('reading-split');$('reading-dock-content').replaceChildren();};
  async function pin(blob,label) {
    show(label);objectUrl=URL.createObjectURL(blob);
    $('reading-dock-content').innerHTML='<p class="reading-hint">본문을 스크롤해도 이 그림은 유지됩니다.</p><img class="reading-pinned" alt="고정한 그림 또는 표">';
    $('reading-dock-content').querySelector('img').src=objectUrl;
  }
  $('pin-current').onclick=()=>{a.capture();a.toast('고정할 그림·표 영역을 드래그한 뒤 ‘고정 보기’를 누르세요.');};
  const dialog=document.createElement('dialog');dialog.className='reading-dialog';document.body.append(dialog);
  async function marks() {
    const p=a.current();if(!p)return;
    const pid=p.id,page=a.page();
    dialog.innerHTML=`<header><h3>북마크·미해결 질문 · ${a.esc(p.title)}</h3><button class="btn" data-close>닫기</button></header><form id="rm-form"><label>분류<select id="rm-kind"><option>다시 읽기</option><option>이해 안 됨</option><option>실험에 참고</option></select></label><label>쪽<input id="rm-page" type="number" min="1" max="${a.pages().length}" value="${page}" required></label><label>메모 / 질문<textarea id="rm-text" maxlength="4000" placeholder="이 조건에서 선택도가 증가하는 이유는?"></textarea></label><button class="btn primary" type="submit">현재 논문에 저장</button></form><label><input type="checkbox" id="rm-unresolved">미해결만 보기</label><p id="rm-message" role="status"></p><div id="rm-list"></div>`;
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.showModal();
    let state;
    const draw=()=>{
      const entries=state.items.filter(m=>!$('rm-unresolved').checked||!m.resolved);
      $('rm-list').innerHTML=entries.map((m,i)=>`<article class="reading-mark"><button class="btn" data-jump="${i}">${m.page}쪽 · ${a.esc(m.kind)}</button><p>${a.esc(m.text)||'메모 없음'}</p><div class="reading-mark-actions"><button class="btn" data-resolve="${i}">${m.resolved?'해결 취소':'해결 완료'}</button><button class="btn" data-delete="${i}">삭제</button></div></article>`).join('')||'<p>표시할 북마크가 없습니다.</p>';
      $('rm-list').querySelectorAll('[data-jump]').forEach(b=>b.onclick=async()=>{dialog.close();if(a.current()?.id!==pid&&!await a.open(p))return;a.go(entries[+b.dataset.jump].page);});
      $('rm-list').querySelectorAll('[data-resolve]').forEach(b=>b.onclick=()=>save(state.items.map(m=>m.id===entries[+b.dataset.resolve].id?{...m,resolved:!m.resolved}:m)));
      $('rm-list').querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>save(state.items.filter(m=>m.id!==entries[+b.dataset.delete].id)));
    };
    const save=async items=>{
      dialog.querySelectorAll('button').forEach(b=>b.disabled=true);
      try {state=await a.pj(`/api/papers/${pid}/reading-marks`,{items,revision:state.revision},'PUT');$('rm-message').textContent='저장됨';draw();return true;}
      catch(e){$('rm-message').textContent=e.message+' 입력 내용은 유지됩니다.';return false;}
      finally {dialog.querySelectorAll('button').forEach(b=>b.disabled=false);}
    };
    $('rm-form').onsubmit=async e=>{e.preventDefault();if(!state)return;if(await save([...state.items,{id:crypto.randomUUID(),page:+$('rm-page').value,kind:$('rm-kind').value,text:$('rm-text').value,resolved:false}]))$('rm-text').value='';};
    $('rm-unresolved').onchange=()=>state&&draw();
    try {state=await a.api(`/api/papers/${pid}/reading-marks`);if(dialog.open)draw();}catch(e){$('rm-message').textContent=e.message;}
  }
  $('rm-open').onclick=marks;
  $('compare-open').onclick=async()=>{
    const current=a.current();if(!current)return;
    show('나란히 읽기');const token=epoch;
    const papers=a.papers();
    $('reading-dock-content').innerHTML='<label>논문 검색<input id="side-search" type="search" placeholder="제목으로 좁히기"></label><label>비교할 논문 또는 보충자료<select id="side-source"></select></label><button class="btn" id="side-load">선택한 자료 열기</button><p id="side-error" role="status"></p><div class="side-controls"><button class="btn" id="side-prev" aria-label="보조 PDF 이전 쪽" title="이전 쪽">←</button><label>쪽<input id="side-page" type="number" min="1" value="1"></label><span id="side-total"></span><button class="btn" id="side-next" aria-label="보조 PDF 다음 쪽" title="다음 쪽">→</button><button class="btn" id="side-smaller" aria-label="보조 PDF 축소" title="축소">−</button><button class="btn" id="side-larger" aria-label="보조 PDF 확대" title="확대">＋</button></div><div id="side-scroll"><canvas id="side-canvas"></canvas></div>';
    const sources=papers.map(p=>({label:p.title,url:`/api/papers/${p.id}/pdf`}));
    try {const r=await a.api(`/api/papers/${current.id}/supplements`);if(token!==epoch)return;for(const si of r.items||[])if(si.ext==='.pdf')sources.unshift({label:'SI · '+si.name,url:`/api/papers/${current.id}/supplements/${si.id}/file`});}catch(e){if(token===epoch)$('side-error').textContent=e.message;}
    if(token!==epoch)return;
    let num=1,zoom=1,drawId=0,sourceGeneration=0;
    const draw=async()=>{
      if(!secondary)return;const stamp=++drawId,doc=secondary;
      const old=renderTask;if(old){old.cancel();try{await old.promise;}catch{}}
      try {const pg=await doc.getPage(num);if(stamp!==drawId||token!==epoch)return;
        const viewport=pg.getViewport({scale:1}),width=Math.max(240,$('side-scroll').clientWidth-24);
        const view=pg.getViewport({scale:width/viewport.width*zoom}),canvas=$('side-canvas');
        canvas.width=Math.ceil(view.width);canvas.height=Math.ceil(view.height);
        renderTask=pg.render({canvasContext:canvas.getContext('2d'),viewport:view});await renderTask.promise;
        if(stamp!==drawId||token!==epoch)return;
        $('side-page').value=num;$('side-page').max=doc.numPages;$('side-total').textContent='/ '+doc.numPages;
        $('side-prev').disabled=num<=1;$('side-next').disabled=num>=doc.numPages;
      }catch(e){if(e.name!=='RenderingCancelledException'&&token===epoch)$('side-error').textContent=e.message;}
    };
    const load=async()=>{
      const ticket=++sourceGeneration;
      drawId++;renderTask?.cancel();const oldTask=loadTask;loadTask=null;secondary=null;
      try {await oldTask?.destroy();}catch{}
      if(token!==epoch||ticket!==sourceGeneration)return;
      if(!$('side-source').value){$('side-error').textContent='일치하는 자료가 없습니다.';return;}
      $('reading-dock-title').textContent=$('side-source').selectedOptions[0].textContent;
      $('side-error').textContent='불러오는 중…';num=1;
      const task=a.pdfjs.getDocument({url:$('side-source').value});loadTask=task;
      try {const pdf=await task.promise;if(token!==epoch||loadTask!==task)return;secondary=pdf;$('side-error').textContent='';await draw();}catch(e){if(token===epoch&&loadTask===task)$('side-error').textContent=e.message;}
    };
    const options=()=>{const q=$('side-search').value.toLowerCase();$('side-source').innerHTML=sources.filter(s=>s.label.toLowerCase().includes(q)).map(s=>`<option value="${a.esc(s.url)}">${a.esc(s.label)}</option>`).join('');};
    $('side-search').oninput=options;$('side-source').onchange=load;$('side-load').onclick=load;
    const turn=d=>{if(secondary){num=Math.max(1,Math.min(secondary.numPages,num+d));draw();$('side-scroll').scrollTop=0;}};
    $('side-prev').onclick=()=>turn(-1);$('side-next').onclick=()=>turn(1);
    $('side-page').onchange=()=>{if(secondary){num=Math.max(1,Math.min(secondary.numPages,parseInt($('side-page').value)||1));draw();}};
    $('side-smaller').onclick=()=>{zoom=Math.max(.5,zoom-.25);draw();};$('side-larger').onclick=()=>{zoom=Math.min(3,zoom+.25);draw();};
    options();await load();
  };
  return {record,pin};
}
