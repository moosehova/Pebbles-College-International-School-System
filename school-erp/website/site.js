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

 // Public enquiry forms submit directly to the School CRM.
 const enquiryEndpoint='/api/public/enquiries';
 const openEnquiry=(topic)=>{
  const modal=document.getElementById('pebblesEnquiryModal');
  const select=modal?.querySelector('[name="topic"]');
  if(select&&topic){
   const match=[...select.options].find(o=>o.value.toLowerCase().includes(String(topic).toLowerCase())||String(topic).toLowerCase().includes(o.value.toLowerCase()));
   if(match)select.value=match.value;
  }
  if(modal){modal.hidden=false;document.body.classList.add('has-contact-modal');modal.querySelector('[name="full_name"]')?.focus();}
 };
 const enquiryModal=document.createElement('div');
 enquiryModal.id='pebblesEnquiryModal';
 enquiryModal.className='pebbles-modal';
 enquiryModal.hidden=true;
 enquiryModal.innerHTML=
  '<div class="pebbles-modal-backdrop" data-enquiry-close></div>'+
  '<section class="pebbles-modal-card" role="dialog" aria-modal="true" aria-labelledby="pebblesEnquiryTitle">'+
   '<button type="button" class="pebbles-modal-close" data-enquiry-close aria-label="Close enquiry form">×</button>'+
   '<div class="pebbles-modal-eyebrow">PEBBLES COLLEGE · GET IN TOUCH</div>'+
   '<h2 id="pebblesEnquiryTitle">How can we help your family?</h2>'+
   '<p class="pebbles-modal-intro">Send a message to our school team. Your enquiry will be recorded securely and sent to the office.</p>'+
   '<form id="pebblesQuickEnquiry" class="pebbles-contact-form">'+
    '<div class="pebbles-contact-fields">'+
     '<label>Full name<input name="full_name" autocomplete="name" maxlength="140" required placeholder="Your full name"></label>'+
     '<label>Email address<input name="email" type="email" autocomplete="email" maxlength="255" required placeholder="you@example.com"></label>'+
     '<label>Phone number <span>(optional)</span><input name="phone" type="tel" autocomplete="tel" maxlength="40" placeholder="+260"></label>'+
     '<label>Enquiry topic<select name="topic" required><option value="General enquiry">General enquiry</option><option value="Admissions">Admissions</option><option value="Book a school visit">Book a school visit</option><option value="Outside School Hours Care">Outside School Hours Care</option><option value="Academic programmes">Academic programmes</option><option value="School events">School events</option></select></label>'+
     '<label class="pebbles-contact-full">Your message<textarea name="message" rows="4" maxlength="4000" required placeholder="Tell us what you would like to know…"></textarea></label>'+
     '<label class="pebbles-honeypot" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>'+
    '</div>'+
    '<div class="pebbles-form-feedback" role="status" aria-live="polite"></div>'+
    '<button class="pebbles-send-button" type="submit"><span>Send enquiry</span><span aria-hidden="true">→</span></button>'+
    '<p class="pebbles-form-privacy">Your details are used by Pebbles College to respond to this enquiry.</p>'+
   '</form>'+
  '</section>';
document.body.appendChild(enquiryModal);
const closeEnquiry=()=>{
 enquiryModal.hidden=true;
 document.body.classList.remove('has-contact-modal');
};
enquiryModal.addEventListener('click',e=>{if(e.target.closest('[data-enquiry-close]'))closeEnquiry();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!enquiryModal.hidden)closeEnquiry();});
enquiryModal.querySelector('form').addEventListener('submit',async e=>{
 e.preventDefault();
 const form=e.currentTarget,button=form.querySelector('button[type="submit"]'),feedback=form.querySelector('.pebbles-form-feedback');
 const data=Object.fromEntries(new FormData(form).entries());
 button.disabled=true;button.querySelector('span').textContent='Sending…';feedback.textContent='';
 try{
  const response=await fetch(enquiryEndpoint,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(data)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||'We could not send your enquiry.');
  form.reset();
  feedback.textContent='Thank you. Your enquiry has been received by Pebbles College. Our team will be in touch.';
  feedback.classList.add('is-success');
  button.querySelector('span').textContent='Sent successfully';
  window.setTimeout(closeEnquiry,2600);
 }catch(err){
  feedback.textContent=err.message||'Something went wrong. Please try again.';
  feedback.classList.remove('is-success');
  button.querySelector('span').textContent='Try again';
 }finally{
  button.disabled=false;
  if(button.querySelector('span').textContent==='Sending…')button.querySelector('span').textContent='Send enquiry';
 }
});

