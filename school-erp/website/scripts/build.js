'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');
const ASSET_SOURCE = path.join(ROOT, 'media-b64');
const CONTENT_FILE = path.join(ROOT, 'site-content.json');

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
  });
}
function trustedMarkup(value) { return String(value == null ? '' : value); }
function route(key) {
  if (!key || key === 'home') return '/';
  return '/' + key;
}
function asset(name) { return '/assets/' + encodeURIComponent(name); }
function image(name, alt, className) {
  if (!name) return '';
  return '<div class="' + (className || 'photo') + '"><img src="' + asset(name) + '" alt="' + esc(alt || '') + '" loading="lazy"></div>';
}
function pageLink(key, label) {
  return '<a class="linkline" href="' + route(key) + '">' + esc(label || 'Explore this page') + ' ↗</a>';
}
function externalAttrs(url) {
  return /^https?:\/\//i.test(String(url || '')) ? ' target="_blank" rel="noopener noreferrer"' : '';
}
function renderSection(section) {
  var out = '';
  if (section.type === 'split' || section.type === 'splitDark') {
    out += '<section class="' + (section.type === 'splitDark' ? 'darkband' : 'section') + '"><div class="wrap split"><div>';
    out += '<div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2>';
    out += '<div class="copy">' + esc(section.copy) + '</div>';
    if (section.link) out += pageLink(section.link, section.linkText);
    out += '</div>' + image(section.image, section.alt) + '</div></section>';
  }
  if (section.type === 'cards') {
    out += '<section class="section soft"><div class="wrap"><div class="section-head">';
    out += '<div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2>';
    if (section.copy) out += '<p class="copy">' + esc(section.copy) + '</p>';
    out += '</div><div class="cards">';
    (section.cards || []).forEach(function (card) {
      out += '<article class="card">';
      if (card[2]) out += '<img src="' + asset(card[2]) + '" alt="' + esc(card[0]) + '" loading="lazy">';
      out += '<div class="cardbody"><div class="kicker">PEBBLES COLLEGE</div><h3>' + esc(card[0]) + '</h3><p>' + esc(card[1]) + '</p>';
      if (card[3]) out += '<a class="linkline" href="' + route(card[3]) + '">Discover more ↗</a>';
      out += '</div></article>';
    });
    out += '</div></div></section>';
  }
  if (section.type === 'missionVision') {
    out += '<section class="section"><div class="wrap"><div class="section-head"><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2></div>';
    out += '<div class="missiongrid"><article class="mission"><div class="eyebrow">Our mission</div><h3>What we are here to do</h3><p>' + esc(section.mission) + '</p></article>';
    out += '<article class="mission vision"><div class="eyebrow">Our vision</div><h3>What we aspire to become</h3><p>' + esc(section.vision) + '</p></article></div></div></section>';
  }
  if (section.type === 'values') {
    out += '<section class="section soft"><div class="wrap"><div class="section-head"><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2><p class="copy">' + esc(section.copy) + '</p></div><div class="valuesgrid">';
    (section.values || []).forEach(function (value) {
      out += '<article class="value"><b>' + esc(value[0]) + '</b><p>' + esc(value[1]) + '</p></article>';
    });
    out += '</div></div></section>';
  }
  if (section.type === 'gallery') {
    out += '<section class="section"><div class="wrap"><div class="section-head"><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2><p class="copy">' + esc(section.copy) + '</p>';
    if (section.link) out += pageLink(section.link, section.linkText);
    out += '</div><div class="gallery">';
    (section.images || []).forEach(function (name) {
      out += '<img src="' + asset(name) + '" alt="Pebbles College learning environment" loading="lazy">';
    });
    out += '</div></div></section>';
  }
  if (section.type === 'steps') {
    out += '<section class="section soft"><div class="wrap"><div class="section-head"><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2></div><div class="steps">';
    (section.steps || []).forEach(function (step) {
      out += '<article class="step"><strong>' + esc(step[0]) + '</strong><h3>' + esc(step[1]) + '</h3><p>' + esc(step[2]) + '</p></article>';
    });
    out += '</div></div></section>';
  }
  if (section.type === 'cambridge') {
    out += '<section class="section"><div class="wrap"><div class="section-head"><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2><p class="copy">' + esc(section.copy) + '</p></div>';
    out += '<div class="cambridge-panel"><img src="' + asset('cambridge-logo.png') + '" alt="Cambridge logo"><div><h3>Cambridge learning pathway</h3><p class="copy">Cambridge information is presented within Academics, not as a separate main navigation page.</p></div></div>';
    out += '<div style="margin-top:24px">' + image(section.image, section.alt) + '</div></div></section>';
  }
  if (section.type === 'resources') {
    out += '<section class="section soft"><div class="wrap"><div class="section-head"><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2><p class="copy">' + esc(section.copy) + '</p></div>';
    out += '<div class="resource"><h3>Curriculum downloads</h3><p class="copy">Approved scope-and-sequence documents and curriculum guides will appear here when supplied by the school.</p><div class="notice">' + esc(section.note) + '</div></div></div></section>';
  }
  if (section.type === 'fees') {
    out += '<section class="section soft"><div class="wrap"><div class="section-head"><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2><p class="copy">' + esc(section.copy) + '</p></div>';
    out += '<div class="feegrid"><div class="fee"><div class="eyebrow">Enrolled pupils</div><strong>K160</strong><p class="copy">Previously advertised daily rate</p></div>';
    out += '<div class="fee"><div class="eyebrow">Non-enrolled pupils</div><strong>K200</strong><p class="copy">Previously advertised daily rate</p></div></div>';
    out += '<div class="notice">' + esc(section.note) + '</div></div></section>';
  }
  if (section.type === 'calendar') {
    out += '<section class="section soft"><div class="wrap"><div class="calendar-heading"><div><div class="eyebrow">Plan ahead</div><h2>Upcoming school events.</h2><p class="copy">Term dates, parent meetings, celebrations and school activities will be shown here as the school confirms them.</p></div>';
    out += '<div class="calendar-key"><span><i></i> School events</span><span><i></i> Term dates</span></div></div><div class="calendar-panel">';
    out += '<div class="calendar-empty"><span class="calendar-icon">▦</span><h3>School calendar updates</h3><p>The calendar section is ready. Official upcoming dates and event details are awaiting confirmation from the school.</p>';
    out += '<a class="button button-secondary" href="mailto:Office.pebblescollege@gmail.com?subject=School%20Calendar%20Enquiry">Ask for the latest calendar ↗</a></div>';
    out += '<div class="calendar-side"><h3>What you will find here</h3><article><b>Term dates</b><span>Term openings, breaks and closing dates</span></article>';
    out += '<article><b>School events</b><span>Sports days, performances and celebrations</span></article><article><b>Parent community</b><span>Meetings, information sessions and notices</span></article>';
    out += '<article><b>Important reminders</b><span>Key dates and school-wide announcements</span></article></div></div></div></section>';
  }
  if (section.type === 'notice') {
    out += '<section class="section"><div class="wrap"><div class="eyebrow">Information</div><h2>' + trustedMarkup(section.title) + '</h2><div class="notice">' + esc(section.copy) + '</div></div></section>';
  }
  if (section.type === 'contact') {
    out += '<section class="section"><div class="wrap"><div class="section-head"><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2><p class="copy">' + esc(section.copy) + '</p></div>';
    out += '<div class="contact-layout"><div class="contactgrid">';
    (section.details || []).forEach(function (detail, index) {
      var icon = index === 0 ? '☎' : (index === 1 ? '✉' : '⌖');
      out += '<article class="contactcard"><span class="contact-icon">' + icon + '</span><b>' + esc(detail[0]) + '</b><p>' + (detail[2] ? '<a href="' + esc(detail[2]) + '">' + esc(detail[1]) + '</a>' : esc(detail[1])) + '</p></article>';
    });
    out += '<div class="contact-note"><b>Planning a school visit?</b><p>Send us a message and our team can help you arrange a suitable time.</p></div></div>';
    out += '<form class="enquiry-form" id="schoolEnquiryForm"><div class="form-heading"><div class="eyebrow">Send an enquiry</div><h3>How can we help?</h3><p class="copy">Complete the form and your email app will open with your enquiry ready to send.</p></div>';
    out += '<div class="form-grid"><label>Full name<input name="name" autocomplete="name" required placeholder="Your full name"></label>';
    out += '<label>Email address<input name="email" type="email" autocomplete="email" required placeholder="you@example.com"></label>';
    out += '<label>Phone number<input name="phone" type="tel" autocomplete="tel" placeholder="+260"></label>';
    out += '<label>I am enquiring about<select name="topic" required><option value="">Choose a topic</option><option>Admissions</option><option>Book a school visit</option><option>Outside School Hours Care</option><option>Academic programmes</option><option>General enquiry</option></select></label>';
    out += '<label class="form-full">Message<textarea name="message" rows="5" required placeholder="Tell us how we can help..."></textarea></label></div>';
    out += '<button class="button form-submit" type="submit">Prepare my enquiry ↗</button><p class="form-disclaimer">Your email application will open to send this message. This website form does not store submissions.</p></form></div></div></section>';
  }
  if (section.type === 'cta') {
    out += '<section class="cta-band"><div class="wrap cta-inner"><div><div class="eyebrow">' + esc(section.eyebrow) + '</div><h2>' + trustedMarkup(section.title) + '</h2><p>' + esc(section.copy) + '</p></div>';
    out += '<a class="button" href="' + esc(section.url) + '"' + externalAttrs(section.url) + '>' + esc(section.button) + ' ↗</a></div></section>';
  }
  return out;
}

