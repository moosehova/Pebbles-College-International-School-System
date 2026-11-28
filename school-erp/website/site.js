(() => {
 const menu=document.getElementById('mobileNav'),toggle=document.getElementById('menuToggle'),splash=document.getElementById('introSplash');
 const close=()=>{if(!menu||!toggle)return;menu.classList.remove('open');toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label','Open navigation');};
 if(menu&&toggle){toggle.addEventListener('click',()=>{const open=menu.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'Close navigation':'Open navigation');});menu.querySelectorAll('a').forEach(a=>a.addEventListener('click',close));document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});document.addEventListener('click',e=>{if(menu.classList.contains('open')&&!menu.contains(e.target)&&!toggle.contains(e.target))close();});}
 const hide=()=>splash?.classList.add('done');if(splash){splash.addEventListener('click',hide,{once:true});window.setTimeout(hide,window.matchMedia('(prefers-reduced-motion: reduce)').matches?250:2300);}
 const portalUrl='https://pebbles-college-international-schoo-phi.vercel.app/login';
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
 const form=document.getElementById('schoolEnquiryForm');form?.addEventListener('submit',e=>{e.preventDefault();const d=new FormData(form),subject=encodeURIComponent('Website enquiry: '+d.get('topic')),body=encodeURIComponent('Name: '+d.get('name')+'\nEmail: '+d.get('email')+'\nPhone: '+(d.get('phone')||'Not provided')+'\nEnquiry type: '+d.get('topic')+'\n\nMessage:\n'+d.get('message'));window.location.href='mailto:Office.pebblescollege@gmail.com?subject='+subject+'&body='+body;});
})();