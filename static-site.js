// ============================================================================
//  Static-site client script (multi-page build). No SPA routing or client i18n:
//  every page is its own static HTML with text already baked in. This handles
//  interactivity (hero slideshow, language navigation, mobile nav, reveals, forms,
//  decree viewer) and applies edits made in the admin since the page was built.
// ============================================================================

// Language switch = go to the same page in the chosen language (real navigation).
window.switchLanguage = function (lang) {
  if (['en', 'ar', 'fr'].indexOf(lang) === -1) lang = 'en';
  var path = location.pathname.replace(/^\/(ar|fr)(?=\/|$)/, '');
  if (!path) path = '/';
  var target = (lang === 'en') ? path : ('/' + lang + (path === '/' ? '' : path));
  location.href = target || '/';
};

// ---- Homepage hero: rotating photo slideshow (one quote per photo) ----
(function () {
  function initHeroSlideshow() {
    var show = document.querySelector('.hero-slideshow');
    if (!show) return;
    var slides = [].slice.call(show.querySelectorAll('.hero-slide'));
    var quotes = [].slice.call(document.querySelectorAll('.hero-quote'));
    var dots = [].slice.call(document.querySelectorAll('.hero-dot'));
    var prev = document.querySelector('.hero-arrow.prev'), next = document.querySelector('.hero-arrow.next');
    var n = slides.length;
    if (!n) return;
    var i = 0, timer = null, DELAY = 6000;
    function go(idx) {
      i = (idx + n) % n;
      slides.forEach(function (s, k) { s.classList.toggle('is-active', k === i); });
      quotes.forEach(function (q, k) { q.classList.toggle('is-active', k === i); });
      dots.forEach(function (d, k) { d.classList.toggle('is-active', k === i); });
    }
    function stop() { if (timer) { clearInterval(timer); timer = null; } }
    function start() { stop(); if (n > 1) timer = setInterval(function () { go(i + 1); }, DELAY); }
    if (prev) prev.addEventListener('click', function () { go(i - 1); start(); });
    if (next) next.addEventListener('click', function () { go(i + 1); start(); });
    dots.forEach(function (d) { d.addEventListener('click', function () { go(+d.getAttribute('data-i')); start(); }); });
    go(0); start();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initHeroSlideshow);
  else initHeroSlideshow();
})();