function buildHero(key, page) {
  var heroName = page.hero || (key === 'home' ? 'school-community.webp' : 'pupil-portrait.webp');
  if (heroName === 'homepage-hero.jpg') heroName = 'school-community.webp';
  var html = '<section class="hero ' + (key === 'home' ? 'hero-home' : '') + '"><div class="hero-img"><img src="' + asset(heroName) + '" alt="' + esc(page.heroAlt || 'Pebbles College International School') + '" fetchpriority="high"></div>';
  html += '<div class="hero-inner"><div class="eyebrow">' + esc(page.eyebrow) + '</div><h1>' + trustedMarkup(page.title) + '</h1><p class="intro">' + esc(page.intro) + '</p>';
  if (key === 'home') {
    html += '<div class="hero-actions"><a class="button" href="https://admissions.pebbleseducation.com.au" target="_blank" rel="noopener">Apply for admission ↗</a>';
    html += '<a class="button button-secondary" href="mailto:Office.pebblescollege@gmail.com?subject=School%20Visit%20Enquiry">Book a school visit</a></div>';
    html += '<div class="hero-highlights"><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5.5A3.5 3.5 0 0 1 6.5 2H21v17H6.5A3.5 3.5 0 0 0 3 22Z"/><path d="M3 5.5V22M7 6h10M7 10h10"/></svg>Cambridge curriculum</span>';
    html += '<span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2 21v-1.5A5.5 5.5 0 0 1 7.5 14h3a5.5 5.5 0 0 1 5.5 5.5V21M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14a5.5 5.5 0 0 1 4 5.3V21"/></svg>Caring, experienced staff</span>';
    html += '<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5C11 3.5 5 7 5 13a6 6 0 0 0 6 6c6 0 9.5-6 9.5-15.5Z"/><path d="M3 22c3-6 7-9 13-13"/></svg>Holistic development</span></div>';
  }
  if (key === 'admissions') {
    html += '<a class="button" href="https://admissions.pebbleseducation.com.au" target="_blank" rel="noopener">Begin your admission journey ↗</a>';
  }
  html += '</div></section>';
  return html;
}

