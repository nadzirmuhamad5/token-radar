// Token Radar dashboard: one static page, no network. All data comes from data.js (window.RADAR),
// written by main.ts from the same board the gate checks, so the page and the board cannot disagree.
// Views are deep-linkable through the hash: #detail=<slug>, #category=<name>, #chain=<name>,
// #q=<text>, #sort=<key>. That is how the three screenshots are taken: the board, one detail view,
// and one filtered view.

(function () {
  var D = window.RADAR;
  if (!D) { document.getElementById('rows').innerHTML = '<tr><td colspan="8">No radar data loaded.</td></tr>'; return; }
  var rows = D.rows, live = D.live;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function money(n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function moneyFull(n) {
    return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function pct(n) {
    if (n == null) return '—';
    var cls = n >= 0 ? 'up' : 'down';
    return '<span class="' + cls + '">' + (n >= 0 ? '+' : '') + n.toFixed(1) + '%</span>';
  }
  function age(n) {
    if (n == null) return '—';
    if (n >= 365) return (n / 365).toFixed(1) + 'y';
    return n + 'd';
  }

  var qEl = document.getElementById('q'), catEl = document.getElementById('cat'),
      chainEl = document.getElementById('chain'), sortEl = document.getElementById('sort'),
      rowsEl = document.getElementById('rows'), countEl = document.getElementById('count'),
      detailEl = document.getElementById('detail');

  var state = { q: '', cat: '', chain: '', sort: 'rank', detail: '' };

  function readHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    state.q = h.get('q') || '';
    state.cat = h.get('category') || '';
    state.chain = h.get('chain') || '';
    state.sort = h.get('sort') || 'rank';
    state.detail = h.get('detail') || '';
  }
  function writeHash() {
    var h = new URLSearchParams();
    if (state.q) h.set('q', state.q);
    if (state.cat) h.set('category', state.cat);
    if (state.chain) h.set('chain', state.chain);
    if (state.sort !== 'rank') h.set('sort', state.sort);
    if (state.detail) h.set('detail', state.detail);
    var s = h.toString();
    history.replaceState(null, '', s ? '#' + s : location.pathname);
  }

  function fillFilters() {
    var cats = {}, chains = {};
    rows.forEach(function (r) {
      if (r.category) cats[r.category] = 1;
      (r.chains || []).forEach(function (c) { chains[c] = 1; });
    });
    Object.keys(cats).sort().forEach(function (c) {
      var o = document.createElement('option'); o.value = c; o.textContent = c; catEl.appendChild(o);
    });
    Object.keys(chains).sort().forEach(function (c) {
      var o = document.createElement('option'); o.value = c; o.textContent = c; chainEl.appendChild(o);
    });
  }

  function filtered() {
    var q = state.q.toLowerCase();
    var list = rows.filter(function (r) {
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    list.sort(function (a, b) {
      if (key === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (key === 'growth') return (b.change_7d == null ? -1e9 : b.change_7d) - (a.change_7d == null ? -1e9 : a.change_7d);
      if (key === 'age') return (b.age_days == null ? -1 : b.age_days) - (a.age_days == null ? -1 : a.age_days);
      if (key === 'name') return a.name < b.name ? -1 : 1;
      return a.rank - b.rank;
    });
    return list;
  }

  function rowHtml(r) {
    var chains = (r.chains || []).slice(0, 3).map(function (c) { return '<span class="tag">' + esc(c) + '</span>'; }).join('');
    return '<tr data-slug="' + esc(r.slug) + '"' + (state.detail === r.slug ? ' class="sel"' : '') + '>' +
      '<td class="num">' + r.rank + '</td>' +
      '<td><span class="name">' + esc(r.name) + '</span><span class="slug">' + esc(r.slug) + '</span></td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td>' + chains + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct(r.change_7d) + '</td>' +
      '<td class="num">' + age(r.age_days) + '</td>' +
      '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td></tr>';
  }

  function render() {
    var list = filtered();
    rowsEl.innerHTML = list.map(rowHtml).join('') || '<tr><td colspan="8">No protocols match these filters.</td></tr>';
    countEl.textContent = 'Showing ' + list.length + ' of ' + rows.length + ' protocols' +
      (state.cat ? ' in ' + state.cat : '') + (state.chain ? ' on ' + state.chain : '') + '.';
    rowsEl.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { showDetail(tr.getAttribute('data-slug')); });
    });
    if (state.detail) showDetail(state.detail, true); else detailEl.hidden = true;
  }

  function showDetail(slug, keep) {
    var r = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) { r = rows[i]; break; }
    if (!r) { state.detail = ''; detailEl.hidden = true; return; }
    state.detail = slug;
    var base = r.tvl_usd * r.comps_multiple;
    var recomputed = Math.max(1, Math.round(r.tvl_usd * r.comps_multiple * r.growth_multiplier * r.maturity_multiplier));
    var checkLine = '<p class="note">The page recomputes this row as ' + moneyFull(recomputed) +
      (recomputed === r.implied_value_usd ? ' — the same number the board carries.' : ' (the board carries ' + moneyFull(r.implied_value_usd) + ').') + '</p>';
    var steps = (r.farm_steps || []).map(function (s) {
      var at = s.indexOf(' Cost: ');
      if (at < 0) return '<li>' + esc(s) + '</li>';
      return '<li>' + esc(s.slice(0, at)) + '<br><b>' + esc(s.slice(at + 1)) + '</b></li>';
    }).join('');
    detailEl.innerHTML =
      '<h2>' + esc(r.name) + ' <span class="meta">#' + r.rank + ' · ' + esc(r.slug) + '</span></h2>' +
      '<p class="meta">' + esc(r.category || 'Uncategorised') + ' · ' + (r.chains || []).map(esc).join(', ') +
      ' · listed ' + esc(r.listed_at || 'unknown') + ' · records no token in the snapshot.</p>' +
      '<div class="model">' +
      '<div><b>' + money(r.tvl_usd) + '</b><span>TVL</span></div>' +
      '<div><b>&times;' + r.comps_multiple.toFixed(3) + '</b><span>comps multiple (' + esc(r.comps_scope || r.category || 'all live') + ')</span></div>' +
      '<div><b>' + moneyFull(base) + '</b><span>base value</span></div>' +
      '<div><b>&times;' + r.growth_multiplier.toFixed(2) + '</b><span>growth (' + (r.change_7d == null ? 'n/a' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '% 7d') + ')</span></div>' +
      '<div><b>&times;' + r.maturity_multiplier.toFixed(2) + '</b><span>maturity (' + (r.age_days == null ? 'age unknown' : r.age_days + ' days, no token') + ')</span></div>' +
      '<div><b>' + moneyFull(r.implied_value_usd) + '</b><span>implied value</span></div>' +
      '</div>' +
      checkLine +
      '<h3>How to farm it</h3><ol>' + steps + '</ol>' +
      '<p><button id="closedetail" type="button">Close detail</button></p>';
    detailEl.hidden = false;
    document.getElementById('closedetail').addEventListener('click', function () {
      state.detail = ''; detailEl.hidden = true; writeHash(); render();
    });
    if (!keep) writeHash();
    rowsEl.querySelectorAll('tr.sel').forEach(function (tr) { tr.classList.remove('sel'); });
    var sel = rowsEl.querySelector('tr[data-slug="' + slug + '"]');
    if (sel) sel.classList.add('sel');
  }

  function renderLive() {
    document.getElementById('liverows').innerHTML = live.map(function (p) {
      return '<tr><td><span class="name">' + esc(p.name) + '</span><span class="slug">' + esc(p.slug) + '</span></td>' +
        '<td>' + esc(p.category || '—') + '</td>' +
        '<td class="num">' + money(p.tvl_usd) + '</td>' +
        '<td class="num"><b>' + money(p.mcap_usd) + '</b></td>' +
        '<td class="num">' + pct(p.change_7d) + '</td></tr>';
    }).join('');
  }

  function renderComps() {
    document.getElementById('compsrows').innerHTML = (D.comps || []).map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td class="num">&times;' + c.multiple.toFixed(3) +
        '</td><td class="num">' + c.n + '</td></tr>';
    }).join('') + '<tr><td>All live protocols (fallback)</td><td class="num">&times;' +
      D.global_multiple.toFixed(3) + '</td><td class="num">—</td></tr>';
  }

  function renderStats() {
    var total = rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    document.getElementById('stats').innerHTML =
      '<div class="stat"><b>' + D.watchlist_covered + ' / ' + D.watchlist_size + '</b><span>watchlist covered</span></div>' +
      '<div class="stat"><b>' + D.board_size + '</b><span>board rows</span></div>' +
      '<div class="stat"><b>' + D.early_size + '</b><span>early finds</span></div>' +
      '<div class="stat"><b>' + money(total) + '</b><span>total implied</span></div>' +
      '<div class="stat"><b>' + esc(D.as_of) + '</b><span>snapshot</span></div>';
  }

  document.querySelectorAll('th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      state.sort = th.getAttribute('data-sort') === 'rank' ? 'rank' : th.getAttribute('data-sort');
      sortEl.value = state.sort; writeHash(); render();
    });
  });
  qEl.addEventListener('input', function () { state.q = qEl.value; writeHash(); render(); });
  catEl.addEventListener('change', function () { state.cat = catEl.value; writeHash(); render(); });
  chainEl.addEventListener('change', function () { state.chain = chainEl.value; writeHash(); render(); });
  sortEl.addEventListener('change', function () { state.sort = sortEl.value; writeHash(); render(); });
  document.getElementById('clear').addEventListener('click', function () {
    state.q = ''; state.cat = ''; state.chain = ''; state.sort = 'rank'; state.detail = '';
    qEl.value = ''; catEl.value = ''; chainEl.value = ''; sortEl.value = 'rank';
    detailEl.hidden = true; writeHash(); render();
  });

  readHash();
  fillFilters();
  qEl.value = state.q; catEl.value = state.cat; chainEl.value = state.chain; sortEl.value = state.sort;
  renderStats();
  renderLive();
  renderComps();
  render();
})();