// ---- Page interactivity ----
document.addEventListener('DOMContentLoaded', function () {
  // Language buttons (the build strips inline onclick handlers so the Content-Security-Policy can stay strict)
  document.querySelectorAll('.lang-btn[data-lang]').forEach(function (btn) {
    btn.addEventListener('click', function () { window.switchLanguage(btn.getAttribute('data-lang')); });
  });

  // Reveal-on-scroll
  function triggerReveals() {
    var reveals = document.querySelectorAll('.reveal');
    var wh = window.innerHeight;
    reveals.forEach(function (r) {
      if (r.getBoundingClientRect().top < wh - 50) r.classList.add('active');
    });
  }
  triggerReveals();
  window.addEventListener('scroll', triggerReveals);
  window.addEventListener('load', triggerReveals);

  // Mobile hamburger
  var hamburger = document.getElementById('hamburger');
  var navLinks = document.querySelector('.nav-links');
  if (hamburger) hamburger.addEventListener('click', function () {
    hamburger.classList.toggle('active');
    if (navLinks) navLinks.classList.toggle('active');
  });

  // Mobile dropdown toggle
  document.querySelectorAll('.nav-dropdown').forEach(function (dd) {
    var btn = dd.querySelector('.nav-dropbtn');
    if (btn) btn.addEventListener('click', function (e) {
      if (window.innerWidth <= 1024) { e.stopPropagation(); dd.classList.toggle('active'); }
    });
  });

  // Close mobile menu on simple link click
  document.querySelectorAll('.nav-links > li > a:not(.nav-dropbtn)').forEach(function (link) {
    link.addEventListener('click', function () {
      if (window.innerWidth <= 1024) {
        if (hamburger) hamburger.classList.remove('active');
        if (navLinks) navLinks.classList.remove('active');
      }
    });
  });

  // Contact form → POST /api/contact (sends via ESO's Microsoft 365)
  document.querySelectorAll('.js-contact-form').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var status = form.querySelector('.form-status');
      var btn = form.querySelector('button[type=submit]');
      var val = function (n) { var el = form.querySelector('[name="' + n + '"]'); return el ? el.value : ''; };
      function show(msg, ok) {
        if (!status) return;
        status.textContent = msg; status.style.display = 'block';
        status.style.background = ok ? '#ecfdf5' : '#fef2f2';
        status.style.color = ok ? '#065f46' : '#991b1b';
        status.style.border = '1px solid ' + (ok ? '#a7f3d0' : '#fecaca');
      }
      // The firm's inbox as baked into the contact block (editable in the admin); used by the relay.
      var siteEmail = ((document.getElementById('contact-email') || {}).textContent || '').trim() || 'info@eso-acc.com';
      // Replies are baked onto the form in the page's language.
      var say = function (key) { return (form.getAttribute('data-portal-form-' + key) || '').replace('{email}', siteEmail); };
      var data = { name: val('Name'), email: val('Email'), subject: val('Subject'), message: val('Message'), company: val('company') };
      if (!data.name || !data.email || !data.message) { show(say('missing'), false); return; }
      var label = btn ? btn.textContent : '';
      if (btn) { btn.disabled = true; btn.textContent = say('sending'); }
      // Relay used when the site's own mail sending is not configured: the browser posts to
      // formsubmit.co (the same service the careers form uses), which only accepts browser origins.
      function relay(to) {
        return fetch('https://formsubmit.co/ajax/' + encodeURIComponent(to), {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ _subject: 'Website inquiry: ' + (data.subject || 'Website inquiry'), _replyto: data.email, _template: 'table', name: data.name, email: data.email, subject: data.subject, message: data.message })
        }).then(function (r) { return r.json(); }).then(function (d) { return !!(d && (d.success === true || d.success === 'true')); });
      }
      fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          if (res.ok && res.d && res.d.ok) return true;
          var fb = res.d && res.d.fallback;
          return relay((fb && fb.provider === 'formsubmit' && fb.to) ? fb.to : siteEmail);
        }, function () { return relay(siteEmail); })
        .catch(function () { return false; })
        .then(function (sent) { show(say(sent ? 'sent' : 'failed'), sent); if (sent) form.reset(); })
        .then(function () { if (btn) { btn.disabled = false; btn.textContent = label; } });
    });
  });

  // Careers "Apply" buttons: preselect role + scroll to form
  var positionSelect = document.getElementById('position');
  document.querySelectorAll('.apply-btn').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      var role = btn.getAttribute('data-role');
      if (positionSelect && role) positionSelect.value = role;
      var form = document.getElementById('apply-form');
      if (form) { e.preventDefault(); form.scrollIntoView({ behavior: 'smooth' }); }
    });
  });

  // Careers form (formsubmit relay): come back to this same page afterwards instead of a
  // formsubmit page, and show the baked, translated thank-you when we do.
  document.querySelectorAll('form.contact-form-submit').forEach(function (form) {
    var next = document.createElement('input');
    next.type = 'hidden'; next.name = '_next';
    next.value = location.origin + location.pathname + '?sent=1';
    form.appendChild(next);
  });
  if (/[?&]sent=1(&|$)/.test(location.search)) {
    var thanks = document.querySelector('.careers-status');
    if (thanks) { thanks.style.display = 'block'; thanks.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }

  // Laws & decrees: open the PDF in a pop-up on computers. Phones and tablets follow the link
  // itself, because they cannot scroll a PDF inside a page.
  var modal = document.getElementById('pdf-modal'), frame = document.getElementById('iframe-container');
  function closePdf() { if (modal) modal.style.display = 'none'; if (frame) frame.innerHTML = ''; }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('.view-pdf-btn');
    if (btn) {
      if (!modal || !frame || e.metaKey || e.ctrlKey || e.shiftKey || !window.matchMedia('(min-width: 1025px) and (hover: hover)').matches) return;
      e.preventDefault();
      var pdf = document.createElement('iframe');
      pdf.src = btn.href; pdf.title = btn.textContent; pdf.style.cssText = 'width:100%;height:100%;border:0;';
      frame.innerHTML = ''; frame.appendChild(pdf);
      modal.style.display = 'block';
      modal.querySelector('.close-modal').focus();
    } else if (e.target === modal || e.target.closest('.close-modal')) closePdf();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePdf(); });
});