function renderNavigation(key) {
  var schoolLifeActive = key === 'school-life' || key === 'oshc';
  var nav = '<nav class="navlinks" id="desktopNav">';
  nav += '<a href="/about" class="' + (key === 'about' ? 'active' : '') + '">About</a>';
  nav += '<a href="/academics" class="' + (key === 'academics' ? 'active' : '') + '">Academics</a>';
  nav += '<a href="/admissions" class="' + (key === 'admissions' ? 'active' : '') + '">Admissions</a>';
  nav += '<div class="nav-item"><a href="/school-life" class="' + (schoolLifeActive ? 'active' : '') + '">School Life⌄</a><div class="nav-submenu"><a href="/school-life">School Life overview</a><a href="/oshc">Outside School Hours Care</a></div></div>';
  nav += '<a href="/news-events" class="' + (key === 'news-events' ? 'active' : '') + '">News &amp; Events</a>';
  nav += '<a href="/contact" class="' + (key === 'contact' ? 'active' : '') + '">Contact</a></nav>';
  return nav;
}

function renderMobileNavigation() {
  return '<nav class="mobile-nav" id="mobileNav">' +
    '<a href="/">Home</a><a href="/about">About</a><a href="/academics">Academics</a><a href="/admissions">Admissions</a>' +
    '<a href="/school-life">School Life</a><a href="/oshc">Outside School Hours Care</a><a href="/news-events">News &amp; Events</a><a href="/contact">Contact</a>' +
    '<a class="mobile-nav-portal" href="https://portal.pebbleseducation.com.au" target="_blank" rel="noopener">Parent Portal ↗</a>' +
    '<a class="mobile-nav-cta" href="https://admissions.pebbleseducation.com.au" target="_blank" rel="noopener">Apply Online ↗</a></nav>';
}