// Explicit in-page enquiry links are the preferred CTA pattern.
document.addEventListener('click',e=>{
 const trigger=e.target.closest('[data-enquiry-topic],a[href="#enquiry"]');
 if(!trigger)return;
 e.preventDefault();
 openEnquiry(trigger.dataset.enquiryTopic||'General enquiry');
});

// Keep legacy contact CTAs on the website. Email addresses in the header/footer remain normal mail links.
document.addEventListener('click',e=>{
 const link=e.target.closest('a[href^="mailto:Office.pebblescollege@gmail.com"]');
 if(!link||link.closest('.topline,footer,.contactcard'))return;
 const label=link.textContent.trim();
 const subject=new URL(link.href).searchParams.get('subject')||'';
 if(!subject&&!/enquir|talk to|contact the school|book a school visit|ask the school/i.test(label))return;
 e.preventDefault();
 const topic=/OSHC|outside school/i.test(subject+' '+label)?'Outside School Hours Care':
  /visit/i.test(subject+' '+label)?'Book a school visit':
  /admission/i.test(subject+' '+label)?'Admissions':
  /academic/i.test(subject+' '+label)?'Academic programmes':'General enquiry';
 openEnquiry(topic);
});

// Upgrade the existing Contact page form to use the same CRM submission endpoint.
const contactForm=document.getElementById('schoolEnquiryForm');
if(contactForm){
 const helper=contactForm.querySelector('.form-heading .copy');
 if(helper)helper.textContent='Send your message here. It goes directly to the Pebbles College school team.';
 const button=contactForm.querySelector('button[type="submit"]');
 if(button)button.textContent='Send enquiry →';
 const disclaimer=contactForm.querySelector('.form-disclaimer');
 if(disclaimer)disclaimer.textContent='Your enquiry is securely recorded by the school. We will use your contact details to reply.';
 const feedback=document.createElement('div');
 feedback.className='pebbles-form-feedback';
 feedback.setAttribute('role','status');
 feedback.setAttribute('aria-live','polite');
 contactForm.insertBefore(feedback,contactForm.querySelector('.form-submit'));
 contactForm.addEventListener('submit',async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(contactForm).entries());
  data.full_name=data.name;data.topic=data.topic||'General enquiry';
  const submit=contactForm.querySelector('[type="submit"]');
  submit.disabled=true;submit.textContent='Sending…';feedback.textContent='';
  try{
   const response=await fetch(enquiryEndpoint,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(data)});
   const result=await response.json();
   if(!response.ok)throw new Error(result.error||'Could not send your enquiry.');
   contactForm.reset();feedback.textContent='Thank you. Your enquiry has been received. The school team will be in touch.';
   feedback.classList.add('is-success');
  }catch(err){feedback.textContent=err.message;feedback.classList.remove('is-success');}
  finally{submit.disabled=false;submit.textContent='Send enquiry →';}
 });
}

