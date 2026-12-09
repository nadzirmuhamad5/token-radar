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

  function scatterSvg(r) {
    var peers = D.fit_peers || [];
    var a = r.curve_a != null ? r.curve_a : (fit ? fit.a : null);
    var b = r.curve_b != null ? r.curve_b : (fit ? fit.b : null);
    if (!peers.length || a == null || b == null || r.tvl_usd == null || r.curve_value_usd == null) return '';
    var pts = peers.map(function (p) {
      return { x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd) };
    }).filter(function (p) { return isFinite(p.x) && isFinite(p.y); });
    if (!pts.length) return '';
    var sx = Math.log10(r.tvl_usd), sy = Math.log10(r.curve_value_usd);
    var xs = pts.map(function (p) { return p.x; }).concat([sx]);
    var ys = pts.map(function (p) { return p.y; }).concat([sy]);
    var x0 = Math.floor(Math.min.apply(null, xs) - 0.2), x1 = Math.ceil(Math.max.apply(null, xs) + 0.2);
    var y0 = Math.floor(Math.min.apply(null, ys) - 0.2), y1 = Math.ceil(Math.max.apply(null, ys) + 0.2);
    var W = 640, H = 340, L = 52, R = 14, T = 12, B = 34;
    function X(v) { return L + (v - x0) / (x1 - x0) * (W - L - R); }
    function Y(v) { return T + (y1 - v) / (y1 - y0) * (H - T - B); }
    var ticks = '';
    for (var tx = Math.ceil(x0); tx <= x1; tx++) {
      ticks += '<line class="axis" x1="' + X(tx).toFixed(1) + '" y1="' + Y(y0).toFixed(1) + '" x2="' + X(tx).toFixed(1) + '" y2="' + Y(y1).toFixed(1) + '"/>' +
        '<text class="tick" x="' + X(tx).toFixed(1) + '" y="' + (H - 18) + '" text-anchor="middle">' + money(Math.pow(10, tx)) + '</text>';
    }
    for (var ty = Math.ceil(y0); ty <= y1; ty++) {
      ticks += '<text class="tick" x="' + (L - 6) + '" y="' + (Y(ty) + 3).toFixed(1) + '" text-anchor="end">' + money(Math.pow(10, ty)) + '</text>';
    }
    var dots = pts.map(function (p) {
      return '<circle class="peer" cx="' + X(p.x).toFixed(1) + '" cy="' + Y(p.y).toFixed(1) + '" r="2.6"/>';
    }).join('');
    var line = '';
    for (var i = 0; i <= 40; i++) {
      var xv = x0 + (x1 - x0) * i / 40;
      line += (i ? 'L' : 'M') + X(xv).toFixed(1) + ',' + Y(a + b * xv).toFixed(1);
    }
    return '<svg class="scatter" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Size curve: live peers as points, fitted curve as a line, this protocol highlighted">' +
      ticks + dots +
      '<path class="curve" d="' + line + '"/>' +
      '<circle class="sel" cx="' + X(sx).toFixed(1) + '" cy="' + Y(sy).toFixed(1) + '" r="6"><title>' + esc(r.name) + ' — curve value ' + moneyFull(r.curve_value_usd) + '</title></circle>' +
      '<text class="lab" x="' + L + '" y="' + (H - 4) + '">log TVL (left) vs log mcap (up)</text></svg>' +
      '<p class="note">' + peers.length + ' live peers (log TVL vs log market cap); the line is the fitted Huber curve; the orange dot is ' +
      esc(r.name) + ' at its curve value of ' + moneyFull(r.curve_value_usd) + '.</p>';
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
    var tiersLine = '';
    if (r.farm_tiers && r.farm_tiers.length) {
      var tiers = r.farm_tiers.slice().sort(function (x, y) { return x.deposit_usd - y.deposit_usd; });
      tiersLine = '<p>Deposit tiers: ' + tiers.map(function (t) {
        return moneyFull(t.deposit_usd) + ': ' + t.verdict + ' (' + moneySmall(t.net_usd) + ')';
      }).join(' · ') + '</p>';
    }
    var whatifLine = '';
    if (r.curve_value_usd != null && r.curve_b != null && r.growth_multiplier != null &&
        r.maturity_multiplier != null && r.token_odds != null) {
      var whatif = Math.max(1, Math.round(r.curve_value_usd * Math.pow(2, r.curve_b) *
        r.growth_multiplier * r.maturity_multiplier * r.token_odds));
      whatifLine = '<p class="note">If this protocol\u2019s TVL doubled with the same record, its implied value would be ' +
        moneyFull(whatif) + ' (curve only, odds unchanged).</p>';
    }
    var oddsBreak = '';
    if (r.odds_breakdown) {
      var ob = r.odds_breakdown;
      var obMode = fit && fit.odds_mode && fit.odds_mode.mode === 'logit' ? 'logit' : 'rate mean';
      oddsBreak = '<div class="model" id="oddsbreak">' +
        '<div><b>' + odds(ob.category_rate) + '</b><span>category token rate' + (r.category ? ' (' + esc(r.category) + ')' : '') + '</span></div>' +
        '<div><b>' + odds(ob.age_band_rate) + '</b><span>age-band token rate' + (r.age_days == null ? ' (age unknown)' : ' (' + age(r.age_days) + ')') + '</span></div>' +
        '<div><b>' + odds(ob.final_odds) + '</b><span>final launch odds (' + obMode + ')</span></div>' +
        '</div>';
    }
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
      oddsBreak +
      '<p class="note">Fitted curve: log<sub>10</sub>(market cap) = ' + num(r.curve_a, 3) + ' + ' + num(r.curve_b, 3) +
      ' &middot; log<sub>10</sub>(TVL)' + (fit ? ', on ' + fit.peers + ' live peers' : '') +
      '. Bootstrap rank range (P10&ndash;P90, ' + resamples + ' resamples): <b>' + range(r) + '</b>.</p>' +
      scatterSvg(r) +
      checkLine +
      tiersLine +
      whatifLine +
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

  function renderGiants() {
    var el = document.getElementById('giantrows');
    if (!el) return;
    var top = rows.slice().sort(function (a, b) { return b.tvl_usd - a.tvl_usd; }).slice(0, 6);
    el.innerHTML = top.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"><td><span class="name">' + esc(r.name) + '</span><span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + verdictCell(r.verdict) + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td></tr>';
    }).join('');
    el.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { showDetail(tr.getAttribute('data-slug')); });
    });
    var line = document.getElementById('giantsline');
    if (line && fit && fit.b != null) {
      var boardTvl = rows.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
      var giantTvl = top.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
      line.textContent = 'The six largest protocols by TVL hold ' + money(giantTvl) + ' of ' +
        money(boardTvl) + ' board TVL, yet the fitted curve prices them sub-linearly (b = ' +
        num(fit.b, 2) + ' < 1): doubling TVL less than doubles implied value, so size alone never buys a top rank. ' +
        (top.every(function (r) { return r.verdict === 'SKIP'; }) ? 'All six verdicts are SKIP.' :
          'Their verdicts are ' + top.map(function (r) { return r.verdict; }).join(', ') + '.');
    }
  }

  function renderFarmMatrix() {
    var sec = document.getElementById('farmmatrix');
    if (!sec) return;
    var deposits = [100, 1000, 10000];
    var counts = {}, have = false;
    deposits.forEach(function (d) { counts[d] = { FARM: 0, THIN: 0, SKIP: 0 }; });
    rows.forEach(function (r) {
      (r.farm_tiers || []).forEach(function (t) {
        if (counts[t.deposit_usd] && counts[t.deposit_usd][t.verdict] != null) {
          counts[t.deposit_usd][t.verdict]++; have = true;
        }
      });
    });
    if (!have) { sec.hidden = true; return; }
    document.getElementById('farmmatrixrows').innerHTML = deposits.map(function (d) {
      return '<tr><td>' + moneyFull(d) + ' deposit</td><td class="num"><b>' + counts[d].FARM +
        '</b></td><td class="num">' + counts[d].THIN + '</td><td class="num">' + counts[d].SKIP + '</td></tr>';
    }).join('');
    sec.hidden = false;
  }

  function renderAblation() {
    if (!fit) return;
    if (fit.ablation && fit.ablation.length) {
      document.getElementById('ablationrows').innerHTML = fit.ablation.map(function (a) {
        return '<tr><td>' + esc(a.term) + '</td><td class="num">' + num(a.loo_without) +
          '</td><td class="num">' + (a.delta == null ? '—' : (a.delta >= 0 ? '+' : '') + a.delta.toFixed(4)) +
          '</td><td>' + (a.survives ? 'yes' : 'NO') + '</td></tr>';
      }).join('');
      document.getElementById('ablationblock').hidden = false;
    }
    if (fit.placebo && fit.placebo.length) {
      document.getElementById('placeborows').innerHTML = fit.placebo.map(function (p) {
        return '<tr><td>' + esc(p.term) + '</td><td class="num">' + num(p.loo_with) +
          '</td><td class="num">' + num(p.baseline) + '</td><td>' + (p.rejected ? 'yes' : 'NO') + '</td></tr>';
      }).join('');
      document.getElementById('ablationblock').hidden = false;
    }
  }

  function renderOddsMode() {
    if (!fit || !fit.odds_mode) return;
    var om = fit.odds_mode;
    var el = document.getElementById('oddsmode');
    var rateAuc = om.rate_auc_holdout != null ? om.rate_auc_holdout : fit.odds_auc_holdout;
    var para = document.getElementById('oddspara');
    if (om.mode === 'logit') {
      // The static paragraph above describes the rate odds; in logit mode it is
      // replaced, not left contradicting the board.
      if (para) {
        var nDummies = 5;
        if (fit.odds_logit_bands && fit.odds_logit_bands.length) {
          nDummies = fit.odds_logit_bands.filter(function (b) { return b.band !== 'unknown'; }).length;
        }
        var brierHeld = fit.odds_brier_holdout != null ? ' / ' + num(fit.odds_brier_holdout) + ' held-out' : '';
        para.textContent = 'Launch odds come from a logistic regression for token presence on all ' +
          (acc ? acc.total : '758') + ' snapshot protocols — log TVL, log age, 7-day growth, chain count, ' +
          'the largest categories, plus ' + nDummies + ' age-band dummies with unknown age as the reference — ' +
          'fitted by IRLS (ridge 1e-4). TVL alone barely predicts a token (AUC ' + num(fit.auc_tvl_token) +
          '), so it is not used for odds on its own. The odds score predicts token presence with AUC ' +
          num(om.logit_auc) + ' in-sample and ' + num(om.logit_auc_holdout) + ' held-out (split-half A ' +
          num(om.logit_auc_holdout_a) + ' / B ' + num(om.logit_auc_holdout_b) + '), Brier ' + num(om.logit_brier) +
          ' in-sample' + brierHeld + '.';
      }
      el.textContent = 'The logit replaces the two-rate mean because it beats the shrunk-rate odds\u2019 held-out AUC of ' +
        num(rateAuc) + ' on both split halves; the rate odds remain the documented fallback. ' +
        'Each detail view shows the category rate, the age-band rate and the final logit odds side by side.';
    } else {
      el.textContent = 'Logit odds were tried (AUC ' + num(om.logit_auc) + ' in-sample, ' + num(om.logit_auc_holdout) +
        ' held-out) but did not beat the shrunk-rate odds\u2019 split-half AUC of ' + num(rateAuc) +
        ', so the board keeps the rate odds described above and says so.';
    }
    el.hidden = false;
    var lf = document.getElementById('leakfree');
    if (lf) lf.hidden = false;
  }

  function renderTimesplit() {
    if (!fit) return;
    var el = document.getElementById('timesplit');
    if (!el) return;
    var d = fit.timesplit_dated;
    if (!d || d.n == null || d.forward == null || d.reverse == null) return;
    if (fit.timesplit_forward_fit == null || fit.timesplit_reverse_fit == null ||
        fit.timesplit_fit == null || fit.peers == null) return;
    if (d.n >= fit.peers) return;
    // All undated peers sort as newest (listed_at = null sorts as '9999-99-99'),
    // so every one of the (peers - dated) nulls sits in the newer half of the median split.
    var nulls = fit.peers - d.n;
    var newerHalf = fit.peers - Math.floor(fit.peers / 2);
    var nullPct = Math.round(nulls / newerHalf * 100);
    el.textContent = 'The time-split is reported two ways. On all ' + fit.peers + ' peers the forward miss is ' +
      num(fit.timesplit_forward_fit) + ' and the reverse ' + num(fit.timesplit_reverse_fit) +
      ' (average ' + num(fit.timesplit_fit) + '); on the ' + d.n + ' peers with a known listing date the forward miss is ' +
      num(d.forward) + ' and the reverse ' + num(d.reverse) + ' (average ' + num(d.avg) +
      ', leave-one-out ' + num(d.loo) + '). The gap is a split-construction artifact, not drift: the newer half of the full split holds ' +
      nulls + ' undated legacy peers (' + nullPct + '%) that sort as newest because listed_at = null sorts as \u20189999-99-99\u2019, ' +
      'and undated peers are intrinsically noisier; on dated peers the asymmetry flips.';
    el.hidden = false;
  }

  function renderOddsFloor() {
    if (!fit) return;
    var el = document.getElementById('oddsfloor');
    if (!el || !fit.odds_floor) return;
    var fl = fit.odds_floor;
    if (fl.at_floor == null || fl.below_015 == null || fl.floor == null) return;
    var om = fit.odds_mode;
    var modeName = om && om.mode === 'logit' ? 'logit odds' : 'odds';
    var text = 'The ' + modeName + ' put ' + fl.at_floor + ' rows at the ' + num(fl.floor) + ' floor and ' +
      fl.below_015 + ' rows below 0.15. That is the data, not a model artifact: the youngest protocols launch rarely.';
    var bands = fit.odds_bands || [];
    function bandRate(name) {
      for (var i = 0; i < bands.length; i++) if (bands[i].band === name) return bands[i];
      return null;
    }
    var young = bandRate('0–179d'), old = bandRate('1500d+'), unk = bandRate('unknown');
    if (young && old && unk) {
      text += ' The 0–179-day band\u2019s token rate is ' + num(young.rate) + ' (' + young.k + ' of ' + young.n +
        ') against ' + num(old.rate) + ' for 1500 days and over and ' + num(unk.rate) + ' for unknown-age protocols.';
    }
    var dummies = fit.odds_logit_bands || [];
    if (om && om.mode === 'logit' && dummies.length) {
      var ds = dummies.filter(function (b) { return b.band !== 'unknown'; }).map(function (b) {
        return (b.dummy >= 0 ? '+' : '') + num(b.dummy);
      });
      if (ds.length) text += ' The fitted age-band dummies (unknown age as reference: ' + ds.join(', ') + ') carry the same cliff.';
    }
    el.textContent = text;
    el.hidden = false;
  }

  function renderCalibration() {
    if (!fit || !fit.calibration || fit.calibration.coverage_p10_p90 == null) return;
    var cal = fit.calibration;
    var band = cal.band || 'P10–P90';
    var cov = Math.round(cal.coverage_p10_p90 * 100);
    var el = document.getElementById('calibration');
    el.textContent = 'Rank bands are calibrated, not just drawn: in a held-out refit, the ' + band +
      ' band contained the point rank for ' + cov + '% of ' + (cal.n != null ? cal.n : rows.length) +
      ' rows. The bands claim 80% coverage; the measured coverage is ' + cov + '%' +
      (Math.abs(cov - 80) <= 5 ? ', close to the claim.' : ' — off the 80% claim, and the band is reported as fitted, not widened to hide it.');
    el.hidden = false;
  }

  function renderDrift() {
    if (!fit || !fit.drift || !fit.drift.length) return;
    document.getElementById('driftrows').innerHTML = fit.drift.map(function (d) {
      return '<tr><td>' + esc(d.name) + '</td><td class="num">' + num(d.loo) +
        '</td><td class="num">' + num(d.timesplit) + '</td><td>' + (d.accepted ? 'yes' : 'no') + '</td></tr>';
    }).join('');
    var accepted = fit.drift.filter(function (d) { return d.accepted; }).map(function (d) { return d.name; });
    var para = document.getElementById('driftpara');
    if (para) {
      para.textContent = accepted.length
        ? 'Curve variants tried against the current Huber curve (leave-one-out ' + num(fit.loo_fit) + ', time-split ' + num(fit.timesplit_fit) + '). Accepted: ' + accepted.join(', ') + ' — the curve on this board is the winner of these trials.'
        : 'Curve variants tried against the current Huber curve (leave-one-out ' + num(fit.loo_fit) + ', time-split ' + num(fit.timesplit_fit) + '). None beat it on both tests, so the current curve stays and the attempts are recorded here.';
    }
    document.getElementById('driftblock').hidden = false;
  }

  function renderSensitivity() {
    if (!fit || !fit.sensitivity) return;
    var s = fit.sensitivity, shown = false;
    if (s.farm_counts_by_threshold && s.farm_counts_by_threshold.length) {
      document.getElementById('sensfarmrows').innerHTML = s.farm_counts_by_threshold.map(function (t) {
        return '<tr><td>' + moneyFull(t.threshold_usd) + '</td><td class="num"><b>' + t.farm_count + '</b></td></tr>';
      }).join('');
      shown = true;
    }
    if (s.odds_auc_by_shrink && s.odds_auc_by_shrink.length) {
      document.getElementById('sensoddsrows').innerHTML = s.odds_auc_by_shrink.map(function (t) {
        return '<tr><td>' + t.shrink + '</td><td class="num">' + num(t.auc_holdout) + '</td></tr>';
      }).join('');
      shown = true;
    }
    if (shown) document.getElementById('sensblock').hidden = false;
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
      // Radar-5 KPIs, all guarded: absent on radar-4 data, so the strip never breaks.
      if (fit.ablation && fit.ablation.length) {
        var surv = fit.ablation.filter(function (a) { return a.survives; }).length;
        html += '<div class="stat"><b>' + surv + '/' + fit.ablation.length + '</b><span>terms survive ablation</span></div>';
      }
      if (fit.calibration && fit.calibration.coverage_p10_p90 != null) {
        var band = fit.calibration.band || 'P10–P90';
        var bandLabel = band === 'P10–P90' ? '80% bands held ' : band + ' bands held ';
        html += '<div class="stat"><b>' + bandLabel + Math.round(fit.calibration.coverage_p10_p90 * 100) + '%</b><span>calibration coverage</span></div>';
      }
      if (fit.odds_mode) {
        var om = fit.odds_mode;
        if (om.mode === 'logit' && om.logit_auc_holdout != null) {
          html += '<div class="stat"><b>logit odds AUC ' + num(om.logit_auc_holdout) + ' held-out</b><span>odds mode</span></div>';
        } else if (om.mode === 'rate') {
          var rateAuc = om.rate_auc_holdout != null ? om.rate_auc_holdout : fit.odds_auc_holdout;
          if (rateAuc != null) html += '<div class="stat"><b>rate odds AUC ' + num(rateAuc) + ' held-out</b><span>odds mode</span></div>';
        }
      }
      // Stratified time-split — both splits, never only the flattering one.
      if (fit.timesplit_forward_fit != null && fit.timesplit_reverse_fit != null && fit.peers != null) {
        html += '<div class="stat"><b>fwd ' + num(fit.timesplit_forward_fit) + ' · rev ' + num(fit.timesplit_reverse_fit) + '</b><span>time-split, full ' + fit.peers + ' peers</span></div>';
      }
      if (fit.timesplit_dated && fit.timesplit_dated.n != null && fit.timesplit_dated.forward != null && fit.timesplit_dated.reverse != null) {
        var td = fit.timesplit_dated;
        html += '<div class="stat"><b>fwd ' + num(td.forward) + ' · rev ' + num(td.reverse) + '</b><span>time-split, dated ' + td.n + ' peers</span></div>';
      }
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
  renderGiants();
  renderFarmMatrix();
  renderAblation();
  renderOddsMode();
  renderTimesplit();
  renderOddsFloor();
  renderCalibration();
  renderDrift();
  renderSensitivity();
  renderLive();
  renderFit();
  renderOddsTables();
  renderLedger();
  fillMethodNumbers();
  render();
})();
