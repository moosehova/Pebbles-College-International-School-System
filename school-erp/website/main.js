/* ═══════════════════════════════════════════════════
   Pebbles College — Shared JS
   Update these two URLs after deploying to Vercel:
   ═══════════════════════════════════════════════════ */
const CONFIG = {
  API_BASE: 'https://pebbles-college-international-schoo.vercel.app/api',
  ERP_URL:  'https://pebbles-college-erp.vercel.app', // ← update with your ERP frontend URL
};

/* ── Mobile menu ──────────────────────────────── */
function initMobileMenu() {
  const btn = document.querySelector('.hamburger');
  const menu = document.querySelector('.mobile-menu');
  const close = document.querySelector('.mobile-menu-close');
  if (!btn || !menu) return;
  btn.addEventListener('click', () => menu.classList.add('open'));
  close?.addEventListener('click', () => menu.classList.remove('open'));
  menu.querySelectorAll('a').forEach(a => a.addEventListener('click', () => menu.classList.remove('open')));
}

/* ── Animated counters ────────────────────────── */
function animateCounter(el, target, duration = 1800) {
  const start = performance.now();
  const update = (now) => {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = Math.round(eased * target).toLocaleString();
    if (progress < 1) requestAnimationFrame(update);
  };
  requestAnimationFrame(update);
}

function initCounters() {
  const items = document.querySelectorAll('[data-count]');
  if (!items.length) return;
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const el = entry.target;
        animateCounter(el, parseInt(el.dataset.count));
        observer.unobserve(el);
      }
    });
  }, { threshold: 0.5 });
  items.forEach(el => observer.observe(el));
}

/* ── Load upcoming events ─────────────────────── */
async function loadEvents() {
  const container = document.getElementById('events-container');
  if (!container) return;

  try {
    const res = await fetch(`${CONFIG.API_BASE}/public/events?count=6`);
    const events = await res.json();

    if (!events.length) {
      container.innerHTML = `<div class="events-empty">No upcoming events at this time. Check back soon!</div>`;
      return;
    }

    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const typeColors = { holiday: '#EF4444', exam: '#8B5CF6', sports: '#10B981', academic: '#3B82F6', general: '#F59E0B' };

    container.innerHTML = events.map(ev => {
      const d = new Date(ev.event_date);
      const typeLabel = (ev.event_type || 'Event').replace(/_/g, ' ');
      return `
        <div class="event-card">
          <div class="event-date-band">
            <div>
              <div class="event-date-num">${String(d.getUTCDate()).padStart(2,'0')}</div>
              <div class="event-date-month">${months[d.getUTCMonth()]}</div>
              <div class="event-date-year">${d.getUTCFullYear()}</div>
            </div>
            <div class="event-divider"></div>
            <div class="event-type-tag">${typeLabel}</div>
          </div>
          <div class="event-body">
            <h4>${escHtml(ev.title)}</h4>
            ${ev.description ? `<p>${escHtml(ev.description.slice(0,100))}${ev.description.length>100?'…':''}</p>` : '<p></p>'}
            ${ev.location ? `<div class="event-location">📍 ${escHtml(ev.location)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    container.innerHTML = `<div class="events-empty">Unable to load events. Please visit the school office for the latest schedule.</div>`;
  }
}

function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

/* ── Portal button links ──────────────────────── */
function initPortalLinks() {
  document.querySelectorAll('[data-portal]').forEach(el => {
    el.href = CONFIG.ERP_URL + '/login';
  });
}

/* ── Scroll reveal (simple) ──────────────────── */
function initReveal() {
  const els = document.querySelectorAll('.reveal');
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('revealed'); obs.unobserve(e.target); } });
  }, { threshold: 0.1, rootMargin: '0px 0px -40px 0px' });
  els.forEach(el => obs.observe(el));
}

/* ── Init ─────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  initMobileMenu();
  initCounters();
  initPortalLinks();
  initReveal();
  loadEvents();
});
