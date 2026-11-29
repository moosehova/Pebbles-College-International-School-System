(() => {
 const menu=document.getElementById('mobileNav'),toggle=document.getElementById('menuToggle'),splash=document.getElementById('introSplash');
 const close=()=>{if(!menu||!toggle)return;menu.classList.remove('open');toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label','Open navigation');};
 if(menu&&toggle){toggle.addEventListener('click',()=>{const open=menu.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'Close navigation':'Open navigation');});menu.querySelectorAll('a').forEach(a=>a.addEventListener('click',close));document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});document.addEventListener('click',e=>{if(menu.classList.contains('open')&&!menu.contains(e.target)&&!toggle.contains(e.target))close();});}
 const hide=()=>splash?.classList.add('done');if(splash){splash.addEventListener('click',hide,{once:true});window.setTimeout(hide,window.matchMedia('(prefers-reduced-motion: reduce)').matches?250:2300);}
 const portalUrl='https://portal.pebbleseducation.com.au';
 const topLinks=document.querySelector('.top-contact-links');
 if(topLinks&&!topLinks.querySelector('.parent-portal-link')){
  const link=document.createElement('a');
  link.className='top-contact parent-portal-link';
  link.href=portalUrl;
  link.target='_blank';
  link.rel='noopener noreferrer';
  link.textContent='Parent Portal ↗';
  topLinks.appendChild(link);
 }
 const mobileNav=document.getElementById('mobileNav');
 if(mobileNav&&!mobileNav.querySelector('.mobile-parent-portal')){
  const link=document.createElement('a');
  link.className='mobile-parent-portal';
  link.href=portalUrl;
  link.target='_blank';
  link.rel='noopener noreferrer';
  link.textContent='Parent Portal ↗';
  mobileNav.insertBefore(link,mobileNav.querySelector('.mobile-apply'));
 }
 // Public school calendar — sourced from the CRM's audience='all' feed.
 const calendarList=document.getElementById('schoolCalendarEvents');
 const calendarStatus=document.getElementById('schoolCalendarStatus');
 if(calendarList&&calendarStatus){
  const typeLabels={holiday:'Holiday',exam:'Assessment',meeting:'Parent meeting',sports:'Sport',event:'School event',other:'School update'};
  const makeDate=value=>{
   const parts=String(value||'').slice(0,10).split('-').map(Number);
   if(parts.length!==3||!parts.every(Number.isFinite))return null;
   const date=new Date(parts[0],parts[1]-1,parts[2]);
   return {date,day:String(parts[2]).padStart(2,'0'),month:date.toLocaleDateString('en-ZM',{month:'short'}),full:date.toLocaleDateString('en-ZM',{day:'numeric',month:'short',year:'numeric'})};
  };
  const makeText=(tag,className,value)=>{
   const node=document.createElement(tag);
   if(className)node.className=className;
   node.textContent=value||'';
   return node;
  };
  fetch('/api/public/events?count=12',{headers:{Accept:'application/json'}})
   .then(response=>{if(!response.ok)throw new Error('Calendar service unavailable');return response.json();})
   .then(events=>{
    calendarList.replaceChildren();
    if(!Array.isArray(events)||events.length===0){
     calendarStatus.textContent='There are no upcoming school-wide dates published yet. New dates will appear here when the school adds them to the CRM.';
     calendarStatus.classList.add('is-empty');
     return;
    }
    calendarStatus.textContent='Upcoming dates published by Pebbles College';
    events.forEach(event=>{
     const start=makeDate(event.event_date);
     if(!start)return;
     const end=event.end_date?makeDate(event.end_date):null;
     const card=makeText('article','calendar-event-card','');
     const dateBadge=makeText('div','calendar-event-date','');
     dateBadge.append(makeText('span','calendar-event-month',start.month),makeText('strong','calendar-event-day',start.day));
     const copy=makeText('div','calendar-event-copy','');
     const meta=makeText('div','calendar-event-meta','');
     meta.append(
      makeText('span','calendar-event-type',typeLabels[event.type]||'School update'),
      makeText('span','calendar-event-date-range',end&&end.full!==start.full?start.full+' – '+end.full:start.full)
     );
     copy.append(meta,makeText('h3','',event.title||'School event'));
     if(event.description)copy.append(makeText('p','',event.description));
     card.append(dateBadge,copy);
     calendarList.append(card);
    });
    if(!calendarList.children.length){
     calendarStatus.textContent='No upcoming school-wide dates have been published yet.';
     calendarStatus.classList.add('is-empty');
    }
   })
   .catch(()=>{
    calendarStatus.textContent='The school calendar is temporarily unavailable. Please check again shortly or contact the school for confirmed dates.';
    calendarStatus.classList.add('is-error');
   });
 }
 const form=document.getElementById('schoolEnquiryForm');form?.addEventListener('submit',e=>{e.preventDefault();const d=new FormData(form),subject=encodeURIComponent('Website enquiry: '+d.get('topic')),body=encodeURIComponent('Name: '+d.get('name')+'\nEmail: '+d.get('email')+'\nPhone: '+(d.get('phone')||'Not provided')+'\nEnquiry type: '+d.get('topic')+'\n\nMessage:\n'+d.get('message'));window.location.href='mailto:Office.pebblescollege@gmail.com?subject='+subject+'&body='+body;});
})();