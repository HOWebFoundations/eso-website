// ============================================================================
//  Rendering shared by the static build (scripts/build-static.mjs) and the live
//  pages (static-site.js), so a page looks the same whether its CMS content was
//  baked in at build time or applied in the browser after an edit in the admin.
//  No DOM access here: every function takes data and returns a string.
// ============================================================================
(function (root) {
  'use strict';

  var LOCALES = { en: 'en-US', fr: 'fr-FR', ar: 'ar' };
  var DECREE_TYPES = {
    Law: { en: 'Law', fr: 'Loi', ar: 'قانون' },
    Decree: { en: 'Decree', fr: 'Décret', ar: 'مرسوم' },
    Decision: { en: 'Decision', fr: 'Décision', ar: 'قرار' }
  };
  var READ_LABEL = { en: 'Read Full Study →', fr: "Lire l'étude →", ar: 'اقرأ المقال ←' };

  // Font presets offered by the admin's Design tab (FONT_PRESETS there lists the same keys).
  var FONTS = {
    default: { head: "'Montserrat', sans-serif", body: "'Inter', sans-serif" },
    inter: { head: "'Inter', sans-serif", body: "'Inter', sans-serif" },
    playfair: { head: "'Playfair Display', serif", body: "'Inter', sans-serif", google: 'Playfair+Display:wght@500;600;700' },
    lora: { head: "'Lora', serif", body: "'Inter', sans-serif", google: 'Lora:wght@500;600;700' },
    poppins: { head: "'Poppins', sans-serif", body: "'Poppins', sans-serif", google: 'Poppins:wght@300;400;500;600;700' },
    system: { head: 'system-ui, -apple-system, Segoe UI, sans-serif', body: 'system-ui, -apple-system, Segoe UI, sans-serif' },
    georgia: { head: "Georgia, 'Times New Roman', serif", body: "Georgia, 'Times New Roman', serif" }
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pick(o, lang) { return (o && (o[lang] || o.en)) || ''; }
  function langPath(lang, path) { return (lang === 'en' ? '' : '/' + lang) + path; }

  function fmtDate(d, lang) {
    var dt = new Date(String(d || '') + 'T00:00:00');
    if (isNaN(dt)) return String(d || '');
    try { return new Intl.DateTimeFormat(LOCALES[lang] || 'en-US', { year: 'numeric', month: 'long', day: 'numeric' }).format(dt); }
    catch (e) { return String(d); }
  }

  // Characters that would end url('…') early are percent-encoded.
  function cssUrl(u) {
    return String(u || '').replace(/['"()\\\s]/g, function (c) { return '%' + ('0' + c.charCodeAt(0).toString(16)).slice(-2).toUpperCase(); });
  }
  // Swap the picture inside an inline style, keeping any gradient laid over it.
  function withImage(style, url) {
    var st = style || '', next = "url('" + cssUrl(url) + "')";
    return /url\([^)]*\)/.test(st) ? st.replace(/url\([^)]*\)/, function () { return next; }) : st + '; background-image: ' + next;
  }

  function decreesHtml(items, lang, labels) {
    if (!items || !items.length) return '<p class="decrees-empty">' + esc(labels.empty) + '</p>';
    return items.map(function (it) {
      var num = String(it.number || '').replace(/^#\s*/, '');
      var type = DECREE_TYPES[it.type] ? DECREE_TYPES[it.type][lang] || it.type : it.type || 'Decree';
      return '<div class="pdf-item"><div class="pdf-item-main"><span class="pdf-item-icon" aria-hidden="true">📄</span><div>' +
        '<h4><strong>' + esc(type) + (num ? ' #' + esc(num) : '') + '</strong>, ' + esc(it.description) +
        (it.origin ? ' <span class="pdf-item-muted">- ' + esc(it.origin) + '</span>' : '') + '</h4>' +
        '<span class="pdf-item-muted pdf-item-date">' + esc(labels.published) + ' ' + esc(fmtDate(it.date, lang)) + '</span></div></div>' +
        '<a class="btn btn-outline-dark view-pdf-btn" href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(labels.open) + '</a></div>';
    }).join('');
  }

  function articleCardsHtml(items, lang) {
    return (items || []).map(function (a) {
      return '<div class="insight-card no-image reveal active admin-card"><div class="insight-content"><span class="date">' + esc(fmtDate(a.date, lang)) + '</span>' +
        '<h3>' + esc(pick(a.title, lang)) + '</h3><p>' + esc(pick(a.desc, lang)) + '</p>' +
        '<a class="read-more nav-router" href="' + esc(langPath(lang, '/insights/' + a.slug)) + '">' + (READ_LABEL[lang] || READ_LABEL.en) + '</a></div></div>';
    }).join('');
  }
  function articleBodyHtml(a, lang) {
    return String(pick(a.body, lang)).split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
  }
  function articleHeaderStyle(image) {
    return "background: linear-gradient(rgba(15, 23, 42, 0.8), rgba(15, 23, 42, 0.9)), url('" + cssUrl(image) + "') center/cover;";
  }

  function teamHtml(team) {
    return team.slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); }).map(function (m) {
      return '<div class="team-card"><div class="team-img" role="img" aria-label="' + esc((m.name || '') + ', ESO Auditors and Consultants') + '" style="background-image: url(\'' + esc(cssUrl(m.photo)) + '\');"></div>' +
        '<div class="team-info text-center"><h3>' + esc(m.name) + '</h3>' + (m.title ? '<p style="color:var(--eso-text-muted);font-size:0.85rem;margin-top:4px;">' + esc(m.title) + '</p>' : '') + '</div></div>';
    }).join('');
  }

  function phoneList(phones) {
    var list = typeof phones === 'string' ? phones.split(/[\n,]+/) : phones;
    return Array.isArray(list) ? list.map(function (p) { return String(p).trim(); }).filter(Boolean) : [];
  }
  function phonesHtml(phones) {
    return phoneList(phones).map(function (p) {
      return '<a href="tel:' + esc(p.replace(/[^\d+]/g, '')) + '" style="color: var(--eso-text-dark); text-decoration: none; display: inline-block; padding: 10px 0; position: relative; z-index: 10000;">' + esc(p) + '</a>';
    }).join('<br>');
  }

  // Colours are written into a stylesheet, so only plain hex values are accepted.
  function hex(v) { return /^#[0-9a-f]{3,8}$/i.test(String(v || '').trim()) ? String(v).trim() : ''; }
  function themeCss(th) {
    if (!th || typeof th !== 'object') return '';
    var c = th.colors || {}, vars = '', f = FONTS[th.fontPreset];
    if (hex(c.navy)) vars += '--eso-logo-navy:' + hex(c.navy) + ';';
    if (hex(c.accent)) vars += '--eso-accent:' + hex(c.accent) + ';';
    if (hex(c.heroNavy)) vars += '--eso-navy:' + hex(c.heroNavy) + ';';
    return (vars ? ':root{' + vars + '}' : '') + (f && th.fontPreset !== 'default'
      ? 'body,p,a,span,li,td,th,div,input,textarea,button,select,label,.btn,.subtitle,.simple-nav-link{font-family:' + f.body + ' !important;}' +
        'h1,h2,h3,h4,h5,h6,.canvas-title,.adv-icon,.stat-number{font-family:' + f.head + ' !important;}' : '');
  }
  function themeFontUrl(th) {
    var f = th && FONTS[th.fontPreset];
    return f && f.google ? 'https://fonts.googleapis.com/css2?family=' + f.google + '&display=swap' : '';
  }

  root.EsoCms = {
    esc: esc, pick: pick, fmtDate: fmtDate, withImage: withImage, decreesHtml: decreesHtml,
    articleCardsHtml: articleCardsHtml, articleBodyHtml: articleBodyHtml, articleHeaderStyle: articleHeaderStyle,
    teamHtml: teamHtml, phoneList: phoneList, phonesHtml: phonesHtml, themeCss: themeCss, themeFontUrl: themeFontUrl
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