// Persistent WhatsApp and live-chat controls on every public page.
const visitorChatKey='pebbles_public_chat_token_v1';
const chatWidget=document.createElement('div');
chatWidget.className='pebbles-contact-widget';
chatWidget.innerHTML=
 '<a class="pebbles-whatsapp-button" href="https://wa.me/260770272008?text='+encodeURIComponent('Hello Pebbles College, I would like to make an enquiry.')+'" target="_blank" rel="noopener noreferrer" aria-label="Chat with Pebbles College on WhatsApp">'+
  '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16.05 3.2A12.7 12.7 0 0 0 5.14 22.4L3.4 28.8l6.55-1.72A12.8 12.8 0 1 0 16.05 3.2Zm0 23.1a10.2 10.2 0 0 1-5.2-1.42l-.37-.22-3.89 1.02 1.04-3.79-.24-.39a10.3 10.3 0 1 1 8.66 4.8Zm5.65-7.72c-.31-.16-1.84-.9-2.13-1s-.5-.16-.72.16-.82 1.01-1 1.22-.37.24-.68.08a8.45 8.45 0 0 1-2.5-1.55 9.3 9.3 0 0 1-1.72-2.15c-.18-.31-.02-.48.14-.64.14-.14.31-.37.47-.55.15-.18.2-.31.31-.52.1-.21.05-.39-.03-.55-.08-.16-.72-1.74-.98-2.38-.26-.62-.52-.53-.72-.54h-.61c-.21 0-.55.08-.84.39-.29.31-1.1 1.07-1.1 2.62s1.12 3.04 1.28 3.25c.16.21 2.2 3.36 5.33 4.71.75.32 1.33.51 1.79.65.75.24 1.43.2 1.97.12.6-.09 1.84-.76 2.1-1.5.26-.73.26-1.36.18-1.49-.08-.13-.29-.21-.6-.37Z"/></svg>'+
  '<span>WhatsApp</span></a>'+
 '<button class="pebbles-chat-launch" type="button" aria-expanded="false"><span class="pebbles-chat-bubble" aria-hidden="true">✦</span><span>Chat with us</span></button>'+
 '<section class="pebbles-chat-panel" hidden aria-label="Pebbles College live chat">'+
  '<header class="pebbles-chat-header"><div><strong>Talk to Pebbles College</strong><small>Send a message to our school team</small></div><button type="button" class="pebbles-chat-close" aria-label="Close chat">×</button></header>'+
  '<div class="pebbles-chat-messages" aria-live="polite"><div class="pebbles-chat-welcome">Welcome! Leave us a message and our team will reply here.</div></div>'+
  '<form class="pebbles-chat-start"><label>Your name<input name="visitor_name" required maxlength="140" autocomplete="name" placeholder="Full name"></label><label>Email address<input name="visitor_email" type="email" required maxlength="255" autocomplete="email" placeholder="you@example.com"></label><label>How can we help?<textarea name="body" required maxlength="2000" rows="3" placeholder="Type your message…"></textarea></label><label class="pebbles-honeypot" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><div class="pebbles-chat-error" role="status"></div><button type="submit">Start conversation →</button></form>'+
  '<form class="pebbles-chat-reply" hidden><label class="pebbles-chat-attach" title="Attach a file"><input type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,image/jpeg,image/png,image/webp,image/gif,application/pdf"><span aria-hidden="true">📎</span></label><textarea name="body" maxlength="2000" rows="2" placeholder="Write a message…"></textarea><button type="submit" aria-label="Send message">➤</button></form>'+
  '<div class="pebbles-chat-file-pending" hidden></div>'+
  '<div class="pebbles-chat-error" data-chat-status role="status" aria-live="polite"></div>'+
  '<div class="pebbles-chat-footnote">For a quicker response, you can also message us on WhatsApp.</div>'+
 '</section>';
document.body.appendChild(chatWidget);

const chatLaunch=chatWidget.querySelector('.pebbles-chat-launch');
const chatPanel=chatWidget.querySelector('.pebbles-chat-panel');
const chatClose=chatWidget.querySelector('.pebbles-chat-close');
const chatStart=chatWidget.querySelector('.pebbles-chat-start');
const chatReply=chatWidget.querySelector('.pebbles-chat-reply');
const chatMessages=chatWidget.querySelector('.pebbles-chat-messages');
const chatError=chatWidget.querySelector('[data-chat-status]');
let chatToken=localStorage.getItem(visitorChatKey)||'';
let chatPoll=null;
let chatLoadInFlight=false;
let chatPendingFile=null;
const chatFileInput=chatReply.querySelector('input[type="file"]');
const chatFilePending=chatWidget.querySelector('.pebbles-chat-file-pending');

