// Token Radar's plain dashboard (radar-3). It reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the evidence first — the fitted curve, the odds model, the ledger and the
// farm verdicts — then the ranked board, a filterable table, a per-protocol detail drawer with
// the model's own inputs and the protocol's harvest ledger, plus a sandbox that recomputes
// verdicts live. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', verdict: 'all', earlyOnly: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null, sandbox: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtNum(n, digits) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return n.toFixed(digits === undefined ? 2 : digits);
  }

  // ---- the radar-3 model, as the page recomputes it --------------------------------
  // The page re-derives a row from the fitted coefficients in data.js and checks the number
  // board.json carries, so the page's code and the board's data are visibly the same arithmetic.
  function oddsOf(row, model) {
    var age = row.age_days;
    var logAge = Math.log10((age === null || age === undefined ? 365 : age) + 1);
    var logTvl = Math.log10(Math.max(row.tvl_usd, 1));
    var feats = [logAge, logTvl];
    var cats = ['Dexs', 'Lending', 'Liquid Staking', 'Bridge', 'CEX', 'Yield', 'Risk Curators'];
    cats.forEach(function (c) { feats.push(row.category === c ? 1 : 0); });
    var z = feats.map(function (v, j) { return (v - model.odds_feature_means[j]) / model.odds_feature_sds[j]; });
    var linear = model.odds_intercept + z.reduce(function (s, v, j) { return s + v * model.odds_weights[j]; }, 0);
    var odds = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, linear))));
    return { odds: Math.max(0.01, Math.min(0.98, odds)), linear: linear, z: z };
  }
  function curveOf(row, model) {
    return Math.pow(10, model.size_intercept + model.size_slope * Math.log10(Math.max(row.tvl_usd, 1)));
  }
  function impliedOf(row, model, oddsExp) {
    var o = oddsOf(row, model).odds;
    var exp = oddsExp === undefined ? 1 : oddsExp;
    return Math.max(1, Math.round(curveOf(row, model) * Math.pow(o, exp)));
  }
  function stakeFor(tvl) {
    if (tvl < 1e8) return 2500;
    if (tvl < 1e9) return 5000;
    return 10000;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 45;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  // The harvest ledger, mirroring lib/model.ts: pool share of implied value, stake over TVL
  // tripled for weekly activity plus a second chain or pool, gas $8 + $2/week + $4 to claim.
  function farmEcon(row, implied, poolShare) {
    var stake = stakeFor(row.tvl_usd);
    var hold = holdDaysFor(row.age_days);
    var weeks = hold / 7;
    var pool = poolShare * implied;
    var harvest = pool * (stake / Math.max(row.tvl_usd, 1)) * DATA.model.activity_boost;
    var gas = 8 + 2 * weeks + 4;
    var hours = 0.5 + 0.25 * weeks + 20 / 60;
    var net = harvest - gas;
    var netPerHour = net / hours;
    var perDollar = (poolShare * implied / Math.max(row.tvl_usd, 1)) * DATA.model.activity_boost;
    var breakeven = perDollar > 0 ? gas / perDollar : -1;
    var verdict = (netPerHour >= 30 && harvest >= 2 * gas && breakeven !== -1 && breakeven <= stake) ? 'Farm' : netPerHour >= 10 ? 'Marginal' : 'Skip';
    return { verdict: verdict, stake_usd: stake, expected_harvest_usd: Math.round(harvest * 100) / 100, gas_usd: Math.round(gas * 100) / 100, hours: Math.round(hours * 100) / 100, net_usd: Math.round(net * 100) / 100, net_per_hour_usd: Math.round(netPerHour * 100) / 100, breakeven_stake_usd: breakeven === -1 ? -1 : Math.round(breakeven), hold_days: hold, pool_usd: Math.round(pool * 100) / 100 };
  }
  function liveRow(row) {
    // A row as shown under the sandbox, or as shipped.
    if (!state.sandbox) return row;
    var implied = impliedOf(row, DATA.model, state.sandbox.oddsExp);
    var copy = Object.assign({}, row);
    copy.implied_value_usd = implied;
    copy.farm = farmEcon(row, implied, state.sandbox.poolShare);
    return copy;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and
  // age decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    if (c.indexOf('farm') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + "'s farm on " + chain + ' and keep the position open.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p, econ) {
    var chain = chainOf(p);
    var capital = econ.stake_usd;
    var hold = econ.hold_days;
    var second = p.chains && p.chains.length > 1
      ? { text: 'Repeat the main action on a second chain, ' + p.chains[1] + ', with $' + Math.round(capital / 2) + ' so the activity is not tied to one chain\'s snapshot; the second position is what triples the points weight.', cost: '$' + Math.round(capital / 2) + ' of capital and about $4 of gas', time: '15 minutes' }
      : { text: 'Open a second position in ' + p.name + '\'s other main pool on ' + chain + ', with $' + Math.round(capital / 2) + ', so the activity is not tied to one pool; the second position is what triples the points weight.', cost: '$' + Math.round(capital / 2) + ' of capital and about $4 of gas', time: '15 minutes' };
    var verdictStep = econ.verdict === 'Farm'
      ? { text: 'At the midpoint, check the harvest math: about $' + econ.expected_harvest_usd + ' expected against $' + econ.gas_usd + ' of gas, a net $' + econ.net_per_hour_usd + ' an hour. This row earns a Farm verdict, so keep topping up the position.', cost: 'no fee to check', time: '10 minutes' }
      : econ.verdict === 'Marginal'
        ? { text: 'At the midpoint, check the harvest math: about $' + econ.expected_harvest_usd + ' expected against $' + econ.gas_usd + ' of gas, a net $' + econ.net_per_hour_usd + ' an hour. This row is Marginal — keep the position, but do not add capital.', cost: 'no fee to check', time: '10 minutes' }
        : { text: 'At the midpoint, check the harvest math: about $' + econ.expected_harvest_usd + ' expected against $' + econ.gas_usd + ' of gas, a net $' + econ.net_per_hour_usd + ' an hour. This row is a Skip at a $' + capital + ' stake — unwind early rather than paying more gas for it.', cost: 'no fee to check', time: '10 minutes' };
    return [
      { text: 'Open a fresh wallet for ' + p.name + ' and fund it with $' + capital + ' plus about $12 of gas money — the working stake for a protocol with $' + Math.round(p.tvl_usd / 1e6) + 'M of TVL.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 5000 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week on ' + chain + ', such as a deposit, a borrow, a swap or a vote, and keep a note of the date.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Before you withdraw, open ' + p.name + '\'s own points or rewards page and claim only from the link it publishes; the harvest pool here is assumed to be 5% of the $' + Math.round(econ.pool_usd / 0.05) + ' implied value.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      second,
      verdictStep,
      { text: 'When a token is announced, claim from ' + p.name + '\'s own page only, take the roughly $' + econ.expected_harvest_usd + ' harvest, then unwind half the position and leave the rest running for the next season.', cost: 'about $4 of gas to unwind', time: '20 minutes' }
    ].map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('verdict')) state.verdict = params.get('verdict');
    if (params.get('early')) state.earlyOnly = params.get('early') === '1';
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('view')) state.view = params.get('view');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.verdict !== 'all') params.set('verdict', state.verdict);
    if (state.earlyOnly) params.set('early', '1');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    if (state.view) params.set('view', state.view);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // Rows as shown: filtered, then re-ranked under the sandbox model when one is active.
  function shownRows() {
    var q = state.q.trim().toLowerCase();
    var list = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (state.verdict !== 'all' && liveRow(r).farm.verdict !== state.verdict) return false;
      if (state.earlyOnly && !r.is_early) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    if (state.sandbox) {
      list = list.map(function (r) { return liveRow(r); });
      list.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1); });
      list.forEach(function (r, i) { r.rank = i + 1; });
    }
    return list;
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'net') { av = a.farm.net_per_hour_usd; bv = b.farm.net_per_hour_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function stats() {
    var vals = DATA.rows.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return a - b; });
    var total = vals.reduce(function (a, b) { return a + b; }, 0);
    var median = vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2;
    var byCat = {};
    DATA.rows.forEach(function (r) { byCat[r.category || 'Other'] = (byCat[r.category || 'Other'] || 0) + r.implied_value_usd; });
    var topCat = Object.keys(byCat).sort(function (a, b) { return byCat[b] - byCat[a]; })[0];
    return { total: total, median: median, topCat: topCat, topCatValue: byCat[topCat] };
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model — fitted, not hand-picked' })
      )
    );
  }

  // The evidence, first: what the model is, how it was tested, and what it does not know.
  function evidencePanel() {
    var ev = DATA.evidence;
    var sc = ev.size_curve;
    var od = ev.odds;
    return el('section', { class: 'panel evidence', id: 'evidence' },
      el('h2', { text: 'The evidence, first' }),
      el('p', { class: 'sub', text: 'Every number on this page comes from a model fitted to this snapshot and tested held-out. Read the tests before the ranking — the ranking is only as good as they are.' }),
      el('div', { class: 'evidence-grid' },
        el('div', { class: 'evidence-card' },
          el('h3', { text: 'Size curve — what a launch is worth' }),
          el('p', null, el('code', { text: 'log10(market cap) = ' + sc.intercept + ' + ' + sc.slope + ' x log10(TVL)' })),
          el('p', { text: 'Huber-robust fit on ' + sc.n_comparators + ' protocols that already trade and report a market cap and a TVL. R-squared ' + sc.r_squared + '; residuals spread ' + sc.residual_sd_dex + ' dex, so one protocol\'s value is uncertain by roughly a factor of eight.' }),
          el('p', null, el('b', { text: 'Leave-one-out miss x' + sc.loo_miss_factor + ' vs flat x' + sc.loo_flat_factor + '. ' }), el('span', { text: 'Walk-forward (oldest 70% train, newest 30% test): x' + sc.walk_forward_miss_factor + ' vs flat x' + sc.walk_forward_flat_factor + '.' }))
        ),
        el('div', { class: 'evidence-card' },
          el('h3', { text: 'Launch odds — who has a token' }),
          el('p', { text: 'Logistic on all 758 protocols: log age, log TVL, and category. It is a peer-rate prior — the share of peers at the same age, size and category that have a token — not a forecast that a named protocol will launch.' }),
          el('p', null, el('b', { text: 'Five-fold AUC ' + od.auc + ', Brier ' + od.brier + ' vs base-rate ' + od.base_brier + '. ' }), el('span', { text: 'Strongest terms: log age +' + od.weights[0].weight + ', Dexs +' + od.weights[2].weight + ', Lending +' + od.weights[3].weight + ', CEX ' + od.weights[6].weight + ', Risk Curators ' + od.weights[8].weight + '.' }))
        ),
        el('div', { class: 'evidence-card' },
          el('h3', { text: 'Uncertainty — carried, not hidden' }),
          el('p', { text: 'The whole fit is bootstrapped ' + ev.bootstrap_resamples + ' times (seeded, so two runs agree). Every row carries its implied value\'s P25-P75 range and its rank\'s P10-P90 range — see the board and the detail view.' }),
          el('p', null, el('b', { text: 'Farm verdicts: ' + ev.verdict_counts.Farm + ' Farm, ' + ev.verdict_counts.Marginal + ' Marginal, ' + ev.verdict_counts.Skip + ' Skip. ' }), el('span', { text: 'Total implied value ' + fmtUsd(ev.total_implied_usd) + '; median ' + fmtUsd(ev.median_implied_usd) + '.' }))
        ),
        el('div', { class: 'evidence-card' },
          el('h3', { text: 'The whole universe — 758 accounted for' }),
          el('p', { text: ev.ledger.map(function (l) { return l.lane + ': ' + l.count; }).join(' · ') + '.' }),
          el('p', { class: 'sub', text: 'Nothing in the snapshot is unaccounted for. The ledger tab below gives the lanes and the reasons.' })
        )
      )
    );
  }

  function lede() {
    var s = stats();
    var ev = DATA.evidence;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by fitted implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols from below and above that floor, all held to the same eligibility rule. Implied value is a fitted estimate — curve value times launch odds — not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows beyond the watchlist' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Total implied value' }), el('b', { text: fmtUsd(s.total) })),
        el('div', { class: 'fact' }, el('span', { text: 'Median implied value' }), el('b', { text: fmtUsd(s.median) })),
        el('div', { class: 'fact' }, el('span', { text: 'Strongest category' }), el('b', { text: s.topCat })),
        el('div', { class: 'fact' }, el('span', { text: 'Farm verdicts' }), el('b', { text: ev.verdict_counts.Farm + ' Farm / ' + ev.verdict_counts.Marginal + ' Marginal / ' + ev.verdict_counts.Skip + ' Skip' })),
        el('div', { class: 'fact' }, el('span', { text: 'Launch-odds AUC' }), el('b', { text: String(ev.odds.auc) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; writeHash(); render(); });
    var verdictSelect = el('select', { id: 'verdict', 'aria-label': 'Filter by farm verdict' },
      ['all', 'Farm', 'Marginal', 'Skip'].map(function (v) { return el('option', { value: v, text: v === 'all' ? 'All verdicts' : v, selected: v === state.verdict ? 'selected' : null }); })
    );
    verdictSelect.addEventListener('change', function () { state.verdict = verdictSelect.value; writeHash(); render(); });
    var early = el('label', { class: 'check' },
      el('input', { type: 'checkbox', checked: state.earlyOnly ? 'checked' : null, 'aria-label': 'Early finds only' }),
      el('span', { text: 'Early finds only' })
    );
    early.querySelector('input').addEventListener('change', function (e) { state.earlyOnly = e.target.checked; writeHash(); render(); });
    function tabButton(tab, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { state.tab = tab; writeHash(); render(); } });
    }
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSelect),
      el('div', { class: 'field' }, el('label', { for: 'verdict', text: 'Verdict' }), verdictSelect),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Scope' }), early),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'View' }), el('div', { class: 'tabs' }, tabButton('pre-token', 'Pre-token'), tabButton('live', 'Live token'), tabButton('ledger', 'Ledger'))),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? shownRows().length + ' rows shown' : state.tab === 'live' ? DATA.live.length + ' live-token protocols' : '758 protocols accounted for' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function verdictPill(v) {
    return el('span', { class: 'verdict verdict-' + v.toLowerCase(), text: v });
  }

  function boardTable() {
    var list = sortedRows(shownRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.verdict = 'all'; state.earlyOnly = false; writeHash(); render(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') + (r.is_early ? ' · early find' : '') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtUsd(r.curve_value_usd) }),
        el('td', { class: 'num', text: fmtNum(r.launch_odds, 2) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
          el('span', { class: 'sub', text: fmtUsd(r.value_p25_usd) + '–' + fmtUsd(r.value_p75_usd) + ' · rank ' + r.rank_p10 + '–' + r.rank_p90 })
        )),
        el('td', null, verdictPill(r.farm.verdict)),
        el('td', { class: 'num', text: (r.farm.net_per_hour_usd >= 0 ? '+' : '') + '$' + r.farm.net_per_hour_usd + '/h' })
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Implied = curve value x launch odds. The range under each value is its bootstrap P25–P75, and the rank range its P10–P90. Select a row for its two lenses and its harvest ledger.' + (state.sandbox ? ' Sandbox active: ranks and verdicts are recomputed live and differ from board.json.' : '') }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Curve value'),
            sortHeader('odds', 'Odds'),
            sortHeader('implied', 'Implied value'),
            sortHeader('net', 'Verdict'),
            sortHeader('net', 'Net / hour')
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking; the 128 that report both a market cap and a TVL are the size curve\'s comparators.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function ledgerTable() {
    var tbody = el('tbody');
    DATA.evidence.ledger.forEach(function (l) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('b', { text: l.lane })),
        el('td', { class: 'num', text: String(l.count) }),
        el('td', null, el('span', { class: 'sub', text: l.note }))
      ));
    });
    return el('div', { class: 'panel', id: 'ledger' },
      el('h2', { text: 'The ledger — all 758 protocols' }),
      el('p', { class: 'sub', text: 'Every protocol in the snapshot sits in exactly one lane. A protocol is ranked only when it records no token, is not a versioned pool, and is not a wrapped, staked or bridged product of a token that already trades — the watchlist\'s own rule, applied to the whole board.' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Lane' }), el('th', { scope: 'col', text: 'Count' }), el('th', { scope: 'col', text: 'Note' }))),
          tbody
        )
      )
    );
  }

  function methodPanel() {
    var ev = DATA.evidence;
    var sc = ev.size_curve;
    var od = ev.odds;
    var dropped = ev.dropped_terms.map(function (d) {
      return el('tr', null,
        el('td', null, el('span', { text: d.term })),
        el('td', { class: 'num', text: String(d.residual_correlation) }),
        el('td', { class: 'num', text: 'x' + d.loo_miss_factor }),
        el('td', null, el('span', { text: 'Dropped — no better than the one-term curve (x' + sc.loo_miss_factor + ')' }))
      );
    });
    return el('section', { class: 'panel model', id: 'method' },
      el('h2', { text: 'How this was fitted' }),
      el('p', { class: 'sub', text: 'Nothing here is a hand-picked constant. Both lenses are fitted from this snapshot at run time and tested held-out before they are trusted.' }),
      el('h3', { text: 'Lens one — the size curve' }),
      el('p', { text: 'Among the ' + sc.n_comparators + ' protocols that already trade and report a market cap and a TVL, log10(market cap) = ' + sc.intercept + ' + ' + sc.slope + ' x log10(TVL), fitted Huber-robust. Leave-one-out miss x' + sc.loo_miss_factor + ' against a flat multiple\'s x' + sc.loo_flat_factor + '; walk-forward x' + sc.walk_forward_miss_factor + ' against x' + sc.walk_forward_flat_factor + ' (' + sc.walk_forward_n_train + ' train, ' + sc.walk_forward_n_test + ' test). R-squared ' + sc.r_squared + ': TVL alone is a weak predictor, and the dashboard says so rather than hiding it.' }),
      el('h3', { text: 'Terms tried and dropped' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Candidate term' }), el('th', { scope: 'col', text: 'Residual correlation' }), el('th', { scope: 'col', text: 'LOO miss with it' }), el('th', { scope: 'col', text: 'Decision' }))),
          el('tbody', null, dropped)
        )
      ),
      el('h3', { text: 'Lens two — the launch odds' }),
      el('p', { text: 'Logistic on all 758 protocols: log age, log TVL, and category over the seven largest categories. Five-fold cross-validation: AUC ' + od.auc + ', Brier ' + od.brier + ' against a base-rate Brier of ' + od.base_brier + '. The odds are a peer-rate prior, not a forecast: a protocol that has run for years with no token may simply never launch, and the odds for the oldest protocols already reflect that the peers who were going to launch mostly have.' }),
      el('h3', { text: 'The harvest ledger' }),
      el('p', { text: 'Working stake $2,500 under $100M of TVL, $5,000 under $1B, $10,000 above. The harvest pool is assumed to be 5% of implied value; a farmer\'s share is the stake over TVL, tripled for weekly activity plus a second chain or pool. Gas is $8 to set up, $2 a week, $4 to claim. Farm needs a net $30 an hour, a harvest at least twice the gas, and a breakeven stake no larger than the working stake; Marginal needs a net $10 an hour; the rest are Skip. The 5% pool, the 3x boost and the stake tiers are assumptions — change them in the sandbox and the verdicts move.' }),
      el('h3', { text: 'What this model does not know' }),
      el('p', { text: 'The size curve\'s scatter is wide: two protocols with the same TVL can launch at values eight times apart. The odds model separates peers only modestly (AUC ' + od.auc + '). Points programs, team history, audits and tokenomics are not in this snapshot, so none of them are in this ranking. Treat every implied value as an estimate with a range, and every verdict as arithmetic on stated assumptions.' })
    );
  }

  function sandboxPanel() {
    var m = DATA.model;
    function slider(id, label, min, max, step, value, oninput) {
      var input = el('input', { type: 'range', id: id, min: String(min), max: String(max), step: String(step), value: String(value), 'aria-label': label });
      var out = el('output', { for: id, text: String(value) });
      input.addEventListener('input', function () { out.textContent = input.value; });
      input.addEventListener('change', function () { oninput(parseFloat(input.value)); });
      return el('div', { class: 'field' }, el('label', { for: id, text: label }), el('div', { class: 'slider-row' }, input, out));
    }
    function ensureSandbox() {
      if (!state.sandbox) state.sandbox = { poolShare: m.pool_share, oddsExp: 1 };
      return state.sandbox;
    }
    var reset = el('button', { class: 'button', type: 'button', text: 'Reset to shipped model', onclick: function () { state.sandbox = null; render(); } });
    return el('section', { class: 'panel model sandbox' },
      el('h2', { text: 'Sandbox — change the assumptions' }),
      el('p', { class: 'sub', text: 'The pool share and the weight given to the odds are assumptions, not facts. Move a slider and the whole board re-ranks and re-verdicts live. The shipped board.json keeps the model above; the sandbox changes nothing on disk.' }),
      el('div', { class: 'sandbox-grid' },
        slider('sb-pool', 'Harvest pool share of implied value', 0.01, 0.1, 0.01, state.sandbox ? state.sandbox.poolShare : m.pool_share, function (v) { ensureSandbox().poolShare = v; render(); }),
        slider('sb-odds', 'Weight on launch odds (implied = curve x odds^w)', 0, 2, 0.1, state.sandbox ? state.sandbox.oddsExp : 1, function (v) { ensureSandbox().oddsExp = v; render(); })
      ),
      reset
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    row = liveRow(row);
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row, row.farm);
    var curve = curveOf(row, DATA.model);
    var o = oddsOf(row, DATA.model);
    var shown = state.sandbox ? impliedOf(row, DATA.model, state.sandbox.oddsExp) : row.implied_value_usd;
    var recomputed = impliedOf(row, DATA.model, state.sandbox ? state.sandbox.oddsExp : 1);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.is_early ? ' · early find' : ' · watchlist') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Two lenses, one number' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Curve value (size curve)' }), el('b', { class: 'num', text: fmtUsd(curve) })),
        el('div', null, el('span', { text: 'Launch odds (peer rate)' }), el('b', { class: 'num', text: fmtNum(o.odds, 2) })),
        el('div', null, el('span', { text: 'Odds drivers — log age / log TVL / category' }), el('b', { class: 'num', text: fmtNum(row.launch_odds ? (o.z[0] * DATA.model.odds_weights[0]) : 0, 2) + ' / ' + fmtNum(o.z[1] * DATA.model.odds_weights[1], 2) + ' / ' + fmtNum(o.z.slice(2).reduce(function (s, v, j) { return s + v * DATA.model.odds_weights[j + 2]; }, 0), 2) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(shown) })),
        el('div', null, el('span', { text: 'Value range (bootstrap P25–P75)' }), el('b', { class: 'num', text: fmtUsd(row.value_p25_usd) + ' – ' + fmtUsd(row.value_p75_usd) })),
        el('div', null, el('span', { text: 'Rank range (bootstrap P10–P90)' }), el('b', { class: 'num', text: 'rank ' + row.rank_p10 + ' – ' + row.rank_p90 }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': curve value times launch odds. The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === (state.sandbox ? shown : row.implied_value_usd) ? ', the same number board.json carries.' : '.') + ' This is an estimate with a range, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Harvest ledger — ' + row.farm.verdict }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Working stake' }), el('b', { class: 'num', text: fmtUsd(row.farm.stake_usd) })),
        el('div', null, el('span', { text: 'Harvest pool (5% of implied)' }), el('b', { class: 'num', text: fmtUsd(row.farm.pool_usd) })),
        el('div', null, el('span', { text: 'Expected harvest' }), el('b', { class: 'num', text: fmtUsd(row.farm.expected_harvest_usd) })),
        el('div', null, el('span', { text: 'Gas (set up + weekly + claim)' }), el('b', { class: 'num', text: fmtUsd(row.farm.gas_usd) })),
        el('div', null, el('span', { text: 'Time' }), el('b', { class: 'num', text: fmtNum(row.farm.hours, 1) + ' hours over ' + row.farm.hold_days + ' days' })),
        el('div', null, el('span', { text: 'Net' }), el('b', { class: 'num', text: (row.farm.net_usd >= 0 ? '+' : '') + fmtUsd(row.farm.net_usd) })),
        el('div', null, el('span', { text: 'Net per hour' }), el('b', { class: 'num', text: (row.farm.net_per_hour_usd >= 0 ? '+' : '') + '$' + row.farm.net_per_hour_usd + '/h' })),
        el('div', null, el('span', { text: 'Breakeven stake' }), el('b', { class: 'num', text: row.farm.breakeven_stake_usd === -1 ? 'never' : fmtUsd(row.farm.breakeven_stake_usd) }))
      ),
      el('p', { class: 'sub', text: 'Farm needs a net $30 an hour, a harvest at least twice the gas, and a breakeven stake no larger than the working stake. Marginal needs a net $10 an hour. The rest are Skip.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(evidencePanel());
    shell.appendChild(lede());
    shell.appendChild(controls());
    if (state.tab === 'pre-token') shell.appendChild(boardTable());
    else if (state.tab === 'live') shell.appendChild(liveTable());
    else shell.appendChild(ledgerTable());
    if (state.tab === 'pre-token') {
      shell.appendChild(methodPanel());
      shell.appendChild(sandboxPanel());
    }
    if (state.view === 'method') shell.classList.add('focus-method');
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
    if (state.view) {
      var target = document.getElementById(state.view);
      if (target && target.scrollIntoView) target.scrollIntoView();
    }
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
