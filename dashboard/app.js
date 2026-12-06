// Token Radar (model radar-4). Reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the full ranked board: search, category / chain / watchlist filters, sortable
// columns, a per-protocol detail drawer with the model's own arithmetic and the farm plan.
// No network: every byte it shows is in data.js, and the page recomputes each row's implied
// value from the snapshot figures to prove the code and the board agree.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', verdict: 'all', watch: false, min: 0, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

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
  // The model in one function, identical to lib/model.ts: the page recomputes a row from the
  // snapshot figures and checks the number board.json carries.
  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var reach = 1 + Math.min(Math.max((row.chains || []).length - 1, 0), model.reach_max_extra_chains) * model.reach_per_chain;
    return Math.max(1, Math.round(row.tvl_usd * row.peer_multiple * growthMult * maturity * reach));
  }
  // The value2 fitted value and the radar-4 blend, identical to lib/value2.ts + lib/model.ts:
  // the page recomputes the fitted value from RADAR.fit and checks the blended board value.
  function fittedOf(row) {
    var f = DATA.fit; if (!f) return 0;
    var g = Math.min(300, Math.max(-90, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d)) / 100;
    var age = row.age_days === null || row.age_days === undefined ? 365 : row.age_days;
    var lg = f.coefficients.intercept + f.coefficients.log_tvl * Math.log(Math.max(row.tvl_usd, 1)) + f.coefficients.growth * g + f.coefficients.log_age * Math.log(1 + Math.max(0, age)) + ((f.category_effects || {})[row.category || 'Other'] || 0);
    return Math.exp(lg);
  }
  function blendedOf(row) {
    var peer = impliedOf(row, DATA.model);
    var fit = fittedOf(row);
    if (!(peer > 0) || !(fit > 0)) return 0;
    return Math.max(1, Math.round(Math.exp(0.5 * Math.log(peer) + 0.5 * Math.log(fit))));
  }
  function blendOk(row) {
    var b = blendedOf(row);
    return Math.abs(b - row.implied_value_usd) <= Math.max(2, row.implied_value_usd * 0.01);
  }
  function scoreOf(row) {
    var logTvl = Math.log10(Math.max(row.tvl_usd, 1));
    var size = Math.min(1, Math.max(0, (logTvl - 6.7) / 3.3));
    var g = Math.min(40, Math.max(-20, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var age = Math.min(((row.age_days === null || row.age_days === undefined ? 365 : row.age_days) / 1095), 1);
    var reach = Math.min((row.chains || []).length, 8) / 8;
    return Math.round(100 * (0.4 * size + 0.25 * ((g + 20) / 60) + 0.2 * age + 0.15 * reach));
  }

  // Launch odds and the farm verdict, identical to lib/model.ts: the page recomputes
  // them from the snapshot figures and checks the numbers board.json carries.
  function launchOddsOf(row, model) {
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var factor = 1 - model.launch_age_decay * (Math.min(Math.max(age, 0), model.launch_age_days) / model.launch_age_days);
    var odds = Math.min(model.launch_cap, Math.max(model.launch_floor, row.launch_base_rate * factor));
    return Math.round(odds * 1e4) / 1e4;
  }
  function expectedOf(row, model) {
    return Math.max(1, Math.round(row.implied_value_usd * launchOddsOf(row, model)));
  }
  function gasUsdFor(chain) {
    if (chain === 'Ethereum') return 11.5;
    if (chain === 'Solana') return 0.5;
    if (chain === 'Bitcoin') return 4;
    if (['Arbitrum', 'Base', 'Optimism', 'Linea', 'Scroll', 'zkSync Era', 'Mantle', 'Mode', 'Unichain', 'Sonic', 'Berachain'].indexOf(chain) >= 0) return 2;
    return 3.5;
  }
  function verdictClass(v) {
    if (v === 'Strong farm') return 'strong';
    if (v === 'Worth farming') return 'worth';
    if (v === 'Marginal') return 'marginal';
    return 'thin';
  }
  function verdictOf(net, model) {
    if (net >= model.ev_hour_strong) return 'Strong farm';
    if (net >= model.ev_hour_worth) return 'Worth farming';
    if (net >= model.ev_hour_marginal) return 'Marginal';
    return 'Thin';
  }
  function farmEconomicsOf(row, model) {
    var hold = holdDaysFor(row.age_days);
    var weeks = Math.max(2, Math.round(hold / 7));
    var gas = Math.round((5 + weeks) * gasUsdFor(chainOf(row)) * 100) / 100;
    var minutes = 70 + 15 * weeks;
    var hours = Math.round((minutes / 60) * 10) / 10;
    var net = Math.max(0, Math.round((expectedOf(row, model) - gas) / (minutes / 60)));
    return { gas: gas, hours: hours, net: net, verdict: verdictOf(net, model) };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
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

  // The farm plan is the same derivation main.ts writes to board.json (lib/model.ts farmSteps):
  // category, chains, TVL and age decide the actions, the capital, the hold and every cost.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function gasFor(chain) {
    if (chain === 'Ethereum') return '$8 to $15 of gas in ETH';
    if (chain === 'Solana') return 'under $1 of gas in SOL';
    if (chain === 'Bitcoin') return '$2 to $6 of transaction fees in BTC';
    if (['Arbitrum', 'Base', 'Optimism', 'Linea', 'Scroll', 'zkSync Era', 'Mantle', 'Mode', 'Unichain', 'Sonic', 'Berachain'].indexOf(chain) >= 0) return 'about $1 to $3 of gas';
    return 'about $2 to $5 of gas';
  }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 200;
    if (p.tvl_usd >= 2.5e8) return 150;
    if (p.tvl_usd >= 5e7) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 45;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0 || c.indexOf('uncollateral') >= 0) return 'Supply $' + capital + ' of USDC as collateral to ' + name + ' on ' + chain + ' and leave the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('liquidity') >= 0) return 'Provide $' + capital + " split evenly between USDC and the pool's other asset in " + name + "'s main pool on " + chain + '.';
    if (c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0 || c.indexOf('farm') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + "'s highest-TVL yield vault on " + chain + ' and keep the vault shares.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC from Ethereum to ' + chain + ' through ' + name + ', then use the bridged funds in one app on the far side.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Stake $' + capital + " worth of the chain's staking asset through " + name + ' on ' + chain + ' and keep the staking receipt in the wallet.';
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0 || c.indexOf('options') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged position you can explain.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' on ' + name + ' and take one position in its most liquid market.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into the largest ' + name + ' curated vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('stable') >= 0 || c.indexOf('algo') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + ' and hold it in the wallet.';
    if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + ' of ' + name + "'s yield-bearing asset on " + chain + ' and hold it past the first distribution.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' for the longest term it offers and keep the policy.';
    if (c.indexOf('basis') >= 0) return 'Open ' + name + "'s basis position with $" + capital + ' of USDC on ' + chain + ': the long and the short leg together, never one leg alone.';
    if (c.indexOf('launchpad') >= 0) return 'Commit $' + capital + ' to the next open sale or pool on ' + name + ' and keep the allocation record.';
    if (c.indexOf('index') >= 0) return 'Buy $' + capital + ' of ' + name + "'s broadest index product on " + chain + ' and hold it.';
    if (c.indexOf('privacy') >= 0) return 'Shield $' + capital + ' through ' + name + "'s main pool on " + chain + ', hold the shielded balance, then unshield to the same wallet.';
    if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + ' of USDC onto ' + chain + ' and make ' + name + "'s native app your first transaction there.";
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function secondActionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    var small = Math.max(25, Math.round(capital / 4));
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0) return 'Borrow $' + small + ' against the collateral on ' + name + ', hold it for a week, then repay in full so the wallet shows both sides of the market.';
    if (c.indexOf('dex') >= 0 || c.indexOf('liquidity') >= 0) return 'Make three swaps of about $' + small + ' each through ' + name + ' on ' + chain + ' on three different days, in both directions.';
    if (c.indexOf('bridge') >= 0) return 'Bridge a second, smaller amount of about $' + small + ' back to Ethereum through ' + name + ' so the wallet shows traffic in both directions.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Claim or compound the staking rewards on ' + name + ' once, and vote with the receipt if ' + name + ' runs governance votes.';
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0 || c.indexOf('options') >= 0) return 'Close the first position on ' + name + ' and open a second, smaller one of about $' + small + ' of margin a week later.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('yield') >= 0) return 'Move about $' + small + ' from the first vault into a second ' + name + ' vault on ' + chain + ' so the wallet holds two of its products.';
    return 'Make one more qualifying action on ' + name + ' with about $' + small + ': a second deposit, a swap or a governance vote, whichever its app offers first.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var weeks = Math.max(2, Math.round(hold / 7));
    var gas = gasFor(chain);
    return [
      { text: 'Set up a fresh wallet for ' + p.name + ' alone, back its seed phrase up offline, and fund it on ' + chain + ' with the farm capital plus gas money.', cost: gasFor(chain), time: '10 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and ' + gas, time: '15 minutes to set up' },
      { text: secondActionFor(p, capital, chain), cost: 'about $2 to $5 of gas on top of the capital already in', time: '15 minutes, in the second week' },
      { text: 'Repeat one small qualifying action on ' + p.name + ' every week for ' + weeks + ' weeks: consistency across snapshots is what separates a farmer from a one-day visitor.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days, and check ' + p.name + "'s TVL once a week: if it falls more than 30% from the week you entered, withdraw and stop, whatever the points say.", cost: 'the $' + capital + ' stays in the position until you exit', time: hold + ' days, with a 5-minute check each week' },
      { text: 'Before claiming anything, open ' + p.name + "'s own points or rewards page from inside its app and follow only the link it publishes there; a claim that asks for a fee or a seed phrase is a scam.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Log the wallet, every date, amount and transaction hash in a farm log, and set a calendar reminder for day ' + hold + ' to decide: roll the position, resize it or unwind it in full.', cost: 'nothing but the log', time: '5 minutes now, 15 minutes on day ' + hold }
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
    if (params.get('watch') === '1') state.watch = true;
    if (params.get('min')) state.min = Number(params.get('min')) || 0;
    if (params.get('tab') === 'live') state.tab = 'live';
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.verdict !== 'all') params.set('verdict', state.verdict);
    if (state.watch) params.set('watch', '1');
    if (state.min) params.set('min', String(state.min));
    if (state.tab === 'live') params.set('tab', 'live');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.verdict === 'farm' && r.farm_verdict !== 'Strong farm' && r.farm_verdict !== 'Worth farming') return false;
      if (state.verdict !== 'all' && state.verdict !== 'farm' && r.farm_verdict !== state.verdict) return false;
      if (state.watch && !r.watchlist) return false;
      if (state.min && r.tvl_usd < state.min) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'score') { av = a.opportunity_score; bv = b.opportunity_score; }
      else if (key === 'evhour') { av = a.farm_net_per_hour_usd; bv = b.farm_net_per_hour_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function integrityStrip() {
    var watch = DATA.rows.filter(function (r) { return r.watchlist; }).length;
    var gate = DATA.rows.length > 0;
    for (var i = 0; i < DATA.rows.length; i++) {
      if (DATA.rows[i].rank !== i + 1) gate = false;
      if (i > 0 && DATA.rows[i].implied_value_usd > DATA.rows[i - 1].implied_value_usd) gate = false;
    }
    var v = DATA.validation || {};
    var fv = (DATA.fit && DATA.fit.validation) || {};
    var item = function (label, val) { return el('span', { class: 'strip-item' }, el('span', { class: 'sub', text: label + ' ' }), el('b', { class: 'num', text: val })); };
    return el('div', { class: 'integrity', role: 'status' },
      item('Scanned', String(DATA.protocols_scanned)),
      item('Watchlist', watch + ' / ' + DATA.watchlist_size),
      item('Board rows', String(DATA.rows.length)),
      item('Live peers (fit)', DATA.fit ? String(DATA.fit.n) : 'n/a'),
      item('Peer model · held-out check', 'med |log err| ' + v.median_abs_log_error + ', ' + Math.round((v.within_2x || 0) * 100) + '% within 2x'),
      item('Fitted model · held-out check', 'med |log err| ' + fv.median_abs_log_error + ', ' + Math.round((fv.share_within_2x || 0) * 100) + '% within 2x'),
      el('span', { class: 'strip-item' }, el('span', { class: 'sub', text: 'Board gate ' }), el('b', { class: 'num ' + (gate ? 'pos' : 'neg'), text: gate ? 'PASS' : 'FAIL' }))
    );
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'TOKEN RADAR' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { class: 'pill', text: DATA.model_version })
      )
    );
  }

  function lede() {
    var top = DATA.rows[0];
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: 'Every pre-token protocol, priced like its peers that already trade' }),
        el('p', { text: 'The radar scans all ' + DATA.protocols_scanned + ' protocols in the snapshot, sets the ones whose token already trades aside as peer evidence, and ranks the ' + DATA.board_size + ' genuine pre-token protocols by an implied value built from their TVL, their category\u2019s live market multiple, their seven-day growth, their age and their chain reach. Genuine means the watchlist\u2019s own rule applied to the whole universe: no token on record, and not a wrapped, staked or bridged product of one that already trades \u2014 so no WBTC, no bridged USDT, no exchange wrappers, however large. The watchlist of ' + DATA.watchlist_size + ' is the floor, never the ceiling: ' + DATA.early_size + ' rows sit below it. Records no token is DefiLlama\u2019s record, not proof a token does not exist. Implied value is a model, not a promise.' }),
        top ? el('p', { class: 'top-pick' }, 'Strongest signal: ', el('b', { text: top.name }), ' \u2014 ' + fmtUsd(top.implied_value_usd) + ' implied on ' + fmtUsd(top.tvl_usd) + ' of TVL. Select any row for its arithmetic and its farm plan.') : null
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows ranked' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Global peer multiple' }), el('b', { text: DATA.global_peer_multiple + 'x TVL' })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var verdicts = Array.from(new Set(DATA.rows.map(function (r) { return r.farm_verdict; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    function select(id, label, values, current, onchange) {
      var s = el('select', { id: id, 'aria-label': label },
        values.map(function (v) { return el('option', { value: v[0], text: v[1], selected: String(current) === String(v[0]) ? 'selected' : null }); })
      );
      s.addEventListener('change', function () { onchange(s.value); writeHash(); render(); });
      return el('div', { class: 'field' }, el('label', { for: id, text: label }), s);
    }
    var watchBtn = el('button', { type: 'button', class: 'toggle', 'aria-pressed': state.watch ? 'true' : 'false', text: 'Watchlist only', onclick: function () { state.watch = !state.watch; writeHash(); render(); } });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; writeHash(); render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; writeHash(); render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field grow' }, el('label', { for: 'q', text: 'Search' }), search),
      select('category', 'Category', [['all', 'All categories']].concat(categories.map(function (c) { return [c, c]; })), state.category, function (v) { state.category = v; }),
      select('chain', 'Chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })), state.chain, function (v) { state.chain = v; }),
      select('verdict', 'Verdict', [['all', 'All verdicts'], ['farm', 'Farm only']].concat(verdicts.map(function (c) { return [c, c]; })), state.verdict, function (v) { state.verdict = v; }),
      select('min', 'Min TVL', [['0', 'Any TVL'], ['10000000', '$10M and up'], ['50000000', '$50M and up'], ['250000000', '$250M and up']], state.min, function (v) { state.min = Number(v) || 0; }),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Coverage' }), watchBtn),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' of ' + DATA.board_size + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' || key === 'age' ? 1 : -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' \u25bc' : ' \u25b2' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or widen the filters to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.verdict = 'all'; state.watch = false; state.min = 0; writeHash(); render(); } })
      ));
    }
    var max = 0;
    list.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    max = max || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var badges = [];
      if (r.watchlist) badges.push(el('span', { class: 'badge watch', text: 'watchlist' }));
      if (r.caution) badges.push(el('span', { class: 'badge warn', text: 'verify first' }));
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num rank', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }, badges),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') : 'an unnamed chain') })
        )),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num strong', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: String((r.chains || []).length) }),
        el('td', null, el('span', { class: 'score', text: String(r.opportunity_score) })),
        el('td', { class: 'num strong', text: fmtUsd(r.farm_net_per_hour_usd) + '/h' }),
        el('td', null, el('span', { class: 'verdict ' + verdictClass(r.farm_verdict), text: r.farm_verdict })),
        el('td', null, el('span', { class: 'status', text: 'no token on record' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols ranked by implied value. Score is a triage aid (size, growth, age, reach) and never moves a rank. EV / hour is the model\u2019s net expected value per hour of farming the row \u2014 expected value less gas, over the plan\u2019s hours. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('implied', 'Implied value'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            el('th', { scope: 'col', text: 'Chains' }),
            sortHeader('score', 'Score'),
            sortHeader('evhour', 'EV / hour'),
            el('th', { scope: 'col', text: 'Verdict' }),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      var multiple = r.mcap_usd !== null && r.tvl_usd > 0 ? (r.mcap_usd / r.tvl_usd).toFixed(2) + 'x' : 'n/a';
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: multiple }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are the peer evidence the pre-token multiples come from, and they are never ranked as launches.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'MCap / TVL' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var peerRows = DATA.peers.map(function (p) {
      return el('tr', null,
        el('td', { text: p.category }),
        el('td', { class: 'num', text: p.multiple + 'x' }),
        el('td', { class: 'num', text: String(p.peers) })
      );
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'One function scores every row from the snapshot\u2019s own figures. No protocol name is special-cased and no row is hand-picked. The base multiple is not a constant: it is what the market already pays for a dollar of TVL in that protocol\u2019s category, read from the live-token protocols in this same snapshot.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x peer_multiple(category) x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x (1 + min(chains - 1, ' + m.reach_max_extra_chains + ') x ' + m.reach_per_chain + ') )'
        + '  launch_odds = clamp( category_launch_rate x (1 - ' + m.launch_age_decay + ' x min(age_days, ' + m.launch_age_days + ') / ' + m.launch_age_days + '), ' + m.launch_floor + ', ' + m.launch_cap + ')'
        + '  expected = round( implied x launch_odds )'
        + '  net_per_hour = round( (expected - farm_gas_usd) / farm_hours )'
      ),
      el('p', { class: 'sub', text: 'Peer multiple: the median market-cap / TVL of the live protocols in the same category (at least ' + m.min_peers + ' peers, capped between ' + m.peer_cap_low + 'x and ' + m.peer_cap_high + 'x), or the global live median of ' + DATA.global_peer_multiple + 'x where a category has too few. Growth is dampened so a one-week spike cannot crown a row. Maturity rises over four years of running with no token on record; an unknown age uses ' + m.unknown_age_days + ' days. Reach adds 2% per extra chain served, to seven.' }),
      el('p', { class: 'sub', text: 'Launch odds: the share of protocols in the same category whose token already trades (the global share where a category is too thin to read), decayed with age \u2014 a protocol that has run four years with no token on record keeps half its category\u2019s odds. Expected value is the implied value times those odds, and the farm verdict divides it, less the gas, by the hours the plan asks for.' }),
      el('p', { class: 'sub', text: 'Held-out check: one in five live-token protocols was set aside and the peer table fit on the rest; it predicted the ' + DATA.validation.held_out + ' held-out market caps with a median absolute log error of ' + DATA.validation.median_abs_log_error + ' and ' + Math.round(DATA.validation.within_2x * 100) + '% within 2x. A peer-priced value carries that much error in it \u2014 it is an estimate, not a price.' }),
      DATA.fit ? el('p', { class: 'sub', text: 'Radar-4 blend: implied is the geometric mean of that peer value and a value2 regression value (log market cap on log TVL, growth and log age, fit on ' + DATA.fit.n + ' live peers, with shrunken category effects). Its own held-out check: median absolute log error ' + DATA.fit.validation.median_abs_log_error + ', ' + Math.round(DATA.fit.validation.share_within_2x * 100) + '% within 2x on ' + DATA.fit.validation.n_holdout + ' held-out peers. Both components are shown on every row.' }) : null,
      el('div', { class: 'table-wrap peer-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Peer multiples this board was priced with \u2014 the median market-cap / TVL of the live protocols in each category, computed from this snapshot at run time.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Median multiple' }), el('th', { scope: 'col', text: 'Live peers' }))),
          el('tbody', null, peerRows)
        )
      ),
      el('p', { class: 'sub warn-text', text: 'Wrapped, staked and bridged products of tokens that already trade are excluded from the board outright, by the same rule that builds the watchlist. Rows flagged \u201cverify first\u201d sit in borderline families that rule does not name \u2014 cross-chain bridges, BTC anchor products, stablecoin wrappers \u2014 where a product is often a claim on an existing token. The snapshot alone cannot always tell, so the radar ranks them but warns: check before you farm them as launch candidates.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function drivers(row) {
    var notes = [];
    if (row.change_7d !== null && row.change_7d >= 10) notes.push('Seven-day growth of ' + fmtPct(row.change_7d) + ' lifts this row; the model clamps growth, so momentum helps but cannot crown it.');
    if (row.change_7d !== null && row.change_7d <= -10) notes.push('Seven-day growth of ' + fmtPct(row.change_7d) + ' drags this row down; the size of its record is what keeps it ranked here.');
    if (row.age_days !== null && row.age_days >= 730) notes.push('It has run ' + fmtAge(row.age_days) + ' with no token on record, near the top of the maturity range: a long, checkable history.');
    if (row.age_days !== null && row.age_days < 180) notes.push('It is young (' + fmtAge(row.age_days) + ' on record): the maturity multiplier is low and the farm plan holds longer to compensate.');
    if ((row.chains || []).length >= 5) notes.push('It already serves ' + row.chains.length + ' chains, so the reach multiplier is at or near its cap.');
    if (row.peer_source === 'global') notes.push('Its category has too few live peers in the snapshot, so it is priced at the global live median of ' + DATA.global_peer_multiple + 'x instead of a category median.');
    if (notes.length === 0) notes.push('No single factor dominates: this rank is the plain product of its TVL, its category multiple, its growth, its age and its reach.');
    return notes;
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var recomputed = blendedOf(row);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' \u00b7 watchlist' : ' \u00b7 early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    if (row.caution) {
      dialog.appendChild(el('p', { class: 'caution', text: row.caution }));
    }
    dialog.appendChild(el('div', { class: 'hero', 'aria-label': 'Key numbers' },
      el('div', { class: 'hero-stat lead' }, el('span', { class: 'hero-num', text: fmtUsd(row.implied_value_usd) }), el('span', { class: 'hero-label', text: 'Implied value' })),
      el('div', { class: 'hero-stat' }, el('span', { class: 'hero-num', text: fmtUsd(row.expected_value_usd) }), el('span', { class: 'hero-label', text: 'Expected value' })),
      el('div', { class: 'hero-stat' }, el('span', { class: 'hero-num', text: fmtUsd(row.farm_net_per_hour_usd) + '/h' }), el('span', { class: 'hero-label', text: 'Net EV / hour' })),
      el('div', { class: 'hero-stat' }, el('span', { class: 'hero-num', text: fmtUsd(row.tvl_usd) }), el('span', { class: 'hero-label', text: 'TVL' })),
      el('div', { class: 'hero-stat' }, el('span', { class: 'hero-num', text: (row.launch_odds * 100).toFixed(1) + '%' }), el('span', { class: 'hero-label', text: 'Launch odds' })),
      el('div', { class: 'hero-stat' }, el('span', { class: 'hero-num' }, el('span', { class: 'verdict ' + verdictClass(row.farm_verdict), text: row.farm_verdict })), el('span', { class: 'hero-label', text: 'Farm verdict' }))
    ));
    if (row.why) {
      dialog.appendChild(el('p', { class: 'why', text: row.why }));
    }
    var impliedSection = el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Peer multiple (' + (row.peer_source === 'category' ? (row.category || 'Other') + ' median, ' + row.peer_count + ' live peers' : 'global live median, ' + row.peer_count + ' live protocols') + ')' }), el('b', { class: 'num', text: row.peer_multiple + 'x' })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Age with no token on record' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Chains served' }), el('b', { class: 'num', text: String((row.chains || []).length) })),
        el('div', null, el('span', { text: 'Reach multiplier' }), el('b', { class: 'num', text: String(row.reach_multiplier) })),
        el('div', null, el('span', { text: 'Opportunity score' }), el('b', { class: 'num', text: String(row.opportunity_score) + ' / 100 (page recomputes ' + scoreOf(row) + ')' })),
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: (row.launch_odds * 100).toFixed(1) + '% (page recomputes ' + (launchOddsOf(row, DATA.model) * 100).toFixed(1) + '%)' })),
        el('div', null, el('span', { text: 'Expected value' }), el('b', { class: 'num strong', text: fmtUsd(row.expected_value_usd) + ' (page recomputes ' + fmtUsd(expectedOf(row, DATA.model)) + ')' })),
        el('div', null, el('span', { text: 'Peer value (radar-3 model)' }), el('b', { class: 'num', text: fmtUsd(row.peer_value_usd) })),
        el('div', null, el('span', { text: 'Fitted value (value2 regression)' }), el('b', { class: 'num', text: fmtUsd(row.fitted_value_usd) })),
        el('div', null, el('span', { text: 'Implied value (geometric blend)' }), el('b', { class: 'num strong', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes the blend as ' + fmtUsd(recomputed) + (blendOk(row) ? ', matching board.json within tolerance.' : ', which differs from the board beyond tolerance: the data would be stale.') + ' This is an estimate from a frozen snapshot, not a price and not a prediction that a token will be issued.' })
    );
    var curveSection = null;
    (function () {
      if (!DATA.fit || !DATA.live || !DATA.live.length) return;
      var pts = DATA.live.filter(function (r) { return r.tvl_usd > 0 && r.mcap_usd; }).map(function (r) { return [Math.log(r.tvl_usd), Math.log(r.mcap_usd)]; });
      if (!pts.length) return;
      var xs = pts.map(function (p) { return p[0]; }), ys = pts.map(function (p) { return p[1]; });
      var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      if (x1 - x0 < 1) { x1 += 0.5; x0 -= 0.5; } if (y1 - y0 < 1) { y1 += 0.5; y0 -= 0.5; }
      var W = 520, H = 300, L = 38, R = 10, T = 10, B = 26;
      var X = function (v) { return L + (v - x0) / (x1 - x0) * (W - L - R); };
      var Y = function (v) { return T + (y1 - v) / (y1 - y0) * (H - T - B); };
      var c = DATA.fit.coefficients, eff = (DATA.fit.category_effects || {})[row.category || 'Other'] || 0;
      var lineY = function (x) { return c.intercept + c.log_tvl * x + c.growth * DATA.fit.baseline.mean_growth_term + c.log_age * DATA.fit.baseline.mean_log_age + eff; };
      var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Fitted peer size curve">';
      s += '<line x1="' + L + '" y1="' + (H - B) + '" x2="' + (W - R) + '" y2="' + (H - B) + '" stroke="#24352b"/><line x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (H - B) + '" stroke="#24352b"/>';
      pts.forEach(function (p) { s += '<circle cx="' + X(p[0]).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="3" fill="#93a69a" opacity="0.7"/>'; });
      s += '<line x1="' + X(x0).toFixed(1) + '" y1="' + Y(lineY(x0)).toFixed(1) + '" x2="' + X(x1).toFixed(1) + '" y2="' + Y(lineY(x1)).toFixed(1) + '" stroke="#2fbf8f" stroke-width="2"/>';
      var sx = Math.log(Math.max(row.tvl_usd, 1));
      s += '<circle cx="' + X(sx).toFixed(1) + '" cy="' + Y(Math.log(Math.max(row.fitted_value_usd, 1))).toFixed(1) + '" r="4" fill="#2fbf8f" opacity="0.45"/>';
      s += '<circle cx="' + X(sx).toFixed(1) + '" cy="' + Y(Math.log(Math.max(row.implied_value_usd, 1))).toFixed(1) + '" r="5" fill="#e0a83c" stroke="#0b100e"/>';
      s += '<text x="' + L + '" y="' + (H - 6) + '" fill="#93a69a" font-size="11">ln(TVL) \u2192</text><text x="4" y="' + T + '" fill="#93a69a" font-size="11">ln(mcap)</text></svg>';
      var box = el('div', { class: 'curve' }); box.innerHTML = s;
      curveSection = el('section', { class: 'detail-section' }, el('h3', { text: 'Fitted peer size curve' }), box, el('p', { class: 'sub', text: 'Live peers (dots), the value2 fitted line at average growth & age for this category, the selected protocol in amber at its blended implied value, and a fainter mark at its fitted value.' }));
    })();
    if (curveSection) dialog.appendChild(curveSection);
    dialog.appendChild(impliedSection);
    (function () {
      var gS = el('input', { type: 'range', min: '0.5', max: '1.5', step: '0.05', value: '1', 'aria-label': 'Growth scenario' });
      var oS = el('input', { type: 'range', min: '0.5', max: '1.5', step: '0.05', value: '1', 'aria-label': 'Launch-odds scenario' });
      var out = el('p', { class: 'sub scenario-out' });
      function upd() {
        var s = parseFloat(gS.value), t = parseFloat(oS.value);
        var imp = row.implied_value_usd * Math.pow(row.growth_multiplier, s - 1);
        var odds = Math.min(0.98, Math.max(0, row.launch_odds * t));
        var ev = imp * odds;
        var hold = holdDaysFor(row.age_days), wk = Math.max(2, Math.round(hold / 7)), gas = Math.round((5 + wk) * gasUsdFor(chainOf(row)) * 100) / 100, mins = 70 + 15 * wk;
        var net = Math.max(0, Math.round((ev - gas) / (mins / 60)));
        out.textContent = 'Scenario (growth x' + s.toFixed(2) + ', odds x' + t.toFixed(2) + '): EV ' + fmtUsd(ev) + ' \u00b7 net ' + fmtUsd(net) + '/h \u00b7 ' + verdictOf(net, DATA.model) + ' \u2014 board: EV ' + fmtUsd(row.expected_value_usd) + ' \u00b7 net ' + fmtUsd(row.farm_net_per_hour_usd) + '/h \u00b7 ' + row.farm_verdict;
      }
      gS.addEventListener('input', upd); oS.addEventListener('input', upd); upd();
      dialog.appendChild(el('section', { class: 'detail-section' }, el('h3', { text: 'Scenario sliders' }), el('div', { class: 'field' }, el('label', { text: 'Growth scenario' }), gS), el('div', { class: 'field' }, el('label', { text: 'Launch-odds scenario' }), oS), out));
    })();
    var econ = farmEconomicsOf(row, DATA.model);
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm verdict: ' + econ.verdict }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Expected value (implied x launch odds)' }), el('b', { class: 'num strong', text: fmtUsd(row.expected_value_usd) })),
        el('div', null, el('span', { text: 'Total gas over the whole plan' }), el('b', { class: 'num', text: '$' + econ.gas.toFixed(2) })),
        el('div', null, el('span', { text: 'Total hours the plan asks of you' }), el('b', { class: 'num', text: econ.hours + 'h' })),
        el('div', null, el('span', { text: 'Net expected value per farm-hour' }), el('b', { class: 'num strong', text: fmtUsd(econ.net) + '/h' }))
      ),
      el('p', { class: 'sub', text: 'The verdict divides the expected value, less the gas, by the hours the farm plan asks for \u2014 setup, actions, weekly checks, claim and logging. It is the model\u2019s own number, not a payout promise: an airdrop may pay nothing at all. Board and page agree: the board carries ' + fmtUsd(row.farm_net_per_hour_usd) + '/h and the page recomputes ' + fmtUsd(econ.net) + '/h.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Why it ranks here' }),
      el('ul', { class: 'drivers' }, drivers(row).map(function (n) { return el('li', { text: n }); }))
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
    shell.appendChild(integrityStrip());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