const addChatMessage=message=>{
 const item=document.createElement('div');
 item.className='pebbles-chat-message '+(message.sender_type==='visitor'?'from-visitor':'from-school');
 const label=document.createElement('small');label.textContent=message.sender_type==='visitor'?'You':'Pebbles College';
 item.append(label);
 if(message.body){
  const body=document.createElement('p');body.textContent=message.body;item.append(body);
 }
 if(message.attachment_url){
  const attachment=document.createElement('a');
  attachment.className='pebbles-chat-attachment';
  attachment.href=message.attachment_url;
  attachment.target='_blank';
  attachment.rel='noopener noreferrer';
  const symbol=document.createElement('span');symbol.textContent='📎';
  const name=document.createElement('strong');name.textContent=message.attachment_name||'Download attachment';
  attachment.append(symbol,name);
  item.append(attachment);
 }
 chatMessages.appendChild(item);
 chatMessages.scrollTop=chatMessages.scrollHeight;
};
const showPendingFile=()=>{
 if(!chatPendingFile){chatFilePending.hidden=true;chatFilePending.replaceChildren();return;}
 chatFilePending.hidden=false;
 chatFilePending.replaceChildren();
 const name=document.createElement('span');name.textContent=chatPendingFile.name;
 const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Remove attachment');
 remove.addEventListener('click',()=>{chatPendingFile=null;chatFileInput.value='';showPendingFile();});
 chatFilePending.append(name,remove);
};
chatFileInput.addEventListener('change',()=>{
 const file=chatFileInput.files?.[0]||null;
 if(!file){chatPendingFile=null;showPendingFile();return;}
 const allowed=['image/jpeg','image/png','image/webp','image/gif','application/pdf'];
 if(!allowed.includes(file.type)){chatError.textContent='Please choose a JPG, PNG, WEBP, GIF or PDF file.';chatFileInput.value='';return;}
 if(file.size>8*1024*1024){chatError.textContent='Files must be 8 MB or smaller.';chatFileInput.value='';return;}
 chatError.textContent='';chatPendingFile=file;showPendingFile();
});
const loadVisitorChat=async()=>{
 if(!chatToken||chatLoadInFlight)return;
 chatLoadInFlight=true;
 try{
  const response=await fetch('/api/public/chat/conversations/'+encodeURIComponent(chatToken)+'/messages?_ts='+Date.now(),{
   headers:{Accept:'application/json','Cache-Control':'no-cache','Pragma':'no-cache'},
   cache:'no-store'
  });
  if(!response.ok)throw new Error('Chat is temporarily unavailable.');
  const result=await response.json();
  chatMessages.replaceChildren();
  (result.messages||[]).forEach(addChatMessage);
  if(result.status==='closed'){
   chatError.replaceChildren();
   const closedText=document.createElement('span');
   closedText.textContent='This conversation has been closed by the school. ';
   const restart=document.createElement('button');
   restart.type='button';
   restart.className='pebbles-chat-restart';
   restart.textContent='Start a new chat';
   restart.addEventListener('click',()=>{
    chatToken='';
    localStorage.removeItem(visitorChatKey);
    chatMessages.replaceChildren();
    chatStart.reset();
    chatReply.reset();
    chatStart.hidden=false;
    chatReply.hidden=true;
    chatError.textContent='';
   });
   chatError.append(closedText,restart);
   chatReply.hidden=true;
  }
 }catch(err){chatError.textContent=err.message||'Could not refresh messages.';}
 finally{chatLoadInFlight=false;}
};
const openChat=()=>{
 chatPanel.hidden=false;chatLaunch.setAttribute('aria-expanded','true');
 if(chatToken){
  chatStart.hidden=true;chatReply.hidden=false;loadVisitorChat();
  if(!chatPoll)chatPoll=window.setInterval(loadVisitorChat,2500);
 }else{chatStart.hidden=false;chatReply.hidden=true;}
};
const closeChat=()=>{
 chatPanel.hidden=true;chatLaunch.setAttribute('aria-expanded','false');
 if(chatPoll){window.clearInterval(chatPoll);chatPoll=null;}
};
chatLaunch.addEventListener('click',()=>chatPanel.hidden?openChat():closeChat());
chatClose.addEventListener('click',closeChat);
chatStart.addEventListener('submit',async e=>{
 e.preventDefault();chatError.textContent='';
 const button=chatStart.querySelector('button[type="submit"]');button.disabled=true;button.textContent='Starting…';
 const data=Object.fromEntries(new FormData(chatStart).entries());
 try{
  const response=await fetch('/api/public/chat/conversations',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(data)});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not start chat.');
  chatToken=result.visitor_token;localStorage.setItem(visitorChatKey,chatToken);
  chatStart.hidden=true;chatReply.hidden=false;chatMessages.replaceChildren();loadVisitorChat();
  if(!chatPoll)chatPoll=window.setInterval(loadVisitorChat,5000);
 }catch(err){chatError.textContent=err.message||'Could not start chat.';}
 finally{button.disabled=false;button.textContent='Start conversation →';}
});
chatReply.addEventListener('submit',async e=>{
 e.preventDefault();
 const field=chatReply.querySelector('textarea');
 const body=field.value.trim();
 if((!body&&!chatPendingFile)||!chatToken)return;
 const button=chatReply.querySelector('button');button.disabled=true;
 try{
  let response;
  if(chatPendingFile){
   const form=new FormData();
   if(body)form.append('body',body);
   form.append('file',chatPendingFile);
   response=await fetch('/api/public/chat/conversations/'+encodeURIComponent(chatToken)+'/attachments',{
    method:'POST',headers:{Accept:'application/json'},body:form,cache:'no-store'
   });
  }else{
   response=await fetch('/api/public/chat/conversations/'+encodeURIComponent(chatToken)+'/messages',{
    method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json','Cache-Control':'no-cache'},
    body:JSON.stringify({body}),cache:'no-store'
   });
  }
  const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not send message.');
  field.value='';chatPendingFile=null;chatFileInput.value='';showPendingFile();chatError.textContent='';addChatMessage(result);
 }catch(err){chatError.textContent=err.message||'Could not send message.';}
 finally{button.disabled=false;}
});

})();