function renderPage(key, page) {
  var title = page.label + ' | Pebbles College International School';
  var description = esc(page.intro || 'Pebbles College International School, Chilanga, Lusaka, Zambia.');
  var html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
  html += '<meta name="theme-color" content="#123d78"><meta name="description" content="' + description + '">';
  html += '<title>' + esc(title) + '</title><link rel="icon" type="image/png" href="/assets/logo.png">';
  html += '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>';
  html += '<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet">';
  html += '<link rel="stylesheet" href="/site-v2.css"></head><body>';
  html += '<div id="introSplash" aria-label="Welcome to Pebbles College"><img class="splash-logo" src="/assets/logo.png" alt="Pebbles College logo"><div class="splash-title">PEBBLES COLLEGE</div><div class="splash-sub">INTERNATIONAL SCHOOL</div><div class="splash-line"></div></div>';
  html += '<div class="topline"><div class="wrap"><span class="top-contact">Chilanga Campus · Lusaka, Zambia</span><span class="top-contact-links">';
  html += '<a href="mailto:Office.pebblescollege@gmail.com">Office.pebblescollege@gmail.com</a><a href="tel:+260770272008">+260 770 272 008</a></span></div></div>';
  html += '<header><div class="wrap nav"><a class="brand" href="/" aria-label="Pebbles College home"><img src="/assets/logo.png" alt="Pebbles College school logo"></a>';
  html += '<div class="partnerlogos"><img src="/assets/cambridge-logo.png" alt="Cambridge logo"></div>';
  html += renderNavigation(key);
  html += '<a class="navcta navcta-portal" href="https://portal.pebbleseducation.com.au" target="_blank" rel="noopener">Parent Portal</a>';
  html += '<a class="navcta navcta-apply" href="https://admissions.pebbleseducation.com.au" target="_blank" rel="noopener">Apply Now ↗</a>';
  html += '<button class="toggle" id="menuToggle" aria-expanded="false" aria-label="Open navigation">☰</button></div>';
  html += renderMobileNavigation() + '</header>';
  html += '<main id="page">' + buildHero(key, page);
  (page.sections || []).forEach(function (section) { html += renderSection(section); });
  html += '</main><footer><div class="wrap"><div class="footgrid"><div><img class="footlogo" src="/assets/logo.png" alt="Pebbles College"><p>Curious minds. Confident futures.<br>Chilanga, Lusaka, Zambia.</p></div>';
  html += '<div><h3>Explore</h3><a href="/">Home</a><a href="/about">About</a><a href="/academics">Academics</a><a href="/admissions">Admissions</a><a href="/school-life">School Life</a><a href="/oshc">Outside School Hours Care</a><a href="/news-events">News &amp; Events</a><a href="/contact">Contact</a></div>';
  html += '<div><h3>Contact</h3><a href="tel:+260770272008">+260 770 272 008</a><a href="mailto:Office.pebblescollege@gmail.com">Office.pebblescollege@gmail.com</a><a href="https://portal.pebbleseducation.com.au" target="_blank" rel="noopener">Parent Portal ↗</a><a href="https://admissions.pebbleseducation.com.au" target="_blank" rel="noopener">Admissions portal ↗</a></div></div>';
  html += '<div class="copyright">© ' + new Date().getFullYear() + ' Pebbles College International School · Chilanga, Lusaka, Zambia</div></div></footer>';
  html += '<script src="/site-v2.js" defer></script></body></html>';
  return html;
}

function main() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST, 'assets'), { recursive: true });
  const content = JSON.parse(fs.readFileSync(CONTENT_FILE, 'utf8'));
  const assetFiles = fs.readdirSync(ASSET_SOURCE).filter(function (name) { return name.endsWith('.b64'); });
  assetFiles.forEach(function (name) {
    const baseName = name.slice(0, -4);
    const encoded = fs.readFileSync(path.join(ASSET_SOURCE, name), 'utf8').trim();
    fs.writeFileSync(path.join(DIST, 'assets', baseName), Buffer.from(encoded, 'base64'));
  });
  fs.copyFileSync(path.join(ROOT, 'site-v2.css'), path.join(DIST, 'site-v2.css'));
  fs.copyFileSync(path.join(ROOT, 'site-v2.js'), path.join(DIST, 'site-v2.js'));
  const order = ['home', 'about', 'academics', 'admissions', 'school-life', 'oshc', 'news-events', 'contact'];
  order.forEach(function (key) {
    if (!content[key]) throw new Error('Missing page content: ' + key);
    const fileName = key === 'home' ? 'index.html' : key + '.html';
    fs.writeFileSync(path.join(DIST, fileName), renderPage(key, content[key]), 'utf8');
  });
  fs.writeFileSync(path.join(DIST, 'robots.txt'), 'User-agent: *\nAllow: /\n', 'utf8');
  console.log('[website] Built ' + order.length + ' independent HTML pages and ' + assetFiles.length + ' image assets.');
}
main();
