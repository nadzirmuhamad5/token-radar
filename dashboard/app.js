// Token Radar dashboard: one static page, no network. All data comes from data.js (window.RADAR),
// written by main.ts from the same board the gate checks, so the page and the board cannot disagree.
// Every number the page shows comes from window.RADAR — nothing is hard-coded here.
// Views are deep-linkable through the hash: #detail=<slug>, #category=<name>, #chain=<name>,
// #q=<text>, #sort=<key>. That is how the three screenshots are taken: the board, one detail view,
// and one filtered view.

(function () {
  var D = window.RADAR;
  if (!D) { document.getElementById('rows').innerHTML = '<tr><td colspan="12">No radar data loaded.</td></tr>'; return; }
  var rows = D.rows, live = D.live || [];
  var fit = D.fit || null, acc = D.accounting || null, oddsTables = D.odds_tables || null;
  var M = D.model || {};
  var curveAccepted = !fit || fit.curve_accepted !== false;
  // Farm economics constants from the run; fall back to the spec values if the run omits them.
  var deposit = M.deposit_usd != null ? M.deposit_usd : 1000;
  var dropShare = M.drop_share != null ? M.drop_share : 0.10;
  var farmMin = M.verdict_farm_min_usd != null ? M.verdict_farm_min_usd : 10;
  var thinMin = M.verdict_thin_min_usd != null ? M.verdict_thin_min_usd : 0;
  var resamples = M.bootstrap_resamples != null ? M.bootstrap_resamples : 24;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function money(n) {
    if (n == null) return '—';
    var sign = n < 0 ? '−' : '';
    n = Math.abs(n);
    if (n >= 1e9) return sign + '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return sign + '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return sign + '$' + (n / 1e3).toFixed(1) + 'K';
    return sign + '$' + Math.round(n);
  }
  function moneyFull(n) {
    if (n == null) return '—';
    var sign = n < 0 ? '−' : '';
    return sign + '$' + Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  // Small dollar amounts (net, net/hr) need cents, not whole dollars: -$0.00/hr hides the sign.
  function moneySmall(n) {
    if (n == null) return '—';
    var sign = n < 0 ? '−' : '+';
    var a = Math.abs(n);
    if (a >= 100) return sign + money(a);
    if (a >= 1) return sign + '$' + a.toFixed(2);
    if (a >= 0.01) return sign + '$' + a.toFixed(2);
    return sign + '$' + a.toFixed(3);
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
  function odds(n) {
    if (n == null) return '—';
    return Math.round(n * 100) + '%';
  }
  function range(r) {
    if (r.rank_low == null || r.rank_high == null) return '—';
    return '#' + r.rank_low + '–#' + r.rank_high;
  }
  function verdictCell(v) {
    if (!v) return '—';
    var cls = v === 'FARM' ? 'v-farm' : v === 'THIN' ? 'v-thin' : 'v-skip';
    return '<span class="' + cls + '">' + esc(v) + '</span>';
  }
  function num(n, digits) {
    if (n == null) return '—';
    return n.toFixed(digits == null ? 2 : digits);
  }

  var qEl = document.getElementById('q'), catEl = document.getElementById('cat'),
      chainEl = document.getElementById('chain'), sortEl = document.getElementById('sort'),
      rowsEl = document.getElementById('rows'), countEl = document.getElementById('count'),
      detailEl = document.getElementById('detail');
  var SORTS = ['rank', 'ev', 'odds', 'netph', 'tvl', 'growth', 'age', 'name'];

  var state = { q: '', cat: '', chain: '', sort: 'rank', detail: '' };

  function readHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    state.q = h.get('q') || '';
    state.cat = h.get('category') || '';
    state.chain = h.get('chain') || '';
    state.sort = h.get('sort') || 'rank';
    if (SORTS.indexOf(state.sort) < 0) state.sort = 'rank';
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
      if (key === 'ev') return b.implied_value_usd - a.implied_value_usd;
      if (key === 'odds') return (b.token_odds == null ? -1 : b.token_odds) - (a.token_odds == null ? -1 : a.token_odds);
      if (key === 'netph') return (b.net_per_hour_usd == null ? -1e9 : b.net_per_hour_usd) - (a.net_per_hour_usd == null ? -1e9 : a.net_per_hour_usd);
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
      '<td class="num">' + odds(r.token_odds) + '</td>' +
      '<td class="num">' + range(r) + '</td>' +
      '<td class="num">' + verdictCell(r.verdict) + '</td>' +
      '<td class="num">' + moneySmall(r.net_per_hour_usd) + '/hr</td>' +
      '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td></tr>';
  }

  function render() {
    var list = filtered();
    rowsEl.innerHTML = list.map(rowHtml).join('') || '<tr><td colspan="12">No protocols match these filters.</td></tr>';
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
    var recomputed = Math.max(1, Math.round(r.curve_value_usd * r.growth_multiplier * r.maturity_multiplier * r.token_odds));
    var checkLine = '<p class="note">The page recomputes this row as ' + moneyFull(recomputed) +
      (recomputed === r.implied_value_usd ? ' — the same number the board carries.' : ' (the board carries ' + moneyFull(r.implied_value_usd) + ').') + '</p>';
    var fallbackLine = curveAccepted ? '' :
      '<p class="fallback">The fitted curve did not beat the flat baseline on the held-out tests, so this board fell back to the flat multiple. The values below are flat-multiple values, not curve values.</p>';
    var steps = (r.farm_steps || []).map(function (s) {
      var at = s.indexOf(' Cost: ');
      if (at < 0) return '<li>' + esc(s) + '</li>';
      return '<li>' + esc(s.slice(0, at)) + '<br><b>' + esc(s.slice(at + 1)) + '</b></li>';
    }).join('');
    var verdictLine = '<p>Verdict: ' + verdictCell(r.verdict) +
      ' — expected net <b>' + moneySmall(r.net_usd) + '</b> (' + moneySmall(r.net_per_hour_usd) + '/hr) on a ' +
      moneyFull(deposit) + ' deposit at a ' + Math.round(dropShare * 100) + '% drop share. ' +
      'FARM nets &ge; ' + money(farmMin) + '; THIN nets &ge; ' + money(thinMin) + '; otherwise SKIP.</p>';
    detailEl.innerHTML =
      '<h2>' + esc(r.name) + ' <span class="meta">#' + r.rank + ' · ' + esc(r.slug) + '</span></h2>' +
      '<p class="meta">' + esc(r.category || 'Uncategorised') + ' · ' + (r.chains || []).map(esc).join(', ') +
      ' · listed ' + esc(r.listed_at || 'unknown') + ' · records no token in the snapshot.</p>' +
      fallbackLine +
      '<div class="model">' +
      '<div><b>' + money(r.tvl_usd) + '</b><span>TVL</span></div>' +
      '<div><b>' + moneyFull(r.curve_value_usd) + '</b><span>curve value (fitted size curve)</span></div>' +
      '<div><b>&times;' + num(r.category_residual, 2) + '</b><span>category residual (' + esc(r.category || 'all live') + ')</span></div>' +
      '<div><b>&times;' + num(r.growth_multiplier, 2) + '</b><span>growth (' + (r.change_7d == null ? 'n/a' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '% 7d') + ')</span></div>' +
      '<div><b>&times;' + num(r.maturity_multiplier, 2) + '</b><span>maturity (' + (r.age_days == null ? 'age unknown' : r.age_days + ' days, no token') + ')</span></div>' +
      '<div><b>' + odds(r.token_odds) + '</b><span>launch odds</span></div>' +
      '<div><b>' + moneyFull(r.implied_value_usd) + '</b><span>expected value</span></div>' +
      '</div>' +
      '<p class="note">Fitted curve: log<sub>10</sub>(market cap) = ' + num(r.curve_a, 3) + ' + ' + num(r.curve_b, 3) +
      ' &middot; log<sub>10</sub>(TVL)' + (fit ? ', on ' + fit.peers + ' live peers' : '') +
      '. Bootstrap rank range (P10&ndash;P90, ' + resamples + ' resamples): <b>' + range(r) + '</b>.</p>' +
      checkLine +
      verdictLine +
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

  function renderStats() {
    var total = rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    var html =
      '<div class="stat"><b>' + D.watchlist_covered + ' / ' + D.watchlist_size + '</b><span>watchlist covered</span></div>' +
      '<div class="stat"><b>' + D.board_size + '</b><span>board rows</span></div>' +
      '<div class="stat"><b>' + D.early_size + '</b><span>early finds</span></div>' +
      '<div class="stat"><b>' + money(total) + '</b><span>total implied</span></div>' +
      '<div class="stat"><b>' + esc(D.as_of) + '</b><span>snapshot</span></div>';
    if (fit) {
      html +=
        '<div class="stat"><b>' + num(fit.median_abs_log_err) + ' vs ' + num(fit.starter_median_abs_log_err) + '</b><span>median |log err| fit vs flat</span></div>' +
        '<div class="stat"><b>' + num(fit.loo_fit) + ' vs ' + num(fit.loo_flat) + '</b><span>leave-one-out fit vs flat</span></div>' +
        '<div class="stat"><b>' + num(fit.odds_auc) + ' / ' + num(fit.odds_brier) + '</b><span>odds AUC / Brier</span></div>';
    }
    document.getElementById('stats').innerHTML = html;
  }

  function renderIntegrity() {
    var el = document.getElementById('integrity');
    if (!acc) { el.hidden = true; return; }
    el.innerHTML = '<b>' + acc.total + ' protocols accounted for</b> — ' +
      '<span>' + acc.ranked + ' ranked</span> · ' +
      '<span>' + acc.live_set_aside + ' live, set aside</span> · ' +
      '<span>' + acc.excluded + ' excluded: CEX ' + acc.excluded_cex + ' · versioned ' + acc.excluded_versioned +
      ' · wrapped/staked ' + acc.excluded_wrapped_staked + ' · bridge/staking ' + acc.excluded_bridge_staking + '</span>';
    el.hidden = false;
  }

  function renderFit() {
    if (!fit) return;
    function miss(x) { return x == null ? '—' : '×' + Math.pow(10, x).toFixed(1); }
    document.getElementById('fitrows').innerHTML =
      '<tr><td>Fitted curve: log<sub>10</sub>(mcap) = a + b&middot;log<sub>10</sub>(TVL)</td><td class="num">a = ' + num(fit.a, 3) + ', b = ' + num(fit.b, 3) + ' (' + fit.peers + ' peers)</td><td class="num">—</td></tr>' +
      '<tr><td>Median |log error| (all peers)</td><td class="num">' + num(fit.median_abs_log_err) + ' (' + miss(fit.median_abs_log_err) + ')</td><td class="num">' + num(fit.starter_median_abs_log_err) + ' (' + miss(fit.starter_median_abs_log_err) + ') flat 0.25&times;TVL</td></tr>' +
      '<tr><td>Leave-one-out median |log error|</td><td class="num">' + num(fit.loo_fit) + ' (' + miss(fit.loo_fit) + ')</td><td class="num">' + num(fit.loo_flat) + ' (' + miss(fit.loo_flat) + ') flat</td></tr>' +
      '<tr><td>Time-split median |log error|</td><td class="num">' + num(fit.timesplit_fit) + ' (' + miss(fit.timesplit_fit) + ')</td><td class="num">' + num(fit.timesplit_flat) + ' (' + miss(fit.timesplit_flat) + ') flat</td></tr>' +
      '<tr><td>Slug-parity holdout A</td><td class="num">' + num(fit.holdout_a_fit) + ' (' + miss(fit.holdout_a_fit) + ')</td><td class="num">' + num(fit.holdout_a_starter) + ' (' + miss(fit.holdout_a_starter) + ') starter</td></tr>' +
      '<tr><td>Slug-parity holdout B</td><td class="num">' + num(fit.holdout_b_fit) + ' (' + miss(fit.holdout_b_fit) + ')</td><td class="num">' + num(fit.holdout_b_starter) + ' (' + miss(fit.holdout_b_starter) + ') starter</td></tr>' +
      '<tr><td>Odds AUC (in-sample / held-out)</td><td class="num">' + num(fit.odds_auc) + ' / ' + num(fit.odds_auc_holdout) + '</td><td class="num">' + num(fit.auc_tvl_token) + ' TVL alone</td></tr>' +
      '<tr><td>Odds Brier (in-sample / held-out)</td><td class="num">' + num(fit.odds_brier) + ' / ' + num(fit.odds_brier_holdout) + '</td><td class="num">—</td></tr>' +
      '<tr><td>Curve accepted</td><td class="num">' + (curveAccepted ? 'yes — beats the flat baseline held-out' : 'NO — board fell back to the flat multiple') + '</td><td class="num">—</td></tr>';
  }

  function renderOddsTables() {
    if (!oddsTables) return;
    if (oddsTables.by_category) {
      document.getElementById('oddscatrows').innerHTML = oddsTables.by_category.map(function (o) {
        return '<tr><td>' + esc(o.category) + '</td><td class="num">' + o.k + '</td><td class="num">' + o.n +
          '</td><td class="num">' + num(o.rate) + '</td></tr>';
      }).join('');
    }
    if (oddsTables.by_age) {
      document.getElementById('oddsagerows').innerHTML = oddsTables.by_age.map(function (o) {
        return '<tr><td>' + esc(o.band) + '</td><td class="num">' + o.k + '</td><td class="num">' + o.n +
          '</td><td class="num">' + num(o.rate) + '</td></tr>';
      }).join('');
    }
  }

  function renderLedger() {
    if (!acc) return;
    document.getElementById('ledgerrows').innerHTML =
      '<tr><td>Ranked on the board</td><td class="num"><b>' + acc.ranked + '</b></td><td>Pre-token, rankable — watchlist plus every other rankable protocol.</td></tr>' +
      '<tr><td>Live — token already trading, set aside</td><td class="num"><b>' + acc.live_set_aside + '</b></td><td>Records a token in the snapshot; its market cap is a curve peer, not a board row.</td></tr>' +
      '<tr><td>Excluded — CEX</td><td class="num">' + acc.excluded_cex + '</td><td>Centralised-exchange product, not a launch candidate.</td></tr>' +
      '<tr><td>Excluded — versioned name</td><td class="num">' + acc.excluded_versioned + '</td><td>A versioned form (e.g. v2) of a protocol that already trades.</td></tr>' +
      '<tr><td>Excluded — wrapped / staked</td><td class="num">' + acc.excluded_wrapped_staked + '</td><td>A wrapped or staked form of a token that already trades.</td></tr>' +
      '<tr><td>Excluded — bridge / staking</td><td class="num">' + acc.excluded_bridge_staking + '</td><td>Bridge or liquid-staking product of a token that already trades.</td></tr>' +
      '<tr><td><b>Total in the snapshot</b></td><td class="num"><b>' + acc.total + '</b></td><td>ranked + live set aside + excluded.</td></tr>';
  }

  function fillMethodNumbers() {
    // Every number in the methodology prose comes from D.fit / D.accounting / D.model.
    document.querySelectorAll('[data-fit]').forEach(function (el) {
      var v = fit ? fit[el.getAttribute('data-fit')] : null;
      el.textContent = v == null ? '—' : (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : num(v)) : String(v));
    });
    document.querySelectorAll('[data-acc]').forEach(function (el) {
      var k = el.getAttribute('data-acc');
      var v = k === 'watchlist_size' ? D.watchlist_size : (acc ? acc[k] : null);
      el.textContent = v == null ? '—' : String(v);
    });
    document.querySelectorAll('[data-model]').forEach(function (el) {
      var k = el.getAttribute('data-model');
      var v = k === 'deposit_usd' ? moneyFull(deposit)
        : k === 'drop_share' ? Math.round(dropShare * 100) + '%'
        : k === 'verdict_farm_min_usd' ? moneyFull(farmMin)
        : k === 'verdict_thin_min_usd' ? moneyFull(thinMin)
        : k === 'bootstrap_resamples' ? String(resamples) : '—';
      el.textContent = v;
    });
    document.querySelectorAll('[data-fallback]').forEach(function (el) {
      el.hidden = curveAccepted;
    });
  }

  document.querySelectorAll('th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      state.sort = th.getAttribute('data-sort');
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
  renderIntegrity();
  renderLive();
  renderFit();
  renderOddsTables();
  renderLedger();
  fillMethodNumbers();
  render();
})();
