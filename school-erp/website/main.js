/* ═══════════════════════════════════════════════════
   Pebbles College — Site JS v2
   Update ERP_URL after deploying:
   ═══════════════════════════════════════════════════ */
const CONFIG = {
  API_BASE: 'https://pebbles-college-international-schoo.vercel.app/api',
  ERP_URL:  'https://pebbles-college-international-schoo-phi.vercel.app',
};

/* ── Scroll Progress Bar ──────────────────────────── */
function initScrollBar() {
  const bar = document.getElementById('scroll-bar');
  if (!bar) return;
  const update = () => {
    const pct = window.scrollY / (document.documentElement.scrollHeight - window.innerHeight);
    bar.style.width = Math.min(pct * 100, 100) + '%';
  };
  window.addEventListener('scroll', update, { passive: true });
}

/* ── Sticky Nav ───────────────────────────────────── */
function initNav() {
  const nav = document.querySelector('.site-nav');
  if (!nav) return;
  const onScroll = () => {
    nav.classList.toggle('scrolled', window.scrollY > 40);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

/* ── Mobile Drawer ────────────────────────────────── */
function initDrawer() {
  const btn = document.querySelector('.nav-hamburger');
  const drawer = document.querySelector('.mobile-drawer');
  const overlay = document.querySelector('.drawer-overlay');
  const close = document.querySelector('.drawer-close');
  if (!btn || !drawer) return;

  const open = () => { btn.classList.add('open'); drawer.classList.add('open'); overlay?.classList.add('open'); document.body.style.overflow = 'hidden'; };
  const shut = () => { btn.classList.remove('open'); drawer.classList.remove('open'); overlay?.classList.remove('open'); document.body.style.overflow = ''; };

  btn.addEventListener('click', open);
  close?.addEventListener('click', shut);
  overlay?.addEventListener('click', shut);
  drawer.querySelectorAll('a').forEach(a => a.addEventListener('click', shut));
}

/* ── Animated Counters ────────────────────────────── */
function initCounters() {
  const items = document.querySelectorAll('[data-count]');
  if (!items.length) return;
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      const el = entry.target;
      const target = parseFloat(el.dataset.count);
      const duration = 1800;
      const start = performance.now();
      const isDecimal = String(target).includes('.');
      const update = (now) => {
        const p = Math.min((now - start) / duration, 1);
        const eased = 1 - Math.pow(1 - p, 4);
        el.textContent = isDecimal ? (eased * target).toFixed(1) : Math.round(eased * target).toLocaleString();
        if (p < 1) requestAnimationFrame(update);
      };
      requestAnimationFrame(update);
      obs.unobserve(el);
    });
  }, { threshold: 0.5 });
  items.forEach(el => obs.observe(el));
}

/* ── Scroll Reveal ────────────────────────────────── */
function initReveal() {
  const els = document.querySelectorAll('.reveal, .reveal-fade');
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('up'); obs.unobserve(e.target); } });
  }, { threshold: 0.08, rootMargin: '0px 0px -32px 0px' });
  els.forEach(el => obs.observe(el));
}

/* ── Back to Top ──────────────────────────────────── */
function initBackTop() {
  const btn = document.getElementById('back-top');
  if (!btn) return;
  window.addEventListener('scroll', () => btn.classList.toggle('show', window.scrollY > 400), { passive: true });
  btn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

/* ── Portal Links ─────────────────────────────────── */
function initPortalLinks() {
  document.querySelectorAll('[data-portal]').forEach(el => { el.href = CONFIG.ERP_URL + '/login'; });
}

/* ── Live Events ──────────────────────────────────── */
async function loadEvents() {
  const container = document.getElementById('events-list');
  if (!container) return;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  try {
    const res = await fetch(`${CONFIG.API_BASE}/public/events?count=5`);
    const events = await res.json();
    if (!events.length) {
      container.innerHTML = '<div class="events-empty">No upcoming events scheduled. Check back soon.</div>';
      return;
    }
    container.innerHTML = events.map(ev => {
      const d = new Date(ev.event_date);
      const typeLabel = (ev.event_type || 'Event').replace(/_/g, ' ');
      return `
        <div class="event-row reveal">
          <div class="event-date-block">
            <div class="day">${String(d.getUTCDate()).padStart(2,'0')}</div>
            <div class="mon">${months[d.getUTCMonth()]} ${d.getUTCFullYear()}</div>
          </div>
          <div class="event-row-body">
            <div class="tag">${esc(typeLabel)}</div>
            <h4>${esc(ev.title)}</h4>
            ${ev.location ? `<p>📍 ${esc(ev.location)}</p>` : ''}
          </div>
          <div class="event-row-action">
            <span class="btn btn-sm btn-outline">Details →</span>
          </div>
        </div>`;
    }).join('');
    initReveal();
  } catch {
    container.innerHTML = '<div class="events-empty">Unable to load events. Please contact the school office for the latest schedule.</div>';
  }
}

/* ── Tabs ─────────────────────────────────────────── */
function initTabs() {
  document.querySelectorAll('.tabs-nav').forEach(nav => {
    const btns = nav.querySelectorAll('.tab-btn');
    const wrapper = nav.closest('[data-tabs]') || nav.parentElement;
    const panels = wrapper.querySelectorAll('.tab-panel');
    btns.forEach((btn, i) => {
      btn.addEventListener('click', () => {
        btns.forEach(b => b.classList.remove('active'));
        panels.forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        panels[i]?.classList.add('active');
      });
    });
  });
}

/* ── Admission form ───────────────────────────────── */
function initAdmissionForm() {
  const form = document.getElementById('admission-form');
  if (!form) return;
  const btn = document.getElementById('submit-btn');
  const errDiv = document.getElementById('form-error');
  const successDiv = document.getElementById('form-success');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errDiv.classList.remove('show');
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    const data = Object.fromEntries(new FormData(form));
    // clean empties
    Object.keys(data).forEach(k => { if (!data[k]) data[k] = null; });
    try {
      const res = await fetch(`${CONFIG.API_BASE}/public/apply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!res.ok) { errDiv.textContent = json.error || 'Submission failed.'; errDiv.classList.add('show'); btn.disabled = false; btn.textContent = 'Submit Application'; return; }
      form.style.display = 'none';
      successDiv.style.display = 'block';
      const refEl = document.getElementById('success-ref');
      if (refEl) refEl.textContent = json.id?.slice(0,8).toUpperCase() || '—';
      const emailStatus = document.getElementById('application-email-status');
      if (emailStatus) {
        emailStatus.textContent = json.email_sent
          ? 'A submission acknowledgement has been sent to your parent/guardian email. We will email you when the assessment is arranged.'
          : 'Your application is saved. If you do not receive an email, please contact the school office using the reference above.';
      }
      successDiv.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch { errDiv.textContent = 'Network error. Please try again.'; errDiv.classList.add('show'); btn.disabled = false; btn.textContent = 'Submit Application'; }
  });
}

function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

/* ── Init ─────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  initScrollBar();
  initNav();
  initDrawer();
  initCounters();
  initReveal();
  initBackTop();
  initPortalLinks();
  initTabs();
  loadEvents();
  initAdmissionForm();
});
