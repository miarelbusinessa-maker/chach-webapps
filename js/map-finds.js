/* Cosmetic map finds. Authenticated catalog/claim only; no coordinates, photos
 * or answers persisted in local storage. Photo prompts are local observation. */
(function(root) {
  "use strict";
  const text=(ru,en)=> (state.lang==="en"?en:ru);
  let state={lang:"ru",items:[],run:"",key:"",busy:false,loaded:false};
  let generation=0, rerender=null, context=null, sheet=null, pending=false;
  function enabled(P,st){return !!(P?.map_finds && P.role && !P.finale && !((P.flags||[]).includes("hide_map") && st<5));}
  function visible(items){return (Array.isArray(items)?items:[]).filter(x=>x&&typeof x.id==="string"&&
    /^[a-z0-9-]{1,40}$/.test(x.id)&&Number.isFinite(x.lat)&&Number.isFinite(x.lng));}
  function setup(P,st,onChange) {
    const valid=enabled(P,st), app=root.Telegram?.WebApp;
    const base=root.ChachaAPI?.apiBase(P);
    const key=valid ? [P.role,st,P.lang,base||"",P._demo?"demo":"real"].join("|") : "";
    rerender=onChange;
    if (!key) {
      if(state.key){generation++;state={lang:P.lang||"ru",items:[],run:"",key:"",busy:false,loaded:false};close();}
      return;
    }
    if(state.key!==key){
      generation++;
      state={lang:P.lang||"ru",items:[],run:"",key,busy:false,loaded:false};
      context={P,st,base,app};close();
    } else context={P,st,base,app};
    if (state.busy||state.loaded) return;
    state.busy=true;
    const token=generation;
    if(P._demo){
      state.items=demoItems(P.role,st);state.run="demo";state.loaded=true;state.busy=false;
      return;   // initial render uses the demo items synchronously
    }
    if (!base||!app?.initData){state.busy=false;return;}
    root.ChachaAPI.getJSON(base,"/api/finds",app.initData).then(data=>{
      if(token!==generation)return;
      state.busy=false;
      if(!data?.ok||typeof data.run!=="string")return;
      state.items=visible(data.items);state.run=data.run;state.loaded=true;
      rerender?.();
    });
  }
  // Demo coordinates are fictional examples; the actual hidden layer only comes from the signed API.
  function demoItems(role,st){
    const en=state.lang==="en", item=(id,lat,lng,hidden,kind,prompt,options)=>({id,lat,lng,hidden,kind,prompt,options,collected:false,available:true});
    const rows=[
      item("coin",41.3103,69.2401,false,"logic",en?"Three coins plus two: how many?":"Три монеты и ещё две. Сколько всего?",["4","5","6"]),
      item("tile-star",41.3163,69.2415,false,"photo",en?"Find a public ornament. How many points has an eight-pointed star?":"Рассмотри орнамент на фасаде. Сколько лучей у восьмиконечной звезды?",["6","8","10"]),
      item("purse",41.3212,69.2411,false,"riddle",en?"I keep money but buy nothing. What am I?":"Храню деньги, но ничего не покупаю. Кто я?",en?["Coin","Purse","Key"]:["Монета","Кошель","Ключ"]),
      item("scales",41.3245,69.2360,false,"logic",en?"Two equal goods balance one plus 4. How much is one?":"Два одинаковых товара уравновешивают один и гирю 4. Сколько весит товар?",["2","4","8"])
    ];
    if(role==="wanderer") rows.push(item("bell",41.3203,69.2409,true,"riddle",en?"What rings ahead of the caravan?":"Что звенит впереди каравана?",en?["Weight","Bell","Silk"]:["Гиря","Колокольчик","Шёлк"]));
    return rows;
  }
  function items(){return state.items;}
  function label(it){return it.collected?(it.name||text("Находка","Find")):it.hidden?text("Тайник Странника","Wanderer’s cache"):text("Находка","Find");}
  function buttonLabel(it){return it.collected?"✓":"?";}
  function close(){if(sheet){const last=sheet._trigger;if(sheet._photoURL)URL.revokeObjectURL(sheet._photoURL);sheet.remove();sheet=null;last?.focus({preventScroll:true});}}
  function dom(tag,cls,value){
    const n=document.createElement(tag);if(cls)n.className=cls;if(value!=null)n.textContent=value;return n;
  }
  function open(id,trigger){
    const it=state.items.find(x=>x.id===id);if(!it)return;
    close();
    sheet=dom("div","map-find-overlay");sheet._trigger=trigger;
    const card=dom("section","map-find-card");card.setAttribute("role","dialog");card.setAttribute("aria-modal","true");
    const header=dom("div","map-find-heading");
    const med=dom("span","map-find-medal"+(it.hidden?" hidden-cache":""),buttonLabel(it));
    const title=dom("h2","",label(it));title.id="map-find-title";card.setAttribute("aria-labelledby",title.id);
    header.append(med,title);card.append(header);
    const closeBtn=dom("button","map-find-close",text("Закрыть","Close"));closeBtn.type="button";closeBtn.onclick=close;
    const message=dom("p","map-find-message","");message.setAttribute("role","status");message.setAttribute("aria-live","polite");
    if(it.collected) {
      const img=dom("img","map-find-reward");img.src="img/rpg/item/"+it.id+".webp";img.alt="";
      card.append(img,dom("p","",text("Уже в твоей коллекции.","Already in your collection.")));
    } else if(!it.available) {
      card.append(dom("p","",text("Эта находка откроется дальше по пути.","This find unlocks further along your journey.")));
    } else {
      const badges={logic:text("Логика","Logic"),riddle:text("Загадка","Riddle"),photo:text("Наблюдение","Observation")};
      card.append(dom("div","map-find-kind",badges[it.kind]||text("Задание","Challenge")),dom("p","map-find-prompt",it.prompt));
      if(it.kind==="photo"){
        // Photo stays on this device. No outgoing file/blob, no storage.
        const local=dom("label","map-find-photo",text("Фото для себя (не обязательно)","Photo for yourself (optional)"));
        const inp=dom("input");inp.type="file";inp.accept="image/*";inp.setAttribute("capture","environment");
        const preview=dom("span","map-find-local-note",text("Останется на устройстве.","Stays on your device."));
        const localImg=dom("img","map-find-local-preview");localImg.alt="";localImg.hidden=true;
        const photoSheet=sheet;
        inp.onchange=()=>{
          if(photoSheet._photoURL)URL.revokeObjectURL(photoSheet._photoURL);
          const file=inp.files?.[0];
          if(file && file.type.startsWith("image/") && file.size<=15*1024*1024){
            photoSheet._photoURL=URL.createObjectURL(file);localImg.src=photoSheet._photoURL;localImg.hidden=false;
            preview.textContent=text("Снимок на устройстве; ответь на вопрос.","Photo stays on your device; answer the question.");
          } else {localImg.hidden=true;preview.textContent=text("Можно просто рассмотреть деталь.","You can simply observe instead.");}
          inp.value="";
        };
        local.append(inp,localImg,preview);card.append(local);
      }
      const choices=dom("div","map-find-options");
      (it.options||[]).forEach((o,i)=>{
        const b=dom("button","map-find-option",String(o));b.type="button";
        b.onclick=()=>claim(id,i,choices,message);choices.append(b);
      });
      card.append(choices);
    }
    card.append(message,closeBtn);sheet.append(card);document.body.append(sheet);
    sheet.onclick=e=>{if(e.target===sheet)close();};
    sheet.onkeydown=e=>{if(e.key==="Escape")close();};
    closeBtn.focus({preventScroll:true});
  }
  async function claim(id,choice,choices,message){
    if(pending)return;const token=generation, activeSheet=sheet;
    pending=true;choices.querySelectorAll("button").forEach(b=>b.disabled=true);
    try{
      let data;
      if(context.P._demo){
        if(choice!==1) data={ok:true,status:"wrong"};
        else {
          const updated=state.items.map(x=>x.id===id?{...x,collected:true,available:false,name:text("Тестовая находка","Demo find")}:x);
          data={ok:true,status:"collected",items:updated,finds:{...(context.P.finds||{}),[id]:1}};
        }
      } else {
        // Only the current profile's allowlisted backend receives the signed initData.
        const base=root.ChachaAPI?.apiBase(context.P), initData=context.app?.initData;
        if(!base||!initData)throw Error("unavailable");
        const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),8000);
        try{
          const r=await fetch(base+"/api/finds/claim",{method:"POST",credentials:"omit",cache:"no-store",redirect:"error",
            headers:{"Authorization":"tma "+initData,"Content-Type":"application/json"},
            body:JSON.stringify({id,choice,run:state.run}),signal:ctrl.signal});
          if(!r.ok)throw Error("unavailable");data=await r.json();
        } finally {clearTimeout(timer);}
      }
      if(token!==generation)return;
      if(!data?.ok)throw Error("unavailable");
      if(data.status==="wrong"){message.textContent=text("Не совсем. Попробуй ещё раз.","Not quite. Try again.");return;}
      if(data.status==="collected"||data.status==="already"){
        state.items=visible(data.items);
        // The profile changes only from authoritative server response (or isolated demo).
        if(data.finds&&typeof data.finds==="object")context.P.finds=data.finds;
        const showReward=sheet===activeSheet;
        if(showReward)close();
        rerender?.(data.finds);
        if(showReward)open(id);
        root.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.("success");
        return;
      }
      message.textContent=text("Находка пока закрыта.","This find is not available yet.");
    }catch(e){
      message.textContent=text("Не получилось связаться с Хранителем. Попробуй снова; прогресс сохранён.","Could not reach the Keeper. Try again; your progress is safe.");
    }finally{pending=false;choices.querySelectorAll("button").forEach(b=>b.disabled=false);}
  }
  root.MapFinds={setup,items,open,label,buttonLabel,enabled};
})(window);