// ---- Live CMS ----
// Pages ship with the CMS content already in the HTML. When something has been saved in the
// admin since that build, this brings the open page up to date. If storage cannot be reached
// the built page simply stands.
document.addEventListener('DOMContentLoaded', function () {
  var C = window.EsoCms, html = document.documentElement, lang = html.getAttribute('lang') || 'en';
  if (!C) return;
  var byId = function (id) { return document.getElementById(id); };
  var each = function (sel, fn) { [].forEach.call(document.querySelectorAll(sel), fn); };
  var getJson = function (url) { return fetch(url).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error('HTTP ' + r.status); return d; }); }); };
  // Runs `apply` only if what is stored now differs from what this page was built with.
  function ifChanged(name, apply) {
    return getJson('/api/' + name + '?live=1').then(function (d) { if (d.rev !== html.getAttribute('data-' + name + '-rev')) return apply(d.data); });
  }
  // Later objects win; empty values never hide a default.
  function merge() {
    var out = {};
    [].forEach.call(arguments, function (o) { Object.keys(o || {}).forEach(function (k) { if (o[k] != null && o[k] !== '') out[k] = o[k]; }); });
    return out;
  }
  var slug = (location.pathname.match(/\/insights\/([^/]+)\/?$/) || [])[1];
  var insights = (lang === 'en' ? '' : '/' + lang) + '/insights';

  // `base` holds the built-in value of everything this build overrode, so that a setting
  // reset in the admin goes back to its default here too.
  function applyContent(live, base) {
    var lead = merge(base.leadership, live.leadership), role = (lead.role || {})[lang], bio = (lead.bio || {})[lang];
    var text = merge((base.text || {})[lang], (live.text || {})[lang], { role_founder: role, desc_founder: bio });
    each('[data-i18n]', function (el) { var v = text[el.getAttribute('data-i18n')]; if (v == null) return; if (el.tagName === 'OPTION') el.textContent = v; else el.innerHTML = v; });
    each('[data-i18n-placeholder]', function (el) { var v = text[el.getAttribute('data-i18n-placeholder')]; if (v != null) el.setAttribute('placeholder', v); });
    each('[data-i18n-msgs]', function (el) { el.getAttribute('data-i18n-msgs').split(' ').forEach(function (k) { if (text[k] != null) el.setAttribute('data-' + k.replace(/_/g, '-'), text[k]); }); });

    var images = merge(base.images, live.images, { ceo_portrait: lead.photo });
    each('[data-img-key]', function (el) {
      var url = images[el.getAttribute('data-img-key')]; if (!url) return;
      if (el.tagName !== 'IMG') { el.setAttribute('style', C.withImage(el.getAttribute('style'), url)); return; }
      if (el.getAttribute('src') !== url) { el.removeAttribute('width'); el.removeAttribute('height'); el.src = url; }
    });

    if (lead.name && byId('lead-name')) byId('lead-name').textContent = lead.name;
    if (byId('staff-grid')) { if (live.team && live.team.length) byId('staff-grid').innerHTML = C.teamHtml(live.team); else if (base.team) byId('staff-grid').innerHTML = base.team; }

    var contact = merge(base.contact, live.contact);
    if (contact.address && byId('contact-address')) byId('contact-address').textContent = contact.address;
    if (contact.poBox && byId('contact-pobox')) byId('contact-pobox').textContent = contact.poBox;
    if (byId('contact-phones') && C.phoneList(contact.phones).length) byId('contact-phones').innerHTML = C.phonesHtml(contact.phones);
    if (contact.email) {
      if (byId('contact-email')) { byId('contact-email').textContent = contact.email; byId('contact-email').setAttribute('href', 'mailto:' + contact.email); }
      each('.contact-form-submit', function (f) { f.setAttribute('action', 'https://formsubmit.co/' + contact.email); });
    }

    var css = C.themeCss(live.theme), sheet = byId('eso-theme'), font = C.themeFontUrl(live.theme);
    if (css && !sheet) { sheet = document.createElement('style'); sheet.id = 'eso-theme'; document.head.appendChild(sheet); }
    if (sheet) sheet.textContent = css;
    if (font) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = font; document.head.appendChild(l); }

    var hidden = (live.studies && live.studies.hidden) || [];
    each('.insight-card:not(.admin-card), .news-access-list a[href*="/insights/"]', function (el) {
      var a = el.matches('a') ? el : el.querySelector('a[href*="/insights/"]');
      el.style.display = a && hidden.indexOf(a.getAttribute('href').split('/insights/')[1]) !== -1 ? 'none' : '';
    });
    if (slug && hidden.indexOf(slug) !== -1) location.replace(insights);
  }

  function showArticle(items) {
    var a = items.filter(function (x) { return x.slug === slug; })[0];
    var title = a ? C.pick(a.title, lang) : byId('article-page').getAttribute('data-news-article-missing');
    document.title = title + ' | ESO Insights';
    byId('article-title').textContent = byId('article-crumb').textContent = title;
    byId('article-date').textContent = a ? C.fmtDate(a.date, lang) : '';
    byId('article-cat').textContent = a ? a.category || 'Insights' : '';
    byId('article-cat').style.display = a ? '' : 'none';
    byId('article-body').innerHTML = a ? C.articleBodyHtml(a, lang) : '';
    if (a && a.image) document.querySelector('#article-page .study-header').setAttribute('style', C.articleHeaderStyle(a.image));
  }

  var quiet = function () {};
  ifChanged('content', function (live) { return getJson('/cms-base.json').then(function (base) { applyContent(live, base); }); }).catch(quiet);
  if (byId('insights-grid')) ifChanged('articles', function (items) {
    each('#insights-grid .admin-card', function (c) { c.remove(); });
    byId('insights-grid').insertAdjacentHTML('afterbegin', C.articleCardsHtml(items, lang));
  }).catch(quiet);
  if (byId('decrees-list')) ifChanged('decrees', function (items) {
    var el = byId('decrees-list');
    el.innerHTML = C.decreesHtml(items, lang, { empty: el.getAttribute('data-mof-empty'), open: el.getAttribute('data-mof-open-decree'), published: el.getAttribute('data-published-label') });
  }).catch(quiet);
  // An article published since the build has no page of its own yet: it is shown in the
  // empty article page (see "rewrites" in vercel.json), which must never stay blank.
  if (byId('article-page')) ifChanged('articles', showArticle).catch(function () { if (html.hasAttribute('data-article-shell')) showArticle([]); });
});
