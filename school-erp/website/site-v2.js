'use strict';

(function () {
  var menuButton = document.getElementById('menuToggle');
  var mobileNav = document.getElementById('mobileNav');
  if (menuButton && mobileNav) {
    menuButton.addEventListener('click', function () {
      var open = mobileNav.classList.toggle('open');
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
      menuButton.textContent = open ? '×' : '☰';
    });
    mobileNav.querySelectorAll('a').forEach(function (anchor) {
      anchor.addEventListener('click', function () {
        mobileNav.classList.remove('open');
        menuButton.setAttribute('aria-expanded', 'false');
        menuButton.setAttribute('aria-label', 'Open navigation');
        menuButton.textContent = '☰';
      });
    });
  }

  var splash = document.getElementById('introSplash');
  if (splash) window.setTimeout(function () { splash.classList.add('done'); }, 1750);

  var progress = document.getElementById('scroll-bar');
  if (progress) {
    var updateProgress = function () {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      progress.style.width = (max > 0 ? Math.min(window.scrollY / max * 100, 100) : 0) + '%';
    };
    window.addEventListener('scroll', updateProgress, { passive: true });
    updateProgress();
  }

  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!form || form.id !== 'schoolEnquiryForm') return;
    event.preventDefault();
    var values = new FormData(form);
    var subject = encodeURIComponent('Website enquiry: ' + values.get('topic'));
    var body = encodeURIComponent([
      'Name: ' + values.get('name'),
      'Email: ' + values.get('email'),
      'Phone: ' + (values.get('phone') || 'Not provided'),
      'Enquiry type: ' + values.get('topic'),
      '',
      'Message:',
      values.get('message')
    ].join('\n'));
    window.location.href = 'mailto:Office.pebblescollege@gmail.com?subject=' + subject + '&body=' + body;
  });
})();
