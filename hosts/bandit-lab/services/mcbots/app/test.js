'use strict';
// Minimal self-check: config validation + job argument validation.
const assert = require('node:assert');
const {loadConfig} = require('./config');
const {VALIDATE} = require('./bots');
assert.throws(() => loadConfig({BOT_NAMES: 'bot1', BOT_AUTH: 'x'}), /BOT_AUTH/);
loadConfig({BOT_NAMES: 'bot1', BOT_AUTH: 'none'});
assert.throws(() => require('./config').loadWorkerConfig({HUB_URL: 'ws://127.0.0.1:1/worker', HUB_TOKEN: 't'.repeat(40), MC_HOST: 'h', BOT_AUTH: 'x'}, ['bot2']), /BOT_AUTH/);
assert.throws(() => loadConfig({BOT_NAMES: 'bot1', MC_VHOST: 'bad host'}), /MC_VHOST/);
loadConfig({BOT_NAMES: 'bot1', MC_VHOST: 'sandbox.bots'});
assert.deepStrictEqual(loadConfig({BOT_NAMES: 'bot1, bot22'}).names, ['bot1', 'bot22']);
for (const bad of ['bot', 'bot100', 'Bot1', 'steve', 'bot1,x']) assert.throws(() => loadConfig({BOT_NAMES: bad}), bad);
{ // agent bearer (H5): config pairs token and bots; the policy limits endpoints, bots, jobs and chests
  const tok = 'a'.repeat(40);
  assert.deepStrictEqual(loadConfig({BOT_NAMES: 'bot1', TRUSTED_PROXIES: '10.250.77.1, 172.22.0.1'}).trustedProxies, ['10.250.77.1', '172.22.0.1']);
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', TRUSTED_PROXIES: 'evil.example'}), /IP addresses/);
  assert.deepStrictEqual(loadConfig({BOT_NAMES: 'bot1,bot2', AGENT_TOKEN: tok, AGENT_BOTS: 'bot1'}).agentBots, ['bot1']);
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', AGENT_TOKEN: tok}), /set together/);
  assert.deepStrictEqual(loadConfig({BOT_NAMES: 'bot1', AGENT_TOKEN: tok, AGENT_BOTS: 'bot1,bot16'}).agentBots, ['bot1', 'bot16'], 'worker bots too');
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', AGENT_TOKEN: tok, AGENT_BOTS: 'steve'}), /must be bot names/);
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', AGENT_TOKEN: 'short', AGENT_BOTS: 'bot1'}), /32..128/);
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', AGENT_TOKEN: tok, AGENT_BOTS: 'bot1', WORKER_TOKEN: tok, WORKER_PORT: '8096'}), /differ/);
  const A = require('./agentauth');
  const h = A.hash(tok);
  assert.strictEqual(A.bearerMatches(undefined, h), null, 'no bearer: human path');
  assert.strictEqual(A.bearerMatches(`Bearer ${tok}`, h), true);
  for (const bad of [`Bearer ${'b'.repeat(40)}`, `bearer ${tok}`, tok, `Bearer ${tok} x`, '']) assert.strictEqual(A.bearerMatches(bad, h), false, bad);
  assert.strictEqual(A.bearerMatches(`Bearer ${tok}`, null), false, 'no agent token configured: every bearer fails');
  for (const backend of ['lab', 'slayer', 'second-pc', '127.0.0.1:18082', '[::1]:8081']) assert.ok(A.validBackend(backend));
  for (const backend of [1, null, '', 'x'.repeat(129), 'pc\n', '<script>']) assert.ok(!A.validBackend(backend));
  assert.ok(A.agentEndpoint('GET', '/api/state') && A.agentEndpoint('GET', '/api/events') && A.agentEndpoint('POST', '/api/job') && A.agentEndpoint('POST', '/api/decision'));
  assert.ok(A.agentEndpoint('POST', '/api/agentstatus') && !A.agentEndpoint('GET', '/api/agents') && !A.agentEndpoint('POST', '/api/agents'), 'only the agent posts its status');
  const sp = {agentBots: ['bot1', 'bot2']};
  assert.deepStrictEqual(A.agentStatus({agent: 'bot1', goal: 'g'.repeat(1200), workers: ['bot2'], role: 'lead'}, sp), {agent: 'bot1', goal: 'g'.repeat(1000), workers: ['bot2'], role: 'lead'});
  for (const bad of [{agent: 'bot9', goal: '', workers: []}, {agent: 'bot1', goal: 1, workers: []}, {agent: 'bot1', goal: '', workers: 'bot2'}, {agent: 'bot1', goal: '', workers: ['a b']}, {agent: 'bot1', goal: '', workers: Array(13).fill('w')}, {agent: 'bot1', goal: '', workers: ['bot999']}]) assert.ok(A.agentStatus(bad, sp).error, JSON.stringify(bad));
  { // the dashboard keeps one row per worker of the current crew, not one per name ever seen (Codex R4-6)
    const html = require('node:fs').readFileSync(require('node:path').join(__dirname, 'public/legacy.html'), 'utf8');
    const body = html.slice(html.indexOf('function renderAgents() {'), html.indexOf('async function pollAgents'));
    const stub = () => ({append() {}, replaceChildren() {}, getBoundingClientRect: () => ({}), set textContent(v) {}});
    const cards = new Map();
    const render = new Function('agentCards', 'agentList', '$', 'el', 'last', 'decs', `${body}; return renderAgents;`);
    const list = [{agent: 'bot1', workers: ['bot2'], goal: '', t: 0}];
    const run = render(cards, list, stub, stub, {bots: []}, []);
    for (const w of ['bot2', 'bot3', 'bot4']) { list[0].workers = [w]; run(); }
    assert.deepStrictEqual([...cards.get('bot1').wk.keys()], ['bot4']);
  }
  assert.ok(!A.agentEndpoint('GET', '/api/decisions'), 'reading decisions is for humans');
  for (const [m, u] of [['POST', '/api/settings'], ['POST', '/api/keeper'], ['POST', '/api/plan'], ['GET', '/api/plan'], ['POST', '/api/places'], ['GET', '/api/debug'], ['GET', '/'], ['GET', '/api/view']]) assert.ok(!A.agentEndpoint(m, u), u);
  const pol = {agentBots: ['bot1', 'bot2'], supplyChest: {x: 1, y: 2, z: 3}};
  const no = (body) => A.agentJobRefusal(body, pol);
  assert.strictEqual(no({bots: ['bot1'], type: 'mine', args: {block: 'stone', count: 3}}), null);
  assert.strictEqual(no({bots: ['bot2'], type: 'stop', args: {}}), null);
  assert.strictEqual(no({bots: ['bot1'], type: 'deposit', args: {x: 1, y: 2, z: 3}}), null);
  assert.match(no({bots: 'all', type: 'stop'}), /name their bots/);
  assert.match(no({bots: ['bot1', 'bot10'], type: 'stop'}), /bot10 is not an agent bot/);
  assert.match(no({bots: ['bot1'], type: 'say', args: {text: 'hi'}}), /not allowed/);
  assert.match(no({bots: ['bot1'], type: 'rearm', args: {}}), /not allowed/);
  for (const type of ['withdraw', 'deposit', 'stock', 'shift']) assert.match(no({bots: ['bot1'], type, args: {x: 9, y: 2, z: 3}}), /supply chest/, type);
  const building = {...pol, jobOf: (b) => (b === 'bot2' ? {type: 'schematic'} : {type: 'mine'})};
  assert.match(A.agentJobRefusal({bots: ['bot1', 'bot2'], type: 'stop', args: {}}, building), /bot2 works on the owner's schematic project/);
  assert.strictEqual(A.agentJobRefusal({bots: ['bot1'], type: 'stop', args: {}}, building), null, 'a bot on an ordinary job takes orders');
  // the owner's dashboard order holds until it ends, idle before a resume too (bot3's wheat fields, restarts, 2026-10-16)
  const ordered = {...pol, agentBots: ['bot1', 'bot3'], jobOf: (b) => ({bot3: {type: 'wheatfarm'}, bot1: null})[b], ownerOrderOf: (b) => ({bot3: 'wheatfarm', bot1: 'produce'})[b]};
  assert.match(A.agentJobRefusal({bots: ['bot3'], type: 'treefarm', args: {x1: 0, z1: 0, x2: 3, z2: 3}}, ordered), /bot3 works on the owner's wheatfarm order/);
  assert.match(A.agentJobRefusal({bots: ['bot1'], type: 'stop', args: {}}, ordered), /bot1 works on the owner's produce order/, 'idle, its order not resumed yet');
  assert.strictEqual(A.agentJobRefusal({bots: ['bot1'], type: 'stop', args: {}}, {...ordered, ownerOrderOf: () => undefined}), null, 'the order ended: agents may');
  // ... and a failure does not end it: the job starts again later (one exploded chest, 806 agent jobs, 2026-10-17)
  const order = {type: 'produce', args: {file: 'f'}}, at = (kind, text) => A.orderOutcome({kind, text}, order);
  assert.deepStrictEqual(at('done', 'finished: produce f (30 s)'), {end: true});
  assert.deepStrictEqual(at('fail', 'failed: produce f - no chest at -356 67 -191'), {retry: A.ORDER_RETRY_MS});
  assert.deepStrictEqual(at('fail', 'gave up: produce f (died 4 times)'), {retry: 4 * A.ORDER_RETRY_MS});
  assert.strictEqual(at('fail', 'failed: rearm -271 66 -214 - chest full'), null, 'a helper job is not the order');
  assert.strictEqual(at('info', 'failed: produce f'), null);
  assert.deepStrictEqual(A.orderOutcome({kind: 'fail', text: 'failed: produce f - x'}, {type: 'produce'}), {end: true}, 'saved without args (older file): ends');
  // a sweep starts idle bots' orders again, also after a restart forgot the failure (bot2 after the 11:19 deploy)
  const orders = new Map([['bot1', order], ['bot2', order], ['bot3', order], ['bot4', {type: 'produce'}], ['bot5', order], ['bot6', order]]);
  const snaps = {bot1: {online: true, job: null, queue: []}, bot2: {online: true, job: {type: 'produce'}, queue: []}, bot3: {online: false},
    bot4: {online: true, job: null, queue: []}, bot5: {online: true, job: null, queue: []}, bot6: {online: true, remote: true, connected: false, job: null, queue: []}};
  const waits = new Map([['bot5', 2000]]);
  assert.deepStrictEqual(A.ordersToStart(orders, (b) => snaps[b], waits, 1000).map(([b]) => b), ['bot1'], 'idle and online only, with args, after the wait');
  assert.deepStrictEqual(A.ordersToStart(orders, (b) => snaps[b], waits, 3000).map(([b]) => b), ['bot1', 'bot5'], 'the wait is over');
  // Three deaths within 30 min hold the order for 30 min (bot1 died 19 times in 3 h, main server 2026-10-19).
  const MIN = 60000;
  let d = A.deathLoop([], 0);
  assert.deepStrictEqual(d, {times: [0], hold: false});
  d = A.deathLoop(d.times, 10 * MIN);
  assert.strictEqual(d.hold, false);
  assert.strictEqual(A.deathLoop(d.times, 29 * MIN).hold, true, 'the third within 30 min');
  assert.deepStrictEqual(A.deathLoop(d.times, 29 * MIN).times, [], 'counting starts over after a hold');
  assert.strictEqual(A.deathLoop(d.times, 31 * MIN).hold, false, 'the first death is 31 min old: out of the window');
  assert.strictEqual(A.deathLoopAlert('bot1', {type: 'produce'}, 0), 'bot1 died 3 times in 30 min: its produce order waits 30 min');
  assert.strictEqual(A.deathLoopAlert('bot1', undefined, 9), 'bot1 died 3 times in 30 min: its 9 queued jobs are dropped', 'graves queued one by one (2026-10-20)');
  assert.match(A.deathLoopAlert('bot1', undefined, 0), /: nothing queued$/);
  // Three failed jobs in a row: no agent order for REST_MS after the newest (bot3, main server 2026-10-14).
  const ev = (kind, t, bot = 'bot1') => ({bot, kind, t, text: `${kind === 'fail' ? 'failed' : 'finished'}: chop 1 - no free logs`});
  const now = 1e6;
  assert.strictEqual(A.resting([ev('fail', now - 30000), ev('fail', now - 20000)], 'bot1', now), null, 'two failures are no pattern');
  assert.match(A.resting([ev('fail', now - 30000), ev('fail', now - 20000), ev('fail', now - 10000)], 'bot1', now), /bot1 failed its last 3 jobs .* rests 110 s/);
  assert.strictEqual(A.resting([ev('fail', now - 30000), ev('done', now - 20000), ev('fail', now - 10000), ev('fail', now - 5000)], 'bot1', now), null, 'a finished job in between');
  assert.strictEqual(A.resting([ev('fail', now - 30000), ev('fail', now - 20000), ev('fail', now - 10000)], 'bot1', now + A.REST_MS), null, 'the rest ends');
  assert.strictEqual(A.resting([ev('fail', now - 3, 'bot2'), ev('fail', now - 2, 'bot2'), ev('fail', now - 1, 'bot2')], 'bot1', now), null, 'another bot');
  const tired = {...pol, restingOf: (b) => (b === 'bot1' ? 'bot1 failed its last 3 jobs' : null)};
  assert.match(A.agentJobRefusal({bots: ['bot1'], type: 'chop', args: {count: 1}}, tired), /failed its last 3/);
  assert.strictEqual(A.agentJobRefusal({bots: ['bot1'], type: 'stop', args: {}}, tired), null, 'a stop always goes through');
}
{ // the problem solver's rules (agentauth.js solverRefusal / solverAction), deny by default
  const A = require('./agentauth');
  let clock = 1e9;
  const mk = () => new A.SolverLimiter({now: () => clock});
  const chest = {x: 1, y: 2, z: 3};
  const places = [{name: 'Mine', x: 10, y: 60, z: 20}, {name: 'Pit', x: 0, y: 60, z: 0, box: {x1: -3, y1: 50, z1: -3, x2: 5, y2: 70, z2: 5}}];
  let limiter = mk(), jobs = {bot3: null};
  const pol = () => ({agentBots: ['bot1', 'bot2'], supplyChest: chest, roster: ['bot3', 'bot4'], places, jobOf: (n) => jobs[n], limiter});
  const s = (body, bot = 'bot3') => A.agentJobRefusal({bots: [bot], solver: true, ...body}, pol());
  // every menu job passes with the right arguments
  const ok = {rearm: chest, deposit: chest, withdraw: {...chest, item: 'coal', count: 3}, craft: {item: 'stone_pickaxe', count: 1}, smelt: {item: 'raw_iron', count: 2}, mine: {block: 'iron_ore', count: 3}, chop: {count: 5}, tidy: {...chest, radius: 16}, goto: {x: 10, y: 60, z: 20}, seal: {x1: -3, y1: 50, z1: -3, x2: 5, y2: 70, z2: 5}};
  assert.deepStrictEqual([...A.SOLVER_JOBS].sort(), Object.keys(ok).sort(), 'the menu allowlist is exactly this list');
  for (const [type, args] of Object.entries(ok)) { limiter = mk(); assert.strictEqual(s({type, args}), null, type); }
  // not on the menu
  for (const type of ['say', 'build', 'excavate', 'place', 'shaft', 'stop', 'shift', 'stock', 'hunt']) { limiter = mk(); assert.match(s({type, args: {}}), /not on the solver menu/, type); }
  limiter = mk(); assert.match(s({type: 'mine', args: {block: 'iron_block', count: 1}}), /natural mining list/);
  for (const block of ['cobblestone', 'chest', 'stone_bricks']) { limiter = mk(); assert.match(s({type: 'mine', args: {block, count: 1}}), /natural mining list/, block); }
  for (const block of ['iron_ore', 'deepslate_iron_ore', 'stone', 'gravel']) { limiter = mk(); assert.strictEqual(s({type: 'mine', args: {block, count: 4}}), null, block); }
  // who: roster only, never agent bots through the solver door, one bot
  limiter = mk();
  assert.match(s({type: 'chop', args: {count: 1}}, 'bot9'), /not a plan roster bot/);
  assert.match(A.agentJobRefusal({bots: ['bot3', 'bot4'], solver: true, type: 'chop', args: {count: 1}}, pol()), /not an agent bot|one bot/);
  assert.match(A.agentJobRefusal({bots: 'all', solver: true, type: 'stop'}, pol()), /name their bots/);
  assert.match(A.agentJobRefusal({bots: ['bot3'], type: 'chop', args: {count: 1}}, pol()), /not an agent bot/, 'without solver:true the old rule holds');
  assert.strictEqual(A.agentJobRefusal({bots: ['bot1'], solver: true, type: 'build', args: {}}, pol()), null, 'agent bots keep their own rules');
  // chests, places, zones
  for (const type of ['rearm', 'deposit', 'withdraw']) { limiter = mk(); assert.match(s({type, args: {x: 9, y: 2, z: 3, item: 'coal'}}), /supply chest/, type); }
  limiter = mk(); assert.match(s({type: 'goto', args: {x: 11, y: 60, z: 20}}), /named place/);
  limiter = mk(); assert.match(s({type: 'seal', args: {x1: -3, y1: 50, z1: -3, x2: 6, y2: 70, z2: 5}}), /named zone/);
  // a fresh job is never replaced
  limiter = mk(); jobs.bot3 = {runningS: 20};
  assert.match(s({type: 'chop', args: {count: 1}, replace: true}), /less than 60 s ago/);
  jobs.bot3 = {runningS: 90}; limiter = mk();
  assert.strictEqual(s({type: 'chop', args: {count: 1}, replace: true}), null);
  // rate limit per bot: one per 3 min, ten per hour; another bot is independent
  limiter = mk(); jobs.bot3 = null;
  assert.strictEqual(s({type: 'chop', args: {count: 1}}), null);
  assert.match(s({type: 'chop', args: {count: 1}}), /less than 3 min ago/);
  assert.strictEqual(s({type: 'chop', args: {count: 1}}, 'bot4'), null);
  for (let i = 0; i < 9; i++) { clock += 181000; assert.strictEqual(s({type: 'chop', args: {count: 1}}), null, `job ${i + 2}`); }
  clock += 181000;
  assert.match(s({type: 'chop', args: {count: 1}}), /10 solver actions this hour/);
  clock += 3600000;
  assert.strictEqual(s({type: 'chop', args: {count: 1}}), null, 'the hour passes');
  assert.match(A.agentJobRefusal({bots: ['bot3'], solver: true, type: 'chop', args: {count: 1}}, {...pol(), limiter: undefined}), /no rate limiter/);
  assert.ok(A.agentEndpoint('POST', '/api/solver') && !A.agentEndpoint('GET', '/api/solver'));
  // note / escalate / skip
  limiter = mk();
  const act = (b) => A.solverAction(b, {agentBots: ['bot1', 'bot2'], roster: ['bot3'], blocked: ['storage'], limiter});
  assert.match(act({action: 'say', bot: 'bot3', text: 'x'}).error, /note, escalate or skip/);
  assert.match(act({action: 'note', bot: 'bot9', text: 'x'}).error, /not a roster bot/);
  assert.match(act({action: 'note', bot: 'bot3', text: ''}).error, /text required/);
  assert.deepStrictEqual(act({action: 'note', bot: 'bot3', text: 'bot3 rearm  - no pickaxe'}), {kind: 'info', bot: 'bot3', text: 'solver: bot3 rearm - no pickaxe'});
  assert.strictEqual(act({action: 'escalate', bot: 'base', text: 'help'}).kind, 'alert');
  assert.match(act({action: 'escalate', bot: 'base', text: 'again'}).error, /less than 3 min ago/);
  assert.match(act({action: 'skip', bot: 'plan', text: 'x', objective: 'mine'}).error, /not parked or blocked/);
  assert.strictEqual(act({action: 'skip', bot: 'plan', text: 'storage skipped', objective: 'storage'}).skip, 'storage');
  for (let i = 0; i < 2; i++) act({action: 'skip', bot: 'plan', text: 's', objective: 'storage'});
  assert.match(act({action: 'skip', bot: 'plan', text: 's', objective: 'storage'}).error, /3 solver actions this hour/);
}
assert.throws(() => loadConfig({BOT_NAMES: 'bot1', DASHBOARD_HOST: '0.0.0.0'}));
assert.ok(loadConfig({BOT_NAMES: 'bot1', DASHBOARD_HOST: '0.0.0.0', ALLOWED_TS_LOGINS: 'a@github'}).allowed.length);
assert.deepStrictEqual(VALIDATE.goto({x: '1', y: 64, z: -3}), {x: 1, y: 64, z: -3});
assert.throws(() => VALIDATE.goto({x: 'a', y: 1, z: 1}));
assert.deepStrictEqual(VALIDATE.goto({x: 5, z: -7}), {x: 5, z: -7}, 'a spot tapped on the map has no height');
assert.throws(() => VALIDATE.say({text: '/op me'}));
// A site given free by the owner (clearAll) is a plain true, else not set at all (2026-10-14).
{
  const base = {file: 'sorter.litematic', origin: {x: 1, y: 2, z: 3}, chests: [{x: 1, y: 2, z: 4}]};
  assert.strictEqual(VALIDATE.schematic({...base, clearAll: true}).clearAll, true);
  assert.ok(!('clearAll' in VALIDATE.schematic(base)) && !('clearAll' in VALIDATE.schematic({...base, clearAll: 'yes'})));
  assert.strictEqual(VALIDATE.produce({...base, clearAll: true, store: {x: 1, y: 2, z: 4}}).clearAll, true);
  // substitute: cheaper blocks of the same shape (the iron farm's smooth stone, 2026-10-15)
  assert.deepStrictEqual(VALIDATE.schematic({...base, substitute: {smooth_stone: 'cobblestone'}}).substitute, {smooth_stone: 'cobblestone'});
  assert.ok(!('substitute' in VALIDATE.schematic(base)) && !('substitute' in VALIDATE.schematic({...base, substitute: {}})));
  for (const bad of [{a: 'B'}, {'../x': 'stone'}, ['stone'], 'stone', Object.fromEntries(Array.from({length: 17}, (_, i) => [`b${'x'.repeat(i)}`, 'stone']))]) assert.throws(() => VALIDATE.schematic({...base, substitute: bad}), JSON.stringify(bad));
}
assert.throws(() => VALIDATE.mine({block: 'Iron Ore'}));
assert.throws(() => VALIDATE.mine({block: 'torch'}), /placed block/);
assert.throws(() => VALIDATE.mine({block: 'white_bed'}), /placed block/);
assert.deepStrictEqual(VALIDATE.mine({block: 'coal_ore', count: 3}), {block: 'coal_ore', count: 3});
assert.deepStrictEqual(loadConfig({BOT_NAMES: 'bot1', PROTECTED_AREAS: '10,5,-10,-5; 1,2,3,4'}).protectedAreas, [[-10, -5, 10, 5], [1, 2, 3, 4]]);
assert.throws(() => loadConfig({BOT_NAMES: 'bot1', PROTECTED_AREAS: '1,2,3'}));

// notify.js: real event shapes, safe formatting, delayed loss, and rolling rate limits.
{
  const {NtfyNotifier, TEN_MIN, HOUR, WORKER_LOSS} = require('./notify');
  const {EventLog} = require('./events');
  let now = 0;
  const sent = [];
  const options = {url: 'https://ntfy.example/', topic: 'mcbots', token: 'fixture', now: () => now,
    fetcher: (url, opts) => { sent.push({url, ...opts}); return Promise.resolve({body: {cancel: () => Promise.resolve()}}); }};
  const n = new NtfyNotifier(options);
  const event = (bot, kind, text) => n.event({bot, kind, text});
  event('bot1', 'death', 'died at 1 64 2: fell from a high place');
  assert.deepStrictEqual([sent[0].url, sent[0].headers.Authorization, sent[0].headers.Priority, sent[0].body],
    ['https://ntfy.example/mcbots', 'Bearer fixture', 'high', 'bot1 died at 1 64 2: fell from a high place']);
  event('bot1', 'death', 'died: lava');
  now = TEN_MIN - 1;
  event('bot1', 'death', 'died: lava');
  assert.strictEqual(sent.length, 1);
  now = TEN_MIN;
  event('bot1', 'death', 'died');
  assert.strictEqual(sent.length, 2, 'ten-minute boundary allows another message');
  assert.match(sent[1].body, /cause unknown/);
  event('bot2', 'fail', 'failed: mine stone 10 - no path at 1 2 3');
  event('bot2', 'job', 'started: mine stone 5');
  event('bot2', 'info', 'trying again');
  event('bot2', 'fail', 'failed: mine stone 5 - no path at 4 5 6');
  assert.match(sent.at(-1).body, /stuck after repeated failures/);
  event('bot3', 'fail', 'failed: mine - a');
  event('bot3', 'done', 'finished: goto 1 2 3 (2 s)');
  event('bot3', 'fail', 'failed: mine - a');
  assert.strictEqual(n.failures.get('bot3').count, 1, 'successful jobs clear the failure streak');
  event('bot4', 'fail', 'gave up: shaft 1 2 (died 4 times)');
  assert.match(sent.at(-1).body, /bot4 is stuck/);
  for (const type of ['shaft', 'excavate', 'level', 'treefarm']) {
    event(`bot-${type}`, 'done', `finished: ${type} 1 2 3 (20 s)`);
    assert.strictEqual(sent.at(-1).body, `bot-${type} finished ${type} 1 2 3`);
    assert.strictEqual(sent.at(-1).headers.Priority, 'default');
  }
  const beforeChest = sent.length;
  n.chest({}, ['full (0 free slots)', 'no food', 'no torches or coal', 'no pickaxes', 'no saplings']);
  assert.strictEqual(sent.length - beforeChest, 4, 'each requested chest warning has its own kind');
  n.chest({}, ['full (1 free slots)', 'no food', 'no torches or coal', 'no pickaxes']);
  assert.strictEqual(sent.length - beforeChest, 4, 'full slot-count changes do not trigger new alerts');
  event('bot5', 'disconnect', 'left the game');
  event('bot6', 'hub', 'worker laptop disconnected');
  now += WORKER_LOSS - 1;
  event('bot6', 'hub', 'worker laptop disconnected');
  n.tick();
  const beforeLoss = sent.length;
  now += 1;
  n.tick();
  assert.strictEqual(sent.length, beforeLoss + 1, 'duplicate disconnect preserves the first loss time');
  assert.deepStrictEqual([sent.at(-1).body, sent.at(-1).headers.Priority], ['bot6 worker disconnected for over 5 minutes', 'high']);
  event('bot7', 'hub', 'worker laptop disconnected');
  event('bot7', 'hub', 'worker laptop connected');
  now += WORKER_LOSS;
  n.tick();
  assert.strictEqual(sent.length, beforeLoss + 1, 'reconnect cancels pending worker loss; game disconnect is ignored');
  const cap = new NtfyNotifier(options);
  const beforeCap = sent.length;
  for (let i = 0; i < 31; i++) cap.send(`bot${i}`, 'death', 'x');
  assert.strictEqual(sent.length - beforeCap, 30);
  now += HOUR - 1;
  assert.strictEqual(cap.send('extra', 'death', 'x'), false);
  now += 1;
  assert.strictEqual(cap.send('extra', 'death', 'x'), true, 'rolling hour expires at its boundary');
  n.send('format', 'info', 'hello\n\u0000\rworld ' + 'x'.repeat(400));
  assert.ok(sent.at(-1).body.startsWith('hello world '));
  assert.strictEqual(sent.at(-1).body.length, 300);
  for (const overrides of [{url: ''}, {token: ''}, {url: 'http://ntfy.example'}]) {
    assert.strictEqual(new NtfyNotifier({...options, ...overrides}).send('bot1', 'x', 'off'), false);
  }
  { // the configured gateway (ntfy/default.nix) is plain http inside the Docker subnet (Codex R7-3)
    const sent = [];
    const g = new NtfyNotifier({...options, url: 'http://10.250.77.1:2586', fetcher: (u) => { sent.push(u); return Promise.resolve({}); }});
    assert.strictEqual(g.send('bot1', 'x', 'hi'), true);
    assert.strictEqual(sent[0], 'http://10.250.77.1:2586/' + encodeURIComponent(options.topic || 'mcbots'));
    for (const url of ['http://10.250.77.9:2586', 'http://10.250.78.1:2586', 'http://10.250.77.1.evil.example']) assert.strictEqual(new NtfyNotifier({...options, url}).send('bot1', 'x', 'off'), false, url);
  }
  assert.doesNotThrow(() => new NtfyNotifier({...options, fetcher: () => { throw Error('offline'); }}).send('bot1', 'x', 'x'));
  assert.doesNotThrow(() => new NtfyNotifier({...options, fetcher: () => Promise.reject(Error('offline'))}).send('bot1', 'x', 'x'));
  // Both local and sanitized remote events share this callback; notification errors cannot stop logging.
  const hooked = new EventLog({onAdd: (e) => n.event(e)});
  hooked.add('bot99', 'death', 'died: drowned');
  assert.match(sent.at(-1).body, /bot99 died: drowned/);
  assert.strictEqual(new EventLog({onAdd: () => { throw Error('offline'); }}).add('bot1', 'death', 'died').id, 1);
}

// ---- build job: blueprint validation, order, next block (fake world) ----
{
  const B = require('./build');
  { // a double chest half whose partner lies outside the schematic is planned single (sandbox sorter, 2026-10-14)
    const c = (z, type, facing = 'east') => ({x: 0, y: 0, z, name: 'chest', props: {facing, type, waterlogged: 'false'}});
    const types = (cells) => B.loneChests(cells).map((x) => x.props.type);
    assert.deepStrictEqual(types([c(0, 'left'), c(1, 'right')]), ['left', 'right'], 'a whole pair stays');
    assert.deepStrictEqual(types([c(0, 'right')]), ['single'], 'a lone half');
    assert.deepStrictEqual(types([c(0, 'right'), c(1, 'left')]), ['single', 'single'], 'two halves that do not face each other');
    assert.deepStrictEqual(types([c(0, 'left'), c(1, 'right', 'west')]), ['single', 'single'], 'a different facing is no partner');
    assert.deepStrictEqual(types([c(0, 'single')]), ['single']);
  }
  const cube = (n, block = 'cobblestone') => Array.from({length: n}, (_, i) => ({x: i % 3, y: Math.floor(i / 9), z: Math.floor(i / 3) % 3, block}));
  const bp = {origin: {x: 100, y: 64, z: 100}, blocks: cube(18).reverse()};
  const plan = B.validate(bp);
  assert.deepStrictEqual(plan.blocks.slice(0, 2).map((b) => [b.x, b.y, b.z]), [[100, 64, 100], [101, 64, 100]], 'bottom layer first, then z, then x');
  assert.ok(plan.blocks.every((b, i, a) => !i || a[i - 1].y <= b.y));
  assert.deepStrictEqual(B.materials(plan), {cobblestone: 18});
  assert.deepStrictEqual(B.shortfall({cobblestone: 18, stone: 2}, {cobblestone: 20}), {stone: 2}, 'counts of what is missing');
  assert.deepStrictEqual(B.shortfall({cobblestone: 18, stone: 2}, {cobblestone: 5, stone: 2}), {cobblestone: 13});
  assert.deepStrictEqual(B.shortfall({cobblestone: 9}, {cobblestone: 9}), {}, 'nothing missing');
  assert.deepStrictEqual(B.formatShortfall({stone: 2, cobblestone: 13}), ['2 stone', '13 cobblestone']);
  assert.deepStrictEqual(B.countHave([{name: 'cobblestone', count: 40}, {name: 'dirt', count: 3}, {name: 'cobblestone', count: 24}]), {cobblestone: 64, dirt: 3}, 'stacks add up');
  {
    // withdraw only what is missing: 9 needed, 5 carried -> take 4; afterwards nothing is missing
    const need = {cobblestone: 9};
    const before = B.shortfall(need, B.countHave([{name: 'cobblestone', count: 5}]));
    assert.deepStrictEqual(before, {cobblestone: 4});
    assert.deepStrictEqual(B.shortfall(need, B.countHave([{name: 'cobblestone', count: 5 + before.cobblestone}])), {});
  }
  {
    // B4: what to gather, in which order
    const rich = {furnace: true, wood: true, hasFuel: () => true};
    assert.deepStrictEqual(B.gatherPlan({cobblestone: 9}, rich), {jobs: [['mine', {block: 'stone', count: 9}]], unknown: [], total: 9});
    assert.deepStrictEqual(B.gatherPlan({dirt: 4}).jobs, [['mine', {block: 'dirt', count: 4}]]);
    assert.deepStrictEqual(B.gatherPlan({stone: 9}, rich).jobs, [['mine', {block: 'stone', count: 9}], ['smelt', {item: 'cobblestone', count: 9}]], 'furnace and fuel at hand');
    assert.deepStrictEqual(B.gatherPlan({stone: 9}, {furnace: false, wood: true, hasFuel: () => false}).jobs,
      [['mine', {block: 'stone', count: 17}], ['mine', {block: 'coal_ore', count: 2}], ['smelt', {item: 'cobblestone', count: 9}]], '8 more stone for the furnace, coal for fuel');
    assert.deepStrictEqual(B.gatherPlan({stone: 3}, {furnace: false, wood: false, hasFuel: () => true}).jobs.map((j) => j[0]), ['mine', 'chop', 'smelt'], 'a table needs a log');
    assert.deepStrictEqual(B.gatherPlan({stone: 3}, {furnace: true, wood: false, hasFuel: () => true}).jobs.map((j) => j[0]), ['mine', 'smelt'], 'a furnace in reach needs no table');
    assert.deepStrictEqual(B.gatherPlan({stone: 70}, rich).jobs.filter((j) => j[0] === 'smelt').map((j) => j[1].count), [64, 6], 'one furnace load at most');
    assert.deepStrictEqual(B.gatherPlan({cobblestone: 5, stone: 4}, rich).jobs, [['mine', {block: 'stone', count: 9}], ['smelt', {item: 'cobblestone', count: 4}]], 'both mine stone: one job');
    assert.deepStrictEqual(B.gatherPlan({cobblestone: 5, oak_planks: 2, glass: 1}, rich).unknown, ['2 oak_planks', '1 glass'], 'cannot gather yet');
  }
  for (const [bad, re] of [
    [{...bp, blocks: [{x: 0, y: 0, z: 0, block: 'chest'}]}, /cannot be built/],
    [{...bp, blocks: [{x: 0, y: 0, z: 0, block: 'sand'}]}, /cannot be built/],
    [{...bp, blocks: [{x: 0, y: 0, z: 0, block: 'oak_door'}]}, /cannot be built/],
    [{...bp, blocks: [{x: 0, y: 0, z: 0, block: 'Stone'}]}, /cannot be built/],
    [{...bp, blocks: [{x: 0, y: 0, z: 0, block: 'stone'}, {x: 0, y: 0, z: 0, block: 'dirt'}]}, /two blocks/],
    [{...bp, blocks: [{x: 0, y: 0, z: 0, block: 'stone'}, {x: 0, y: 3, z: 0, block: 'stone'}]}, /larger than/],
    [{...bp, blocks: [{x: 0, y: 0, z: 0, block: 'stone'}, {x: 5, y: 0, z: 0, block: 'stone'}]}, /larger than/],
    [{...bp, blocks: Array.from({length: 76}, () => ({x: 0, y: 0, z: 0, block: 'stone'}))}, /at most 75/],
    [{...bp, blocks: []}, /no blocks/],
    [{...bp, origin: {x: 1.5, y: 64, z: 0}}, /whole number/],
  ]) assert.throws(() => B.validate(bad), re);
  assert.ok(B.validate({...bp, blocks: [{x: 0, y: 0, z: 0, block: 'sandstone'}]}), 'sandstone is not a gravity block');
  assert.throws(() => B.validate(bp, [[90, 90, 110, 110]]), /protected area/);
  assert.ok(B.validate(bp, [[0, 0, 10, 10]]));
  // VALIDATE.build keeps the blueprint relative so a resumed job validates the same way.
  assert.deepStrictEqual(VALIDATE.build({origin: {x: '1', y: 64, z: 2}, blocks: [{x: 0, y: '0', z: 0, block: 'dirt'}]}),
    {origin: {x: 1, y: 64, z: 2}, blocks: [{x: 0, y: 0, z: 0, block: 'dirt'}], remove: false});
  // Fake world: ground (stone) at y 63, air above; placing fills the map.
  const world = new Map();
  const nameAt = (x, y, z) => world.get(`${x},${y},${z}`) ?? (y <= 63 ? 'stone' : 'air');
  let s = B.step(plan, nameAt);
  assert.deepStrictEqual([s.next.x, s.next.y, s.next.z, s.face], [100, 64, 100, [0, -1, 0]], 'first block goes on the ground');
  assert.ok(B.step(plan, nameAt, new Set(['100,64,100'])).next.x === 101, 'a claimed block is skipped');
  let n = 0;
  while (!(s = B.step(plan, nameAt)).done) {
    assert.ok(s.next && ++n <= 18, 'every block gets placed, in order');
    world.set(`${s.next.x},${s.next.y},${s.next.z}`, s.next.block);
  }
  assert.strictEqual(n, 18);
  assert.deepStrictEqual(B.materials(plan, nameAt), {});
  // A floating second layer waits until the first exists (no neighbour yet).
  const floating = B.validate({origin: {x: 0, y: 70, z: 0}, blocks: [{x: 0, y: 1, z: 0, block: 'dirt'}]});
  assert.ok(B.step(floating, nameAt).wait === 1);
  world.set('100,65,100', 'dirt'); // wrong block where the blueprint wants cobblestone
  assert.match(B.step(plan, nameAt).stuck, /dirt is in the way/);
  world.set('100,65,100', 'wildflowers'); // a plant is broken first, not refused
  assert.deepStrictEqual(B.step(plan, nameAt, new Set(), (n) => n === 'wildflowers').clear, true);
  assert.match(B.step(plan, nameAt).stuck, /wildflowers is in the way/);
  world.set('100,65,100', 'cobblestone');
  // Remove: only blocks the build placed, top layer first; a block that was there before stays.
  const rm = B.validate({...bp, remove: true});
  const placedKeys = new Set(rm.blocks.map((q) => `${q.x},${q.y},${q.z}`).filter((k) => k !== '100,64,100'));
  assert.strictEqual(B.removeStep(rm, nameAt, new Set(), placedKeys).next.y, 65);
  assert.ok(B.removeStep(rm, nameAt).done, 'no record: nothing is removed');
  for (let k = 0; !(s = B.removeStep(rm, nameAt, new Set(), placedKeys)).done; k++) {
    assert.ok(k < 18);
    world.delete(`${s.next.x},${s.next.y},${s.next.z}`);
  }
  assert.deepStrictEqual([...world.keys()], ['100,64,100'], 'the pre-existing block stays');
  // Plants are an explicit list: a player's torch or redstone wire is never cleared.
  for (const n of ['wildflowers', 'short_grass', 'poppy']) assert.ok(B.PLANTS.has(n), n);
  for (const n of ['torch', 'redstone_wire', 'rail', 'lever', 'tripwire']) assert.ok(!B.PLANTS.has(n), n);
}

// ---- shared world / combat logic ----
const W = require('./world');
const {Combat, weaponScore, wantsToEat, deathCause, fightReady} = require('./combat');
const O = require('./odds');
{
  // Deep miners with coal but no wood cannot make torches (bot2 at y -55, 2026-10-10).
  const {needsWood} = require('./bots');
  assert.equal(needsWood([{name: 'coal', count: 8}]), true);
  assert.equal(needsWood([]), true);
  assert.equal(needsWood([{name: 'oak_log', count: 1}, {name: 'oak_planks', count: 7}]), true);
  assert.equal(needsWood([{name: 'oak_log', count: 2}]), false);
  assert.equal(needsWood([{name: 'birch_planks', count: 8}]), false);
  assert.equal(needsWood([{name: 'oak_log', count: 1}, {name: 'spruce_log', count: 1}]), false);
}
{
  // The death line says what hurt the bot in its last 30 s and what it was doing (bot1, main server 2026-10-17).
  const {hitsNote} = require('./bots');
  const now = 100000, hit = (by, ago) => ({t: now - ago, by});
  assert.equal(hitsNote([hit('zombie', 1000), hit('skeleton', 2000), hit('zombie', 3000), hit('creeper', 40000)], 'walking', now), ' (last 30 s: zombie x2, skeleton x1; walking)');
  assert.equal(hitsNote([], 'idle - no job', now), ' (last 30 s: no hits seen; idle - no job)');
}
{
  // acquire.js: how to get an item, worked out from the game's data (owner, 2026-10-17: derive, do not describe).
  const A = require('./acquire');
  const data = require('minecraft-data')('26.1');
  const near = {oak_log: 12, stone: 3, iron_ore: 30, coal_ore: 20, oak_planks: 1, deepslate: 6};
  const world = (o = {}) => ({data, have: {}, stores: [], blockNear: (b) => near[b] ?? null, mobNear: (m) => ({sheep: 20})[m] ?? null,
    canKill: (m) => ['sheep', 'cow', 'pig', 'chicken'].includes(m), canMine: (b) => b !== 'cobblestone', ...o});
  const nodes = (n) => [n, ...n.children.flatMap(nodes)];
  // From an empty inventory: logs, a table, a wooden pickaxe for the stone, sticks; the first thing to do is a log.
  let p = A.plan({item: 'stone_pickaxe', count: 1}, world());
  assert.deepStrictEqual(p.missing, []);
  assert.deepStrictEqual([A.nextStep(p.node).via, A.nextStep(p.node).block], ['mine', 'oak_log']);
  assert.ok(nodes(p.node).some((n) => n.item === 'wooden_pickaxe' && n.kept), A.explain(p.node));
  assert.ok(nodes(p.node).some((n) => n.via === 'mine' && n.block === 'stone'), A.explain(p.node));
  // Planks are crafted, never dug out of a house next door (a crafted block that drops itself was placed).
  assert.ok(!nodes(p.node).some((n) => n.via === 'mine' && n.block === 'oak_planks'));
  assert.match(A.summary(p.node), /^~\d+ s: mine \d+ oak_log, mine 3 stone; then \d+ crafts$/);
  // A known chest beats digging; a way that failed lately is left out.
  p = A.plan({item: 'cobblestone', count: 20}, world({stores: [{at: {x: 1, y: 64, z: 2}, dist: 8, stock: {cobblestone: 64}}]}));
  assert.deepStrictEqual([p.node.via, p.node.count, p.node.at], ['chest', 20, {x: 1, y: 64, z: 2}]);
  p = A.plan({item: 'stone_pickaxe', count: 1}, world({have: {wooden_pickaxe: 1, stick: 2, crafting_table: 1}, failed: new Set(['mine:stone'])}));
  assert.ok(!nodes(p.node).some((n) => n.key === 'mine:stone'), A.explain(p.node));
  assert.ok(nodes(p.node).some((n) => n.key === 'mine:deepslate'), A.explain(p.node)); // cobbled deepslate does too
  // A way blocked by shared experience is left out like a failed one (world.learned).
  p = A.plan({item: 'stone_pickaxe', count: 1}, world({have: {wooden_pickaxe: 1, stick: 2, crafting_table: 1}, learned: (k) => k === 'mine:stone' ? {blocked: true, pOk: 1} : null}));
  assert.ok(!nodes(p.node).some((n) => n.key === 'mine:stone'), A.explain(p.node));
  assert.ok(nodes(p.node).some((n) => n.key === 'mine:deepslate'), A.explain(p.node));
  p = A.plan({item: 'white_bed', count: 1}, world({have: {crafting_table: 1, oak_planks: 3}, learned: (k) => k === 'kill:sheep' ? {each: 1000, pOk: 1} : null}));
  assert.ok(nodes(p.node).some((n) => n.via === 'craft' && n.item === 'white_bed'), A.explain(p.node));
  p = A.plan({item: 'cobblestone', count: 3}, world({learned: (k) => k === 'mine:stone' ? {pOk: 0.1} : null}));
  assert.ok(p.node.cost > A.plan({item: 'cobblestone', count: 3}, world()).node.cost);
  // Wool from sheep (minecraft-data keeps it in loot tables it does not list); a bed from that and planks.
  p = A.plan({item: 'white_bed', count: 1}, world({have: {crafting_table: 1, oak_planks: 3}}));
  assert.deepStrictEqual(nodes(p.node).filter((n) => n.via === 'kill').map((n) => [n.mob, n.kills]), [['sheep', 3]]);
  // Held raw iron must not make raw_iron -> raw_iron_block -> raw_iron look free: the plan ended in a stack overflow
  // (sandbox 2026-10-17). The third raw iron is dug.
  p = A.plan({item: 'iron_ingot', count: 3}, world({have: {raw_iron: 2, coal: 1, stone_pickaxe: 1}, stationNear: (n) => n === 'furnace'}));
  assert.deepStrictEqual(nodes(p.node).filter((n) => n.item === 'raw_iron').map((n) => [n.via, n.count]), [['parts', 3], ['have', 2], ['mine', 1]]);
  // Iron ingots are smelted, not crafted from 27 nuggets that only ingots make (a dead end the plan backs out of).
  p = A.plan({item: 'iron_pickaxe', count: 1}, world());
  assert.deepStrictEqual(p.missing, []);
  assert.ok(nodes(p.node).some((n) => n.item === 'iron_ingot' && n.via === 'smelt'), A.explain(p.node));
  // Held items count even where nothing near makes more: diamonds in hand, no diamond ore to be mined.
  p = A.plan({item: 'diamond_pickaxe', count: 1}, world({have: {diamond: 3, stick: 2, crafting_table: 1}, canMine: (b) => !/diamond/.test(b)}));
  assert.deepStrictEqual([p.missing, p.node.via, p.node.children.map((c) => c.via)], [[], 'craft', ['have', 'have']]);
  // A furnace standing near is used, not a new one made.
  p = A.plan({item: 'iron_ingot', count: 1}, world({have: {raw_iron: 1, coal: 1}, stationNear: (n) => n === 'furnace'}));
  assert.deepStrictEqual(p.node.children.map((c) => c.via), ['have', 'have']);
  // What no way reaches is missing, and there is no next step.
  p = A.plan({item: 'nether_star', count: 1}, world({canKill: () => false}));
  assert.deepStrictEqual([p.missing, A.nextStep(p.node)], [['nether_star'], null]);
  // Cycles (iron_block <-> iron_ingot) end; held ingots are used.
  p = A.plan({item: 'iron_block', count: 1}, world({have: {iron_ingot: 9, crafting_table: 1}}));
  assert.deepStrictEqual([p.node.via, p.node.children.map((c) => [c.item, c.via, c.count])], ['craft', [['iron_ingot', 'have', 9]]]);
  // Drops without silk touch: an iron ore gives raw iron; the loot table's flattened side drops count a tenth.
  assert.ok(Math.abs(A.yieldOf(data.blockLoot.iron_ore.drops).raw_iron - 1) < 1e-9);
  assert.ok(!A.lootIndex(data).blocks.get('stick').some((b) => b.block === 'oak_leaves' && b.per > 0.2));
}
// Hurt bots eat at food 15-17 so they regenerate (bot1 sat at 6.7 health with food 17, 2026-10-10).
assert.equal(wantsToEat(17, 6.7, 15), true);
assert.equal(wantsToEat(17, 20, 15), false);
assert.equal(wantsToEat(14, 20, 15), true);
assert.equal(wantsToEat(19, 10, 15), false);
assert.equal(O.taken(3, {points: 15, toughness: 0}).toFixed(2), '1.38'); // vanilla: 3 * (1 - max(15 / 5, 15 - 4 * 3 / 8) / 25)
assert.equal(O.taken(13, {points: 20, toughness: 8}).toFixed(2), '4.29');
for (const [name, value] of Object.entries({wooden_sword: [4, 1.6], golden_sword: [4, 1.6], stone_sword: [5, 1.6], iron_sword: [6, 1.6], diamond_sword: [7, 1.6], netherite_sword: [8, 1.6], wooden_axe: [7, 0.8], golden_axe: [7, 1], stone_axe: [9, 0.8], iron_axe: [9, 0.9], diamond_axe: [9, 1], netherite_axe: [10, 1]})) assert.deepStrictEqual(O.weapon(name), {dmg: value[0], speed: value[1]}, name);
assert.deepStrictEqual(O.weapon('stone_pickaxe'), {dmg: 1, speed: 4});
assert.equal(O.odds({health: 20, weapon: O.weapon('iron_sword'), armour: O.armour(['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots']), threats: [{name: 'zombie', dist: 3}]}).fight, true);
assert.equal(O.odds({health: 20, weapon: O.weapon('fist'), armour: O.armour([]), threats: [{name: 'zombie', dist: 1}, {name: 'zombie', dist: 1}, {name: 'zombie', dist: 1}]}).fight, false);
{ // four provoked endermen are no fight even in iron; they were weighed at nothing (bot19, 2026-10-20)
  const iron = {health: 16, weapon: O.weapon('iron_sword'), armour: O.armour(['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots'])};
  const four = O.odds({...iron, threats: [1, 2, 2, 3].map((dist) => ({name: 'enderman', dist}))});
  assert.equal(four.fight, false);
  assert.ok(four.loss > 10, `loss ${four.loss}`);
}
// An archer hurts from the start, a zombie only once it walked up; unknown and creeper threats are not counted.
const shot = O.odds({health: 20, weapon: O.weapon('iron_sword'), armour: O.armour([]), threats: [{name: 'skeleton', dist: 15}]});
const walked = O.odds({health: 20, weapon: O.weapon('iron_sword'), armour: O.armour([]), threats: [{name: 'zombie', dist: 15}]});
assert.ok(shot.loss > walked.loss, `${shot.loss} ${walked.loss}`);
assert.deepStrictEqual(O.odds({health: 20, weapon: O.weapon('iron_sword'), armour: O.armour([]), threats: [{name: 'creeper', dist: 3}]}), {secs: 0, loss: 0, fight: true});
// Ready for a usual night (two zombies, a skeleton) from the numbers: full iron and an iron sword at full health only.
const IRON = ['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots'];
assert.equal(fightReady(['iron_sword', 'bread'], IRON, 20), true);
assert.equal(fightReady(['iron_sword'], IRON, 12), false); // hurt
assert.equal(fightReady(['stone_sword'], ['leather_chestplate', 'leather_leggings'], 20), false); // the old two-piece rule said yes
assert.equal(fightReady(['stone_pickaxe'], IRON, 20), false); // unarmed
assert.equal(fightReady(['iron_sword'], [], 20), false); // unarmoured
{
  const mk = (defend, health, items, worn = []) => {
    const slots = Object.fromEntries(worn.map((name, i) => [5 + i, {name}]));
    const c = Object.create(Combat.prototype);
    c.r = {getSettings: () => ({defend}), bot: {health, getEquipmentDestSlot: (s) => ({head: 5, torso: 6, legs: 7, feet: 8})[s], inventory: {slots, items: () => items.map((name) => ({name}))}}};
    return c;
  };
  assert.equal(mk(true, 20, ['iron_sword'], IRON).fit(), true); // no mob in sight: a usual night
  assert.equal(mk(true, 20, ['iron_sword']).fit(), false);
  assert.equal(mk(false, 20, ['iron_sword'], IRON).fit(), false); // defend off: combat will not fight, so the bot waits
  assert.equal(mk(true, 8, ['iron_sword'], IRON).fit(), false);
}
{
  const {EventEmitter} = require('node:events');
  const {Vec3} = require('vec3');
  const mineflayer = require('mineflayer'), {BotRunner} = require('./bots');
  const vehicle = {id: 8, position: new Vec3(2, 64, 0), passengers: []};
  const rider = {id: 7, position: new Vec3(100, 64, 0), vehicle};
  const kept = {id: 9, vehicle};
  vehicle.passengers = [rider, kept];
  const bot = Object.assign(new EventEmitter(), {_client: new EventEmitter(), entities: {7: rider, 8: vehicle, 9: kept}});
  // Model the upstream plugin's deferred registration and its missing dismount cleanup.
  bot.once('inject_allowed', () => bot._client.on('set_passengers', ({passengers}) => {
    assert.ok(vehicle.passengers.includes(rider), 'upstream runs before our cleanup');
    for (const id of passengers) bot.entities[id].vehicle = vehicle;
  }));
  const done = new Error('stop setup before collectBlock'), createBot = mineflayer.createBot;
  let plugins = 0;
  bot.loadPlugin = () => { if (++plugins === 2) throw done; };
  mineflayer.createBot = () => bot;
  try {
    assert.throws(() => BotRunner.prototype.connect.call({log() {}, bindOwner() {}}), (e) => e === done);
  } finally { mineflayer.createBot = createBot; }
  bot.emit('inject_allowed');
  assert.equal(bot._client.listenerCount('set_passengers'), 2);
  assert.strictEqual(W.mobLocation(rider), vehicle);
  bot._client.emit('set_passengers', {entityId: vehicle.id, passengers: [kept.id]});
  assert.strictEqual(rider.vehicle, null);
  assert.deepStrictEqual(vehicle.passengers, [kept]);
  assert.strictEqual(kept.vehicle, vehicle);
  assert.strictEqual(W.mobLocation(rider).position, rider.position, 'dismounted rider uses its own position');
  rider.vehicle = vehicle;
  vehicle.isValid = false;
  assert.strictEqual(W.mobLocation(rider).position, rider.position, 'dead mount cannot supply the rider position');
}
(async () => {
  // Riders kept old positions as their mounts approached (suspected spearing deaths, 2026-10-16).
  const {Vec3} = require('vec3');
  for (const mounted of [false, true]) {
    const vehicle = {position: new Vec3(2, 64, 0), height: 1.6};
    const zombie = {id: 7, type: 'hostile', name: 'zombie', height: 1.9, position: new Vec3(mounted ? 100 : 2, 64, 0)};
    if (mounted) zombie.vehicle = vehicle;
    const location = mounted ? vehicle : zombie;
    const world = new W.WorldModel(), hits = [], aims = [], paths = [], hazards = [], controls = [];
    const bot = {health: 20, food: 20, entity: {position: new Vec3(0, 64, 0)}, entities: {7: zombie}, game: {dimension: 'overworld'},
      heldItem: {name: 'iron_sword'}, inventory: {items: () => [], slots: {}}, getEquipmentDestSlot: () => 5,
      lookAt: async (p) => aims.push(p), attack: (e) => hits.push(e), setControlState: (k, v) => controls.push(`${k} ${v}`),
      blockAt: (p) => (p.y < 64 ? {name: 'stone', boundingBox: 'block'} : {name: 'air', boundingBox: 'empty'}),
      pathfinder: {setGoal: (g) => paths.push(g)}, findBlock: ({point}) => { hazards.push(point); return null; }, registry: {blocksByName: {}}};
    const c = new Combat({bot, online: true, name: 'bot3', world, log() {}, getSettings: () => ({defend: true, retreatHealth: 8, fightRange: 16})});
    c.stop();
    await c.tick();
    assert.deepStrictEqual(hits, [zombie], 'attack the rider even with its own position far away');
    assert.deepStrictEqual(aims[0], location.position.offset(0, (mounted ? vehicle.height : 0) + zombie.height * 0.8, 0));
    assert.equal(world.hostilesNear(2, 0, 'overworld', 1).length, 1);
    assert.equal(world.snapshot().mobs[0].x, 2);
    assert.equal(zombie.position.x, mounted ? 100 : 2, 'leave the protocol position alone');
    bot.health = 6;
    // Hurt by a zombie close by: it kites it (backwards, striking), it does not turn its back (some 20 deaths
    // "retreating to heal" in one night, main server 2026-10-17); from an archer alone it still walks off.
    bot.waitForTicks = async () => { zombie.isValid = false; };
    await c.tick();
    assert.ok(controls.includes('back true') && c.mode === null, `hurt by a zombie: kites it (${controls})`);
    zombie.isValid = true;
    delete bot.waitForTicks;
    zombie.name = 'skeleton';
    await c.tick();
    assert.equal(c.mode, 'retreat');
    assert.strictEqual(paths.at(-1).goal.entity, location);
    location.position = new Vec3(25, 64, 0);
    assert.equal(paths.at(-1).goal.hasChanged(), true, 'retreat follows mount movement');
    await c.tick();
    assert.equal(c.mode, null, 'release when the threat moves away');
    zombie.name = 'zombie';
    bot.health = 20;
    c.fit = () => true;
    location.position = new Vec3(10, 64, 0);
    await c.tick();
    assert.equal(c.mode, 'hunt');
    assert.strictEqual(paths.at(-1).entity, location);
    assert.strictEqual(hazards.at(-1), location.position);
    c.release();
    // A creeper: a fit bot kites it tick by tick, striking from 5.5 blocks (it lights within 3) and walking backwards
    // while it is closer than 5; an unfit one only backs off (the iron farm's chest, main server 2026-10-17).
    zombie.name = 'creeper';
    let ticks = 0;
    bot.waitForTicks = async () => { if (++ticks >= 2) zombie.isValid = false; }; // killed on the second tick
    location.position = new Vec3(5, 64, 0);
    hits.length = 0;
    controls.length = 0;
    c.lastAttack = 0;
    await c.tick();
    assert.deepStrictEqual(hits, [zombie], 'fit, at 5: struck');
    assert.ok(!controls.includes('back true'), 'fit, at 5: stands');
    assert.equal(c.mode, null, 'and done once it is gone');
    Object.assign(zombie, {isValid: true});
    ticks = 0;
    c.lastAttack = 0;
    controls.length = 0;
    location.position = new Vec3(3, 64, 0);
    await c.tick();
    assert.deepStrictEqual([controls[0], controls.at(-1)], ['back true', 'back false'], 'fit, at 3: walks backwards, and stops after');
    assert.ok(aims.at(-1).x > 0, 'facing the creeper while it backs off');
    // Unfit, it kites the creeper too: walking backwards keeps it off better than the pathfinder backing off did
    // (bot2, naked, was blown up "backing off a creeper", main server 2026-10-17).
    c.fit = () => false;
    Object.assign(zombie, {isValid: true});
    ticks = 0;
    controls.length = 0;
    location.position = new Vec3(3, 64, 0);
    await c.tick();
    assert.strictEqual(controls[0], 'back true', 'unfit: kites it too');
  }
})();
// Death causes: only the bot's own death messages; chat and other players are ignored.
assert.equal(deathCause('bot1', 'bot1 was slain by Zombie'), 'was slain by Zombie');
assert.equal(deathCause('bot1', 'bot1 fell from a high place'), 'fell from a high place');
assert.equal(deathCause('bot1', 'bot1 hit the ground too hard'), 'hit the ground too hard');
assert.equal(deathCause('bot3', 'bot3 was speared by Zombie'), 'was speared by Zombie'); // a zombie with a spear (26.x)
assert.equal(deathCause('bot1', 'bot1 tried to swim in lava'), 'tried to swim in lava');
assert.equal(deathCause('bot1', 'bot1 experienced kinetic energy'), 'experienced kinetic energy');
for (const m of ['bot1 drowned', 'bot1 burned to death', 'bot1 went up in flames', 'bot1 blew up', 'bot1 was blown up by Creeper', 'bot1 suffocated in a wall', 'bot1 starved to death', 'bot1 froze to death', 'bot1 was killed by magic', 'bot1 withered away', 'bot1 was pricked to death', 'bot1 was shot by Skeleton', 'bot1 was doomed to fall by Creeper', 'bot1 was squashed by a falling block', 'bot1 died', 'bot1 walked into fire while fighting Zombie', 'bot1 fell out of the world', 'bot1 was obliterated by a sonically-charged shriek']) assert.ok(deathCause('bot1', m), m);
assert.equal(deathCause('bot1', 'bot2 was slain by Zombie'), null);
assert.equal(deathCause('bot1', '<bot1> fell from a high place'), null);
assert.equal(deathCause('bot1', 'bot1 joined the game'), null);
assert.equal(deathCause('bot1', 'bot10 fell from a high place'), null);
{
  // A fight during a dig ends the dig before the weapon goes into the hand (wrong-tool digs, 2026-10-10).
  const {Combat} = require('./combat');
  const calls = [];
  const bot = {targetDigBlock: {name: 'stone'}, stopDigging: () => calls.push('stop'), currentWindow: null,
    heldItem: {name: 'stone_pickaxe', type: 2}, inventory: {items: () => [{name: 'stone_sword', type: 1}]},
    equip: async () => calls.push('equip')};
  const c = new Combat({bot, inventoryBusy: 0});
  c.stop();
  c.fight({isValid: false}).then(() => {
    assert.deepStrictEqual(calls, ['stop', 'equip'], 'dig stopped first, then the weapon');
    assert.ok(Date.now() - c.lastFight < 1000);
  });
}
(async () => {
  // A mob behind a wall: bot3 retreated for 6 h at 6.8 health and food 17 (no regeneration, no eating), bot1
  // hunted for 14 h (lab 2026-10-13). The retreat eats, a mode ends after its cap, the mob is then ignored.
  const {Combat} = require('./combat');
  const {Vec3} = require('vec3');
  const goals = [], ate = [], logs = [];
  const zombie = {id: 7, type: 'hostile', name: 'zombie', position: new Vec3(10, 64, 0), height: 1.9};
  const bot = {health: 6.8, food: 17, entity: {position: new Vec3(0, 64, 0)}, entities: {7: zombie}, game: {dimension: 'overworld'},
    pathfinder: {setGoal: (g) => goals.push(g)}, registry: {foodsByName: {bread: {foodPoints: 5}}}, currentWindow: null,
    inventory: {items: () => [{name: 'bread'}], slots: {}}, getEquipmentDestSlot: () => 5, equip: async () => {}, consume: async () => ate.push('bread'), lookAt: async () => {}};
  const c = new Combat({bot, online: true, inventoryBusy: 0, name: 'bot3', world: {noteMob() {}}, log: (n, m) => logs.push(m), getSettings: () => ({defend: true, retreatHealth: 8, fightRange: 16, eatBelow: 14})});
  c.stop();
  await c.tick();
  assert.strictEqual(c.mode, 'retreat');
  await c.tick();
  assert.deepStrictEqual(ate, ['bread'], 'a retreating bot eats');
  c.since -= 31000;
  await c.tick();
  assert.strictEqual(c.mode, null, 'a retreat that does not resolve ends');
  assert.ok(logs.some((m) => /gave up on zombie/.test(m)));
  await c.tick();
  assert.strictEqual(c.mode, null, 'the mob is ignored for a while');
  zombie.position = new Vec3(2, 64, 0);
  let hit = false;
  c.fight = async () => { hit = true; };
  await c.tick();
  assert.ok(hit, 'an ignored mob is still fought at arm\'s length');
})();
(async () => {
  // A hungry bot eats unless a hostile is close: with a zombie 16 blocks off, bot50 held bread at food 6 for minutes,
  // then a zombie beat it to 2.5 health before it ate while fleeing, and died (sandbox, 2026-10-15). At night some
  // hostile is nearly always within 24 blocks.
  const {Combat} = require('./combat');
  const {Vec3} = require('vec3');
  const ate = [];
  const zombie = {id: 8, type: 'hostile', name: 'zombie', position: new Vec3(16, 64, 0), height: 1.9};
  const bot = {health: 20, food: 6, entity: {position: new Vec3(0, 64, 0)}, entities: {8: zombie}, game: {dimension: 'overworld'}, findBlock: () => null,
    pathfinder: {setGoal() {}}, registry: {foodsByName: {bread: {foodPoints: 5}}, blocksByName: {}}, currentWindow: null,
    inventory: {items: () => [{name: 'bread'}], slots: {}}, getEquipmentDestSlot: () => 5, equip: async () => {}, consume: async () => ate.push('bread'), lookAt: async () => {}};
  const c = new Combat({bot, online: true, inventoryBusy: 0, name: 'bot50', world: {noteMob() {}}, log() {}, getSettings: () => ({defend: true, retreatHealth: 8, fightRange: 8, eatBelow: 15})});
  c.stop();
  await c.tick();
  assert.deepStrictEqual([c.mode, ate], [null, ['bread']], 'it eats with the zombie 16 blocks off');
  zombie.position = new Vec3(5, 64, 0);
  ate.length = 0;
  c.fight = async () => {};
  c.hunt = () => {};
  await c.tick();
  assert.deepStrictEqual(ate, [], 'not with one 5 blocks off');
})();
(async () => {
  // A night army too big to fight (13 zombies killed an iron bot on the dark sky lab, sandbox 2026-10-20): it walls in
  // where it stands instead of kiting, waits without a pathfinder goal, and takes the box down with the day.
  const {Combat} = require('./combat');
  const {Vec3} = require('vec3');
  const entities = {};
  for (let i = 0; i < 13; i++) entities[20 + i] = {id: 20 + i, type: 'hostile', name: 'zombie', position: new Vec3(6, 64, i - 6), height: 1.9};
  const goals = [], calls = [];
  const bot = {health: 20, food: 20, time: {timeOfDay: 15000}, entity: {position: new Vec3(0, 64, 0)}, entities, game: {dimension: 'overworld'}, findBlock: () => null,
    heldItem: {name: 'iron_sword'}, pathfinder: {setGoal: (g) => goals.push(g)}, registry: {foodsByName: {}, blocksByName: {}}, currentWindow: null,
    inventory: {items: () => [{name: 'iron_sword'}], slots: {}}, getEquipmentDestSlot: () => 5, equip: async () => {}, lookAt: async () => {}, setControlState() {}};
  const r = {bot, online: true, inventoryBusy: 0, name: 'bot50', world: {noteMob() {}}, log() {}, getSettings: () => ({defend: true, retreatHealth: 8, fightRange: 8, eatBelow: 15}),
    boxAt: null, night: () => bot.time.timeOfDay >= 13000 && bot.time.timeOfDay < 23000, boxIn: async () => { calls.push('box'); r.boxAt = {done: true}; return true; }, unbox: async () => { calls.push('unbox'); r.boxAt = null; }};
  const c = new Combat(r);
  c.stop();
  c.duel = async () => calls.push('duel');
  await c.tick();
  assert.deepStrictEqual([calls, c.mode, c.busy, goals.filter(Boolean).length], [['box'], 'box', true, 0], 'outnumbered at night: walls in, no kiting');
  await c.tick();
  assert.deepStrictEqual(calls, ['box'], 'waits in the box');
  bot.time.timeOfDay = 1000;
  await c.tick();
  assert.deepStrictEqual([calls, c.mode, r.boxAt], [['box', 'unbox'], null, null], 'morning: the box comes down');
})();
(async () => {
  // Rotten flesh only when starving or nearly dead and nothing better is left (bot3, food 0, health 7, 2026-10-16).
  const {Combat} = require('./combat');
  const {Vec3} = require('vec3');
  const ate = [];
  let items = [{name: 'rotten_flesh'}];
  const bot = {health: 15, food: 12, entity: {position: new Vec3(0, 64, 0)}, entities: {}, registry: {foodsByName: {bread: {foodPoints: 5}, rotten_flesh: {foodPoints: 4}}},
    inventory: {items: () => items}, equip: async (i) => ate.push(i.name), consume: async () => {}};
  const c = new Combat({bot, online: true, name: 'bot3', getSettings: () => ({eatBelow: 15})});
  c.stop();
  await c.eat();
  assert.deepStrictEqual(ate, [], 'hungry but well: no rotten flesh');
  bot.food = 0; bot.health = 7;
  await c.eat();
  assert.deepStrictEqual(ate, ['rotten_flesh'], 'starving with nothing else: rotten flesh');
  ate.length = 0; items = [{name: 'rotten_flesh'}, {name: 'bread'}];
  await c.eat();
  assert.deepStrictEqual(ate, ['bread'], 'bread first');
})();
assert.ok(W.isHostile({type: 'hostile', name: 'zombie'}));
assert.ok(W.isHostile({type: 'mob', category: 'Hostile mobs', name: 'phantom'}));
assert.ok(!W.isHostile({type: 'player', name: 'x'}) && !W.isHostile({type: 'animal', name: 'wolf'}) && !W.isHostile(null));
assert.ok(W.shouldFight({type: 'hostile', name: 'creeper'}));
for (const n of ['enderman', 'zombified_piglin', 'warden']) assert.ok(!W.shouldFight({type: 'hostile', name: n}), n);
assert.strictEqual(W.normDim('minecraft:the_nether'), 'the_nether');
assert.strictEqual(W.deadlineMs(0), 90000);
assert.strictEqual(W.deadlineMs(100), 190000);
assert.strictEqual(W.deadlineMs(1e6), 600000);
assert.ok(weaponScore('iron_sword') > weaponScore('diamond_axe') && weaponScore('diamond_sword') > weaponScore('iron_sword') && weaponScore('stick') === 0);
const bm = {players: [
  {uuid: 'u1', name: 'steve', foreign: false, position: {x: 1.5, y: 64, z: -3}},
  {uuid: 'u2', name: 'alex', foreign: true, position: {x: 0, y: 0, z: 0}},
  {uuid: 'u3', name: 'bad name!', foreign: false, position: {x: 0, y: 0, z: 0}},
  {uuid: 'u4', name: 'nopos', foreign: false},
]};
assert.deepStrictEqual(W.parsePlayers(bm, 'overworld'), [{name: 'steve', uuid: 'u1', x: 1.5, y: 64, z: -3, dim: 'overworld'}]);
assert.deepStrictEqual(W.parsePlayers(null, 'overworld'), []);
let clock = 1000;
const wm = new W.WorldModel({now: () => clock});
assert.strictEqual(wm.learned('mine:stone'), null);
wm.learn('mine:stone', {ok: true, secs: 12, units: 1});
assert.strictEqual(wm.learned('mine:stone').each, null);
wm.learn('mine:stone', {ok: true, secs: 8, units: 1});
assert.deepStrictEqual(wm.learned('mine:stone'), {each: 10, pOk: 1, blocked: false, until: 0});
wm.learn('kill:sheep', {ok: false}); wm.learn('kill:sheep', {ok: false});
assert.strictEqual(wm.learned('kill:sheep').blocked, true);
clock += 600001; assert.strictEqual(wm.learned('kill:sheep').blocked, false); clock -= 600001;
wm.learn('kill:sheep', {ok: false}); assert.strictEqual(wm.learned('kill:sheep').blocked, true);
clock += 1200001; assert.strictEqual(wm.learned('kill:sheep').blocked, false); clock -= 1200001;
for (let i = 0; i < 200; i++) wm.learn('kill:sheep', {ok: false});
assert.strictEqual(wm.learned('kill:sheep').blocked, true);
clock += 86400001; assert.strictEqual(wm.learned('kill:sheep').blocked, false); clock -= 86400001;
// A craft that keeps failing gets dearer but stays in the plan: often nothing else makes the item.
wm.learn('craft:white_bed', {ok: false}); wm.learn('craft:white_bed', {ok: false}); wm.learn('craft:white_bed', {ok: false});
assert.deepStrictEqual([wm.learned('craft:white_bed').blocked, wm.learned('craft:white_bed').pOk], [false, 0.25]);
// A record from the hub is taken over whole; a bad one is dropped.
wm.noteExperience('mine:sand', {ok: 3, fail: 1, streak: 0, secs: 30, units: 10, lastFail: 5, t: 6});
assert.strictEqual(wm.learned('mine:sand').each, 3);
wm.noteExperience('mine:gravel', {ok: -1, fail: 0, streak: 0, secs: 0, units: 0, lastFail: 0, t: 0});
wm.noteExperience('mine:bad key', {ok: 1, fail: 0, streak: 0, secs: 0, units: 0, lastFail: 0, t: 0});
assert.deepStrictEqual([wm.learned('mine:gravel'), wm.learned('mine:bad key')], [null, null]);
assert.throws(() => wm.learn('chest:1,2.5,3:stone', {ok: true}), /invalid experience/);
assert.throws(() => wm.learn('craft:stone', {ok: true, secs: Infinity}), /invalid experience/);
for (let i = 0; i < 39; i++) wm.learn('mine:stone', {ok: false});
assert.ok(wm.experience.get('mine:stone').ok + wm.experience.get('mine:stone').fail <= 40);
wm.setPlayers(W.parsePlayers(bm, 'the_nether'));
assert.strictEqual(wm.player('steve').dim, 'the_nether');
wm.postNeed('bot2', 'hopper', 9, {x: -356, y: 72, z: -191}, 'waiting for material');
wm.postNeed('bot3', 'iron_ingot', 4, {x: 1, y: 2, z: 3}, 'gear');
assert.deepStrictEqual(wm.openNeeds().map((n) => n.item), ['hopper', 'iron_ingot']);
for (const args of [['Bad', 1, {x: 0, y: 0, z: 0}, ''], ['stone', 0, {x: 0, y: 0, z: 0}, ''], ['stone', 1, {x: 0, y: 0.5, z: 0}, ''], ['stone', 1, {x: 0, y: 0, z: 0}, 'x'.repeat(161)], ['stone', 1, {x: 0, y: 0, z: 0}, 'bad\ntext']]) assert.throws(() => wm.postNeed('bot1', ...args), /invalid need/);
clock += 600001;
assert.deepStrictEqual(wm.openNeeds(), [], 'needs expire after ten minutes');
clock -= 600001;
const mob = (id, x) => ({id, name: 'zombie', position: {x, y: 64, z: 0}});
wm.noteMob('bot1', mob(1, 10), 'overworld');
assert.strictEqual(wm.hostilesNear(12, 0, 'overworld', 8).length, 1);
assert.strictEqual(wm.hostilesNear(12, 0, 'the_nether', 8).length, 0);
assert.strictEqual(wm.hostilesNear(100, 0, 'overworld', 8).length, 0);
wm.forgetMob(1);
assert.strictEqual(wm.mobs.size, 0);
wm.noteMob('bot1', mob(2, 10), 'overworld');
clock += W.MOB_TTL_MS + 1; // mobs expire; players (10 s) too
assert.strictEqual(wm.snapshot().mobs.length, 0);
assert.strictEqual(wm.player('steve'), undefined);
for (let i = 0; i < W.MAX_MOBS + 50; i++) { clock++; wm.noteMob('bot1', mob(i, i), 'overworld'); }
assert.strictEqual(wm.mobs.size, W.MAX_MOBS);
assert.ok(wm.mobs.has(`overworld:${W.MAX_MOBS + 49}`) && !wm.mobs.has('overworld:0')); // oldest evicted
for (let i = 0; i < W.MAX_BLOCKS + 20; i++) { clock++; wm.noteBlock('bot1', 'chest', {x: i, y: 1, z: 1}, 'overworld'); }
assert.strictEqual(wm.blocks.size, W.MAX_BLOCKS);
assert.strictEqual(loadConfig({BOT_NAMES: 'bot1', BLUEMAP_URL: 'http://minecraft:8100/'}).bluemapUrl, 'http://minecraft:8100');
assert.throws(() => loadConfig({BOT_NAMES: 'bot1', BLUEMAP_URL: 'file:///etc'}));
assert.deepStrictEqual(loadConfig({BOT_NAMES: 'bot1', SUPPLY_CHEST: '-100,71,12'}).supplyChest, {x: -100, y: 71, z: 12});
assert.throws(() => loadConfig({BOT_NAMES: 'bot1', SUPPLY_CHEST: '1,2'}));
assert.deepStrictEqual(VALIDATE.rearm({x: 1, y: 2, z: 3}), {x: 1, y: 2, z: 3});
// Constructing a runner must not throw (it does not connect until start()).
const {BotRunner} = require('./bots');
const runner = new BotRunner('bot1', {host: 'x', port: 1, log: () => {}, world: null, protectedAreas: [], supplyChest: {x: 1, y: 2, z: 3}});
assert.deepStrictEqual(runner.supplyChest, {x: 1, y: 2, z: 3});
{ // graves go first: the running job is interrupted, queued right behind them, and goes on afterwards
  const q = new BotRunner('bot3', {host: 'x', port: 1, log: () => {}, world: null, protectedAreas: [], onEvent: () => {}});
  q.pump = () => {};
  q.enqueue('mine', {block: 'stone', count: 5});
  q.current = q.queue.shift();
  q.enqueue('graves', {spots: [{x: 1, y: 64, z: 1}]}, {first: true});
  assert.strictEqual(q.current.cancelled, true);
  assert.deepStrictEqual(q.queue.map((j) => j.type), ['graves', 'mine']);
}
{
  // The same shaft ordered again while it runs or waits is not queued twice; another job is (lab 2026-10-13).
  const q = new BotRunner('bot2', {host: 'x', port: 1, log: () => {}, world: null, protectedAreas: []});
  q.pump = () => {};
  const shaft = {x1: -291, z1: -222, x2: -276, z2: -207, top: 80, bottom: -59};
  q.enqueue('shaft', shaft);
  q.current = q.queue.shift();
  q.enqueue('shaft', shaft);
  q.enqueue('mine', {block: 'stone', count: 5});
  q.enqueue('mine', {block: 'stone', count: 5});
  q.enqueue('shaft', {...shaft, bottom: -40});
  q.enqueue('shaft', {...shaft, bottom: -40});
  assert.deepStrictEqual(q.queue.map((j) => `${j.type} ${j.args.bottom ?? ''}`), ['mine ', 'mine ', 'shaft -40']);
  // ordered again with replace: the running one is cancelled and the new one queued, not dropped as its double
  q.cancel = () => { if (q.current) q.current.cancelled = true; };
  q.enqueue('shaft', shaft, {replace: true});
  assert.deepStrictEqual(q.queue.map((j) => j.type), ['shaft'], 'the same shaft again, after the stop');
}
// Block claims: a second bot cannot take a block the first one holds.
const {WorldModel} = require('./world');
const claims = new WorldModel();
assert.ok(claims.claim('bot1', 'o:1,2,3'));
assert.ok(!claims.claim('bot2', 'o:1,2,3'));
assert.ok(claims.claimedByOther('bot2', 'o:1,2,3'));
claims.release('bot1', 'o:1,2,3');
assert.ok(claims.claim('bot2', 'o:1,2,3'));
assert.deepStrictEqual(claims.claimStats('bot1'), {granted: 1, refused: 0, timedOut: 0});
assert.deepStrictEqual(claims.claimStats('bot2'), {granted: 1, refused: 1, timedOut: 0});
assert.deepStrictEqual(claims.claimStats('nobody'), {granted: 0, refused: 0, timedOut: 0});
// Protected boxes are inclusive; a block outside every box may be dug.
const boxes = [[-80, -144, 80, 80], [112, 368, 272, 592]];
assert.ok(W.insideAreas(boxes, 0, 0) && W.insideAreas(boxes, 80, 80) && W.insideAreas(boxes, 200, 400));
assert.ok(!W.insideAreas(boxes, 81, 0) && !W.insideAreas(boxes, -36, -197) && !W.insideAreas([], 0, 0));
// A box with y bounds only covers those levels when the caller passes y (the pathfinder); without y it stays the whole column.
const hall = [[-265, -221, -248, -212, 57, 61]];
assert.ok(W.insideAreas(hall, -257, -220) && W.insideAreas(hall, -257, -220, 57) && W.insideAreas(hall, -257, -220, 61), 'no y: the column; y inside: covered');
assert.ok(!W.insideAreas(hall, -257, -220, 44) && !W.insideAreas(hall, -257, -220, 62), 'bedrock to y 56 and above y 61 may be dug');
assert.ok(W.insideAreas(boxes, 0, 0, 44) && !W.insideAreas(hall, -300, -220, 58), 'a 4-element entry covers every level');
// Login passwords are stable per seed and name, and differ between bots.
const pw = (n) => new BotRunner(n, {host: 'x', port: 1, log: () => {}, world: null, loginSeed: 'seed'}).password;
assert.strictEqual(pw('bot1'), pw('bot1'));
assert.notStrictEqual(pw('bot1'), pw('bot2'));
assert.strictEqual(pw('bot1').length, 32);
const {normalize} = require('./itemfix');
assert.deepStrictEqual(normalize({enchantments: [{id: 1, level: 5}]}, {enchantments: {1: {name: 'efficiency'}}}), [{name: 'efficiency', lvl: 5}]);
assert.deepStrictEqual(normalize([{name: 'x', lvl: 1}], {}), [{name: 'x', lvl: 1}]);
{ // digfix.js: ore blocks get the pickaxe speed bonus (vanilla times)
  const {fix} = require('./digfix');
  assert.strictEqual(fix('26.1'), false); // already applied by bots.js
  const reg = require('prismarine-registry')('26.1');
  const Block = require('prismarine-block')(reg);
  const ms = (block, tool) => Block.fromStateId(reg.blocksByName[block].defaultState, 0).digTime(reg.itemsByName[tool]?.id ?? null, false, false, false, [], []);
  assert.strictEqual(ms('iron_ore', 'iron_pickaxe'), 750);
  assert.strictEqual(ms('deepslate_diamond_ore', 'iron_pickaxe'), 1150);
  assert.strictEqual(ms('stone', 'iron_pickaxe'), 400);
  assert.strictEqual(ms('iron_ore', 'wooden_pickaxe'), 7500); // cannot harvest: no drop, slow
  assert.ok(ms('iron_ore', 'wooden_axe') > ms('iron_ore', 'wooden_pickaxe')); // an axe is no ore tool
  assert.strictEqual(ms('diamond_ore', 'stone_pickaxe'), 3750); // tier rules unchanged
}
assert.deepStrictEqual(VALIDATE.craft({item: 'stone_pickaxe', count: '2'}), {item: 'stone_pickaxe', count: 2});
assert.throws(() => VALIDATE.craft({item: 'Stone Pickaxe'}));
assert.deepStrictEqual(VALIDATE.shift({block: 'logs', x: 1, y: 2, z: 3}), {block: 'logs', x: 1, y: 2, z: 3});
require('./crafting');
// hub.js cleanPng: a worker's view frame must be a real, small PNG.
{
  const {cleanPng} = require('./hub');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  assert.ok(cleanPng(png.toString('base64')));
  assert.strictEqual(cleanPng(Buffer.from('<html>evil').toString('base64')), null, 'not a PNG');
  assert.strictEqual(cleanPng('x'.repeat(230000)), null, 'too big');
  assert.strictEqual(cleanPng({}), null);
}
// alerts.js: chest gone/back once each, night/morning on change, mobs at most every 2 minutes.
{
  const {Alerts, MOB_EVERY_MS} = require('./alerts');
  const {EventLog} = require('./events');
  let t = 0;
  const ev = new EventLog({now: () => t});
  const al = new Alerts({events: ev, now: () => t});
  const chest = {x: 1, y: 2, z: 3};
  al.check({chestBlock: 'chest', timeOfDay: 6000, hostiles: []}, chest);
  assert.strictEqual(ev.items.length, 0, 'all well');
  al.check({chestBlock: 'air', timeOfDay: 6000, hostiles: []}, chest);
  al.check({chestBlock: 'air', timeOfDay: 6000, hostiles: []}, chest);
  assert.deepStrictEqual(ev.items.map((e) => [e.kind, e.text]), [['alert', 'the supply chest at 1 2 3 is gone (air there now)']]);
  al.check({chestBlock: null, timeOfDay: 14000, hostiles: [{type: 'creeper'}, {type: 'creeper'}, {type: 'zombie'}]}, chest);
  assert.match(ev.items.at(-2).text, /night falls/);
  assert.match(ev.items.at(-1).text, /creeper x2, zombie x1/);
  t += 1000;
  al.check({chestBlock: 'chest', timeOfDay: 14000, hostiles: [{type: 'creeper'}]}, chest);
  assert.match(ev.items.at(-1).text, /is back/, 'no second mob alert within 2 minutes');
  t += MOB_EVERY_MS;
  al.check({chestBlock: 'chest', timeOfDay: 23500, hostiles: [{type: 'creeper'}]}, chest);
  assert.deepStrictEqual(ev.items.slice(-2).map((e) => e.text.split(':')[0]), ['morning', 'hostile mobs near the base']);
}
// chest panel: warnings, the full alert fires once per fill, free slots travel with the stock
{
  const {Alerts, chestWarnings} = require('./alerts');
  const {EventLog} = require('./events');
  const {WorldModel} = require('./world');
  assert.deepStrictEqual(chestWarnings({bread: 3, torch: 8, stone_pickaxe: 1, oak_sapling: 4}, 20), []);
  assert.deepStrictEqual(chestWarnings({cobblestone: 64}, 3), ['full (3 free slots)', 'no food', 'no torches or coal', 'no pickaxes', 'no saplings']);
  assert.deepStrictEqual(chestWarnings({cooked_beef: 1, charcoal: 1, iron_pickaxe: 1, birch_sapling: 1}, null), [], 'unknown free slots: no full warning');
  const ev = new EventLog();
  const al = new Alerts({events: ev});
  al.checkChest(null);
  al.checkChest({items: {}, free: null});
  al.checkChest({items: {}, free: 10});
  assert.strictEqual(ev.items.length, 0);
  al.checkChest({items: {}, free: 3});
  al.checkChest({items: {}, free: 0});
  assert.deepStrictEqual(ev.items.map((e) => [e.kind, e.text]), [['alert', 'the supply chest is full (3 free slots): empty it or build another chest']]);
  al.checkChest({items: {}, free: 12});
  al.checkChest({items: {}, free: 2});
  assert.strictEqual(ev.items.length, 2, 'emptied, then full again: a new alert');
  const w = new WorldModel();
  w.noteStock('bot1', {coal: 2}, 7);
  assert.strictEqual(w.snapshot().stock.free, 7);
  w.noteStock('bot1', {coal: 2});
  assert.strictEqual(w.snapshot().stock.free, null);
}
// projects.js: the last project per bot survives a restart; pause keeps it, forget drops it
{
  const {Projects, PROJECTS} = require('./projects');
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'mcbots-'));
  for (const t of PROJECTS) assert.ok(VALIDATE[t], `${t} is a job`);
  const p = new Projects(dir);
  p.note('bot3', 'shaft', VALIDATE.shaft({x1: 0, z1: 0, x2: 8, z2: 8}));
  p.note('bot4', 'build', {origin: {x: 1, y: 2, z: 3}, blocks: [{x: 0, y: 0, z: 0, block: 'stone'}], remove: false});
  p.pause('bot3');
  const again = new Projects(dir);
  assert.deepStrictEqual(Object.entries(again.view()).map(([b, v]) => [b, v.type, v.paused]), [['bot3', 'shaft', true], ['bot4', 'build', false]]);
  assert.match(again.view().bot4.summary, /origin 1 2 3 1 blocks/);
  assert.deepStrictEqual(again.get('bot3').args, VALIDATE.shaft({x1: 0, z1: 0, x2: 8, z2: 8}), 'the arguments come back whole');
  again.forget('bot3');
  assert.strictEqual(new Projects(dir).get('bot3'), null);
  require('node:fs').writeFileSync(require('node:path').join(dir, 'projects.json'), JSON.stringify({bot5: {type: 'say', args: {}}, bot6: {type: 'rim', args: 5}}));
  assert.deepStrictEqual(new Projects(dir).view(), {}, 'entries that are no project are dropped');
}
// crews.js: validation and persistence of the dashboard's crews, goals and bed slots
{
  const {Crews, MAX_GOAL} = require('./crews');
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'mcbots-'));
  const ctx = {agentBots: ['bot1', 'bot2', 'bot3', 'bot4'], bots: ['bot1', 'bot2', 'bot3', 'bot4', 'bot5']};
  const c = new Crews(dir, ctx);
  const agents = new Set(['bot1', 'bot2']);
  assert.deepStrictEqual(c.data, {crews: {}, goals: {}, slots: {}});
  c.set({crews: {bot1: ['bot3'], bot2: ['bot4']}, goals: {bot1: ' mine things '}, slots: {bot5: 2}}, agents);
  assert.deepStrictEqual(new Crews(dir, ctx).data, {crews: {bot1: ['bot3'], bot2: ['bot4']}, goals: {bot1: 'mine things'}, slots: {bot5: 2}}, 'survives a restart');
  c.set({crews: {bot1: ['bot4'], bot2: ['bot3']}}, agents); // a worker moves between agents
  assert.deepStrictEqual(c.data.crews, {bot1: ['bot4'], bot2: ['bot3']});
  assert.strictEqual(c.data.goals.bot1, 'mine things', 'sections left out stay');
  const bad = [[{crews: {bot1: ['bot3'], bot2: ['bot3']}}, /two crews/], [{crews: {bot1: ['bot2']}}, /agent/], [{crews: {bot1: ['bot3'], bot3: ['bot4']}}, /agent/], [{crews: {bot5: []}}, /not an agent bot/],
    [{crews: {bot1: ['bot9']}}, /not an agent bot/], [{crews: {bot1: 'bot3'}}, /list/], [{crews: {bot1: Array(13).fill('bot3')}}, /list/], [{goals: {bot1: ''}}, /goal/], [{goals: {bot1: 'x'.repeat(MAX_GOAL + 1)}}, /goal/],
    [{goals: {bot7: 'x'}}, /not an agent bot/], [{slots: {bot5: 2, bot1: 2}}, /twice/], [{slots: {bot5: 14}}, /slot/], [{slots: {bot9: 1}}, /unknown bot/], [{slots: {bot5: 1.5}}, /slot/], [{junk: 1}, /unknown section/], [{crews: []}, /object/]];
  for (const [input, re] of bad) assert.throws(() => c.set(input, agents), re, JSON.stringify(input).slice(0, 60));
  assert.deepStrictEqual(c.data.crews, {bot1: ['bot4'], bot2: ['bot3']}, 'a refused edit changes nothing');
  c.set({goals: 'x'.repeat(MAX_GOAL) && {bot2: 'x'.repeat(MAX_GOAL)}}, agents);
  c.set({crews: null, goals: null, slots: null}, agents);
  assert.deepStrictEqual(c.data, {crews: {}, goals: {}, slots: {}}, 'null clears a section: back to the env');
}
{ // the agent token reads the crews and nothing else of the dashboard's editors
  const A = require('./agentauth');
  assert.ok(A.agentEndpoint('GET', '/api/crews'));
  for (const [m, u] of [['POST', '/api/crews'], ['POST', '/api/project'], ['GET', '/api/project'], ['POST', '/api/settings']]) assert.ok(!A.agentEndpoint(m, u), `${m} ${u}`);
  // the page's job picker only offers jobs the server validates, and its quick actions exist
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, 'public/legacy.html'), 'utf8');
  const picker = /const PICKER = \[([^\]]*)\]/.exec(html);
  assert.ok(picker, 'job picker list');
  for (const t of picker[1].match(/'(\w+)'/g).map((q) => q.slice(1, -1))) assert.ok(VALIDATE[t], `picker offers ${t}`);
}
// pathcache.js: one Block per position inside the window, a fresh one after it.
{
  const {cacheGetBlock, WINDOW_MS} = require('./pathcache');
  let calls = 0;
  let t = 1000;
  const mv = cacheGetBlock({getBlock: (pos, dx, dy, dz) => ({n: ++calls, y: pos ? pos.y + dy : null})}, () => t);
  const a = mv.getBlock({x: 1, y: 2, z: 3}, 0, 1, 0);
  assert.strictEqual(mv.getBlock({x: 1, y: 3, z: 3}, 0, 0, 0), a, 'same absolute position, same block');
  assert.notStrictEqual(mv.getBlock({x: 1, y: 2, z: 3}, 0, 0, 0), a);
  t += WINDOW_MS + 1;
  assert.notStrictEqual(mv.getBlock({x: 1, y: 2, z: 3}, 0, 1, 0), a, 'expired');
  assert.strictEqual(calls, 3);
  assert.strictEqual(mv.getBlock(null, 0, 0, 0).n, 4, 'no position: not cached');
  let ver = 0; // a block update inside the window: the next ask is fresh (air -> water must not be cached)
  const mv2 = cacheGetBlock({getBlock: () => ({n: ++calls})}, () => t, () => ver);
  const b = mv2.getBlock({x: 1, y: 2, z: 3}, 0, 0, 0);
  assert.strictEqual(mv2.getBlock({x: 1, y: 2, z: 3}, 0, 0, 0), b);
  ver++;
  assert.notStrictEqual(mv2.getBlock({x: 1, y: 2, z: 3}, 0, 0, 0), b, 'block update empties the cache');
}
// Paper refuses a position whose box touches a block face exactly, so every
// horizontal collision must end a hair short (physicsfix.js).
{
  const AABB = require('prismarine-physics/lib/aabb');
  const {GAP} = require('./physicsfix');
  const wall = new AABB(-5, 58, -5, -4, 59, -4);
  const player = (x) => new AABB(x - 0.3, 58, -5, x + 0.3, 59.8, -4.4);
  const stop = wall.computeOffsetX(player(-3.5), -1); // would end flush at x=-3.7
  assert.ok(Math.abs(stop - -0.2) < 2 * GAP && stop > -0.2, `gap kept, got ${stop}`);
  assert.strictEqual(wall.computeOffsetX(player(-3.7), -1), 0); // already flush: stay
  assert.strictEqual(wall.computeOffsetX(player(-3.7 + GAP / 2), -1), 0); // inside the margin: stay
  assert.strictEqual(wall.computeOffsetX(player(-3.5), -0.1), -0.1); // free move untouched
  assert.strictEqual(wall.computeOffsetX(player(-3.5), 0.5), 0.5); // moving away untouched
  const zwall = new AABB(-5, 58, -5, -4, 59, -4);
  const zp = (z) => new AABB(-4.8, 58, z - 0.3, -4.2, 59.8, z + 0.3);
  assert.ok(zwall.computeOffsetZ(zp(-3.5), -1) > -0.2 && zwall.computeOffsetZ(zp(-3.5), -1) < -0.2 + 2 * GAP);
}
// ---- debug trace + /api/debug ----
{
  const {BotTrace} = require('./debug');
  let now = 1000000;
  const tr = new BotTrace(() => now);
  tr.sample({x: 1, y: 64, z: 2});
  now += 10000; tr.sample({x: 2.123456, y: 64, z: 3});
  tr.correction(); now += 1000; tr.correction();
  now += 25000; // the first sample is 36 s old, the corrections 26 s / 25 s
  tr.setError('boom');
  let s = tr.snapshot();
  assert.deepStrictEqual(s.positions, [{agoS: 26, x: 2.12, y: 64, z: 3}]); // 30 s window, 2 decimals
  assert.deepStrictEqual(s.corrections, {total: 2, last30s: 2, lastAgoS: 25});
  assert.deepStrictEqual(s.lastError, {message: 'boom', agoS: 0});
  now += 6000; // corrections age out of the window, the total stays
  s = tr.snapshot();
  assert.deepStrictEqual(s.corrections, {total: 2, last30s: 0, lastAgoS: 31});
  assert.strictEqual(tr.recentCorrections(), 0);
  tr.setError('');
  assert.strictEqual(tr.snapshot().lastError, null);

  // offline runner: nothing live, still a full shape
  const off = new BotRunner('bot1', {host: 'x', port: 1, log: () => {}, world: null});
  off.lastError = 'kicked: test';
  let d = off.debug();
  assert.strictEqual(d.online, false);
  assert.strictEqual(d.pos, null);
  assert.strictEqual(d.physics, null);
  assert.strictEqual(d.pathfinder, null);
  assert.strictEqual(d.job, null);
  assert.strictEqual(d.lastError.message, 'kicked: test');
  assert.strictEqual(off.lastError, 'kicked: test'); // accessor keeps working for the old callers
  assert.strictEqual(off.snapshot().pullbacks, 0);

  // online runner with a stub bot: job step, pathfinder, physics, controls
  class GoalNear {}
  const on = new BotRunner('bot2', {host: 'x', port: 1, log: () => {}, world: null});
  on.online = true;
  on.bot = {
    entity: {position: {x: 1.234, y: 60, z: -3.5}, velocity: {x: 0, y: -0.0784, z: 0}, onGround: true, isCollidedHorizontally: true},
    game: {dimension: 'minecraft:overworld'},
    controlState: {forward: true, jump: false, back: false},
    pathfinder: {isMoving: () => true, isMining: () => false, isBuilding: () => false, goal: new GoalNear()},
  };
  on.current = {id: 3, type: 'goto', args: {x: 1, y: 2, z: 3}, status: 'running', progress: '12 blocks', startedAt: Date.now() - 2500};
  on.queue = [{id: 4, type: 'say', args: {text: 'hi'}}];
  on.trace.sample(on.bot.entity.position);
  on.trace.correction();
  d = on.debug();
  assert.deepStrictEqual(d.pos, [1.23, 60, -3.5]);
  assert.strictEqual(d.dimension, 'overworld');
  assert.deepStrictEqual(d.physics, {onGround: true, collidedHorizontally: true, velocity: [0, -0.078, 0], controls: ['forward'], air: null, inWater: false});
  assert.deepStrictEqual(d.pathfinder, {moving: true, mining: false, building: false, goal: 'GoalNear'});
  assert.strictEqual(d.job.type, 'goto');
  assert.strictEqual(d.job.progress, '12 blocks');
  assert.ok(d.job.runningS >= 2.4 && d.job.runningS < 4, String(d.job.runningS));
  assert.deepStrictEqual(d.queue, ['say hi']);
  assert.strictEqual(d.corrections.last30s, 1);
  assert.strictEqual(d.positions.length, 1);
  assert.doesNotThrow(() => JSON.stringify(d));
}

// GET /api/debug end to end: start the real server, hit it with and without a tailscale login.
{ // 3D map (voxels.js): the box is bounded and ordered; only blocks that touch something see-through are sent
  const V = require('./voxels');
  const ok = {x1: 5, y1: 0, z1: 5, x2: 1, y2: 3, z2: 1};
  assert.deepStrictEqual(V.parseBox(ok), {x1: 1, y1: 0, z1: 1, x2: 5, y2: 3, z2: 5});
  assert.deepStrictEqual(V.parseBox({...ok, x1: '5'}).x2, 5);
  for (const bad of [{x1: 'a'}, {x1: 1.5}, {x1: ''}, {y1: -65}, {y2: 320}, {x1: 100, x2: 0}, {y1: -64, y2: 150, x1: 0, x2: 79, z1: 0, z2: 79}]) assert.throws(() => V.parseBox({...ok, ...bad}), bad.y1 === -64 ? /box too big/ : undefined, JSON.stringify(bad));
  assert.throws(() => V.parseBox({...ok, x1: undefined}), /x1/);
  // a 3x3x3 stone cube in air with a water cell on top, a glass cell beside it, a torch and an unloaded column
  const m = (x, y, z) => {
    if (x === 9) return null;
    if (x >= 0 && x <= 2 && y >= 0 && y <= 2 && z >= 0 && z <= 2) return 'stone';
    if (x === 1 && y === 3 && z === 1) return 'water';
    if (x === 3 && y === 1 && z === 1) return 'glass';
    if (x === 1 && y === 3 && z === 2) return 'torch';
    return 'air';
  };
  const r = V.collect({x1: 0, y1: 0, z1: 0, x2: 2, y2: 3, z2: 2}, m);
  const of = (n) => r.blocks.filter((b) => r.names[b[3]] === n);
  assert.strictEqual(of('stone').length, 26, 'the buried middle of the cube is left out');
  assert.ok(!of('stone').some((b) => b[0] === 1 && b[1] === 1 && b[2] === 1));
  assert.strictEqual(of('water').length, 1, 'a fluid shown where it touches air');
  assert.strictEqual(of('torch').length + of('air').length, 0, 'air and torches are not drawn');
  assert.strictEqual(r.unloaded, 0);
  const g = V.collect({x1: 0, y1: 1, z1: 1, x2: 4, y2: 1, z2: 1}, m);
  assert.strictEqual(g.blocks.filter((b) => g.names[b[3]] === 'glass').length, 1, 'glass is drawn');
  const u = V.collect({x1: 8, y1: 0, z1: 0, x2: 9, y2: 0, z2: 0}, m);
  assert.strictEqual(u.unloaded, 1, 'unloaded cells are counted, never invented');
  // a fluid body shows only its surface; a block hidden by an unloaded neighbour is not "visible" through it
  const sea = V.collect({x1: 0, y1: 0, z1: 0, x2: 2, y2: 2, z2: 2}, (x, y) => (y < 2 ? 'water' : 'air'));
  assert.ok(sea.blocks.every((b) => b[1] === 1) && sea.blocks.length === 9);
  // surroundings: the top visible block per column; plants skipped, water kept, unloaded columns skipped and counted
  assert.deepStrictEqual(V.parseSurface({x1: '5', z1: 5, x2: 1, z2: 1}), {x1: 1, z1: 1, x2: 5, z2: 5});
  assert.doesNotThrow(() => V.parseSurface({x1: 0, z1: 0, x2: 159, z2: 159}));
  for (const bad of [{x1: 'a'}, {x1: 1.5}, {z2: ''}, {x2: 160}, {z2: 160}]) assert.throws(() => V.parseSurface({x1: 0, z1: 0, x2: 1, z2: 1, ...bad}), undefined, JSON.stringify(bad));
  const sf = V.surface({x1: 0, z1: 0, x2: 3, z2: 0}, (x, y) => x === 3 ? null : x === 2 ? (y > 10 ? 'air' : 'water') : y > 20 ? 'air' : y === 20 ? 'short_grass' : y > 5 ? 'stone' : 'bedrock');
  assert.deepStrictEqual(sf.cols.map((c) => [c[0], c[1], sf.names[c[3]]]), [[0, 19, 'stone'], [1, 19, 'stone'], [2, 10, 'water']]);
  assert.strictEqual(sf.unloaded, 1);
}
(async () => { // the async drivers (what the server uses) give the same answers and really hand control back
  const V = require('./voxels');
  let turns = 0; const t = setInterval(() => turns++, 0);
  const at = (x, y, z) => (y < 30 ? 'stone' : 'air');
  const box = {x1: 0, z1: 0, x2: 59, z2: 59};
  assert.deepStrictEqual(await V.surfaceAsync(box, at), V.surface(box, at));
  const b3 = {x1: 0, y1: 0, z1: 0, x2: 39, y2: 39, z2: 39};
  assert.deepStrictEqual(await V.collectAsync(b3, at), V.collect(b3, at));
  clearInterval(t); assert.ok(turns > 0, 'the event loop got turns during the read');
})().catch((e) => { console.error(e); process.exit(1); });
(async () => {
  const {spawn} = require('node:child_process');
  const net = require('node:net');
  const port = await new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  // fake BlueMap: one tile, records every path asked for
  const asked = [];
  const bm = require('node:http').createServer((q, s) => { asked.push(q.url); if (q.url === '/maps/world/tiles/1/x-1/z0.png') { s.writeHead(200); s.end('PNGDATA'); } else { s.writeHead(404); s.end(); } });
  await new Promise((res) => bm.listen(0, '127.0.0.1', res));
  const child = spawn(process.execPath, [require('node:path').join(__dirname, 'server.js')], {
    env: {PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', BOT_NAMES: 'bot1,bot2', WORKER_PORT: String(port + 1 < 65535 ? port + 1 : port - 1), WORKER_TOKEN: 'c0ffee11'.repeat(5), DASHBOARD_PORT: String(port), DASHBOARD_HOST: '127.0.0.1', ALLOWED_TS_LOGINS: 'a@github', MC_HOST: '127.0.0.1', MC_PORT: '1', BOT_PASSWORD_SEED: 'test', BLUEMAP_URL: `http://127.0.0.1:${bm.address().port}`},
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('server did not start')), 8000);
      child.stdout.on('data', (b) => { if (String(b).includes('listening')) { clearTimeout(to); res(); } });
      child.on('exit', (c) => rej(new Error(`server exited early (${c})`)));
    });
    const base = `http://127.0.0.1:${port}/api/debug`;
    assert.strictEqual((await fetch(base)).status, 403, 'no login -> 403');
    assert.strictEqual((await fetch(base, {headers: {'tailscale-user-login': 'evil@github'}})).status, 403);
    const r = await fetch(base, {headers: {'tailscale-user-login': 'a@github'}});
    assert.strictEqual(r.status, 200);
    assert.ok(/json/.test(r.headers.get('content-type')));
    const j = await r.json();
    assert.strictEqual(j.windowS, 30);
    assert.ok(!Number.isNaN(Date.parse(j.generatedAt)));
    assert.deepStrictEqual(j.bots.map((b) => b.name), ['bot1', 'bot2']);
    for (const b of j.bots) {
      assert.strictEqual(b.online, false);
      assert.deepStrictEqual(Object.keys(b.corrections).sort(), ['last30s', 'lastAgoS', 'total']);
      assert.deepStrictEqual(b.claims, {granted: 0, refused: 0, timedOut: 0});
      assert.ok(Array.isArray(b.positions) && Array.isArray(b.queue));
    }
    assert.strictEqual((await fetch(base, {method: 'POST', headers: {'tailscale-user-login': 'a@github'}})).status, 404);
    // the hub inside the real server: a worker joins, "all" reaches it, and an absent worker never blocks a Stop
    const wport = port + 1 < 65535 ? port + 1 : port - 1;
    const WebSocket = require('ws');
    const post = (body) => fetch(`http://127.0.0.1:${port}/api/job`, {method: 'POST', headers: {'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, 'tailscale-user-login': 'a@github'}, body: JSON.stringify(body)});
    const state = async () => (await (await fetch(`http://127.0.0.1:${port}/api/state`, {headers: {'tailscale-user-login': 'a@github'}})).json()).bots;
    const wsOpen = (headers) => new Promise((res, rej) => { const ws = new WebSocket(`ws://127.0.0.1:${wport}/worker`, {headers}); ws.on('open', () => res(ws)); ws.on('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`))); ws.on('error', () => {}); });
    await assert.rejects(wsOpen({}), /401/);
    const wk = await wsOpen({Authorization: `Bearer ${'c0ffee11'.repeat(5)}`});
    const got = [];
    wk.on('message', (d) => got.push(JSON.parse(String(d))));
    wk.send(JSON.stringify({t: 'hello', v: 1, host: 'laptop', bots: ['bot5']}));
    wk.send(JSON.stringify({t: 'status', bots: [{name: 'bot5', online: true, pos: [1, 2, 3]}]}));
    const poll = async (f, what) => { for (let i = 0; i < 100; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`timed out: ${what}`); };
    const b5 = await poll(async () => (await state()).find((b) => b.name === 'bot5' && b.online), 'bot5 listed online');
    assert.deepStrictEqual([b5.host, b5.remote, b5.connected], ['laptop', true, true]);
    assert.strictEqual((await post({bots: 'all', type: 'stop'})).status, 200);
    await poll(() => got.find((m) => m.t === 'job' && m.type === 'stop'), 'stop reached the worker');
    assert.strictEqual((await post({bots: ['bot5'], type: 'goto', args: {x: 1, y: 2, z: 3}})).status, 200);
    // events: the worker's own (only for its bots, kinds and sizes cleaned) and the hub's "worker connected"
    wk.send(JSON.stringify({t: 'status', bots: [], events: [{bot: 'bot5', kind: 'done', text: 'finished: goto 1 2 3'}, {bot: 'bot1', kind: 'done', text: 'not my bot'}, {bot: 'bot5', kind: 'weird', text: 'x'.repeat(500)}, 7]}));
    const ev = await poll(async () => { const j = await (await fetch(`http://127.0.0.1:${port}/api/events?since=0`, {headers: {'tailscale-user-login': 'a@github'}})).json(); return j.events.length >= 3 && j; }, 'events arrived');
    assert.deepStrictEqual(ev.events.map((e) => [e.bot, e.kind]), [['bot5', 'hub'], ['bot5', 'done'], ['bot5', 'info']]);
    assert.strictEqual(ev.events[2].text.length, 200);
    assert.strictEqual(ev.lastId, ev.events.at(-1).id);
    const after = await (await fetch(`http://127.0.0.1:${port}/api/events?since=${ev.lastId}`, {headers: {'tailscale-user-login': 'a@github'}})).json();
    assert.deepStrictEqual(after.events, []);
    // the page may only run its own two inline blocks and the app's own files (the vendored three.js)
    const csp = (await fetch(`http://127.0.0.1:${port}/`, {headers: {'tailscale-user-login': 'a@github'}})).headers.get('content-security-policy');
    assert.match(csp, /default-src 'none'; script-src 'self' 'sha256-[\w+/=]{44}'; style-src 'sha256-[\w+/=]{44}'; connect-src 'self'/);
    // the 3D map: human path only, bad boxes refused, the vendored script served
    assert.strictEqual((await fetch(`http://127.0.0.1:${port}/api/voxels?x1=0&y1=0&z1=0&x2=500&y2=1&z2=1`, {headers: {'tailscale-user-login': 'a@github'}})).status, 400);
    assert.strictEqual((await fetch(`http://127.0.0.1:${port}/api/voxels?x1=0&y1=0&z1=0&x2=1&y2=1&z2=1`, {headers: {'tailscale-user-login': 'a@github'}})).status, 409, 'no bot online to read from');
    assert.match(await (await fetch(`http://127.0.0.1:${port}/vendor/three.min.js`, {headers: {'tailscale-user-login': 'a@github'}})).text(), /Three\.js Authors/);
    // a supply marker replaces the configured supply chest for everyone
    const placesPost = (body, origin = `http://127.0.0.1:${port}`) => fetch(`http://127.0.0.1:${port}/api/places`, {method: 'POST', headers: {'content-type': 'application/json', origin, 'tailscale-user-login': 'a@github'}, body: JSON.stringify(body)});
    assert.strictEqual((await placesPost({action: 'set', place: {name: 'Main', kind: 'supply', x: 5, y: 64, z: 6}}, 'http://evil.example')).status, 403, 'cross-origin refused');
    const pr = await placesPost({action: 'set', place: {name: 'Main', kind: 'supply', x: 5, y: 64, z: 6}});
    assert.deepStrictEqual([pr.status, (await pr.json()).supplyChest], [200, {x: 5, y: 64, z: 6}]);
    const full = await (await fetch(`http://127.0.0.1:${port}/api/state`, {headers: {'tailscale-user-login': 'a@github'}})).json();
    assert.deepStrictEqual([full.supplyChest, full.places.length], [{x: 5, y: 64, z: 6}, 1 + 7]); // the marker plus the 7 seeded zones
    assert.strictEqual((await placesPost({action: 'set', place: {name: 'Bad', kind: 'nope', x: 0, y: 0, z: 0}})).status, 400);

    // map tiles: proxied from BlueMap; anything else never reaches it
    const tileUrl = (pth) => fetch(`http://127.0.0.1:${port}${pth}`, {headers: {'tailscale-user-login': 'a@github'}});
    const tl = await tileUrl('/api/tile/world/1/x-1/z0.png');
    assert.deepStrictEqual([tl.status, tl.headers.get('content-type'), await tl.text()], [200, 'image/png', 'PNGDATA']);
    assert.strictEqual((await tileUrl('/api/tile/world/1/x9/z9.png')).status, 404, 'missing tile');
    for (const bad of ['/api/tile/evil/1/x0/z0.png', '/api/tile/world/7/x0/z0.png', '/api/tile/world/1/x0/z0.png%2F..%2F..%2Fsettings.json']) assert.strictEqual((await tileUrl(bad)).status, 404, bad);
    assert.ok(asked.filter((u) => u.includes('/tiles/')).every((u) => /^\/maps\/world\/tiles\/1\/x-?\d+\/z-?\d+\.png$/.test(u)), asked.join());
    bm.close();
    wk.close();
    const gone = await poll(async () => (await state()).find((b) => b.name === 'bot5' && !b.connected), 'bot5 offline');
    assert.deepStrictEqual([gone.online, gone.host, gone.lastSeen > 0], [false, 'laptop', true]);
    assert.strictEqual((await post({bots: 'all', type: 'stop'})).status, 200, 'an absent worker does not break Stop for all');
    const named = await post({bots: ['bot5'], type: 'stop'});
    assert.strictEqual(named.status, 400);
    assert.match((await named.json()).error, /bot5.*offline/);
    assert.strictEqual((await fetch(`http://127.0.0.1:${wport}/api/state`)).status, 404, 'the worker port serves no dashboard');
  } finally {
    child.kill('SIGKILL');
  }
})();
// ---- hub: reservations, remote workers, worker client ----
{
  const {WorldModel} = require('./world');
  const w = new WorldModel();
  assert.ok(w.claim('bot1', 'overworld:1,2,3') && w.claim('bot1', 'overworld:1,2,4') && !w.claim('bot2', 'overworld:1,2,3'));
  w.releaseAll('bot1');
  assert.strictEqual(w.claims.size, 0);
  assert.strictEqual(w.unreachable, false);
  assert.ok(w.claim('bot2', 'overworld:1,2,3'));

  const {loadWorkerConfig, loadConfig: lc} = require('./config');
  const env = {HUB_URL: 'wss://bandit-lab.example.ts.net:8446/worker', HUB_TOKEN: 'x'.repeat(40), MC_HOST: '100.1.1.1', BOT_PASSWORD_SEED: 's'};
  const wc = loadWorkerConfig(env, ['bot5', 'bot6']);
  assert.deepStrictEqual([wc.names, wc.mcHost, wc.mcPort], [['bot5', 'bot6'], '100.1.1.1', 25565]);
  for (const bad of [[], ['bot5', 'bot5'], ['bot1000'], ['--help'], ['Bot5']]) assert.throws(() => loadWorkerConfig(env, bad), JSON.stringify(bad));
  assert.throws(() => loadWorkerConfig({...env, HUB_URL: 'http://x/worker'}, ['bot5']));
  assert.throws(() => loadWorkerConfig({...env, HUB_URL: 'ws://evil.example/worker'}, ['bot5']));
  assert.doesNotThrow(() => loadWorkerConfig({...env, HUB_URL: 'ws://127.0.0.1:9/worker'}, ['bot5']));
  assert.throws(() => loadWorkerConfig({...env, HUB_TOKEN: ''}, ['bot5']));
  const tok = 'a1b2c3d4'.repeat(8);
  assert.strictEqual(lc({BOT_NAMES: 'bot1', WORKER_PORT: '8096', WORKER_TOKEN: tok}).workerPort, 8096);
  assert.throws(() => lc({BOT_NAMES: 'bot1', WORKER_PORT: '8096'}), 'port without token');
  assert.throws(() => lc({BOT_NAMES: 'bot1', WORKER_TOKEN: tok}), 'token without port');
  assert.throws(() => lc({BOT_NAMES: 'bot1', WORKER_PORT: '8095', WORKER_TOKEN: tok}), 'same port as the dashboard');
  assert.throws(() => lc({BOT_NAMES: 'bot1', WORKER_PORT: '8096', WORKER_TOKEN: 'short'}));
  assert.strictEqual(lc({BOT_NAMES: 'bot1'}).workerToken, '');
}

(async () => {
  const WebSocket = require('ws');
  const net = require('node:net');
  const {WorldModel} = require('./world');
  const {Hub, createWorkerServer, RemoteRunner} = require('./hub');
  const {RemoteWorld, HubClient} = require('./hubclient');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, what, ms = 10000) => {
    for (let t = 0; t < ms; t += 20) {
      const v = await f();
      if (v) return v;
      await sleep(20);
    }
    throw new Error(`timed out: ${what}`);
  };
  const port = await new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  const token = 'f00dcafe'.repeat(6);
  const world = new WorldModel();
  const labBot = {name: 'bot1', start() {}, shutdown() {}, snapshot: () => ({name: 'bot1', online: true}), debug: () => ({}), enqueue() {}};
  const runners = new Map([['bot1', labBot]]);
  const hubSettings = new (require('./settings').Settings)('');
  const hub = new Hub({world, runners, token, log: () => {}, protectedAreas: [[1, 2, 3, 4]], supplyChest: {x: 1, y: 2, z: 3}, settings: hubSettings});
  const server = createWorkerServer(hub);
  await new Promise((res) => server.listen(port, '127.0.0.1', res));
  const url = `ws://127.0.0.1:${port}/worker`;

  // a worker as a raw websocket, to look at the wire
  const open = (headers) => new Promise((res, rej) => {
    const ws = new WebSocket(url, {headers});
    const msgs = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
    ws.on('open', () => res({ws, msgs, send: (m) => ws.send(JSON.stringify(m)), closed: new Promise((r) => ws.on('close', (c) => r(c)))}));
    ws.on('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`)));
    ws.on('error', () => {});
  });
  const rejects = async (p, re) => { try { await p; } catch (e) { return assert.match(e.message, re); } assert.fail('should have been refused'); };

  try {
    // admission: token required, nothing but /worker is served
    await rejects(open({}), /401/);
    await rejects(open({Authorization: 'Bearer wrong' + token}), /401/);
    await rejects(open({Authorization: `Basic ${token}`}), /401/);
    await rejects(new Promise((res, rej) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {headers: {Authorization: `Bearer ${token}`}}); ws.on('open', res); ws.on('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`))); ws.on('error', () => {}); }), /404/);
    const plain = await fetch(`http://127.0.0.1:${port}/api/state`);
    assert.strictEqual(plain.status, 404, 'no dashboard routes on the worker port');
    const auth = {Authorization: `Bearer ${token}`};
    const W1 = 'a1'.repeat(16), W2 = 'b2'.repeat(16); // two workers' ids (hubclient derives them from the login seed)

    // a worker may not take over the lab's bots, nor send anything before hello
    let a = await open(auth);
    a.send({t: 'hello', v: 1, host: 'laptop', bots: ['bot1']});
    await until(() => a.msgs.find((m) => m.t === 'error'), 'lab bot refused');
    assert.match(a.msgs.find((m) => m.t === 'error').message, /bot1 run in the lab/);
    await a.closed;
    a = await open(auth);
    a.send({t: 'status', bots: []});
    assert.strictEqual((await a.closed), 1008);
    a = await open(auth);
    a.send({t: 'hello', v: 99, host: 'laptop', bots: ['bot5']});
    await a.closed;
    assert.ok(!runners.has('bot5'));

    // a proper worker
    a = await open(auth);
    a.send({t: 'hello', v: 1, host: 'laptop', wid: W1, bots: ['bot5']});
    const welcome = await until(() => a.msgs.find((m) => m.t === 'welcome'), 'welcome');
    assert.deepStrictEqual([welcome.protectedAreas, welcome.supplyChest], [[[1, 2, 3, 4]], {x: 1, y: 2, z: 3}]);
    const r5 = runners.get('bot5');
    assert.ok(r5 instanceof RemoteRunner);
    assert.strictEqual(r5.snapshot().online, false, 'not online until the bot reports in');
    a.send({t: 'status', bots: [
      {name: 'bot5', online: true, health: 18, food: 'lots', pos: [1, 64, 3], dimension: 'overworld', job: {label: 'mine stone 3', progress: '1/3'}, queue: ['say hi'], inventory: Array(500).fill('x'.repeat(500)), lastError: 'e'.repeat(5000), pullbacks: 3, debug: {pos: [1, 64, 3], corrections: {total: 7, last30s: 2, lastAgoS: 1.5}, claims: {granted: 4, refused: -1, timedOut: 'x', evil: 9}, positions: [{agoS: 1, x: 1, y: 64, z: 3}], job: {id: 1, type: 'mine', args: {block: 'stone', evil: {a: 1}}, status: 'running', progress: '1/3', runningS: 2}}},
      {name: 'bot1', online: true, health: 1}, // not this worker's bot: ignored
      {name: 'bot9', online: true}, // not announced: ignored
    ]});
    await until(() => r5.snapshot().online, 'bot5 online');
    const s5 = r5.snapshot();
    assert.strictEqual(s5.host, 'laptop');
    assert.strictEqual(s5.remote, true);
    assert.deepStrictEqual([s5.health, s5.food, s5.pos, s5.pullbacks], [18, null, [1, 64, 3], 3]);
    assert.strictEqual(s5.inventory.length, 80);
    assert.ok(s5.inventory.every((x) => x.length <= 60) && s5.lastError.length === 300);
    assert.ok(s5.lastSeen > 0);
    assert.ok(!runners.has('bot9') && runners.get('bot1') === labBot);
    const d5 = r5.debug();
    assert.deepStrictEqual(d5.corrections, {total: 7, last30s: 2, lastAgoS: 1.5});
    assert.deepStrictEqual(d5.claims, {granted: 4, refused: 0, timedOut: 0}, 'claim counters are sanitised to non-negative ints, unknown keys dropped');
    assert.strictEqual(d5.job.args.evil, '[object Object]'.slice(0, 200));
    assert.doesNotThrow(() => JSON.stringify([s5, d5]));
    assert.deepStrictEqual(r5.kept, [], 'no kept jobs reported yet');
    // kept jobs: only the long job types, re-validated; bad entries and over-long lists are dropped
    a.send({t: 'status', bots: [{name: 'bot5', online: true, kept: [
      {type: 'say', args: {text: 'hi'}}, {type: 'mine', args: {block: 'stone', count: 'many'}}, 'junk', null,
      {type: 'shift', args: {block: 'logs', x: 1, y: 64, z: 1, evil: 1}}, {type: 'mine', args: {block: 'stone', count: 3}},
      ...Array(40).fill({type: 'chop', args: {count: 2}}),
    ]}]});
    await until(() => r5.kept.length, 'kept jobs reported');
    assert.deepStrictEqual(r5.kept.slice(0, 2).map((j) => j.type), ['shift', 'mine']);
    assert.ok(!('evil' in r5.kept[0].args) && r5.kept.length <= 20);

    // jobs from the dashboard go to the worker, validated on the hub first
    r5.enqueue('goto', {x: '1', y: 2, z: 3}, {replace: true});
    r5.enqueue('stop');
    const jobs = await until(() => a.msgs.filter((m) => m.t === 'job').length === 2 && a.msgs.filter((m) => m.t === 'job'), 'jobs forwarded');
    assert.deepStrictEqual(jobs[0], {t: 'job', bot: 'bot5', type: 'goto', args: {x: 1, y: 2, z: 3}, replace: true});
    assert.deepStrictEqual([jobs[1].type, jobs[1].replace], ['stop', false]);
    assert.throws(() => r5.enqueue('say', {text: '/op me'}));
    assert.throws(() => r5.enqueue('format-disk', {}));
    assert.strictEqual(a.msgs.filter((m) => m.t === 'job').length, 2, 'rejected jobs never reach the worker');

    // reservations: the hub is the only authority
    assert.ok(world.claim('bot1', 'overworld:5,60,5')); // a lab bot holds this block
    const ask = async (key, by = 'bot5') => {
      const id = Math.floor(Math.random() * 1e6);
      a.send({t: 'claim', id, key, by});
      return (await until(() => a.msgs.find((m) => m.t === 'claim_result' && m.id === id), 'claim_result')).ok;
    };
    assert.strictEqual(await ask('overworld:5,60,5'), false, 'a block a lab bot holds is refused');
    assert.strictEqual(await ask('overworld:6,60,5'), true);
    assert.ok(world.claimedByOther('bot1', 'overworld:6,60,5'), 'lab bots see the worker claim');
    assert.strictEqual(await ask('overworld:7,60,5', 'bot1'), false, 'a worker cannot claim for a lab bot');
    assert.strictEqual(await ask('not a key'), false);
    for (let i = 0; i < 12; i++) await ask(`overworld:${10 + i},60,5`);
    assert.ok([...world.claims.values()].filter((c) => c.by === 'bot5').length <= 8, 'claims per bot are capped');
    a.send({t: 'release', key: 'overworld:6,60,5', by: 'bot5'});
    await until(() => !world.claims.has('overworld:6,60,5'), 'release');
    // a production step is a key too: bot2 on worker-2 never got one and waited for good (main server 2026-10-19)
    assert.strictEqual(await ask('produce:craft:stone_bricks'), true);
    assert.ok(world.claimedByOther('bot1', 'produce:craft:stone_bricks'), 'the lab bots see the step taken');
    assert.strictEqual(await ask('produce:format:disk'), false);
    a.send({t: 'release', key: 'produce:craft:stone_bricks', by: 'bot5'});
    await until(() => !world.claims.has('produce:craft:stone_bricks'), 'release a step');

    // observations and the picture sent back
    a.send({t: 'observe', mobs: [{id: 77, type: 'zombie', x: 1, y: 2, z: 3, dim: 'overworld', by: 'bot5'}, {id: 'x', type: 'zombie'}], blocks: [{type: 'chest', x: 4, y: 5, z: 6, dim: 'overworld', by: 'bot5'}], gone: []});
    await until(() => world.mobs.has('overworld:77') && world.blocks.size === 1, 'observations');
    assert.strictEqual(world.mobs.size, 1);
    hub.broadcastWorld();
    const wm = await until(() => a.msgs.find((m) => m.t === 'world'), 'world broadcast');
    assert.ok(wm.mobs.some((m) => m.id === 77) && wm.claims.some((c) => c.by === 'bot1'));

    // the worker goes away: bot5 stays listed as offline with its last-seen, claims are freed
    const seen = r5.snapshot().lastSeen;
    assert.ok(await ask('overworld:30,60,5'));
    a.ws.close();
    await until(() => !r5.snapshot().connected, 'offline');
    const off = r5.snapshot();
    assert.deepStrictEqual([off.online, off.host, off.lastSeen, off.job, off.queue], [false, 'laptop', seen, null, []]);
    assert.ok(![...world.claims.values()].some((c) => c.by === 'bot5'), 'claims of a gone worker are released');
    assert.throws(() => r5.enqueue('goto', {x: 1, y: 2, z: 3}), /offline/);

    // a reconnect replaces a stale connection (same worker: same wid, whatever its host label says)
    const old = await open(auth);
    old.send({t: 'hello', v: 1, host: 'laptop', wid: W1, bots: ['bot5']});
    await until(() => old.msgs.find((m) => m.t === 'welcome'), 'welcome 1');
    const fresh = await open(auth);
    fresh.send({t: 'hello', v: 1, host: 'laptop2', wid: W1, bots: ['bot5']});
    await until(() => fresh.msgs.find((m) => m.t === 'welcome'), 'welcome 2');
    assert.strictEqual(await old.closed, 4001);
    assert.strictEqual(r5.snapshot().connected, true, 'the new connection stays owner');
    assert.strictEqual(r5.snapshot().host, 'laptop2');
    fresh.ws.close();
    await until(() => !r5.snapshot().connected, 'offline again');

    // a replaced connection must not keep acting for the bot it lost
    {
      const o = await open(auth);
      o.send({t: 'hello', v: 1, host: 'a', wid: W1, bots: ['bot8']});
      await until(() => o.msgs.find((m) => m.t === 'welcome'), 'welcome old');
      const n = await open(auth);
      n.send({t: 'hello', v: 1, host: 'b', wid: W1, bots: ['bot8']});
      await until(() => n.msgs.find((m) => m.t === 'welcome'), 'welcome new');
      o.send({t: 'claim', id: 1, key: 'overworld:70,60,5', by: 'bot8'});
      o.send({t: 'ping'});
      await sleep(300);
      assert.ok(!world.claims.has('overworld:70,60,5'), 'a replaced connection cannot claim');
      n.ws.close();
      await until(() => !runners.get('bot8').snapshot().connected, 'bot8 offline');
    }

    // bot names belong to the worker that first announced them (R2-6)
    {
      const hello = async (wid, host, bots) => {
        const c = await open(auth);
        c.send({t: 'hello', v: 1, host, ...(wid ? {wid} : {}), bots});
        return c;
      };
      const welcomed = (c, what) => until(() => c.msgs.find((m) => m.t === 'welcome'), what);
      const lab = await hello(W1, 'bandit-lab-worker', ['bot16', 'bot17']);
      await welcomed(lab, 'lab worker');
      // another credential holder can neither announce nor replace them, nor the laptop's bot5
      for (const names of [['bot16'], ['bot16', 'bot21'], ['bot5'], ['bot17', 'bot5']]) {
        const evil = await hello(W2, 'bandit-lab-worker', names);
        assert.strictEqual(await evil.closed, 4003, names.join());
        assert.match(evil.msgs.find((m) => m.t === 'error').message, /taken by another worker/);
        assert.ok(runners.get('bot16').snapshot().connected, 'the owner stays connected');
        assert.ok(runners.get('bot16').conn.bots.has('bot16'));
      }
      assert.ok(!runners.has('bot21'), 'a refused hello binds and creates nothing');
      // the same worker (same id, whatever its label) takes its names back and replaces the stale socket
      const again = await hello(W1, 'renamed-host', ['bot16', 'bot17']);
      await welcomed(again, 'owner again');
      assert.strictEqual(await lab.closed, 4001);
      // a free name goes to whoever asks first; a worker without id is told apart by its host label
      const other = await hello(W2, 'laptop', ['bot21']);
      await welcomed(other, 'second worker, free name');
      const old1 = await hello(null, 'oldhost', ['bot22']);
      await welcomed(old1, 'worker without id');
      const old2 = await hello(null, 'elsewhere', ['bot22']);
      assert.strictEqual(await old2.closed, 4003);
      const old3 = await hello(W1, 'oldhost', ['bot22']);
      assert.strictEqual(await old3.closed, 4003, 'an id does not match a name bound by label');
      const old4 = await hello(null, 'oldhost', ['bot22']);
      await welcomed(old4, 'same label reconnects');
      assert.strictEqual(await old1.closed, 4001);
      for (const c of [again, other, old4]) c.ws.close();
      await until(() => !runners.get('bot16').snapshot().connected && !runners.get('bot22').snapshot().connected, 'all offline');
    }

    // a worker restarted alone: the hub queues its bots' KEEP jobs again once they are online and idle
    {
      const hello = async () => {
        const c = await open(auth);
        c.send({t: 'hello', v: 1, host: 'laptop', wid: W2, bots: ['bot20']});
        await until(() => c.msgs.find((m) => m.t === 'welcome'), 'welcome bot20');
        return c;
      };
      const keep = [{type: 'mine', args: {block: 'stone', count: 5}}];
      const status = (c, extra) => c.send({t: 'status', bots: [{name: 'bot20', ...extra}]});
      const jobs = (c) => c.msgs.filter((m) => m.t === 'job');
      let c = await hello();
      status(c, {online: true, job: {type: 'mine', label: 'mine stone 5'}, kept: keep});
      const r20 = runners.get('bot20');
      await until(() => r20.kept.length === 1, 'kept reported');
      c.ws.close(); // the worker is restarted
      await until(() => !r20.snapshot().connected, 'worker gone');
      c = await hello();
      status(c, {online: false, kept: []}); // the new process: not logged in yet, nothing queued
      await sleep(150);
      assert.strictEqual(r20.kept.length, 1, 'the old list is kept while the bot logs in');
      assert.strictEqual(jobs(c).length, 0);
      status(c, {online: true, kept: []});
      await until(() => jobs(c).length === 1, 'job queued again');
      assert.deepStrictEqual([jobs(c)[0].type, jobs(c)[0].args], ['mine', {block: 'stone', count: 5}]);
      assert.strictEqual(r20.kept.length, 1, 'saved until the worker reports it');
      status(c, {online: true, kept: []}); // not queued twice
      await sleep(150);
      assert.strictEqual(jobs(c).length, 1);
      // a plain reconnect (the worker never stopped) keeps the worker's own queue: nothing is sent
      status(c, {online: true, job: {type: 'mine', label: 'mine stone 5'}, kept: keep});
      await until(() => r20.kept.length === 1 && r20.snap.job, 'job running');
      c.ws.close();
      await until(() => !r20.snapshot().connected, 'blip');
      c = await hello();
      status(c, {online: true, job: {type: 'mine', label: 'mine stone 5'}, kept: keep});
      await sleep(150);
      assert.strictEqual(jobs(c).length, 0);
      // a stop forgets them; a bot that stays away past the window starts empty
      c.ws.close();
      await until(() => !r20.snapshot().connected, 'blip 2');
      c = await hello();
      const realNow = hub.now;
      hub.now = () => Date.now() + 6 * 60000;
      status(c, {online: true, kept: []});
      await until(() => r20.kept.length === 0, 'window over: adopt the worker list');
      assert.strictEqual(jobs(c).length, 0);
      hub.now = realNow;
      c.ws.close();
      await until(() => !r20.snapshot().connected, 'bot20 offline');
    }

    // a flooding worker is cut off
    {
      const f = await open(auth);
      f.send({t: 'hello', v: 1, host: 'flood', bots: ['bot9']});
      await until(() => f.msgs.find((m) => m.t === 'welcome'), 'welcome flood');
      for (let i = 0; i < 1000; i++) f.send({t: 'ping'});
      assert.strictEqual(await f.closed, 1008, 'message flood closes the connection');
    }

    // connections are capped (each costs memory before it has said hello)
    {
      const socks = [];
      let refused = false;
      for (let i = 0; i < 40 && !refused; i++) {
        try { socks.push(await open(auth)); } catch (e) { refused = /503/.test(e.message); if (!refused) throw e; }
      }
      assert.ok(refused, 'too many connections are refused with 503');
      for (const x of socks) x.ws.terminate();
      await until(() => hub.conns.size === 0, 'sockets closed');
    }

    // a worker with the wrong token keeps retrying with back-off and never gets a runner
    const badLogs = [];
    const bad = new HubClient({url, token: 'bad'.repeat(20), names: ['bot7'], hostLabel: 'lap', log: (w, m) => badLogs.push(m), makeRunner: () => assert.fail('no runner without a welcome')});
    bad.start();
    await until(() => badLogs.filter((l) => /refused.*401/.test(l)).length >= 2, 'refused twice (retrying)', 8000);
    assert.ok(bad.backoff >= 2000, `back-off grows: ${bad.backoff}`);
    bad.stop();
    assert.ok(!runners.has('bot7'));

    // guessing: after 20 wrong tokens in a minute the next wrong one is 429, but the real token still gets in
    for (let i = 0; i < 25; i++) await open({Authorization: `Bearer ${'x'.repeat(30 + i)}`}).catch(() => {});
    await rejects(open({Authorization: `Bearer ${'y'.repeat(40)}`}), /429/);
    (await open(auth)).ws.close(); // the real client below also connects while the window is full

    // the real client against the real hub (stub bots instead of a Minecraft login)
    const got = [];
    hubSettings.set('bot6', {defend: false, eatBelow: 10}); // chosen before the worker ever connected
    const stub = {name: 'bot6', started: false, current: null, queue: [], start() { this.started = true; }, shutdown() {}, snapshot: () => ({name: 'bot6', online: true, pos: [9, 9, 9], job: null, queue: [], inventory: [], pullbacks: 0}), debug: () => ({pos: [9, 9, 9]}), enqueue: (type, args, opts) => got.push([type, args, opts])};
    const logs = [];
    const client = new HubClient({url, token, names: ['bot6'], hostLabel: 'lap', log: (w, m) => logs.push(`${w}: ${m}`), makeRunner: () => stub});
    assert.strictEqual(client.world.unreachable, true, 'no reservations before the hub answered');
    assert.strictEqual(await client.world.claim('bot6', 'overworld:1,1,1'), false);
    client.start();
    const r6 = await until(() => runners.get('bot6')?.snapshot().online && runners.get('bot6'), 'worker bot online');
    assert.ok(stub.started);
    assert.strictEqual(client.world.unreachable, false);
    assert.strictEqual(r6.snapshot().host, 'lap');
    // settings: the stored ones arrive with the welcome, a change is forwarded, a bad frame is refused on the worker too
    assert.deepStrictEqual([stub.getSettings().defend, stub.getSettings().eatBelow, stub.getSettings().torches], [false, 10, true]);
    r6.pushSettings(hubSettings.set('bot6', {torches: false}));
    await until(() => stub.getSettings().torches === false, 'settings forwarded to the worker');
    assert.strictEqual(stub.getSettings().defend, false, 'earlier settings stay');
    client.handle({t: 'settings', bot: 'bot6', settings: {eatBelow: 99}});
    client.handle({t: 'settings', bot: 'bot7', settings: {eatBelow: 3}});
    client.handle({t: 'settings', bot: 'bot6', settings: {evil: 1, fightRange: 4}});
    assert.deepStrictEqual([stub.getSettings().eatBelow, stub.getSettings().fightRange, client.settings.get('bot7').eatBelow], [10, 4, 15], 'refused values and foreign bots change nothing, unknown keys are dropped');
    assert.ok(logs.some((l) => /bot6: settings from hub rejected/.test(l)));
    { // protected zones and the supply chest reach a runner that already exists (Codex R7-2): policy frame and every welcome
      const box = {x1: 1, z1: 1, x2: 5, z2: 5};
      client.handle({t: 'policy', protectedAreas: [box], supplyChest: {x: 7, y: 8, z: 9}});
      assert.deepStrictEqual([stub.protectedAreas, stub.supplyChest], [[box], {x: 7, y: 8, z: 9}]);
      client.handle({t: 'welcome', protectedAreas: [], supplyChest: null, settings: {}});
      assert.deepStrictEqual([stub.protectedAreas, stub.supplyChest], [[], null], 'a reconnect repairs it too');
      // the wheat field too: hungry worker bots get bread there (bots.js wheatFood); a bad box is dropped
      client.handle({t: 'policy', protectedAreas: [], supplyChest: null, wheatField: {x1: -254, z1: -242, x2: -262, z2: -250}});
      assert.deepStrictEqual(stub.wheatField, {x1: -262, z1: -250, x2: -254, z2: -242});
      client.handle({t: 'policy', protectedAreas: [], supplyChest: null, wheatField: {x1: 0, z1: 0, x2: 30, z2: 30}});
      assert.strictEqual(stub.wheatField, null);
      hub.protectedAreas.push(box); hub.broadcastPolicy();
      await until(() => stub.protectedAreas.length === 2, 'the hub broadcast reaches the connected worker');
      hub.protectedAreas.pop(); hub.broadcastPolicy();
      await until(() => stub.protectedAreas.length === 1, 'and the removal too');
    }
    // kept jobs: the worker reports its own list, the hub keeps it; Stop empties it at once
    stub.current = {type: 'shift', args: {block: 'logs', x: 1, y: 64, z: 1}};
    stub.queue = [{type: 'mine', args: {block: 'stone', count: 5}, collected: 2}, {type: 'say', args: {text: 'x'}}, {type: 'chop', args: {count: 4}, cancelled: true}];
    await until(() => r6.kept.length === 3, 'kept jobs reached the hub');
    assert.deepStrictEqual(r6.kept, [{type: 'shift', args: {block: 'logs', x: 1, y: 64, z: 1}}, {type: 'mine', args: {block: 'stone', count: 3}}, {type: 'say', args: {text: 'x'}}], 'the rest of the chain follows the first long job (R6-5); a cancelled one does not');
    r6.enqueue('stop');
    assert.deepStrictEqual(r6.kept, []);
    stub.current = null;
    stub.queue = [];
    await until(() => got.length === 1, 'stop reached the stub bot');
    got.length = 0;
    r6.enqueue('mine', {block: 'stone', count: 2});
    await until(() => got.length === 1, 'job reached the stub bot');
    assert.deepStrictEqual(got[0], ['mine', {block: 'stone', count: 2}, {replace: false}]);
    assert.strictEqual(await client.world.claim('bot6', 'overworld:40,60,5'), true);
    assert.ok(world.claimedByOther('bot1', 'overworld:40,60,5'));
    assert.ok(world.claim('bot1', 'overworld:41,60,5'));
    hub.broadcastWorld();
    await until(() => client.world.claimedByOther('bot6', 'overworld:41,60,5'), 'lab claim mirrored to the worker');
    assert.strictEqual(await client.world.claim('bot6', 'overworld:41,60,5'), false, 'worker cannot take a lab bot block');
    assert.deepStrictEqual(client.world.claimStats('bot6'), {granted: 1, refused: 1, timedOut: 0}, 'worker counts hub answers and mirror refusals');
    {
      const mute = new RemoteWorld();
      mute.attach(() => {}); // a hub that never answers
      assert.strictEqual(await mute.claim('bot6', 'overworld:1,1,1'), false);
      assert.strictEqual(mute.claimStats('bot6').timedOut, 1);
    }
    // what a worker's bot saw in the supply chest reaches the hub's picture (cleaned: bad names and counts dropped)
    client.world.noteStock('bot6', {coal: 3, oak_log: 20, 'Bad Name': 5, stone: -1, dirt: 1.5});
    client.world.flush();
    await until(() => world.stock?.items.coal === 3, 'stock reached the hub');
    assert.deepStrictEqual(world.stock.items, {coal: 3, oak_log: 20});
    assert.strictEqual(world.stock.by, 'bot6');
    // One storage index for all processes (acquire.js plans from it): a worker's chest reaches the hub, cleaned...
    client.world.noteChest('10,64,-3', {iron_ingot: 12, 'Bad Name': 1, coal: -2}, 20);
    client.world.flush();
    await until(() => world.chests.get('10,64,-3'), 'worker chest reached the hub');
    assert.deepStrictEqual([world.chests.get('10,64,-3').items, world.chests.get('10,64,-3').free], [{iron_ingot: 12}, 20]);
    // ... and a lab bot's chest reaches the worker.
    world.noteChest('-5,60,7', {oak_log: 30});
    hub.broadcastWorld();
    await until(() => client.world.chests.get('-5,60,7'), 'lab chest reached the worker');
    assert.deepStrictEqual(client.world.chests.get('-5,60,7').items, {oak_log: 30});
    client.world.postNeed('bot6', 'hopper', 9, {x: -356, y: 72, z: -191}, 'waiting for material');
    client.world.flush();
    await until(() => world.openNeeds().some((n) => n.bot === 'bot6'), 'worker need reached hub');
    hub.broadcastWorld();
    await until(() => client.world.openNeeds().some((n) => n.bot === 'bot6' && n.item === 'hopper'), 'hub need returned to worker');
    client.world.dropNeed('bot6', 'hopper');
    client.world.flush();
    await until(() => !world.needs.has('bot6:hopper'), 'worker need removal reached hub');
    hub.broadcastWorld();
    await until(() => !client.world.needs.has('bot6:hopper'), 'hub need removal reached worker');
    client.world.learn('mine:stone', {ok: true, secs: 9, units: 3});
    client.world.flush();
    await until(() => world.learned('mine:stone')?.each === 3, 'worker experience reached hub');
    hub.observe({bots: new Set(['bot6'])}, {learn: [{bot: 'bot6', key: 'mine:bad-key!', ok: true, secs: 1, units: 1}]});
    assert.strictEqual(world.learned('mine:bad-key!'), null, 'hub rejects malformed worker experience');
    hub.broadcastWorld();
    await until(() => client.world.learned('mine:stone')?.each === 3, 'hub experience returned to worker');
    assert.deepStrictEqual([client.world.outExperience.length, client.world.experience.get('mine:stone').ok], [0, 1], 'the hub copy is not sent back or counted twice');
    client.world.learn('kill:sheep', {ok: false}); client.world.learn('kill:sheep', {ok: false});
    client.world.flush();
    await until(() => world.learned('kill:sheep')?.blocked === true, 'both outcomes of one interval reached the hub');
    hub.observe({bots: new Set(['bot6'])}, {needs: [
      {bot: 'bot6', item: 'stone', count: 0, to: {x: 1, y: 2, z: 3}, why: 'bad count'},
      {bot: 'bot6', item: 'stone', count: 1, to: {x: 1, y: 2, z: 3}, why: 'bad\ntext'},
      {bot: 'bot6', item: 'stone', count: 1, to: {x: 1, y: 2.5, z: 3}, why: 'bad position'},
    ]});
    assert.ok(!world.needs.has('bot6:stone'), 'hub rejects malformed worker needs');
    client.world.release('bot6', 'overworld:40,60,5');
    await until(() => !world.claims.has('overworld:40,60,5'), 'worker release reached the hub');
    // hub link drops: reservations are refused until it is back
    for (const c of hub.conns) c.ws.terminate();
    await until(() => client.world.unreachable, 'client noticed the drop');
    assert.strictEqual(await client.world.claim('bot6', 'overworld:42,60,5'), false);
    hubSettings.set('bot6', {fightRange: 5}); // changed while the worker is away (nothing to forward to)
    r6.pushSettings(hubSettings.get('bot6'));
    await until(() => !client.world.unreachable && runners.get('bot6').snapshot().connected, 'client reconnected', 6000);
    assert.strictEqual(stub.started, true);
    await until(() => stub.getSettings().fightRange === 5, 'reconnect brings the settings changed meanwhile');
    assert.strictEqual(stub.getSettings().torches, false, 'and keeps the rest');
    client.stop();
    await until(() => !runners.get('bot6').snapshot().connected, 'stopped worker is offline');
    assert.strictEqual(runners.get('bot6').snapshot().online, false);
  } finally {
    hub.close();
    server.close();
    for (const c of hub.conns) c.ws.terminate();
  }
})();

// ---- per-worker hub credentials (Codex R2-6): a lab worker runs its own names only ----
(async () => {
  const WebSocket = require('ws');
  const net = require('node:net');
  const {execSync} = require('node:child_process');
  const {WorldModel} = require('./world');
  const {Hub, createWorkerServer, workerToken} = require('./hub');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, what, ms = 5000) => {
    for (let t = 0; t < ms; t += 20) {
      const v = await f();
      if (v) return v;
      await sleep(20);
    }
    throw new Error(`timed out: ${what}`);
  };
  const shared = 'f00dcafe'.repeat(6);
  assert.strictEqual(workerToken(shared, 'bandit-lab-worker'), execSync(`printf 'mcbots-worker:%s:%s' bandit-lab-worker ${shared} | sha256sum | cut -c1-64`, {encoding: 'utf8'}).trim(), 'the sh derivation in default.nix matches');
  assert.deepStrictEqual(require('./config').loadConfig({BOT_NAMES: 'bot1', HUB_WORKERS: 'w-one=bot16,bot17; w-two=bot2'}).hubWorkers, {'w-one': ['bot16', 'bot17'], 'w-two': ['bot2']});
  assert.throws(() => require('./config').loadConfig({BOT_NAMES: 'bot1', HUB_WORKERS: 'w-one=steve'}), /HUB_WORKERS/);
  const port = await new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  const fresh = () => new Map([['bot1', {name: 'bot1', start() {}, shutdown() {}, snapshot: () => ({name: 'bot1', online: true}), debug: () => ({}), enqueue() {}}]]);
  let runners = fresh();
  const workers = {'w-one': ['bot16', 'bot17', 'bot18'], 'w-two': ['bot2', 'bot3', 'bot4']};
  const make = () => new Hub({world: new WorldModel(), runners: (runners = fresh()), token: shared, workers, log: () => {}});
  let hub = make();
  const server = createWorkerServer(hub);
  server.removeAllListeners('upgrade');
  server.on('upgrade', (req, socket, head) => hub.upgrade(req, socket, head));
  await new Promise((res) => server.listen(port, '127.0.0.1', res));
  const open = (token) => new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/worker`, {headers: {Authorization: `Bearer ${token}`}});
    const msgs = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
    ws.on('open', () => res({ws, msgs, send: (m) => ws.send(JSON.stringify(m)), closed: new Promise((r) => ws.on('close', (c) => r(c)))}));
    ws.on('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`)));
    ws.on('error', () => {});
  });
  const hello = async (token, bots, extra = {}) => {
    const c = await open(token);
    c.send({t: 'hello', v: 1, host: 'h', wid: 'a1'.repeat(16), bots, ...extra});
    return c;
  };
  const welcomed = (c) => until(() => c.msgs.find((m) => m.t === 'welcome'), 'welcome');
  try {
    const one = workerToken(shared, 'w-one'), two = workerToken(shared, 'w-two');
    // each credential runs its own names; the same wid and host label (as both lab containers have) change nothing
    const a = await hello(one, ['bot16', 'bot17']);
    await welcomed(a);
    const b = await hello(two, ['bot2']);
    await welcomed(b);
    for (const [token, names] of [[two, ['bot16']], [two, ['bot17', 'bot2']], [one, ['bot2']], [one, ['bot5']], [shared, ['bot16']], [shared, ['bot2', 'bot5']]]) {
      const evil = await hello(token, names);
      assert.strictEqual(await evil.closed, 4003, `${token.slice(0, 4)} ${names}`);
      assert.match(evil.msgs.find((m) => m.t === 'error').message, /may not be run with this worker credential|belong to a lab worker/);
    }
    assert.ok(runners.get('bot16').snapshot().connected && runners.get('bot2').snapshot().connected, 'the owners stay connected');
    assert.ok(!runners.has('bot5'), 'a refused hello creates nothing');
    // the owner reconnects and replaces its stale socket; the shared (laptop) credential still runs other names
    const again = await hello(one, ['bot16', 'bot17', 'bot18']);
    await welcomed(again);
    assert.strictEqual(await a.closed, 4001);
    const laptop = await hello(shared, ['bot5'], {wid: 'c3'.repeat(16)});
    await welcomed(laptop);
    for (const c of [again, b, laptop]) c.ws.close();
    // after a hub restart nothing is first-come: the sets are the server's
    hub.close();
    for (const c of hub.conns) c.ws.terminate();
    hub = make();
    const evil = await hello(two, ['bot16']);
    assert.strictEqual(await evil.closed, 4003, 'worker 2 cannot claim bot16 first after a restart');
    const owner = await hello(one, ['bot16']);
    await welcomed(owner);
    owner.ws.close();
    await assert.rejects(open('x'.repeat(40)), /401/);
  } finally {
    hub.close();
    server.close();
    for (const c of hub.conns) c.ws.terminate();
  }
})();

// ---- claims expire out of the per-bot count; offline workers are forgotten after an hour ----
{
  const {WorldModel, CLAIM_TTL_MS} = require('./world');
  let t = 1000;
  const w = new WorldModel({now: () => t});
  for (let i = 0; i < 8; i++) w.claim('bot5', `overworld:${i},1,1`);
  assert.strictEqual(w.held('bot5'), 8);
  t += CLAIM_TTL_MS + 1;
  assert.strictEqual(w.held('bot5'), 0); // expired claims no longer count
  assert.strictEqual(w.claims.size, 8);
  w.prune();
  assert.strictEqual(w.claims.size, 0); // and are pruned
  assert.ok(w.claim('bot6', 'overworld:0,1,1'));

  const {Hub, RemoteRunner, FORGET_MS} = require('./hub');
  const runners = new Map([['bot1', new BotRunner('bot1', {host: 'x', port: 1, log: () => {}, world: w})]]);
  const {EventLog} = require('./events');
  const events = new EventLog();
  let now = 5000;
  const hub = new Hub({world: w, runners, token: 'k'.repeat(40), now: () => now, events});
  const away = new RemoteRunner('bot5', () => now); away.lastSeen = now; away.conn = null;
  const here = new RemoteRunner('bot6', () => now); here.lastSeen = now - 2 * FORGET_MS; here.conn = {ws: {}};
  runners.set('bot5', away); runners.set('bot6', here);
  now += FORGET_MS - 1000;
  hub.heartbeat();
  assert.ok(runners.has('bot5'));
  now += 2000;
  hub.heartbeat();
  assert.deepStrictEqual([...runners.keys()], ['bot1', 'bot6']); // bot5 gone; a connected one stays however old; lab bots stay
  assert.match(events.items.at(-1).text, /removed from the list/);
  hub.close();
}
{ // a deposit event names what went in, biggest first, and stays short
  const {depositList} = require('./bots');
  assert.strictEqual(depositList({coal: 12, cobblestone: 64}), '64 cobblestone, 12 coal');
  assert.strictEqual(depositList({a: 1, b: 2, c: 3, d: 4, e: 5, f: 6}), '6 f, 5 e, 4 d, 3 c, 2 more kinds');
  // the agent's state carries the supply chest as last seen
  const sw = new W.WorldModel({now: () => 5000});
  assert.strictEqual(sw.snapshot().stock, null);
  sw.noteStock('bot3', {cobblestone: 64});
  assert.deepStrictEqual(sw.snapshot().stock, {items: {cobblestone: 64}, by: 'bot3', free: null, age: 0});
}
// ---- event log, activity line, queue removal ----
{
  const {EventLog, clean, MAX} = require('./events');
  let t = 0;
  const log = new EventLog({now: () => ++t});
  for (let i = 0; i < MAX + 30; i++) log.add('bot1', 'job', `n${i}`);
  assert.strictEqual(log.items.length, MAX); // ring buffer: never more than MAX
  assert.strictEqual(log.items[0].text, 'n30');
  assert.strictEqual(log.lastId, MAX + 30);
  assert.deepStrictEqual(log.since(MAX + 28).map((e) => e.text), [`n${MAX + 28}`, `n${MAX + 29}`]);
  assert.strictEqual(log.add('bot1', 'nonsense', 'x'.repeat(999)).kind, 'info');
  assert.strictEqual(log.items.at(-1).text.length, 200);
  assert.strictEqual(clean({bot: 'bot9', kind: 'done', text: 'x'}, new Set(['bot5'])), null);
  assert.strictEqual(clean({bot: 'bot5', kind: 'done', text: 5}, new Set(['bot5'])), null);
  assert.deepStrictEqual(clean({bot: 'bot5', kind: 'x', text: 'y', extra: 1}, new Set(['bot5'])), {bot: 'bot5', kind: 'info', text: 'y'});

  const seen = [];
  const r = new BotRunner('bot3', {host: 'x', port: 1, log: () => {}, world: null, supplyChest: {x: 1, y: 2, z: 3}, onEvent: (b, k, x) => seen.push([b, k, x])});
  assert.strictEqual(r.activity(), 'connecting...');
  r.lastSeen = 1;
  assert.strictEqual(r.activity(), 'offline');
  r.online = true;
  r.bot = {inventory: {items: () => [], emptySlotCount: () => 36}, heldItem: {name: 'stone_pickaxe', durabilityUsed: 50}, registry: {itemsByName: {stone_pickaxe: {maxDurability: 131}}}, entity: null};
  assert.strictEqual(r.activity(), 'idle - no job');
  assert.deepStrictEqual(r.tool(), {name: 'stone_pickaxe', max: 131, left: 81});
  r.queue = [{id: 7, type: 'goto', args: {x: 1, y: 2, z: 3}}, {id: 8, type: 'chop', args: {count: 4}}];
  assert.strictEqual(r.activity(), 'starting the next job');
  r.enqueue('remove', {id: 7});
  assert.deepStrictEqual(r.snapshot().queueIds, [8]); // a running job is not removed, queued ones are
  r.queue = [];
  r.current = {id: 9, type: 'mine', args: {block: 'stone', count: 8}, progress: '2/8', startedAt: Date.now() - 5000, t: {doing: 'mining stone 2/8 near 1 2 3', done: 2, total: 8}};
  let sn = r.snapshot();
  assert.deepStrictEqual([sn.activity, sn.job.done, sn.job.total, sn.job.type], ['mining stone 2/8 near 1 2 3', 2, 8, 'mine']);
  r.dead = true;
  assert.strictEqual(r.activity(), 'dead - respawning');
  r.dead = false;
  r.emit('death', 'died');
  r.onEvent = () => { throw new Error('a broken listener must not kill the bot'); };
  assert.doesNotThrow(() => r.emit('death', 'again'));
  assert.deepStrictEqual(seen, [['bot3', 'death', 'died']]);
  // several refusals in a row are one event
  r.onEvent = (b, k, x) => seen.push([b, k, x]);
  seen.length = 0;
  for (let i = 0; i < 5; i++) r.conflict();
  assert.strictEqual(seen.length, 1);
  assert.match(seen[0][2], /^1 block skipped/);
  // the hub passes the new fields through and refuses wrong types
  const {cleanSnapshot} = require('./hub');
  const cs = cleanSnapshot({...sn, tool: {name: 5, max: -1, left: 'x'}, queueIds: [1, 'a', -3], activity: 'x'.repeat(999)});
  assert.deepStrictEqual([cs.tool, cs.queueIds, cs.activity.length, cs.job.done, cs.job.total], [{name: '', max: 0, left: null}, [1, 0, 0], 200, 2, 8]);
  assert.deepStrictEqual(cleanSnapshot(null).queueIds, []);
  // a worker bot's night shelter reaches the hub, or the agents order it out of its hole (bot2/bot3, 2026-10-15)
  assert.deepStrictEqual([cleanSnapshot({sheltered: true}).sheltered, cleanSnapshot({sheltered: 'yes'}).sheltered], [true, false]);
  assert.deepStrictEqual([cleanSnapshot({gettingFood: true}).gettingFood, cleanSnapshot({}).gettingFood], [true, false], 'a worker bot fetching food is left alone too');
  assert.deepStrictEqual(cleanSnapshot({armour: ['iron_helmet', null, 5, 'leather_boots', 'x']}).armour, ['iron_helmet', null, '', 'leather_boots']);
  const {RemoteRunner} = require('./hub');
  const sent = [];
  const rr = new RemoteRunner('bot5');
  rr.conn = {ws: {send: (m) => sent.push(JSON.parse(m))}};
  rr.enqueue('remove', {id: '12'});
  assert.deepStrictEqual(sent[0], {t: 'job', bot: 'bot5', type: 'remove', args: {id: 12}, replace: false});
}
// ---- keeper: standing orders ----
{
  const {Keeper, parseQuotas, IDLE_MS, COOLDOWN_MS, STOCK_MAX_AGE_MS} = require('./keeper');
  assert.deepStrictEqual(parseQuotas('logs:64, cobblestone:128'), [['logs', 64], ['cobblestone', 128]]);
  assert.deepStrictEqual(parseQuotas(''), []);
  for (const bad of ['logs', 'logs:0', 'Logs:5', 'logs:5000', 'logs:1,logs:2', 'a:b']) assert.throws(() => parseQuotas(bad), bad);
  assert.deepStrictEqual(loadConfig({BOT_NAMES: 'bot1', KEEPER_QUOTAS: 'coal:32', KEEPER_SITE: '1,2,3'}).keeperSite, {x: 1, y: 2, z: 3});
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', KEEPER_SITE: '1,2'}));

  let now = 1e6;
  const chest = {x: 1, y: 2, z: 3};
  const world = new WorldModel({now: () => now});
  const fake = (name) => ({name, sent: [], idle: true, online: true, snapshot() { return {online: this.online, dead: false, job: this.idle ? null : {label: 'x'}, queue: []}; }, enqueue(type, args) { this.sent.push([type, args]); this.idle = false; }});
  const bots = [fake('bot1'), fake('bot2'), fake('bot3')];
  const runners = new Map(bots.map((b) => [b.name, b]));
  const {EventLog} = require('./events');
  const events = new EventLog();
  const k = new Keeper({runners, world, chest, quotas: [['logs', 64], ['cobblestone', 128], ['torch', 16]], events, now: () => now});
  assert.throws(() => new Keeper({runners, world, chest: null, quotas: [], now: () => now}).setEnabled(true), /no supply chest/);
  k.tick();
  assert.strictEqual(bots.every((b) => !b.sent.length), true, 'off by default: nothing is assigned');
  assert.strictEqual(k.state().enabled, false);
  k.setEnabled(true);
  k.tick(); // idle bots are only taken after IDLE_MS
  assert.strictEqual(bots.every((b) => !b.sent.length), true);
  now += IDLE_MS;
  k.tick(); // no numbers yet: the first idle bot is sent to count the chest
  assert.deepStrictEqual(bots[0].sent, [['stock', chest]]);
  assert.strictEqual(k.state().counting, 'bot1');
  k.tick();
  assert.strictEqual(bots[1].sent.length, 0, 'only one bot counts');
  // bot1 reports and goes idle again
  world.noteStock('bot1', {oak_log: 20, birch_log: 4, cobblestone: 200, coal: 0});
  bots[0].idle = true;
  now += 6000;
  k.tick();
  const st = k.state();
  assert.deepStrictEqual(st.quotas.map((q) => [q.item, q.have, q.want]), [['logs', 24, 64], ['cobblestone', 200, 128], ['torch', 0, 16]]);
  // logs are short: a chop of the missing 40 and a deposit of logs only, on an idle bot (not the one that just finished)
  const logBot = bots.find((b) => b.sent.some((x) => x[0] === 'chop'));
  assert.ok(logBot && logBot !== bots[0]);
  assert.deepStrictEqual(logBot.sent, [['chop', {count: 40}], ['deposit', {...chest, only: 'logs'}]]);
  assert.strictEqual(k.state().quotas[0].bot, logBot.name);
  assert.match(k.state().quotas[2].note, /needs 4 coal/); // torches wait for coal
  assert.strictEqual(k.state().quotas[1].bot, null, 'cobblestone is above its target: no job');
  // cobblestone falls short: a second chain, on another bot
  world.noteStock('bot1', {oak_log: 24, cobblestone: 0, coal: 8});
  k.tick();
  const stoneBot = bots.find((b) => b.sent.some((x) => x[0] === 'mine'));
  assert.ok(stoneBot && stoneBot !== logBot);
  assert.deepStrictEqual(stoneBot.sent, [['mine', {block: 'stone', count: 64}], ['deposit', {...chest, only: 'cobblestone'}]]);
  // 2026-10-20: a quota item without a PLANS entry is fetched by the acquire planner (get) and shelved
  {
    let t2 = Date.now();
    const solo = fake('bot9'), w2 = new WorldModel({now: () => t2});
    const k2 = new Keeper({runners: new Map([[solo.name, solo]]), world: w2, chest, quotas: [['diamond', 5]], now: () => t2});
    k2.setEnabled(true);
    t2 += IDLE_MS; k2.tick();
    w2.noteStock('bot9', {cobblestone: 1});
    solo.idle = true; solo.sent.length = 0; t2 += 6000; k2.tick(); t2 += IDLE_MS; k2.tick();
    assert.deepStrictEqual(solo.sent, [['get', {item: 'diamond', count: 5}], ['deposit', {...chest, only: 'diamond'}]]);
  }
  // 2026-10-20: with one free bot the quota that is shortest relative to its want goes first, not the first one listed
  {
    let t2 = Date.now();
    const solo = fake('bot9'), w2 = new WorldModel({now: () => t2});
    const k2 = new Keeper({runners: new Map([[solo.name, solo]]), world: w2, chest, quotas: [['logs', 100], ['cobblestone', 10]], now: () => t2});
    k2.setEnabled(true);
    t2 += IDLE_MS; k2.tick();
    w2.noteStock('bot9', {oak_log: 90, cobblestone: 0});
    solo.idle = true; solo.sent.length = 0; t2 += 6000; k2.tick(); t2 += IDLE_MS; k2.tick();
    assert.strictEqual(solo.sent[0]?.[0], 'mine', 'cobblestone (10 of 10 missing) before logs (10 of 100)');
  }
  // the third bot is never used: at most two at once
  now += IDLE_MS; k.tick();
  assert.strictEqual(bots.filter((b) => b.sent.length).length, 3, 'bot1 counted, two worked');
  assert.match(k.state().quotas[2].note, /waiting for a free bot|needs 4 coal/);
  // the log bot finishes but the chest did not get more logs: cooldown, no retry loop
  k.tick();
  logBot.idle = true;
  now += 5000;
  world.noteStock(logBot.name, {oak_log: 24, cobblestone: 20, coal: 8});
  k.tick();
  assert.match(events.items.map((e) => e.text).join('\n'), new RegExp(`${logBot.name} is done with logs, but the chest did not get more \\(24 -> 24\\)`));
  const sentBefore = bots.map((b) => b.sent.length);
  now += IDLE_MS; k.tick(); k.tick();
  assert.ok(bots.every((b) => !b.sent.slice(sentBefore[bots.indexOf(b)]).some((x) => x[0] === 'chop')), 'logs on cooldown: no new chop');
  assert.match(k.state().quotas[0].note, /retrying in \d+ min/);
  for (const b of bots) b.idle = true; // everyone is done (the torch chain started when coal appeared)
  world.noteStock('bot1', {oak_log: 24, cobblestone: 200, coal: 8, torch: 16});
  now += 1000; k.tick(); // chains end, their items cool down
  now += COOLDOWN_MS + 1;
  world.noteStock('bot1', {oak_log: 24, cobblestone: 200, coal: 8, torch: 16});
  k.tick(); now += IDLE_MS; k.tick();
  assert.ok(bots.some((b, i) => b.sent.slice(sentBefore[i]).some((x) => x[0] === 'chop')), 'after the cooldown logs are tried again');
  // old numbers: nothing is planned from them, a bot counts again
  now += STOCK_MAX_AGE_MS + 1;
  const n0 = bots.reduce((n, b) => n + b.sent.length, 0);
  for (const b of bots) b.idle = true;
  k.work.clear(); k.counting = null; k.idleSince.clear();
  k.tick(); now += IDLE_MS; k.tick();
  assert.ok(bots.some((b) => b.sent.at(-1)?.[0] === 'stock') && bots.reduce((n, b) => n + b.sent.length, 0) === n0 + 1);
  // off again: nothing more is assigned
  k.setEnabled(false);
  const n1 = bots.reduce((n, b) => n + b.sent.length, 0);
  k.tick();
  assert.strictEqual(bots.reduce((n, b) => n + b.sent.length, 0), n1);
  // a busy bot and an offline bot are never taken
  k.setEnabled(true);
  for (const b of bots) { b.idle = false; }
  bots[1].idle = true; bots[1].online = false;
  k.idleSince.clear(); now += IDLE_MS; k.tick(); now += IDLE_MS; k.tick();
  assert.strictEqual(bots.reduce((n, b) => n + b.sent.length, 0), n1);
  // torches: 4 coal and a log in the chest allow a chain that takes both, crafts and puts the torches back
  const {PLANS} = require('./keeper');
  assert.deepStrictEqual(PLANS.torch(16, chest, {coal: 4, birch_log: 1}).map((j) => j[0]), ['withdraw', 'withdraw', 'craft', 'deposit']);
  assert.match(PLANS.torch(16, chest, {coal: 3, oak_log: 1}).blocked, /4 coal/);
  assert.match(PLANS.torch(16, chest, {coal: 4}).blocked, /log/);
  // spare pickaxes: cobblestone and logs from the chest, crafted, put back
  assert.deepStrictEqual(PLANS.stone_pickaxe(3, chest, {cobblestone: 9, oak_log: 3}).map((j) => [j[0], j[1].item, j[1].count]), [['withdraw', 'cobblestone', 9], ['withdraw', 'logs', 3], ['craft', 'stone_pickaxe', 3], ['deposit', undefined, undefined]]);
  assert.strictEqual(PLANS.stone_pickaxe(3, chest, {cobblestone: 9, oak_log: 3})[3][1].only, 'stone_pickaxe');
  assert.match(PLANS.stone_pickaxe(3, chest, {cobblestone: 8, oak_log: 3}).blocked, /9 cobblestone/);
  assert.match(PLANS.stone_pickaxe(3, chest, {cobblestone: 9, oak_log: 2}).blocked, /3 logs/);
  assert.strictEqual(PLANS.stone_pickaxe(1, chest, {cobblestone: 3, birch_log: 2}).length, 4);
  // iron kit: raw iron, coal, cobblestone and logs come out, the bot smelts and crafts, the tool goes back
  const kitStock = {raw_iron: 6, coal: 1, cobblestone: 8, oak_log: 2};
  assert.deepStrictEqual(PLANS.iron_pickaxe(2, chest, kitStock).map((j) => j[0]), ['withdraw', 'withdraw', 'withdraw', 'withdraw', 'smelt', 'craft', 'deposit']);
  assert.deepStrictEqual(PLANS.iron_pickaxe(2, chest, kitStock).find((j) => j[0] === 'smelt')[1], {item: 'raw_iron', count: 6});
  assert.strictEqual(PLANS.iron_pickaxe(2, chest, kitStock).at(-1)[1].only, 'iron_pickaxe');
  assert.match(PLANS.iron_pickaxe(2, chest, {...kitStock, raw_iron: 5}).blocked, /6 raw_iron/);
  assert.match(PLANS.iron_sword(1, chest, {...kitStock, coal: 0}).blocked, /1 coal/);
  assert.deepStrictEqual(PLANS.coal(32, chest, {oak_log: 500}).map((j) => j[0]), ['withdraw', 'smelt', 'deposit', 'deposit'], 'logs to spare: charcoal');
  assert.deepStrictEqual([PLANS.coal(32, chest, {oak_log: 500})[0][1].count, PLANS.coal(32, chest, {oak_log: 500})[1][1].count], [64, 32]);
  assert.deepStrictEqual(PLANS.coal(32, chest, {oak_log: 191}).map((j) => j[0]), ['mine', 'deposit'], 'too few logs: mine');
  assert.deepStrictEqual(PLANS.coal(32, chest, {coal: 0}).map((j) => j[0]), ['mine', 'deposit']);
  assert.deepStrictEqual(PLANS.coal(32, chest).map((j) => j[0]), ['mine', 'deposit'], 'no stock: mine');
  assert.match(PLANS.iron_sword(1, chest, {...kitStock, cobblestone: 7}).blocked, /8 cobblestone/);
  assert.deepStrictEqual(PLANS.raw_iron(16, chest).map((j) => [j[0], j[1].block || j[1].only]), [['mine', 'iron_ore'], ['deposit', 'raw_iron']]);
  // gear: pickaxe, sword, then the cheapest armour; never what is already held or worn
  const {gearPlan, ingotsWanted} = require('./gear');
  assert.deepStrictEqual(gearPlan(0, []), []);
  assert.deepStrictEqual(gearPlan(3, []), ['iron_pickaxe']);
  assert.deepStrictEqual(gearPlan(2, []), ['iron_sword']);
  assert.deepStrictEqual(gearPlan(9, ['stone_pickaxe']), ['iron_pickaxe', 'iron_sword', 'shield'], 'a shield right after the sword');
  assert.deepStrictEqual(gearPlan(30, ['diamond_pickaxe', 'iron_sword', 'iron_boots']), ['shield', 'iron_helmet', 'iron_leggings', 'iron_chestplate']);
  assert.deepStrictEqual(gearPlan(30, ['netherite_sword', 'leather_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots', 'iron_pickaxe', 'shield']), []);
  assert.deepStrictEqual(gearPlan(8, ['iron_pickaxe', 'iron_sword']), ['shield', 'iron_boots']);
  assert.strictEqual(ingotsWanted([]), 30);
  assert.strictEqual(ingotsWanted(['iron_pickaxe', 'iron_sword', 'iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots']), 1, 'the shield');
  assert.strictEqual(ingotsWanted(['iron_pickaxe', 'iron_sword', 'iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots', 'shield']), 0);
  // chain arguments pass the real validators (the bots would refuse them otherwise)
  const {VALIDATE: V} = require('./bots');
  for (const [type, args] of [...PLANS.logs(40, chest), ...PLANS.cobblestone(64, chest), ...PLANS.coal(8, chest), ...PLANS.torch(16, chest, {coal: 9, oak_log: 3}), ...PLANS.stone_pickaxe(3, chest, {cobblestone: 9, oak_log: 3}), ...PLANS.raw_iron(16, chest), ...PLANS.iron_pickaxe(2, chest, kitStock), ...PLANS.iron_sword(1, chest, kitStock), ['stock', chest], ['goto', chest]]) assert.doesNotThrow(() => V[type](args), type);
  assert.throws(() => V.deposit({...chest, only: 'Bad Name'}));
  assert.deepStrictEqual(V.deposit(chest), chest); // plain deposits are unchanged
}
// ---- plan (R7): objectives, role assignment, advance, keeper borrowing, restart ----
{
  const {Plan, assignRoles, objectiveDone, nextIndex, slotsOf, strip, MIN_HOLD_MS, MAX_FAILS} = require('./plan');
  const {OBJECTIVES, BASE, bedSlot} = require('./plan-config');
  const {Keeper, PLANS, IDLE_MS} = require('./keeper');
  const {EventLog} = require('./events');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const snap = (o = {}) => ({online: true, dead: false, job: null, queue: [], inventory: [], lastError: '', lastErrorAgoS: null, ...o});
  const busy = {type: 'shaft', label: 'shaft', runningS: 30};
  const ids = OBJECTIVES.map((o) => o.id);

  // the shipped objectives: ordered needs, jobs the keeper/validators accept, disjoint shaft strips
  assert.strictEqual(new Set(ids).size, ids.length);
  OBJECTIVES.forEach((o, i) => {
    assert.ok(o.needs.every((n) => ids.indexOf(n) >= 0 && ids.indexOf(n) < i), `${o.id}: needs point at earlier objectives`);
    assert.ok(!!o.keeper !== !!o.roles, `${o.id}: keeper-driven or direct, never both`);
    assert.ok(['park', 'skip'].includes(o.onBlocked));
    for (const [item] of o.keeper || []) assert.ok(PLANS[item], `${o.id}: the keeper can make ${item}`);
  });
  {
    const {VALIDATE: V} = require('./bots');
    const names = ['bot11', 'bot12', 'bot13'];
    for (const o of OBJECTIVES.filter((x) => x.roles)) {
      const got = assignRoles(o, new Map(names.map((n) => [n, snap()])), new Map(), 1e9, 0);
      assert.ok(got.size > 0, o.id);
      for (const chain of got.values()) for (const [type, args] of chain) assert.doesNotThrow(() => V[type](args), `${o.id}: ${type} ${JSON.stringify(args)}`);
    }
    const shaft = OBJECTIVES.find((o) => o.id === 'shaft-to-ore');
    const strips = slotsOf(shaft, names).map((s) => strip(s.role.jobs[0][1], 'x', s.i, s.n));
    assert.strictEqual(strips.length, 3);
    assert.deepStrictEqual(strips.map((b) => [b.x1, b.x2]), [[-291, -286], [-285, -281], [-280, -276]]);
    assert.ok(strips.every((b) => b.z1 === BASE.shaft.z1 && b.z2 === BASE.shaft.z2));
    assert.deepStrictEqual([bedSlot('bot2', names), bedSlot('bot12', names), bedSlot('bot13', names)], [1, 8, 9]);
  }

  // objectiveDone, per kind
  const kobj = {id: 'k', keeper: [['logs', 64], ['coal', 8]]};
  const dctx = (o = {}) => ({stock: null, snaps: new Map([['a', snap()], ['b', snap()]]), results: new Map(), completed: new Set(), skipped: new Set(), blocked: new Map(), ...o});
  assert.strictEqual(objectiveDone(kobj, dctx()), false, 'no numbers yet');
  assert.strictEqual(objectiveDone(kobj, dctx({stock: {items: {oak_log: 40, birch_log: 24, coal: 7}}})), false);
  assert.strictEqual(objectiveDone(kobj, dctx({stock: {items: {oak_log: 40, birch_log: 24, coal: 8}}})), true, 'logs count every kind');
  const robj = {id: 'r', roles: [{each: true, jobs: [['homebed', {}]]}]};
  assert.strictEqual(objectiveDone(robj, dctx()), false);
  assert.strictEqual(objectiveDone(robj, dctx({results: new Map([['r#0:a', {ok: true}]])})), false, 'one of two slots');
  assert.strictEqual(objectiveDone(robj, dctx({results: new Map([['r#0:a', {ok: true}], ['r#0:b', {ok: true}]])})), true);
  assert.strictEqual(objectiveDone({...robj, done: () => true}, dctx()), true, 'its own predicate');
  const inv = dctx({snaps: new Map([['a', snap({inventory: ['cobblestone x4', 'iron_pickaxe x1']})]])});
  assert.strictEqual(objectiveDone(OBJECTIVES.find((o) => o.id === 'iron-tools'), inv), true);
  assert.strictEqual(objectiveDone(OBJECTIVES.find((o) => o.id === 'iron-tools'), dctx()), false);
  const air = (name) => dctx({blockAt: () => name});
  assert.strictEqual(objectiveDone(OBJECTIVES.find((o) => o.id === 'shaft-to-ore'), air('cave_air')), true);
  assert.strictEqual(objectiveDone(OBJECTIVES.find((o) => o.id === 'shaft-to-ore'), air('stone')), false);
  assert.strictEqual(objectiveDone(OBJECTIVES.find((o) => o.id === 'shaft-to-ore'), air(null)), false, 'chunk not loaded');
  { // Codex R8-2: done() is authoritative now, so it may only ask for what the chain builds (two of the eight chests)
    const seeded = new Set(BASE.roomChests.slice(0, 2).map((c) => `${c.x},${c.y},${c.z}`));
    const room = OBJECTIVES.find((o) => o.id === 'storage-room');
    assert.strictEqual(objectiveDone(room, dctx({blockAt: (x, y, z) => (seeded.has(`${x},${y},${z}`) ? 'chest' : 'air')})), true, 'the two seeded chests');
    assert.strictEqual(objectiveDone(room, dctx({blockAt: () => 'air'})), false);
  }
  const farm = (runningS) => dctx({snaps: new Map([['a', snap({job: {type: 'treefarm', runningS}})]])});
  assert.strictEqual(objectiveDone(OBJECTIVES.find((o) => o.id === 'tree-farm'), farm(200)), true);
  assert.strictEqual(objectiveDone(OBJECTIVES.find((o) => o.id === 'tree-farm'), farm(10)), false);

  // assignRoles: 3 idle, 1 dead, 1 tasked
  {
    const shaft = {id: 'sh', roles: [{count: 3, split: 'x', jobs: [['shaft', {x1: 0, z1: 0, x2: 15, z2: 15, top: 60, bottom: 0}]]}]};
    const snaps = new Map([['a', snap()], ['b', snap()], ['c', snap()], ['d', snap({dead: true})], ['e', snap({job: busy})], ['f', snap({queue: ['mine']})]]);
    const assigned = new Map();
    const t0 = 1e6;
    const got = assignRoles(shaft, snaps, assigned, t0);
    assert.deepStrictEqual([...got.keys()], ['a', 'b', 'c'], 'idle bots only, in name order; dead, busy and queued ones untouched');
    const boxes = [...got.values()].map((c) => [c[0][1].x1, c[0][1].x2]);
    assert.deepStrictEqual(boxes, [[0, 5], [6, 10], [11, 15]], 'disjoint strips that cover the box');
    assert.ok([...got.values()].every((c) => c[0][0] === 'shaft' && c[0][1].top === 60));
    for (const b of ['a', 'b', 'c']) snaps.set(b, snap({job: busy}));
    assert.strictEqual(assignRoles(shaft, snaps, assigned, t0 + 5000).size, 0, 'nothing is replaced while the bots work');
    // c dies: its slot stays taken for the hold time, then another idle bot gets the same strip
    snaps.set('c', snap({dead: true}));
    snaps.set('g', snap());
    assert.strictEqual(assignRoles(shaft, snaps, assigned, t0 + MIN_HOLD_MS - 1).size, 0, 'minHoldMs');
    const refill = assignRoles(shaft, snaps, assigned, t0 + MIN_HOLD_MS);
    assert.deepStrictEqual([...refill.keys()], ['g']);
    assert.deepStrictEqual([refill.get('g')[0][1].x1, refill.get('g')[0][1].x2], [11, 15]);
    // an offline bot frees its slot the same way; a bot that is not idle for IDLE_MS yet is not taken
    snaps.set('b', snap({online: false}));
    snaps.set('h', snap());
    const idleSince = new Map([['h', t0 + MIN_HOLD_MS * 3]]);
    assert.strictEqual(assignRoles(shaft, snaps, assigned, t0 + MIN_HOLD_MS * 3 + 1, MIN_HOLD_MS, {idleSince}).size, 0);
    assert.deepStrictEqual([...assignRoles(shaft, snaps, assigned, t0 + MIN_HOLD_MS * 3 + IDLE_MS, MIN_HOLD_MS, {idleSince}).keys()], ['h']);
    // a finished slot (done) is not given out again
    const fin = new Map([['0:0', {bot: 'a', at: 0, done: true}]]);
    assert.strictEqual(assignRoles({id: 'x', roles: [{count: 1, jobs: [['goto', {x: 1, y: 2, z: 3}]]}]}, new Map([['a', snap()]]), fin, 1e9).size, 0);
    // per-bot roles go to their own bot only, whatever the order
    const each = assignRoles(OBJECTIVES[0], new Map([['bot11', snap({job: busy})], ['bot12', snap()]]), new Map(), 1e9, 0);
    assert.deepStrictEqual([...each], [['bot12', [['homebed', {slot: 8}]]]]);
  }

  // nextIndex: done advances, a blocked step with a dependant parks, one without is skipped
  {
    const o = (id, needs = [], onBlocked = 'park') => ({id, needs, onBlocked, roles: [], done: (c) => c.completed.has(`never-${id}`) || c.finished?.has(id)});
    const list = [o('a'), o('b', ['a']), o('c', ['a']), o('d', ['b'], 'skip')];
    const ctx = (extra = {}) => ({snaps: new Map(), results: new Map(), completed: new Set(), skipped: new Set(), blocked: new Map(), ...extra});
    assert.deepStrictEqual(nextIndex(list, 0, ctx()).idx, 0);
    const adv = nextIndex(list, 0, ctx({finished: new Set(['a'])}));
    assert.deepStrictEqual([adv.idx, adv.done], [1, ['a']], 'a finished predicate advances');
    const parked = nextIndex(list, 0, ctx({completed: new Set(['a']), blocked: new Map([['b', 'no wood']])}));
    assert.deepStrictEqual([parked.idx, parked.parked, parked.skipped], [2, ['b'], []], 'b is needed by d: parked; c runs meanwhile');
    assert.match(parked.note, /b parked: no wood/);
    const noDep = nextIndex(list, 0, ctx({completed: new Set(['a', 'b', 'c']), blocked: new Map([['d', 'x']])}));
    assert.deepStrictEqual([noDep.idx, noDep.skipped, noDep.parked], [4, ['d'], []], 'blocked and nothing needs it: skipped, nothing left');
    const waiting = nextIndex(list, 0, ctx({blocked: new Map([['a', 'broken']])}));
    assert.deepStrictEqual([waiting.idx, waiting.parked], [4, ['a']], 'everything else needs a: the plan stalls, parked');
    // a parked step blocks an already-listed lone park without dependants: skipped, not parked
    assert.deepStrictEqual(nextIndex([o('z')], 0, ctx({blocked: new Map([['z', 'x']])})).skipped, ['z']);
    // closed steps before idx are not looked at again
    assert.strictEqual(nextIndex(list, 3, ctx({completed: new Set(['a', 'b'])})).idx, 3);
  }

  // the scheduler: roles, then the borrowed keeper, then done; restart safe
  {
    let now = 1e6;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcbots-plan-'));
    const file = path.join(dir, 'plan.json');
    const fake = (name) => ({name, sent: [], working: false, online: true, snapshot() { return snap({online: this.online, job: this.working ? {type: 'homebed', runningS: 5} : null, lastError: this.err || '', lastErrorAgoS: this.err ? 1 : null}); }, enqueue(type, args) { this.sent.push([type, args]); this.working = true; }});
    const bots = ['bot11', 'bot12', 'bot13'].map(fake);
    const runners = new Map(bots.map((b) => [b.name, b]));
    const world = new WorldModel({now: () => now});
    const events = new EventLog();
    const chest = {x: 5, y: 6, z: 7};
    const keeperChest = {x: 1, y: 2, z: 3};
    const keeper = new Keeper({runners, world, chest: keeperChest, quotas: [['diamond', 1]], site: {x: 9, y: 9, z: 9}, now: () => now});
    const objectives = [
      {id: 'beds', label: 'beds', needs: [], onBlocked: 'park', roles: [{each: true, jobs: [['homebed', ({bot}) => ({slot: bot === 'bot11' ? 7 : 8})]]}]},
      {id: 'stock', label: 'stock', needs: [], onBlocked: 'park', keeper: [['logs', 10]]},
      {id: 'after', label: 'after', needs: ['stock'], onBlocked: 'skip', roles: [{count: 1, jobs: [['goto', {x: 1, y: 2, z: 3}]]}]},
    ];
    const mk = () => new Plan({runners, world, keeper, events, objectives, roster: ['bot11', 'bot12'], chest, file, now: () => now});
    let plan = mk();
    plan.tick();
    assert.ok(bots.every((b) => !b.sent.length), 'off by default: nothing is assigned');
    assert.strictEqual(plan.state().enabled, false);
    assert.throws(() => plan.skip('nope'), /no objective/);
    plan.setEnabled(true);
    plan.tick();
    assert.ok(bots.every((b) => !b.sent.length), 'idle bots are only taken after IDLE_MS');
    now += IDLE_MS;
    plan.tick();
    assert.deepStrictEqual(bots[0].sent, [['homebed', {slot: 7}]]);
    assert.deepStrictEqual(bots[1].sent, [['homebed', {slot: 8}]]);
    assert.deepStrictEqual(bots[2].sent, [], 'bot13 is not in the roster');
    assert.deepStrictEqual(plan.state().bots.map((b) => b.role), ['beds', 'beds']);
    assert.strictEqual(plan.state().current.id, 'beds');
    // bot11 finishes cleanly, bot12 fails: bot11's part is closed, bot12 retries later (not at once)
    now += 6000;
    plan.tick(); // both seen busy
    bots[0].working = false;
    bots[1].working = false;
    bots[1].err = 'homebed: no wool';
    now += 6000;
    plan.tick();
    now += IDLE_MS; // a chain is over once its bot has been idle this long
    plan.tick();
    assert.strictEqual(plan.state().objectives[0].pct, 50);
    assert.match(events.items.map((e) => e.text).join('\n'), /bot12 did not finish beds \(homebed: no wool\)/);
    const n = bots[1].sent.length;
    now += MIN_HOLD_MS; plan.tick(); now += 6000; plan.tick();
    assert.strictEqual(bots[1].sent.length, n, 'a failed slot waits before the next try');
    // it succeeds on the retry
    bots[1].err = '';
    now += 11 * 60 * 1000; plan.tick(); now += IDLE_MS; plan.tick();
    assert.strictEqual(bots[1].sent.length, n + 1, 'retried after the wait');
    now += 6000; plan.tick(); bots[1].working = false; now += 6000; plan.tick(); now += IDLE_MS; plan.tick();
    // the keeper is borrowed for the stock objective: plan quotas, plan chest, roster only, no site
    assert.strictEqual(plan.state().current.id, 'stock');
    assert.deepStrictEqual([keeper.enabled, keeper.chest, keeper.quotas, keeper.site, [...keeper.runners.keys()]], [true, chest, [['logs', 10]], null, ['bot11', 'bot12']]);
    keeper.tick(); now += IDLE_MS; plan.tick(); keeper.tick();
    assert.ok(bots[0].sent.at(-1)[0] === 'stock' || bots[1].sent.at(-1)[0] === 'stock', 'a roster bot counts the plan chest');
    assert.strictEqual(bots[2].sent.length, 0);
    // numbers from before the borrow do not count; a fresh count with enough logs finishes it
    world.noteStock('bot11', {oak_log: 30});
    for (const b of bots) b.working = false;
    now += 6000; plan.tick();
    assert.strictEqual(plan.completed.has('stock'), true);
    assert.deepStrictEqual([keeper.enabled, keeper.chest, keeper.quotas, keeper.site, keeper.runners === runners], [false, keeperChest, [['diamond', 1]], {x: 9, y: 9, z: 9}, true], 'the keeper is given back');
    assert.strictEqual(plan.state().current.id, 'after');
    // restart: still switched on (a deploy must not stop it), and what was done is remembered
    const again = mk();
    assert.strictEqual(again.enabled, true);
    assert.deepStrictEqual([...again.completed].sort(), ['beds', 'stock']);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).results['beds#0:bot11'].ok, true);
    assert.deepStrictEqual(again.state().objectives.map((o) => o.status), ['done', 'done', 'upcoming']);
    again.skip('after');
    assert.ok(mk().skipped.has('after'), 'a skip is saved at once, also while switched off');
    // Stop all: switched off
    plan.setEnabled(false);
    assert.strictEqual(plan.state().enabled, false);
    // a hand-switched keeper is never taken over
    const k2 = new Keeper({runners, world, chest: keeperChest, quotas: [['diamond', 1]], now: () => now});
    k2.setEnabled(true);
    const p2 = new Plan({runners, world, keeper: k2, objectives: objectives.slice(1, 2), roster: ['bot11'], chest, now: () => now});
    p2.setEnabled(true);
    p2.tick();
    assert.deepStrictEqual([k2.chest, k2.quotas], [keeperChest, [['diamond', 1]]]);
    assert.match(p2.state().current.note, /switched on by hand/);
    // a chain that fails between two ticks (never seen busy) is retried after the wait, not at once
    {
      const quick = fake('bot11');
      quick.enqueue = function (type, args) { this.sent.push([type, args]); this.err = 'homebed: no path'; };
      const p4 = new Plan({runners: new Map([['bot11', quick]]), world, objectives: objectives.slice(0, 1), roster: ['bot11'], chest, now: () => now});
      p4.setEnabled(true);
      p4.tick(); now += IDLE_MS; p4.tick();
      assert.strictEqual(quick.sent.length, 1);
      for (let i = 0; i < 20; i++) { now += 6000; p4.tick(); }
      assert.strictEqual(quick.sent.length, 1, 'held, then waiting: no resend');
      assert.strictEqual(p4.fails.get('beds'), 1);
      quick.err = '';
      now += 10 * 60 * 1000; p4.tick();
      assert.strictEqual(quick.sent.length, 2, 'retried after the wait');
    }
    // no keeper at all, or a step that keeps failing: blocked, parked or skipped, never a loop
    const p3 = new Plan({runners, world, keeper: null, objectives: objectives.slice(1), roster: ['bot11'], chest, now: () => now});
    p3.setEnabled(true);
    p3.tick();
    assert.match(p3.blocked.get('stock'), /no keeper/);
    assert.deepStrictEqual(p3.state().parked, [{id: 'stock', why: 'no keeper to run the quotas'}]);
    p3.skip('stock');
    assert.strictEqual(p3.state().current.id, 'after');
    p3.retry('stock');
    assert.strictEqual(p3.state().objectives[0].status, 'parked', 'still no keeper: parked again, not looping');
    assert.ok(MAX_FAILS >= 2);
  }
  // config
  assert.strictEqual(loadConfig({BOT_NAMES: 'bot1'}).planEnable, false);
  assert.deepStrictEqual(loadConfig({BOT_NAMES: 'bot11,bot12', PLAN_ENABLE: '1', PLAN_ROSTER: 'bot11, bot12'}).planRoster, ['bot11', 'bot12']);
  assert.strictEqual(loadConfig({BOT_NAMES: 'bot1', PLAN_ENABLE: '', PLAN_ROSTER: ''}).planEnable, false);
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', PLAN_ENABLE: '1'}), /PLAN_ROSTER/);
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', PLAN_ENABLE: '1', PLAN_ROSTER: 'steve'}), /bot names/);
  assert.throws(() => loadConfig({BOT_NAMES: 'bot1', PLAN_ENABLE: '1', PLAN_ROSTER: 'bot1', AGENT_TOKEN: 'a'.repeat(40), AGENT_BOTS: 'bot1'}), /agent bots/);
}
// ---- a death or disconnect keeps the job; the user's stop does not ----
(async () => {
  const mk = () => new BotRunner('bot1', {host: 'x', port: 1, log: () => {}, world: null, onEvent: () => {}});
  const r = mk();
  const job = {id: 5, type: 'mine', args: {block: 'stone', count: 40}, collected: 12, status: 'running', t: {area: {x: 1, y: 2, z: 3}}, startPos: {x: 9, y: 9, z: 9}};
  r.resumeLater(job, 'died');
  assert.strictEqual(r.queue.length, 1);
  const back = r.queue[0];
  assert.deepStrictEqual([back.id, back.type, back.collected, back.status, back.cancelled, back.resume, back.interruptions], [5, 'mine', 12, 'queued', false, {x: 1, y: 2, z: 3}, 1]);
  assert.strictEqual(job.interrupted, true);
  r.queue = [];
  r.resumeLater({...job, t: undefined}, 'disconnected'); // no dig yet: back to where the job started
  assert.deepStrictEqual(r.queue[0].resume, {x: 9, y: 9, z: 9});
  r.queue = [];
  r.resumeLater({id: 6, type: 'craft', args: {item: 'torch', count: 4}}, 'died'); // crafting is not resumed
  r.resumeLater({id: 7, type: 'rearm', args: {x: 1, y: 2, z: 3}}, 'died');
  r.resumeLater(null, 'died');
  assert.strictEqual(r.queue.length, 0);
  let j = job;
  for (let i = 0; i < 3; i++) { r.resumeLater(j, 'died'); j = r.queue.shift(); }
  assert.strictEqual(j.interruptions, 3);
  r.resumeLater(j, 'died'); // the fourth time it is given up
  assert.strictEqual(r.queue.length, 0);
  // nothing runs while dead or (for a resumed job) offline
  const q = mk();
  let ran = 0;
  const {JOBS} = require('./bots');
  const goto = JOBS.goto;
  JOBS.goto = () => { ran++; };
  q.online = true; q.dead = true;
  q.queue = [{id: 1, type: 'goto', args: {x: 1, y: 2, z: 3}, status: 'queued'}];
  q.pump();
  assert.strictEqual(ran, 0);
  q.dead = false; q.online = false;
  q.queue[0].resume = true;
  q.pump();
  assert.strictEqual(ran, 0);
  q.online = true;
  q.pump();
  await new Promise((res) => setTimeout(res, 50));
  assert.strictEqual(ran, 1);
  JOBS.goto = goto;
})();
// A job that had nothing to do says so in its finished event; the agent reads it.
(async () => {
  const {JOBS} = require('./bots');
  const seen = [];
  const q = new BotRunner('bot1', {host: 'x', port: 1, log: () => {}, world: null, onEvent: (b, k, t) => seen.push(`${k}: ${t}`)});
  q.online = true;
  const goto = JOBS.goto;
  JOBS.goto = (r, job) => { job.noop = job.args.x === 1; };
  q.enqueue('goto', {x: 1, y: 2, z: 3});
  for (let i = 0; i < 100 && !seen.some((e) => e.startsWith('done')); i++) await new Promise((res) => setTimeout(res, 20));
  q.enqueue('goto', {x: 2, y: 2, z: 3});
  for (let i = 0; i < 100 && seen.filter((e) => e.startsWith('done')).length < 2; i++) await new Promise((res) => setTimeout(res, 20));
  JOBS.goto = goto;
  const done = seen.filter((e) => e.startsWith('done'));
  assert.match(done[0], /^done: finished: goto 1 2 3 - already complete \(\d+ s\)$/);
  assert.match(done[1], /^done: finished: goto 2 2 3 \(\d+ s\)$/, 'a job that worked has no such note');
})();
// A job queued after "stop" must survive the stopped job winding down.
(async () => {
  const {JOBS} = require('./bots');
  const q = new BotRunner('bot1', {host: 'x', port: 1, log: () => {}, world: null});
  q.online = true;
  let release;
  const said = [];
  JOBS.say = (r, job) => (said.push(job.args.text), job.args.text === 'slow' ? new Promise((res) => (release = res)) : null);
  q.enqueue('say', {text: 'slow'});
  q.enqueue('stop');
  q.enqueue('say', {text: 'next'});
  release();
  for (let i = 0; i < 150 && said.length < 2; i++) await new Promise((res) => setTimeout(res, 20));
  assert.deepStrictEqual(said, ['slow', 'next']);

  // in-game view: stone floor at y=60, a gold block straight ahead (-z), sky above
  const {render, cast} = require('./view');
  const world = (x, y, z) => (y <= 60 ? 'stone' : x === 0 && z === -5 && y === 61 ? 'gold_block' : 'air');
  assert.strictEqual(cast(world, 0.5, 61.5, 0.5, 0, 0, -1).name, 'gold_block', 'yaw 0 looks to -z');
  assert.strictEqual(cast(world, 0.5, 61.5, 0.5, 0, -1, 0).name, 'stone');
  assert.strictEqual(cast((x, y, z) => (z < -3 ? null : 'air'), 0.5, 61.5, 0.5, 0, 0, -1), null, 'unloaded chunk');
  const img = render({blockAt: world, eye: {x: 0.5, y: 61.6, z: 0.5}, yaw: 0, pitch: 0, w: 16, h: 9});
  assert.deepStrictEqual([...img.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature');
  const raw = require('node:zlib').inflateSync(img.subarray(41, img.length - 12)); // IHDR is 25 bytes after the signature
  const px = (x, y) => [...raw.subarray(y * 49 + 1 + x * 3, y * 49 + 4 + x * 3)];
  assert.deepStrictEqual(px(8, 0), [135, 175, 235], 'sky at the top');
  assert.ok(px(8, 8)[0] < 135 && px(8, 8)[2] < 200, 'floor at the bottom: ' + px(8, 8));
  // a frame never runs past its deadline: past deadline = all sky; a slow world stops early
  const skyOnly = require('node:zlib').inflateSync((() => { const i = render({blockAt: world, eye: {x: 0.5, y: 61.6, z: 0.5}, yaw: 0, pitch: 0, w: 16, h: 9, deadline: 0}); return i.subarray(41, i.length - 12); })());
  assert.deepStrictEqual([...skyOnly.subarray(8 * 49 + 1 + 24, 8 * 49 + 4 + 24)], [135, 175, 235], 'past the deadline the floor is not cast');
  const slow = (x, y, z) => { const end = Date.now() + 1; while (Date.now() < end); return world(x, y, z); };
  let t0 = Date.now();
  render({blockAt: slow, eye: {x: 0.5, y: 61.6, z: 0.5}, yaw: 0, pitch: 0, w: 256, h: 144, deadline: t0 + 50});
  assert.ok(Date.now() - t0 < 400, `a slow frame stops near its deadline (${Date.now() - t0} ms)`);
  // botView reads block state ids (no Block object per step); unloaded columns stay unloaded
  const {botView} = require('./view');
  const vbot = {entity: {position: {x: 0.5, y: 61, z: 0.5, distanceTo: () => 0}, yaw: 0, pitch: -1.2, eyeHeight: 1.62}, entities: {},
    registry: {blocksByStateId: {0: {name: 'air'}, 1: {name: 'stone'}}},
    world: {getColumnAt: (p) => (p.z < -20 ? null : {}), getBlockStateId: (p) => (p.y <= 60 ? 1 : 0)}};
  const vraw = require('node:zlib').inflateSync((() => { const i = botView(vbot, {w: 16, h: 9}); return i.subarray(41, i.length - 12); })());
  assert.ok(vraw[8 * 49 + 1 + 24] < 135, 'looking down at stone');

  // settings: validated, merged over defaults, kept across a restart in STATE_DIR
  const {Settings, DEFAULTS} = require('./settings');
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'mcbots-'));
  const st = new Settings(dir);
  assert.deepStrictEqual(st.get('bot1'), DEFAULTS);
  assert.deepStrictEqual(st.set('bot1', {fightRange: 12, defend: false, junk: 1}), {...DEFAULTS, fightRange: 12, defend: false});
  assert.throws(() => st.set('bot1', {fightRange: 99}), /fightRange/);
  assert.throws(() => st.set('bot1', {defend: 'yes'}), /defend/);
  assert.deepStrictEqual(new Settings(dir).get('bot1'), {...DEFAULTS, fightRange: 12, defend: false}, 'survives a restart');
  assert.deepStrictEqual(new Settings('').get('bot1'), DEFAULTS, 'no STATE_DIR: memory only');

  // safe digging: fluids next to the target, or a drop under the bot's feet
  const {unsafeDig} = require('./bots');
  const {Vec3} = require('vec3');
  const fake = (blocks, feet) => ({entity: {position: new Vec3(feet[0] + 0.5, feet[1], feet[2] + 0.5)}, blockAt: (p) => ({name: blocks[`${p.x},${p.y},${p.z}`] || 'stone', boundingBox: (blocks[`${p.x},${p.y},${p.z}`] || 'stone') === 'stone' ? 'block' : 'empty'})});
  assert.strictEqual(unsafeDig(fake({}, [0, 10, 0]), new Vec3(3, 10, 0)), null, 'plain stone is fine');
  assert.match(unsafeDig(fake({'4,10,0': 'water'}, [0, 10, 0]), new Vec3(3, 10, 0)), /water next to it/);
  assert.match(unsafeDig(fake({'3,11,0': 'lava'}, [0, 10, 0]), new Vec3(3, 10, 0)), /lava/);
  assert.strictEqual(unsafeDig(fake({'0,8,0': 'air', '0,7,0': 'air'}, [0, 10, 0]), new Vec3(0, 9, 0)), null, 'a drop of 3 is fine');
  assert.match(unsafeDig(fake({'0,8,0': 'air', '0,7,0': 'air', '0,6,0': 'air', '0,5,0': 'air'}, [0, 10, 0]), new Vec3(0, 9, 0)), /drop/);
  assert.match(unsafeDig(fake({'0,8,0': 'air', '0,7,0': 'lava'}, [0, 10, 0]), new Vec3(0, 9, 0)), /lava below/);

  // places: validated, replaced by name, kept across a restart; first supply wins
  const {Places} = require('./places');
  const pdir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'mcbots-p-'));
  const pl = new Places(pdir);
  pl.set({name: 'Forest', kind: 'site', x: -258, y: 65, z: -210});
  pl.set({name: 'Main chest', kind: 'supply', x: '-260', y: '65', z: '-213'});
  assert.deepStrictEqual(pl.first('supply'), {name: 'Main chest', kind: 'supply', dim: 'overworld', x: -260, y: 65, z: -213});
  pl.set({name: 'Forest', kind: 'site', x: -250, y: 66, z: -200});
  assert.strictEqual(pl.list.length, 2, 'same name replaces');
  assert.throws(() => pl.set({name: 'x', kind: 'castle', x: 0, y: 0, z: 0}), /kind/);
  assert.throws(() => pl.set({name: '<script>', kind: 'site', x: 0, y: 0, z: 0}), /name/);
  assert.throws(() => pl.set({name: 'deep', kind: 'site', x: 0, y: 999, z: 0}), /y must/);
  assert.deepStrictEqual(new Places(pdir).list.map((p) => [p.name, p.x]), [['Forest', -250], ['Main chest', -260]], 'survives a restart');
  pl.remove('Forest');
  assert.throws(() => pl.remove('Forest'), /no place/);

  // MC-2: sealing never changes a neighbour inside a protected area, and honours a stop
  {
    const {sealFluids, Cancelled} = require('./bots');
    const {Vec3} = require('vec3');
    const make = (blocks, areas, onPlace) => {
      const placed = [];
      const bot = {
        blockAt: (p) => { const name = blocks[`${p.x},${p.y},${p.z}`]; return name ? {name, position: new Vec3(p.x, p.y, p.z)} : null; },
        inventory: {items: () => [{name: 'cobblestone'}]},
        equip: async () => {},
        placeBlock: async (target, face) => { const at = target.position.plus(face); placed.push(`${at.x},${at.y},${at.z}`); blocks[`${at.x},${at.y},${at.z}`] = 'cobblestone'; onPlace?.(); },
      };
      return {r: {bot, protectedAreas: areas, emit() {}}, placed};
    };
    const T = new Vec3(10, 64, 0);
    // ore outside the boundary, water inside it: no sealing, nothing placed, target stays unmined (false)
    let w = make({'10,64,0': 'diamond_ore', '11,64,0': 'water'}, [[11, -5, 20, 5]]);
    assert.strictEqual(await sealFluids(w.r, {cancelled: false}, T), false);
    assert.deepStrictEqual(w.placed, []);
    // one forbidden neighbour among several: still nothing placed, not even on the allowed one
    w = make({'10,64,0': 'diamond_ore', '10,65,0': 'water', '11,64,0': 'lava'}, [[11, -5, 20, 5]]);
    assert.strictEqual(await sealFluids(w.r, {cancelled: false}, T), false);
    assert.deepStrictEqual(w.placed, []);
    // an unprotected neighbour is sealed
    w = make({'10,64,0': 'diamond_ore', '11,64,0': 'water'}, [[100, 100, 110, 110]]);
    assert.strictEqual(await sealFluids(w.r, {cancelled: false}, T), true);
    assert.deepStrictEqual(w.placed, ['11,64,0']);
    // a stop during sealing: the first placement happens, the second never does
    const job = {cancelled: false};
    w = make({'10,64,0': 'diamond_ore', '11,64,0': 'water', '10,65,0': 'water'}, [], () => { job.cancelled = true; });
    await assert.rejects(sealFluids(w.r, job, T), Cancelled);
    assert.strictEqual(w.placed.length, 1, 'no placement after the stop');
  }

  // guard job arguments
  const gq = new BotRunner('bot2', {host: 'x', port: 1, log: () => {}, world: null});
  gq.online = true;
  JOBS.guard = () => new Promise(() => {}); // never ends; we only check the queued args
  gq.enqueue('guard', {x: '1', y: '64', z: '-3'});
  assert.deepStrictEqual(gq.current?.args || gq.queue[0]?.args, {x: 1, y: 64, z: -3, radius: 16});
  assert.throws(() => gq.enqueue('guard', {player: 'Steve', radius: 99}), /radius/);
  assert.throws(() => gq.enqueue('guard', {player: 'bad name!'}), /player/);
  { // level: tunnels and branches off the shaft walls (pure geometry, validation, then the job against a fake world)
    const L = require('./level');
    const {VALIDATE, Cancelled, stairRing, NATURAL} = require('./bots');
    const {Vec3} = require('vec3');
    const shaft = {x1: -291, z1: -222, x2: -276, z2: -207};
    // 16 wide: the middle is z -215 (x -284); the west tunnel leaves the wall at x -291 one block outside it
    const plan = L.armPlan(shaft, 0, 32, 8);
    assert.deepStrictEqual([plan.main[0], plan.main.at(-1), plan.main.length], [{x: -292, z: -215}, {x: -323, z: -215}, 32]);
    assert.strictEqual(plan.branches.length, 20, '10 branch points, 2 sides');
    assert.deepStrictEqual(plan.branches.map((b) => b.k).slice(0, 3), [30, 30, 27], 'farthest first');
    const near = plan.branches.filter((b) => b.k === 3).map((b) => b.cells);
    assert.deepStrictEqual(near.map((c) => [c[0], c.at(-1)]), [[{x: -294, z: -214}, {x: -294, z: -207}], [{x: -294, z: -216}, {x: -294, z: -223}]]);
    assert.ok(plan.branches.every((b) => b.cells.length === 8));
    const [east, north, south] = [1, 2, 3].map((d) => L.armPlan(shaft, d, 32, 8));
    assert.deepStrictEqual([east.main[0], north.main[0], south.main[0]], [{x: -275, z: -215}, {x: -284, z: -223}, {x: -284, z: -206}]);
    assert.deepStrictEqual(L.armPlan(shaft, 0, 8, 0).branches, [], 'branch 0: no branches');
    assert.deepStrictEqual(L.armPlan(shaft, 0, 5, 3).branches.map((b) => b.k), [3, 3]);
    assert.strictEqual(new Set(['bot11', 'bot12', 'bot13', 'bot14'].map((n) => L.armOrder(n)[0])).size, 4, 'four bots start on four different arms');
    assert.deepStrictEqual(L.armOrder('bot11').slice().sort(), [0, 1, 2, 3]);
    // validation: the shaft's box, y inside its depth, defaults 32 / 8
    assert.deepStrictEqual(VALIDATE.level({...shaft, y: 16}), {...shaft, top: 80, y: 16, length: 32, branch: 8});
    assert.strictEqual(VALIDATE.level({...shaft, y: -58, length: 64, branch: 16}).length, 64);
    for (const bad of [{y: -59}, {y: 80}, {y: 'x'}, {y: 16, length: 3}, {y: 16, length: 65}, {y: 16, branch: 17}, {y: 16, x2: -290}]) assert.throws(() => VALIDATE.level({...shaft, ...bad}), /y must|length must|branch must|shaft is/, JSON.stringify(bad));

    // the job: a 3 x 3 shaft at 0..2, tunnels of 4, branches of 2, at y 10, in a world of stone
    const AIR = {name: 'air', boundingBox: 'empty', type: 0};
    const world = (over = {}) => {
      const cells = new Map(Object.entries(over));
      const key = (p) => `${p.x},${p.y},${p.z}`;
      const blockAt = (p) => {
        const c = cells.get(key(p));
        if (c) return {position: p, type: 1, ...c};
        if (Math.abs(p.x) > 30 || Math.abs(p.z) > 30) return null;
        return p.x >= 0 && p.x <= 2 && p.z >= 0 && p.z <= 2 ? {position: p, ...AIR} : {position: p, name: 'stone', boundingBox: 'block', type: 1};
      };
      const dug = [];
      const digAt = async (r, job, p, want) => {
        const b = blockAt(p);
        if (b.boundingBox === 'empty' || !want(b.name)) return false;
        dug.push(key(p));
        cells.set(key(p), AIR);
        if (blockAt(p.offset(0, 1, 0)).name === 'gravel') { cells.set(key(p), {name: 'gravel', boundingBox: 'block', type: 2}); cells.set(key(p.offset(0, 1, 0)), AIR); } // falls into the hole
        job.onDig?.(job);
        return true;
      };
      return {blockAt, dug, digAt};
    };
    const run = async (w, {hub, areas = [], onDig, reserved, name = 'bot11', walkTo = async () => {}, startY = 10, args = {}} = {}) => {
      const infos = [];
      const {level} = L.makeLevel({
        goNear: async (r, job, x, y, z) => walkTo(x, y, z, r),
        waitCalm: async () => {},
        guard: (job) => { if (job.cancelled) throw new Cancelled('stopped'); },
        sleep: async () => {},
        digAt: w.digAt, upkeep: async () => {}, NATURAL, stairRing, at: (c) => `${c.x} ${c.y} ${c.z}`,
      });
      const job = {t: {}, cancelled: false, type: 'level', args: {x1: 0, z1: 0, x2: 2, z2: 2, top: 80, y: 10, length: 4, branch: 2, ...args}, onDig};
      const r = {name, bot: {blockAt: w.blockAt, game: {dimension: 'overworld'}, entity: {position: new Vec3(1.5, startY, 1.5)}}, world: hub, protectedAreas: areas, reserved, emit: (k, t) => infos.push(t)};
      await level(r, job);
      return {job, infos};
    };
    const air = (w, x, y, z) => w.blockAt(new Vec3(x, y, z)).boundingBox === 'empty';

    // four tunnels (4 columns) + branches (2 sides x 2 cells) = 8 columns of 2 blocks each; the ore and its vein too
    let w = world({'-2,10,2': {name: 'iron_ore'}, '-2,10,3': {name: 'iron_ore'}, '-2,9,2': {name: 'cobblestone'}, '5,10,-9': {name: 'diamond_ore'}});
    let out = await run(w);
    assert.strictEqual(out.job.ores, 2, 'the ore next to the tunnel and its vein; the far one stays');
    assert.strictEqual(w.dug.length, 4 * 8 * 2 + 2, w.dug.length);
    for (const [x, z] of [[-1, 1], [-4, 1], [1, -4], [1, 5], [5, 1], [-3, 3], [-3, -1], [3, 5]]) assert.ok(air(w, x, 10, z) && air(w, x, 11, z), `${x},${z}`);
    assert.ok(!air(w, 5, 10, -9) && !air(w, -2, 9, 2) && !air(w, -1, 12, 1), 'the far ore, the floor and the ceiling stay');
    assert.ok(out.infos.some((m) => /level y 10 finished: 2 ores$/.test(m)), out.infos.join('|'));
    assert.strictEqual(out.job.t.total, 32, 'columns of the plan: 4 arms x 8');
    // protected ground ends the arm there; its branches are not started; the other arms are dug
    w = world();
    out = await run(w, {areas: [[-10, -10, -3, 10]]});
    assert.ok(air(w, -2, 10, 1) && !air(w, -3, 10, 1) && !air(w, -4, 10, 1) && !air(w, -3, 10, 2), 'west stops before x -3, no branch');
    assert.ok(air(w, 5, 10, 1) && air(w, 1, 10, -4) && air(w, 1, 10, 5), 'the other arms are dug');
    assert.ok(out.infos.some((m) => /the west tunnel\(s\) ended early/.test(m)), out.infos.join('|'));
    // a block that must stay (a chest), a fluid and a reserved cell each end their arm
    w = world({'-2,10,1': {name: 'chest', boundingBox: 'block'}, '1,11,-2': {name: 'water', boundingBox: 'empty'}});
    out = await run(w, {reserved: (x, y, z) => x === 5 && y === 10 && z === 1});
    assert.ok(air(w, -1, 10, 1) && !air(w, -3, 10, 1) && w.blockAt(new Vec3(-2, 10, 1)).name === 'chest', 'the chest stays, the tunnel ends');
    assert.ok(air(w, 1, 10, -1) && !air(w, 1, 10, -3), 'water ends the north tunnel');
    assert.ok(air(w, 4, 10, 1) && !air(w, 5, 10, 1), 'a reserved cell ends the east tunnel');
    // gravel above falls into the hole: it is dug again
    w = world({'-1,12,1': {name: 'gravel', boundingBox: 'block'}});
    await run(w);
    assert.ok(air(w, -1, 10, 1) && air(w, -1, 11, 1), 'the fallen gravel was dug too');
    // another bot holds a block: that arm waits for the next pass and is dug then (3 passes at most)
    let denied = 0;
    w = world();
    await run(w, {hub: {claim: async (n, k) => !(k === 'overworld:5,10,1' && denied++ < 2), release: () => {}}});
    assert.ok(air(w, 5, 10, 1) && air(w, 6, 11, 1) && denied === 3, `busy block retried, dug on pass 3 (asked ${denied})`);
    w = world();
    await run(w, {hub: {claim: async (n, k) => k !== 'overworld:5,10,1', release: () => {}}});
    assert.ok(!air(w, 5, 10, 1) && air(w, -1, 10, 1), 'a block that stays busy is left, the rest is dug');
    // from the surface the way down is the stair, 8 layers per leg, and no walk may dig on it
    const legs = [];
    w = world();
    await run(w, {walkTo: async (x, y, z, r) => { legs.push([y, String(r.digOnly)]); if (r.digOnly) r.bot.entity.position.y = y; }, startY: 30, args: {y: 10}});
    assert.deepStrictEqual(legs.filter((l) => l[1] === '/$^/').map((l) => l[0]), [22, 14, 10], JSON.stringify(legs));
    assert.ok(legs.filter((l) => l[1] !== '/$^/').every((l) => l[1] === 'undefined') && air(w, -1, 10, 1), 'only the way down is dig-free; the tunnels are dug afterwards');
    // a tunnel mouth that cannot be reached is tried on every pass (4 walks each), then left and reported
    let walks = 0;
    w = world();
    out = await run(w, {walkTo: async (x) => { if (x < 0) { walks++; throw new Error('could not reach: The goal was changed'); } }});
    assert.ok(!air(w, -1, 10, 1) && air(w, 1, 10, -4) && air(w, 5, 10, 1) && walks === 12, `west left (${walks} walks)`);
    assert.ok(out.infos.some((m) => /the west tunnel\(s\) were left/.test(m)), out.infos.join('|'));
    // a Stop ends it between blocks
    w = world();
    await assert.rejects(run(w, {onDig: (job) => { if (w.dug.length === 3) job.cancelled = true; }}), Cancelled);
    assert.strictEqual(w.dug.length, 3, 'nothing is dug after the Stop');
  }
    const {storeFor} = require('./storage');
  const food = (n) => n === 'bread';
  for (const n of ['oak_log', 'oak_planks', 'stick', 'cobblestone', 'coal', 'torch', 'raw_iron', 'iron_ingot', 'iron_pickaxe', 'oak_sapling', 'white_wool', 'red_bed', 'crafting_table', 'furnace', 'chest', 'scaffolding']) assert.strictEqual(storeFor(n, food), 'base', n);
  assert.strictEqual(storeFor('bread', food), 'base');
  for (const n of ['granite', 'dirt', 'sand', 'azure_bluet', 'leaf_litter', 'rotten_flesh', 'string', 'bone', 'egg', 'arrow', 'oak_pressure_plate', 'smooth_basalt']) assert.strictEqual(storeFor(n, food), 'room', n);
  { // surplus above the keeper quota goes to the hall, not the base chest (2026-10-10: 569 cobblestone left no room for torches)
    const {overCap} = require('./storage');
    const full = {cobblestone: 569, oak_log: 400, birch_log: 109, oak_sapling: 200, birch_sapling: 110, torch: 0, coal: 31};
    const over = (n) => overCap(n, full);
    for (const n of ['cobblestone', 'spruce_log', 'jungle_sapling']) assert.strictEqual(storeFor(n, food, over), 'room', n);
    for (const n of ['torch', 'coal', 'stone_bricks', 'oak_planks', 'bread']) assert.strictEqual(storeFor(n, food, over), 'base', n);
    assert.strictEqual(storeFor('stone_bricks', food), 'base');
    assert.ok(overCap('charcoal', {coal: 32}) && !overCap('charcoal', {coal: 31}), 'charcoal counts as coal');
    assert.ok(overCap('cobblestone', {cobblestone: 192}, -64) && !overCap('cobblestone', {cobblestone: 191}, -64), 'carry-out stops at the quota');
    assert.ok(!overCap('granite', {granite: 9999}), 'no quota: the base/room split decides');
    assert.ok(overCap('bread', {bread: 193}, -64) && overCap('iron_pickaxe', {iron_pickaxe: 3}, -1) && !overCap('iron_pickaxe', {iron_pickaxe: 2}, -1), 'bread above 128 and a third pickaxe go to the hall (2026-10-20)');
  }
  { // the Keeper can make stone bricks from the chest's cobblestone
    const {PLANS} = require('./keeper');
    const c = {x: 1, y: 2, z: 3};
    const ok = PLANS.stone_bricks(16, c, {cobblestone: 24, coal: 2, oak_log: 1});
    assert.deepStrictEqual(ok.map((j) => j[0]), ['withdraw', 'withdraw', 'withdraw', 'smelt', 'craft', 'deposit']);
    assert.deepStrictEqual([ok[3][1].item, ok[3][1].count, ok[4][1].item, ok[5][1].only], ['cobblestone', 16, 'stone_bricks', 'stone_bricks']);
    assert.match(PLANS.stone_bricks(16, c, {cobblestone: 23, coal: 2, oak_log: 1}).blocked, /24 cobblestone/);
  }
  const {BASE} = require('./plan-config');
  assert.strictEqual(BASE.roomChests.length, 8);
  console.log('ok');
})();

// MC-1: Stop is decided by the server: standing orders off, saved jobs dropped (also those waiting
// for an offline bot), persistence before the answer, a worker that is away reported, not claimed.
(async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const net = require('node:net');
  const {spawn} = require('node:child_process');
  const WebSocket = require('ws');
  const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  const TOKEN = 'c0ffee11'.repeat(5);
  const H = {'tailscale-user-login': 'a@github'};
  const launch = async (dir) => {
    const port = await freePort();
    const wport = await freePort();
    const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      env: {PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', BOT_NAMES: 'bot1,bot2', STATE_DIR: dir, SUPPLY_CHEST: '1,64,1', KEEPER_QUOTAS: 'logs:64', PLAN_ENABLE: '1', PLAN_ROSTER: 'bot1', WORKER_PORT: String(wport), WORKER_TOKEN: TOKEN, DASHBOARD_PORT: String(port), DASHBOARD_HOST: '127.0.0.1', ALLOWED_TS_LOGINS: 'a@github', MC_HOST: '127.0.0.1', MC_PORT: '1', BOT_PASSWORD_SEED: 'test'},
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('server did not start')), 8000);
      child.stdout.on('data', (b) => { if (String(b).includes('listening')) { clearTimeout(to); res(); } });
      child.on('exit', (c) => rej(new Error(`server exited early (${c})`)));
    });
    const call = (pth, body) => fetch(`http://127.0.0.1:${port}${pth}`, {method: 'POST', headers: {'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, ...H}, body: JSON.stringify(body)});
    const get = async (pth) => (await fetch(`http://127.0.0.1:${port}${pth}`, {headers: H})).json();
    const stop = () => new Promise((res) => { child.once('exit', res); child.kill('SIGINT'); });
    return {port, wport, call, get, stop};
  };
  const saved = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'jobs.json'), 'utf8'));
  const jobs = {bot1: [{type: 'shift', args: {block: 'logs', x: 1, y: 64, z: 1}}], bot2: [{type: 'guard', args: {x: 5, y: 64, z: 5, radius: 16}}]};
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'mcbots-stopA-'));
  fs.writeFileSync(path.join(dirA, 'jobs.json'), JSON.stringify(jobs));

  // A: keeper on, saved jobs waiting for offline bots, a worker that joined and left
  let a = await launch(dirA);
  try {
    // Each page gets a CSP with its own inline script and style; the new one has no style attributes (blocked)
    for (const [pth, file] of [['/', 'index.html'], ['/mehr', 'legacy.html']]) {
      const policy = (await fetch(`http://127.0.0.1:${a.port}${pth}`, {headers: H})).headers.get('content-security-policy');
      const html = fs.readFileSync(path.join(__dirname, 'public', file), 'utf8');
      for (const re of [/<script>([\s\S]*?)<\/script>/, /<style>([\s\S]*?)<\/style>/]) {
        assert.ok(policy.includes(require('node:crypto').createHash('sha256').update(html.match(re)[1]).digest('base64')), `${pth} allows its own ${re.source.slice(1, 6)}`);
      }
      if (pth === '/') assert.ok(!/<[^>]*\sstyle="/.test(html), 'no style attributes on the new page');
    }
    assert.strictEqual((await (await a.call('/api/keeper', {enabled: true})).json()).enabled, true);
    assert.strictEqual((await a.get('/api/state')).plan.enabled, false, 'the plan is available but off');
    assert.strictEqual((await a.call('/api/plan', {skip: 'nope'})).status, 400);
    assert.strictEqual((await a.call('/api/plan', {})).status, 400);
    assert.strictEqual((await (await a.call('/api/plan', {enabled: true})).json()).enabled, true);
    const wk = await new Promise((res, rej) => { const ws = new WebSocket(`ws://127.0.0.1:${a.wport}/worker`, {headers: {Authorization: `Bearer ${TOKEN}`}}); ws.on('open', () => res(ws)); ws.on('error', rej); });
    wk.send(JSON.stringify({t: 'hello', v: 1, host: 'laptop', bots: ['bot5']}));
    for (let i = 0; i < 100 && !(await a.get('/api/state')).bots.some((b) => b.name === 'bot5'); i++) await new Promise((r) => setTimeout(r, 50));
    wk.close();
    for (let i = 0; i < 100 && (await a.get('/api/state')).bots.find((b) => b.name === 'bot5')?.connected; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(saved(dirA), jobs, 'pending jobs are kept while their bots are away');
    const res = await a.call('/api/job', {bots: 'all', type: 'stop'});
    const body = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(body.keeperOff, true);
    assert.deepStrictEqual(body.unreached, ['bot5'], 'the absent worker is reported, not claimed as stopped');
    assert.deepStrictEqual(saved(dirA), {}, 'persisted before the answer: nothing can come back');
    assert.strictEqual((await a.get('/api/state')).keeper.enabled, false);
    assert.strictEqual((await a.get('/api/plan')).enabled, false, 'Stop all switches the plan off too');
  } finally {
    await a.stop();
  }
  // stop followed by a process restart: nothing resumes, standing orders stay off
  a = await launch(dirA);
  try {
    await new Promise((r) => setTimeout(r, 2500)); // longer than the 2 s resume/save tick
    assert.deepStrictEqual((await a.get('/api/events?since=0')).events.filter((e) => /resumed/.test(e.text)), []);
    assert.strictEqual((await a.get('/api/state')).keeper.enabled, false);
    assert.deepStrictEqual(saved(dirA), {});
  } finally {
    await a.stop();
  }

  // B: per-bot stop drops only that bot's saved jobs; a failed state write is reported, not hidden
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'mcbots-stopB-'));
  fs.writeFileSync(path.join(dirB, 'jobs.json'), JSON.stringify(jobs));
  const b = await launch(dirB);
  try {
    const one = await b.call('/api/job', {bots: ['bot1'], type: 'stop'});
    assert.strictEqual(one.status, 200);
    assert.deepStrictEqual(saved(dirB), {bot2: jobs.bot2}, "only bot1's saved job is gone");
    fs.rmSync(path.join(dirB, 'jobs.json'));
    fs.mkdirSync(path.join(dirB, 'jobs.json')); // writes now fail
    const bad = await b.call('/api/job', {bots: ['bot2'], type: 'stop'});
    assert.strictEqual(bad.status, 500);
    assert.match((await bad.json()).error, /stopped, but the stopped state could not be saved/);
  } finally {
    await b.stop();
  }

  // C: worker bots - settings are forwarded and kept, kept jobs come back once the worker is connected again
  const dirC = fs.mkdtempSync(path.join(os.tmpdir(), 'mcbots-workerC-'));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, what, ms = 6000) => {
    for (let t = 0; t < ms; t += 50) {
      const v = await f();
      if (v) return v;
      await sleep(50);
    }
    throw new Error(`timed out: ${what}`);
  };
  const worker = (s, status) => new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${s.wport}/worker`, {headers: {Authorization: `Bearer ${TOKEN}`}});
    const msgs = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
    ws.on('open', () => {
      ws.send(JSON.stringify({t: 'hello', v: 1, host: 'laptop', bots: ['bot5']}));
      if (status) ws.send(JSON.stringify({t: 'status', bots: [{name: 'bot5', online: true, ...status}]}));
      res({ws, msgs});
    });
    ws.on('error', rej);
  });
  const shift = {type: 'shift', args: {block: 'logs', x: 1, y: 64, z: 1}};
  let c = await launch(dirC);
  try {
    let w = await worker(c, {kept: [shift]});
    const welcome = await until(() => w.msgs.find((m) => m.t === 'welcome'), 'welcome');
    assert.strictEqual(welcome.settings.bot5.defend, true, 'defaults travel with the welcome');
    await until(async () => (await c.get('/api/state')).bots.find((b) => b.name === 'bot5')?.online, 'bot5 online');
    assert.strictEqual((await c.get('/api/state')).bots.find((b) => b.name === 'bot5').settings.eatBelow, 15, 'the dashboard shows remote settings like local ones');
    assert.strictEqual((await c.call('/api/settings', {bot: 'bot5', settings: {defend: false, eatBelow: 10}})).status, 200);
    const frame = await until(() => w.msgs.find((m) => m.t === 'settings'), 'settings frame');
    assert.deepStrictEqual([frame.bot, frame.settings.defend, frame.settings.eatBelow], ['bot5', false, 10]);
    for (const bad of [{eatBelow: 99}, {defend: 'yes'}]) {
      assert.strictEqual((await c.call('/api/settings', {bot: 'bot5', settings: bad})).status, 400);
    }
    assert.strictEqual((await c.call('/api/settings', {bot: 'bot99', settings: {defend: false}})).status, 400);
    assert.strictEqual(w.msgs.filter((m) => m.t === 'settings').length, 1, 'refused settings never reach the worker');
    await until(() => { try { return saved(dirC).bot5; } catch { return null; } }, 'worker job saved', 5000);
    assert.deepStrictEqual(saved(dirC).bot5, [shift]);
    w.ws.close();
    await until(async () => !(await c.get('/api/state')).bots.find((b) => b.name === 'bot5').connected, 'worker gone');
    assert.strictEqual((await c.call('/api/settings', {bot: 'bot5', settings: {torches: false}})).status, 200, 'accepted while the worker is away');
    await sleep(2200);
    assert.deepStrictEqual(saved(dirC).bot5, [shift], 'its job stays in the file while the worker is away');
  } finally {
    await c.stop();
  }
  // hub restart: the worker connects, the idle bot gets its settings and its shift back
  c = await launch(dirC);
  try {
    const w = await worker(c, {job: null, queue: []});
    const welcome = await until(() => w.msgs.find((m) => m.t === 'welcome'), 'welcome after restart');
    assert.deepStrictEqual([welcome.settings.bot5.defend, welcome.settings.bot5.eatBelow, welcome.settings.bot5.torches], [false, 10, false], 'settings survive a hub restart');
    const job = await until(() => w.msgs.find((m) => m.t === 'job'), 'shift resumed', 5000);
    assert.deepStrictEqual([job.bot, job.type, job.args], ['bot5', 'shift', shift.args]);
    assert.ok((await c.get('/api/events?since=0')).events.some((e) => e.bot === 'bot5' && /resumed after restart: shift/.test(e.text)));
    w.ws.close();
  } finally {
    await c.stop();
  }
  // a worker that kept playing through the hub restart is not given the job twice
  fs.writeFileSync(path.join(dirC, 'jobs.json'), JSON.stringify({bot5: [shift]}));
  c = await launch(dirC);
  try {
    const w = await worker(c, {job: {label: 'shift logs', type: 'shift'}, queue: [], kept: [shift]});
    await until(async () => (await c.get('/api/state')).bots.find((b) => b.name === 'bot5')?.online, 'busy bot online');
    await sleep(2500);
    assert.deepStrictEqual(w.msgs.filter((m) => m.t === 'job'), []);
    assert.deepStrictEqual(saved(dirC).bot5, [shift], 'its reported job stays saved');
    // Stop all reaches it and empties the file at once (the worker's old report is not trusted)
    assert.strictEqual((await c.call('/api/job', {bots: 'all', type: 'stop'})).status, 200);
    assert.deepStrictEqual(saved(dirC), {});
    await until(() => w.msgs.find((m) => m.t === 'job' && m.type === 'stop'), 'stop forwarded');
    w.ws.close();
  } finally {
    await c.stop();
  }
  console.log('ok');
})();

// B3: build() takes what it lacks from the supply chest, only that, never when removing.
(async () => {
  const B = require('./build');
  const {Vec3} = require('vec3');
  const bpArgs = (remove = false) => ({origin: {x: 0, y: 64, z: 0}, blocks: Array.from({length: 9}, (_, i) => ({x: i % 3, y: 0, z: Math.floor(i / 3), block: 'cobblestone'})), remove});
  // r.bot: ground below y 64, air above; the carried inventory is a mutable list.
  const fake = (carried, supplyChest = {x: 5, y: 64, z: 5}) => {
    const items = carried.map(([name, count]) => ({name, count}));
    const mv = {exclusionAreasBreak: [], exclusionAreasPlace: [], scafoldingBlocks: []};
    const bot = {game: {dimension: 'minecraft:overworld'}, pathfinder: {movements: mv}, registry: {itemsByName: {cobblestone: {id: 1}}},
      blockAt: (p) => ({name: p.y < 64 ? 'stone' : 'air', position: p}), inventory: {items: () => items}};
    return {r: {bot, protectedAreas: [], supplyChest, name: 'bot6'}, items};
  };
  const run = (r, withdraw, args, passedAfter = null) => {
    let guards = 0;
    const guard = () => { if (passedAfter !== null && guards++ >= passedAfter) throw new Error('passed-check'); };
    const build = B.makeBuild({goNear: async () => {}, guard, sleep: async () => {}, goals: {}, digAt: async () => {}, withdraw});
    return build(r, {args, t: {}});
  };
  const calls = [];
  const give = (f) => async (r, job, item, count) => { calls.push([item, count]); f(item, count); };
  // 5 carried, 4 missing: exactly 4 are taken, then the build goes on (the first guard of the place loop ends the test)
  let f = fake([['cobblestone', 5]]);
  await assert.rejects(run(f.r, give((item, n) => f.items[0].count += n), bpArgs(), 3), /passed-check/);
  assert.deepStrictEqual(calls, [['cobblestone', 4]], 'only the missing count is taken');
  // nothing carried, chest has no cobblestone: the item error is absorbed, the recount names the shortage
  calls.length = 0;
  f = fake([]);
  await assert.rejects(run(f.r, async (r, j, item, n) => { calls.push([item, n]); throw new Error(`no ${item} in the chest`); }, bpArgs()), /missing material: 9 cobblestone \(not in the supply chest either\)/);
  assert.deepStrictEqual(calls, [['cobblestone', 9]]);
  // the chest holds only 3 of 9: still short by 6
  f = fake([]);
  await assert.rejects(run(f.r, give((item, n) => f.items.push({name: item, count: 3})), bpArgs()), /missing material: 6 cobblestone \(not in the supply chest either\)/);
  // another error (no chest there) is not hidden
  f = fake([]);
  await assert.rejects(run(f.r, async () => { throw new Error('no chest at 5 64 5 (found air)'); }, bpArgs()), /no chest at 5 64 5/);
  // no supply chest configured: the plain message, no withdraw attempt
  calls.length = 0;
  f = fake([], null);
  await assert.rejects(run(f.r, give(() => {}), bpArgs()), (e) => e.message === 'missing material: 9 cobblestone');
  assert.deepStrictEqual(calls, []);
  // remove mode never withdraws (the blocks are in the world, nothing to carry)
  f = fake([]);
  f.r.bot.blockAt = (p) => ({name: p.y === 64 && p.x < 3 && p.z < 3 ? 'cobblestone' : p.y < 64 ? 'stone' : 'air', position: p});
  await assert.rejects(run(f.r, give(() => {}), bpArgs(true), 1), /passed-check|no record/); // no record of placing it (MC-3): refused even earlier
  assert.deepStrictEqual(calls, [], 'no withdraw in remove mode');
  // a stop between items ends the build before the next withdraw
  calls.length = 0;
  f = fake([]);
  const two = {origin: {x: 0, y: 64, z: 0}, blocks: [{x: 0, y: 0, z: 0, block: 'cobblestone'}, {x: 1, y: 0, z: 0, block: 'dirt'}]};
  f.r.bot.registry.itemsByName.dirt = {id: 2};
  await assert.rejects(run(f.r, async (r, j, item, n) => { calls.push([item, n]); f.items.push({name: item, count: n}); }, two, 1), /passed-check/);
  assert.strictEqual(calls.length, 1, 'a stop during the withdrawals prevents the next one');
  // B4: what the chest lacks is gathered, once, in order; a stop ends it; the cap holds
  {
    const runs = [];
    const gather = (f, after) => async (r, j, type, args) => {
      runs.push([type, args.block || args.item, args.count]);
      if (type === 'mine') f.items.push({name: 'cobblestone', count: args.count});
      if (after) after(type, args);
    };
    // chest has 3, 6 are mined; the chest is asked first
    calls.length = 0;
    f = fake([]);
    await assert.rejects(B.makeBuild({goNear: async () => {}, guard: () => { if (runs.length) throw new Error('passed-check'); }, sleep: async () => {}, goals: {}, digAt: async () => {},
      withdraw: async (r, j, item, n) => { calls.push([item, n]); f.items.push({name: item, count: 3}); }, runJob: gather(f)})(f.r, {args: bpArgs(), t: {}}), /passed-check/);
    assert.deepStrictEqual(calls, [['cobblestone', 9]]);
    assert.deepStrictEqual(runs, [['mine', 'stone', 6]], 'only the rest is gathered');
    // no chest at all: gathers the whole 9
    runs.length = 0;
    f = fake([], null);
    await assert.rejects(B.makeBuild({goNear: async () => {}, guard: () => { if (runs.length) throw new Error('passed-check'); }, sleep: async () => {}, goals: {}, digAt: async () => {}, runJob: gather(f)})(f.r, {args: bpArgs(), t: {}}), /passed-check/);
    assert.deepStrictEqual(runs, [['mine', 'stone', 9]]);
    // something nobody can gather: refused before any job runs
    runs.length = 0;
    f = fake([]);
    const planks = {origin: {x: 0, y: 64, z: 0}, blocks: [{x: 0, y: 0, z: 0, block: 'oak_planks'}, {x: 1, y: 0, z: 0, block: 'cobblestone'}]};
    await assert.rejects(B.makeBuild({goNear: async () => {}, guard: () => {}, sleep: async () => {}, goals: {}, digAt: async () => {}, withdraw: async () => { throw new Error('no oak_planks in the chest'); }, runJob: gather(f)})(f.r, {args: planks, t: {}}), /cannot gather 1 oak_planks yet/);
    assert.deepStrictEqual(runs, []);
    // a stop between two gather jobs ends it
    runs.length = 0;
    f = fake([], null);
    let ctxCalls = 0;
    await assert.rejects(B.makeBuild({goNear: async () => {}, guard: () => { if (runs.length >= 1) throw new Error('stopped'); }, sleep: async () => {}, goals: {}, digAt: async () => {},
      runJob: gather(f), gatherContext: () => { ctxCalls++; return {furnace: false, wood: true, hasFuel: () => true}; }})(f.r, {args: {...planks, blocks: [{x: 0, y: 0, z: 0, block: 'stone'}]}, t: {}}), /stopped/);
    assert.strictEqual(runs.length, 1, 'the smelt after the mine never started');
    assert.strictEqual(ctxCalls, 1);
    // drops lost: a second round, then the 2x cap ends it (9 blocks: 9 + 9 gathered, a third round would pass 18)
    runs.length = 0;
    f = fake([], null);
    await assert.rejects(B.makeBuild({goNear: async () => {}, guard: () => {}, sleep: async () => {}, goals: {}, digAt: async () => {}, runJob: async (r, j, type, args) => { runs.push([type, args.count]); }})(f.r, {args: bpArgs(), t: {}}),
      /missing material: 9 cobblestone \(gathered 18, the limit is 18\)/);
    assert.deepStrictEqual(runs, [['mine', 9], ['mine', 9]]);
  }
  // build orchestration with a fake bot (MC-3): Stop, provenance, failed digs, no-progress deadline
  {
    const B = require('./build');
    const fakeRun = ({preset = [], equipStops = false, digOk = true, claimOk = true} = {}) => {
      const blocks = new Map(preset.map((k) => [k, 'cobblestone']));
      const name = (v) => blocks.get(`${v.x},${v.y},${v.z}`) ?? (v.y <= 63 ? 'stone' : 'air');
      const job = {t: {}, cancelled: false};
      const log = {placed: 0, expects: []};
      const mv = {exclusionAreasBreak: [], exclusionAreasPlace: [], scafoldingBlocks: [1, 2]};
      const bot = {game: {dimension: 'overworld'}, pathfinder: {movements: mv}, world: {},
        registry: {itemsByName: {cobblestone: {id: 1}}},
        inventory: {items: () => [{name: 'cobblestone', count: 64, type: 1}]},
        blockAt: (v) => ({name: name(v), position: v}),
        equip: async () => { if (equipStops) job.cancelled = true; },
        placeBlock: async (against, face) => { log.placed++; const t = against.position.plus(face); blocks.set(`${t.x},${t.y},${t.z}`, 'cobblestone'); }};
      const r = {bot, protectedAreas: [], name: 'b', world: claimOk ? null : {claim: async () => false, release() {}}, conflict() {}};
      const guard = (j) => { if (j.cancelled) throw new Error('stopped'); };
      const build = B.makeBuild({goNear: async () => {}, guard, sleep: async () => new Promise((res) => setTimeout(res, 5)), goals: {GoalPlaceBlock: class {}}, withdraw: async () => {},
        digAt: async (rr, jj, p, expect) => { log.expects.push(expect); if (!digOk) return false; blocks.delete(`${p.x},${p.y},${p.z}`); return true; }, waitMs: 50});
      return {build, r, job, blocks, log, mv};
    };
    const pad = (o, extra = {}) => ({origin: o, blocks: [0, 1, 2].map((x) => ({x, y: 0, z: 0, block: 'cobblestone'})), ...extra});
    let f = fakeRun({equipStops: true}); // a Stop during the equip places nothing; pathfinder settings come back
    f.job.args = pad({x: 500, y: 64, z: 500});
    await assert.rejects(f.build(f.r, f.job), /stopped/);
    assert.strictEqual(f.log.placed, 0, 'nothing placed after Stop');
    assert.deepStrictEqual([f.mv.exclusionAreasBreak.length, f.mv.exclusionAreasPlace.length, f.mv.scafoldingBlocks], [0, 0, [1, 2]], 'settings restored');
    f = fakeRun({preset: ['600,64,600']}); // build next to a pre-existing block, then remove: only ours come out
    f.job.args = pad({x: 600, y: 64, z: 600});
    await f.build(f.r, f.job);
    assert.strictEqual(f.log.placed, 2);
    assert.ok(!f.job.noop, 'a build that placed blocks is not "already complete"');
    assert.deepStrictEqual(B.finishOf(true, []), {noop: true}, 'nothing to do: already complete');
    assert.deepStrictEqual([B.stacksPerKind([{p: {item: 'cobblestone'}}, {p: {item: 'cobblestone'}}]), B.stacksPerKind([{p: {item: 'cobblestone'}}, {p: {item: 'oak_planks'}}])], [8, 2], 'a fill takes 8 stacks a trip, a mixed build 2 (2026-10-20)');
    { // a restock stows the dug-out stone kinds the build does not use, and dirt over a stack (bot21, 2026-10-20)
      const NAT = /^(stone|dirt|andesite|diorite|granite)$/;
      const inv = [{name: 'andesite', count: 64}, {name: 'diorite', count: 60}, {name: 'dirt', count: 64}, {name: 'dirt', count: 46}, {name: 'cobblestone', count: 37}, {name: 'iron_pickaxe', count: 1}];
      assert.deepStrictEqual(B.bycatch(inv, new Set(['cobblestone']), NAT), ['andesite', 'diorite', 'dirt']);
      assert.deepStrictEqual(B.bycatch([{name: 'dirt', count: 64}], new Set(['cobblestone']), NAT), [], 'one stack of dirt stays');
      assert.deepStrictEqual(B.bycatch(inv, new Set(['andesite', 'dirt']), NAT), ['diorite'], 'what the build uses stays');
    }
    assert.deepStrictEqual(B.finishOf(false, ['1,2,3']), {noop: false}, 'some work done, a cell left: done, the cell reported');
    assert.match(B.finishOf(true, ['1,68,3', '2,68,3']).error, /no way to any of the 2 cells to clear: 1,68,3 2,68,3/, 'nothing reached: a failure (2026-10-20)');
    const again = {t: {}, cancelled: false, args: pad({x: 600, y: 64, z: 600})};
    await f.build(f.r, again);
    assert.strictEqual(again.noop, true, 'a second build of the finished blueprint had nothing to do');
    assert.strictEqual(f.log.placed, 2);
    f.job.args = pad({x: 600, y: 64, z: 600}, {remove: true});
    await f.build(f.r, f.job);
    assert.deepStrictEqual([...f.blocks.keys()], ['600,64,600'], 'the pre-existing block stays');
    assert.ok(f.log.expects.length && f.log.expects.every((e) => e && e('cobblestone') && !e('torch')), 'removal digs only the recorded block type');
    f = fakeRun(); // remove without a record is refused
    f.job.args = pad({x: 700, y: 64, z: 700}, {remove: true});
    await assert.rejects(f.build(f.r, f.job), /no record/);
    const g = fakeRun({digOk: false}); // a dig that never works ends with an error
    g.job.args = pad({x: 800, y: 64, z: 800});
    await g.build(g.r, g.job);
    g.job.args = pad({x: 800, y: 64, z: 800}, {remove: true});
    await assert.rejects(g.build(g.r, g.job), /could not dig|no progress/);
    const h = fakeRun({claimOk: false}); // claims refused past the deadline: fail, not wait forever
    h.job.args = pad({x: 900, y: 64, z: 900});
    const t0 = Date.now();
    await assert.rejects(h.build(h.r, h.job), /no progress/);
    assert.ok(Date.now() - t0 < 2000);
  }
  { // openChest: a bot's diorite pillar kept storage shut (2026-10-16)
    const {openChest} = require('./bots');
    const {Vec3} = require('vec3');
    const chest = {name: 'chest', position: new Vec3(-271, 59, -219)};
    let cover = {name: 'diorite', position: chest.position.offset(0, 1, 0), boundingBox: 'block'};
    const log = [];
    const bot = {
      blockAt: (p) => p.equals(chest.position) ? chest : p.equals(chest.position.offset(0, 1, 0)) ? cover : null,
      entity: {position: chest.position.offset(0, 0, 3), onGround: true}, game: {dimension: 'overworld'}, entities: {}, inventory: {items: () => [{type: 1, name: 'stone_pickaxe'}]},
      pathfinder: {goto: async () => {}, stop() {}, setGoal() {}}, tool: {equipForBlock: async () => {}},
      dig: async (blk) => { log.push(`dig ${blk.name}`); cover = null; },
      openContainer: async (blk) => { assert.strictEqual(blk, chest); log.push('open chest'); return 'box'; }, stopDigging() {},
    };
    const r = {bot, world: {hostilesNear: () => []}, emit() {}, protectedAreas: []};
    assert.strictEqual(await openChest(r, {t: {}, cancelled: false}, chest), 'box');
    assert.deepStrictEqual(log, ['dig diorite', 'open chest']);
    // a hopper on top does not keep it shut (the iron storage hall, 2026-10-19): opened, nothing dug
    cover = {name: 'hopper', position: chest.position.offset(0, 1, 0), boundingBox: 'block'};
    log.length = 0;
    assert.strictEqual(await openChest(r, {t: {}, cancelled: false}, chest), 'box');
    assert.deepStrictEqual(log, ['open chest']);
  }
  { // openChest: a Stop between two covers digs no more and opens nothing; a single chest has no partner
    const {openChest, Cancelled} = require('./bots');
    const {Vec3} = require('vec3');
    const run = (types) => {
      const blocks = new Map([['0,64,0', ['chest', types[0]]], ['1,64,0', ['chest', types[1]]], ['0,65,0', ['cobblestone']], ['1,65,0', ['cobblestone']]]);
      const job = {t: {}, cancelled: false};
      const log = {digs: 0, opened: 0};
      const bot = {
        blockAt: (p) => {
          const b = blocks.get(`${p.x},${p.y},${p.z}`);
          return b ? {name: b[0], position: p, boundingBox: 'block', getProperties: () => (b[1] ? {facing: 'north', type: b[1]} : {})} : null;
        },
        entity: {position: new Vec3(0, 64, 3), onGround: true}, game: {dimension: 'overworld'}, entities: {}, inventory: {items: () => [{type: 1, name: 'stone_pickaxe'}]},
        pathfinder: {goto: async () => {}, stop() {}, setGoal() {}}, tool: {equipForBlock: async () => {}},
        dig: async (blk) => { log.digs++; blocks.delete(`${blk.position.x},${blk.position.y},${blk.position.z}`); job.cancelled = true; },
        openContainer: async () => { log.opened++; }, stopDigging() {},
      };
      const r = {bot, world: {hostilesNear: () => []}, emit() {}, protectedAreas: []};
      return {go: () => openChest(r, job, bot.blockAt(new Vec3(0, 64, 0))), log};
    };
    let x = run(['left', 'right']);
    await assert.rejects(x.go(), Cancelled);
    assert.deepStrictEqual(x.log, {digs: 1, opened: 0}, 'Stop after the first cover');
    x = run(['single', 'single']);
    await assert.rejects(x.go(), Cancelled); // its own cover is dug (and the Stop then holds) ...
    assert.strictEqual(x.log.digs, 1, '... but never the single neighbour\'s');
  }
  { // guardDigs: the pathfinder's own digs stop for a stopped job, a protected area, a changed block or a fluid
    const {guardDigs} = require('./bots');
    const {Vec3} = require('vec3');
    const world = new Map([['0,60,0', 'stone'], ['5,60,5', 'stone'], ['6,60,5', 'water'], ['20,60,20', 'stone']]);
    let dug = 0;
    const bot = {dig: async () => { dug++; }, equip: async () => {}, placeBlock: async () => {}, entity: {position: new Vec3(0, 62, 3)},
      blockAt: (p) => (world.get(`${p.x},${p.y},${p.z}`) ? {name: world.get(`${p.x},${p.y},${p.z}`), position: p, getProperties: () => ({})} : null)};
    const runner = {current: {cancelled: false}, protectedAreas: [[15, 15, 25, 25]]};
    guardDigs(runner, bot);
    const blk = (x, y, z, name = 'stone') => ({name, position: new Vec3(x, y, z)});
    await bot.dig(blk(0, 60, 0));
    assert.strictEqual(dug, 1, 'a plain dig passes');
    await assert.rejects(bot.dig(blk(5, 60, 5)), /water next to it/);
    await assert.rejects(bot.dig(blk(20, 60, 20)), /protected/);
    await assert.rejects(bot.dig(blk(0, 60, 0, 'dirt')), /changed/);
    runner.current.cancelled = true;
    await assert.rejects(bot.dig(blk(0, 60, 0)), /stopped/);
    assert.strictEqual(dug, 1);
  }
  { // the water of a field is never filled, other water is (main server 2026-10-18)
    const {guardDigs} = require('./bots');
    const {Vec3} = require('vec3');
    let field = true, placed = 0;
    const bot = {dig: async () => {}, equip: async () => {}, placeBlock: async () => { placed++; }, lookAt: async () => {}, entity: {position: new Vec3(0.5, 66, 3.5)},
      blockAt: (p) => ({name: p.x === 0 && p.y === 66 && p.z === 0 ? 'water' : field && p.y === 66 && Math.abs(p.x) <= 4 ? 'farmland' : 'air', position: p, getProperties: () => ({})})};
    guardDigs({current: {cancelled: false, type: 'wheatfarm'}, protectedAreas: [], pillars: new Map()}, bot);
    const below = {name: 'dirt', position: new Vec3(0, 65, 0)};
    await assert.rejects(bot.placeBlock(below, new Vec3(0, 1, 0)), /waters a field/);
    field = false;
    await bot.placeBlock(below, new Vec3(0, 1, 0));
    assert.strictEqual(placed, 1, 'a lake can still be bridged');
  }
  { // pillar steps are remembered in any job out in the open, not under a stone roof (main server 2026-10-18)
    const {guardDigs} = require('./bots');
    const {Vec3} = require('vec3');
    let roof = null, building = true;
    const bot = {dig: async () => {}, equip: async () => {}, placeBlock: async () => {}, lookAt: async () => {}, heldItem: {name: 'cobblestone'},
      entity: {position: new Vec3(10.5, 67, 20.5)}, pathfinder: {isBuilding: () => building},
      blockAt: (p) => (p.y === 66 || (roof && p.y === roof) ? {name: p.y === 66 ? 'dirt' : 'stone', position: p, boundingBox: 'block', getProperties: () => ({})}
        : {name: 'air', position: p, boundingBox: 'empty', getProperties: () => ({})})};
    const runner = {current: {cancelled: false, type: 'produce'}, protectedAreas: [], pillars: new Map()};
    guardDigs(runner, bot);
    const under = {name: 'dirt', position: new Vec3(10, 66, 20)};
    await bot.placeBlock(under, new Vec3(0, 1, 0));
    assert.deepStrictEqual([...runner.pillars.keys()], ['10,67,20'], 'a tower step under the sky is remembered');
    runner.pillars.clear(); roof = 75;
    await bot.placeBlock(under, new Vec3(0, 1, 0));
    assert.strictEqual(runner.pillars.size, 0, 'under a stone roof it is the way back up');
    roof = null;
    await bot.placeBlock({name: 'dirt', position: new Vec3(12, 66, 20)}, new Vec3(1, 0, 0));
    assert.deepStrictEqual([...runner.pillars.keys()], ['13,66,20'], 'a bridge block under the sky is remembered too (2026-10-20)');
    runner.pillars.clear(); building = false;
    await bot.placeBlock(under, new Vec3(0, 1, 0));
    assert.strictEqual(runner.pillars.size, 0, 'a block the job itself places (a build) is no pillar');
  }
  { // the pathfinder's equip-then-dig / equip-then-place survives neither a Stop, a path reset nor a new job (Codex R2-2, R3-2)
    const {guardDigs, BotRunner} = require('./bots');
    const EventEmitter = require('node:events');
    const {Vec3} = require('vec3');
    const world = new Map();
    const rig = ({areas = []} = {}) => {
      world.clear();
      world.set('0,60,0', {name: 'stone', stateId: 1});
      let release = () => {}, digs = 0, places = 0, mining = false, building = false;
      const bot = Object.assign(new EventEmitter(), {
        equip: () => new Promise((res) => { release = res; }),
        dig: async () => { digs++; },
        placeBlock: async () => { places++; },
        entity: {position: new Vec3(0, 64, 3)},
        pathfinder: {stop() {}, setGoal() {}, isMining: () => mining, isBuilding: () => building},
        blockAt: (p) => { const b = world.get(`${p.x},${p.y},${p.z}`); return b ? {...b, position: p, getProperties: () => ({})} : null; },
      });
      const runner = Object.assign(Object.create(BotRunner.prototype), {bot, current: {cancelled: false}, protectedAreas: areas});
      guardDigs(runner, bot);
      // the pathfinder's executor: equip, then dig (its catch swallows an equip error, then digs anyway)
      const pfDig = () => { mining = true; return bot.equip({}, 'hand').catch(() => {}).then(() => bot.dig({name: 'stone', stateId: 1, position: new Vec3(0, 60, 0)}, true)).catch(() => {}); };
      const pfPlace = () => { building = true; return bot.equip({}, 'hand').then(() => bot.placeBlock({position: new Vec3(0, 60, 0)}, new Vec3(0, 1, 0))).catch(() => {}); };
      return {bot, runner, pfDig, pfPlace, release: () => release(), digs: () => digs, places: () => places};
    };
    const flush = () => new Promise((res) => setImmediate(res));
    let x = rig(), p = x.pfDig();
    x.release(); await p;
    assert.strictEqual(x.digs(), 1, 'untouched: the dig goes ahead');
    for (const [how, act] of [
      ['Stop, pump clears the job', (q) => { q.runner.cancel(); q.runner.current = null; }],
      ['Stop, then a new job', (q) => { q.runner.cancel(); q.runner.current = {cancelled: false}; }],
      ['path reset', (q) => q.bot.emit('path_reset', 'x')],
      ['goal replaced', (q) => q.bot.emit('goal_updated', null)],
      ['block state swapped', () => world.set('0,60,0', {name: 'stone', stateId: 2})],
      ['water arrives', () => world.set('1,60,0', {name: 'water', stateId: 3})],
      ['block turned to another', () => world.set('0,60,0', {name: 'chest', stateId: 4})],
    ]) {
      x = rig();
      p = x.pfDig();
      act(x);
      x.release(); await p; await flush();
      assert.strictEqual(x.digs(), 0, `dig after: ${how}`);
    }
    x = rig({areas: [[-1, -1, 1, 1]]});
    p = x.pfDig(); x.release(); await p;
    assert.strictEqual(x.digs(), 0, 'protected target');
    // scaffolding placement
    x = rig(); p = x.pfPlace(); x.release(); await p;
    assert.strictEqual(x.places(), 1, 'untouched: the scaffold goes ahead');
    for (const [how, act] of [
      ['Stop', (q) => { q.runner.cancel(); q.runner.current = null; }],
      ['Stop, then a new job', (q) => { q.runner.cancel(); q.runner.current = {cancelled: false}; }],
      ['path reset', (q) => q.bot.emit('path_reset', 'x')],
    ]) {
      x = rig(); p = x.pfPlace(); act(x); x.release(); await p; await flush();
      assert.strictEqual(x.places(), 0, `scaffold after: ${how}`);
    }
    x = rig({areas: [[-1, -1, 1, 1]]});
    await assert.rejects(x.bot.placeBlock({position: new Vec3(0, 60, 0)}, new Vec3(0, 1, 0)), /protected/);
    x = rig(); x.runner.current.cancelled = true;
    await assert.rejects(x.bot.placeBlock({position: new Vec3(0, 60, 0)}, new Vec3(0, 1, 0)), /stopped/);
    // a job's own equip does not care about path resets, only about a Stop
    x = rig(); p = x.bot.equip({}, 'hand'); x.bot.emit('path_reset', 'x'); x.release();
    await p;
    x = rig(); p = x.bot.equip({}, 'hand'); x.runner.cancel(); x.release();
    await assert.rejects(p, /Equip aborted/);
  }
  { // mineflayer's native dig / placeBlock await lookAt before the packet: a Stop or path reset there sends nothing (Codex R2-2, R3-2)
    const {guardDigs, BotRunner} = require('./bots');
    const EventEmitter = require('node:events');
    const {Vec3} = require('vec3');
    const rig = ({areas = [], mining = false} = {}) => {
      let release = () => {}, packets = [];
      const world = new Map([['0,60,0', {name: 'stone', stateId: 1}]]);
      const bot = Object.assign(new EventEmitter(), {
        lookAt: () => new Promise((res) => { release = res; }),
        entity: {position: new Vec3(0, 64, 3)},
        pathfinder: {stop() {}, setGoal() {}, isMining: () => mining, isBuilding: () => false},
        blockAt: (p) => { const b = world.get(`${p.x},${p.y},${p.z}`); return b ? {...b, position: p, getProperties: () => ({})} : null; },
        equip: async () => {},
      });
      bot.dig = async (blk) => { await bot.lookAt(blk.position); packets.push('block_dig'); }; // the native order: look, then packet
      bot.placeBlock = async (ref) => { await bot.lookAt(ref.position); packets.push('block_place'); };
      const runner = Object.assign(Object.create(BotRunner.prototype), {bot, current: {cancelled: false}, protectedAreas: areas});
      guardDigs(runner, bot);
      return {bot, runner, world, packets, release: () => release()};
    };
    const flush = () => new Promise((res) => setImmediate(res));
    const stone = () => ({name: 'stone', stateId: 1, position: new Vec3(0, 60, 0)});
    const ref = () => ({position: new Vec3(0, 60, 0)});
    let x = rig(), p = x.bot.dig(stone(), true);
    x.release(); await p;
    assert.deepStrictEqual(x.packets, ['block_dig'], 'untouched: the dig goes ahead');
    x = rig(); p = x.bot.placeBlock(ref(), new Vec3(0, 1, 0));
    x.release(); await p;
    assert.deepStrictEqual(x.packets, ['block_place'], 'untouched: the placement goes ahead');
    for (const [how, act, opts] of [
      ['Stop, pump clears the job', (q) => { q.runner.cancel(); q.runner.current = null; }],
      ['Stop, then a new job', (q) => { q.runner.cancel(); q.runner.current = {cancelled: false}; }],
      ['path reset (the pathfinder\'s own)', (q) => q.bot.emit('path_reset', 'x'), {mining: true}],
      ['block swapped', (q) => q.world.set('0,60,0', {name: 'stone', stateId: 2})],
      ['water arrives', (q) => q.world.set('1,60,0', {name: 'water', stateId: 3})],
    ]) {
      x = rig(opts); p = x.bot.dig(stone(), true); act(x); x.release();
      await assert.rejects(p, /Digging aborted/, `dig after: ${how}`);
      await flush();
      assert.deepStrictEqual(x.packets, [], `dig packet after: ${how}`);
    }
    for (const [how, act, opts] of [
      ['Stop', (q) => { q.runner.cancel(); q.runner.current = null; }],
      ['Stop, then a new job', (q) => { q.runner.cancel(); q.runner.current = {cancelled: false}; }],
      ['path reset', (q) => q.bot.emit('path_reset', 'x'), {mining: true}],
    ]) {
      x = rig(opts); p = x.bot.placeBlock(ref(), new Vec3(0, 1, 0)); act(x); x.release();
      await assert.rejects(p, /Placing aborted/, `place after: ${how}`);
      assert.deepStrictEqual(x.packets, [], `place packet after: ${how}`);
    }
    // a path reset does not touch a job's own dig (digAt), only the pathfinder's
    x = rig(); p = x.bot.dig(stone(), true); x.bot.emit('path_reset', 'x'); x.release(); await p;
    assert.deepStrictEqual(x.packets, ['block_dig']);
    // other lookAt callers (combat, follow) are not affected
    x = rig(); p = x.bot.lookAt(new Vec3(0, 0, 0)); x.runner.cancel(); x.release(); await p;
    // a drop of more than 3 below the bot is refused for a walk's raw dig too
    x = rig(); x.bot.entity.position = new Vec3(0, 61, 0);
    for (let y = 59; y > 54; y--) x.world.set(`0,${y},0`, {name: 'air', stateId: 9});
    await assert.rejects(x.bot.dig(stone(), true), /drop of more than 3/);
  }
  { // placeNear (crafting table / furnace): a Stop during the equip places nothing (Codex R3-2)
    const {placeNear} = require('./crafting');
    const {Cancelled} = require('./bots');
    const {Vec3} = require('vec3');
    let placed = 0, stopped = false, release;
    const bot = {
      inventory: {items: () => [{name: 'crafting_table'}]},
      entity: {position: new Vec3(0.5, 64, 0.5)},
      blockAt: (p) => (p.y === 63 ? {boundingBox: 'block', position: p, name: 'stone'} : {boundingBox: 'empty', position: p, name: 'air'}),
      equip: () => new Promise((res) => { release = res; }),
      placeBlock: async () => { placed++; },
    };
    const p = placeNear(bot, 'crafting_table', [], () => { if (stopped) throw new Cancelled('stopped'); });
    stopped = true;
    release();
    await assert.rejects(p, Cancelled);
    assert.strictEqual(placed, 0);
    // Walled in by stone (a stair shaft): a niche beside the feet is dug and the table goes there.
    const world = new Map();
    const at = (p) => world.get(`${p.x},${p.y},${p.z}`) || (p.y === 64 && p.x === 0 && p.z === 0 ? 'air' : p.y === 65 && p.x === 0 && p.z === 0 ? 'air' : 'stone');
    const walled = {
      inventory: {items: () => [{name: 'crafting_table'}]},
      entity: {position: new Vec3(0.5, 64, 0.5)},
      blockAt: (p) => ({name: at(p), position: p, boundingBox: at(p) === 'stone' ? 'block' : 'empty'}),
      equip: async () => {},
      dig: async (b) => { world.set(`${b.position.x},${b.position.y},${b.position.z}`, 'air'); },
      placeBlock: async (ground) => { world.set(`${ground.position.x},${ground.position.y + 1},${ground.position.z}`, 'crafting_table'); },
    };
    const table = await placeNear(walled, 'crafting_table');
    assert.deepStrictEqual([table.position.x, table.position.y, table.position.z], [1, 64, 0]);
    walled.blockAt = (p) => ({name: 'oak_planks', position: p, boundingBox: 'block'}); // placed walls are not dug
    await assert.rejects(placeNear(walled, 'crafting_table'), /no free spot/);
    // On a lone pillar with a drop all round, ground 2 away takes it (bot1 in a pit by the iron farm, 2026-10-18).
    const placedAt = [];
    const ground = (p) => p.y === 63 && ((p.x === 0 && p.z === 0) || Math.max(Math.abs(p.x), Math.abs(p.z)) >= 2);
    const pillar = {
      inventory: {items: () => [{name: 'crafting_table'}]},
      entity: {position: new Vec3(0.5, 64, 0.5)},
      blockAt: (p) => (placedAt.some((q) => q.x === p.x && q.y === p.y && q.z === p.z) ? {name: 'crafting_table', position: p, boundingBox: 'block'}
        : {name: ground(p) ? 'stone' : 'air', position: p, boundingBox: ground(p) ? 'block' : 'empty'}),
      equip: async () => {},
      placeBlock: async (g) => { placedAt.push(g.position.offset(0, 1, 0)); },
    };
    const lone = await placeNear(pillar, 'crafting_table');
    assert.deepStrictEqual([lone.position.x, lone.position.y, lone.position.z], [-2, 64, 0]);
    // One refused spot is no reason to give up, and a cell the bot's own body reaches into is skipped ("placing
    // crafting_table did not take" ended 7 jobs, main server 2026-10-16): at x .1 its box reaches into x -1.
    const cells = new Map(), tried = [];
    const name = (p) => cells.get(`${p.x},${p.y},${p.z}`) || (p.y === 63 ? 'stone' : 'air');
    const edge = {
      inventory: {items: () => [{name: 'crafting_table'}]},
      entity: {position: new Vec3(0.1, 64, 0.5)},
      blockAt: (p) => ({name: name(p), position: p, boundingBox: name(p) === 'air' ? 'empty' : 'block'}),
      equip: async () => {},
      placeBlock: async (g) => { const k = `${g.position.x},${g.position.y + 1},${g.position.z}`; tried.push(k); if (tried.length > 1) cells.set(k, 'crafting_table'); },
    };
    assert.strictEqual((await placeNear(edge, 'crafting_table')).name, 'crafting_table');
    assert.deepStrictEqual(tried, ['1,64,0', '0,64,1'], 'refused at 1 64 0, -1 64 0 skipped (its own body), placed at 0 64 1');
  }
  { // excavate's walking may dig natural ground only: placed walls stay, also for the ascent (Codex R3-1)
    const {safeMovements, guardDigs, BotRunner, NATURAL} = require('./bots');
    const {Movements} = require('mineflayer-pathfinder');
    const EventEmitter = require('node:events');
    const {Vec3} = require('vec3');
    const md = require('minecraft-data')('26.1');
    let walking = true, dug = 0;
    const world = {60: 'cobblestone', 61: 'dirt'};
    const bot = Object.assign(new EventEmitter(), {registry: md, version: '26.1', inventory: {items: () => []}, entity: {position: new Vec3(3, 64, 0)}, entities: {}, pathfinder: {isMining: () => walking}, dig: async () => { dug++; }, equip: async () => {}, placeBlock: async () => {},
      blockAt: (p) => ({name: world[p.y], position: p, getProperties: () => ({})})});
    const runner = Object.assign(Object.create(BotRunner.prototype), {bot, current: {cancelled: false}, protectedAreas: []});
    const mv = safeMovements(bot, [], runner);
    // a landing block without a position is no landing (it threw in getMoveDropDown and took the bot process down,
    // main server 2026-10-17)
    bot.game = {minY: -64};
    mv.getBlock = (pos, dx, dy, dz) => (pos.y + dy === 62 ? {physical: true, liquid: false, safe: false, position: new Vec3(pos.x + dx, 62, pos.z + dz)} : {physical: false, liquid: false, safe: false});
    assert.strictEqual(mv.getLandingBlock({x: 0, y: 64, z: 0}, {x: 1, z: 0}), null);
    delete bot.game;
    mv.getBlock = () => ({liquid: false, canFall: false});
    const blk = (n) => ({type: md.blocksByName[n].id, name: n, position: new Vec3(0, 60, 0)});
    for (const n of ['cobblestone', 'oak_planks', 'torch']) assert.ok(mv.safeToBreak(blk(n)), `${n}: free outside an excavation`);
    guardDigs(runner, bot);
    const dig = (y) => bot.dig({name: world[y], position: new Vec3(0, y, 0)}, true);
    await dig(60);
    assert.strictEqual(dug, 1, 'outside an excavation a walk digs what it needs');
    runner.digOnly = NATURAL;
    assert.ok(mv.safeToBreak(blk('dirt')) && mv.safeToBreak(blk('stone')));
    for (const n of ['cobblestone', 'oak_planks', 'torch']) assert.ok(!mv.safeToBreak(blk(n)), `${n}: never planned as a dig during an excavation`);
    await assert.rejects(dig(60), /not part of the job/);
    await dig(61);
    assert.strictEqual(dug, 2, 'natural ground is still dug');
    walking = false; // the job's own dig (digAt: a chest cover) is not a walk
    await dig(60);
    assert.strictEqual(dug, 3);
  }
  { // openChest: the partner is the one block facing + left/right point to (R2-5)
    const {openChest, partnerOf} = require('./bots');
    const {Vec3} = require('vec3');
    // left half -> offset of its partner (clockwise of facing); the right half's is the opposite
    const STEP = {north: [1, 0], south: [-1, 0], east: [0, 1], west: [0, -1]};
    const world = (chests) => { // chests: [[x, z, name, facing, type]]; a cobblestone cover over each
      const blocks = new Map();
      for (const [x, z, name, facing, type] of chests) {
        blocks.set(`${x},64,${z}`, [name, type ? {facing, type} : {}]);
        blocks.set(`${x},65,${z}`, ['cobblestone', {}]);
      }
      const dug = [];
      const job = {t: {}, cancelled: false};
      const bot = {
        blockAt: (p) => {
          const b = blocks.get(`${p.x},${p.y},${p.z}`);
          return b ? {name: b[0], position: p, boundingBox: 'block', getProperties: () => b[1]} : null;
        },
        entity: {position: new Vec3(0, 64, 5), onGround: true}, game: {dimension: 'overworld'}, entities: {}, inventory: {items: () => [{type: 1, name: 'stone_pickaxe'}]},
        pathfinder: {goto: async () => {}, stop() {}, setGoal() {}}, tool: {equipForBlock: async () => {}},
        dig: async (blk) => { dug.push(`${blk.position.x},${blk.position.z}`); blocks.delete(`${blk.position.x},${blk.position.y},${blk.position.z}`); },
        openContainer: async () => 'box', stopDigging() {},
      };
      const r = {bot, world: {hostilesNear: () => []}, emit() {}, protectedAreas: []};
      return {bot, open: (x, z) => openChest(r, job, bot.blockAt(new Vec3(x, 64, z))), dug};
    };
    for (const [facing, [dx, dz]] of Object.entries(STEP)) {
      for (const half of ['left', 'right']) {
        const s = half === 'left' ? 1 : -1;
        const other = half === 'left' ? 'right' : 'left';
        // the opened half at 10,10; its partner where facing + side say; an unrelated chest of the
        // other half's type, same facing, on the wrong axis (and one opposite the partner)
        const px = 10 + s * dx, pz = 10 + s * dz;
        const wrong = [[10 + dz, 10 + dx, 'chest', facing, other], [10 - s * dx, 10 - s * dz, 'chest', facing, other]];
        const w = world([[10, 10, 'chest', facing, half], [px, pz, 'chest', facing, other], ...wrong]);
        assert.strictEqual(partnerOf(w.bot, w.bot.blockAt(new Vec3(10, 64, 10))).position.x, px, `${facing} ${half}`);
        assert.strictEqual(await w.open(10, 10), 'box');
        assert.deepStrictEqual(w.dug.sort(), [`10,10`, `${px},${pz}`].sort(), `${facing} ${half}: only the pair's covers`);
      }
      // two adjacent double chests: each half pairs with its own partner, never the neighbouring pair's
      const along = (k) => [10 + k * dx, 10 + k * dz];
      const pair = (k, l) => [[...along(k), 'chest', facing, l ? 'left' : 'right'], [...along(k + 1), 'chest', facing, l ? 'right' : 'left']];
      // left at k, right at k+1 (left's partner lies +step); pair 2 starts at k+2
      const two = [...pair(0, true), ...pair(2, true)];
      for (const [k, want] of [[0, [0, 1]], [1, [0, 1]], [2, [2, 3]], [3, [2, 3]]]) {
        const w = world(two);
        await w.open(...along(k));
        assert.deepStrictEqual(w.dug.sort(), want.map((i) => along(i).join(',')).sort(), `${facing} adjacent pairs, opening block ${k}`);
      }
    }
    // missing/unloaded partner, two singles, a different type of chest, a barrel, unknown facing
    let w = world([[0, 0, 'chest', 'north', 'left']]);
    await w.open(0, 0);
    assert.deepStrictEqual(w.dug, ['0,0'], 'unloaded partner: only its own cover');
    w = world([[0, 0, 'chest', 'north', 'single'], [1, 0, 'chest', 'north', 'single']]);
    await w.open(0, 0);
    assert.deepStrictEqual(w.dug, ['0,0'], 'two singles');
    w = world([[0, 0, 'chest', 'north', 'left'], [1, 0, 'trapped_chest', 'north', 'right']]);
    await w.open(0, 0);
    assert.deepStrictEqual(w.dug, ['0,0'], 'a trapped chest is no partner of a chest');
    w = world([[0, 0, 'chest', 'north', 'left'], [1, 0, 'chest', 'south', 'right']]);
    await w.open(0, 0);
    assert.deepStrictEqual(w.dug, ['0,0'], 'facing must match');
    w = world([[0, 0, 'barrel'], [1, 0, 'barrel']]);
    assert.strictEqual(partnerOf(w.bot, w.bot.blockAt(new Vec3(0, 64, 0))), null);
  }
  { // withdraw: a storage chest with no way to it is passed over for 30 min, the next one gives the item
    const {JOBS} = require('./bots');
    const {Vec3} = require('vec3');
    const {WorldModel} = require('./world');
    const pc = require('./plan-config'), L = require('./storage-layout');
    const world = new WorldModel();
    world.noteChest('-251,59,-214', {iron_ingot: 9}, 0); // its aisle cell -251 58 -215 is walled in
    world.noteChest('-263,58,-219', {iron_ingot: 5}, 0);
    world.noteChest('-251,58,-216', {iron_ingot: 4}, 0); // its neighbour behind the same wall
    const it = (name, count) => ({name, count, type: 7, metadata: null});
    const held = {[L.keyOf(pc.BASE.chest)]: [], '-251,59,-214': [it('iron_ingot', 9)], '-263,58,-219': [it('iron_ingot', 5)], '-251,58,-216': [it('iron_ingot', 4)]};
    const walks = [];
    const bot = {
      entity: {position: new Vec3(-250, 58, -214), onGround: true}, game: {dimension: 'overworld'}, entities: {},
      inventory: {items: () => []},
      blockAt: (p) => (held[L.keyOf(p)] ? {name: 'chest', position: p, boundingBox: 'block', getProperties: () => ({})} : null),
      pathfinder: {searchRadius: -1, stop() {}, setGoal() {}, goto: async (g) => {
        walks.push(`${g.x},${g.z}`);
        if (g.x === -251 && g.z === -215) throw new Error('The goal was changed');
      }},
      openContainer: async (b) => {
        const items = held[L.keyOf(b.position)];
        return {containerItems: () => items, close() {}, withdraw: async (_t, _m, n) => { items[0].count -= n; if (!items[0].count) items.shift(); }};
      },
    };
    const infos = [];
    const r = {bot, world, sheltered: true, emit: (k, m) => infos.push(m), protectedAreas: []};
    const job = (count) => ({type: 'withdraw', t: {}, cancelled: false, args: {...pc.BASE.chest, item: 'iron_ingot', count}});
    await JOBS.withdraw(r, job(12));
    assert.deepStrictEqual(held['-263,58,-219'], [], 'the reachable chest gave its 5');
    assert.ok(infos.some((m) => /-251 59 -214 is out of reach, passed over for 30 min/.test(m)), infos.join('\n'));
    assert.deepStrictEqual([held['-251,58,-216'][0].count, infos.filter((m) => /out of reach/.test(m)).length], [4, 1], 'its neighbour is not walked to');
    walks.length = 0;
    await assert.rejects(JOBS.withdraw(r, job(3)), /no iron_ingot in the chest or the storage room \(2 storage chests out of reach\)/);
    assert.ok(!walks.includes('-251,-215'), `no second walk to the walled-in chest: ${walks}`);
    // goNear under a chest up in the air: the ground cell under it or one beside it, not 3 around (a level lower is
    // out of the server's reach); a chest on the ground keeps its distance
    const goals = [];
    const air = {name: 'air', boundingBox: 'empty'}, solid = {name: 'obsidian', boundingBox: 'block'};
    const floating = {...bot, entity: {position: new Vec3(-356, 67, -189), onGround: true},
      blockAt: (p) => (p.y === 66 || (p.x === -350 && p.y === 63) ? solid : air), pathfinder: {searchRadius: -1, stop() {}, setGoal() {}, goto: async (g) => { goals.push(g); }}};
    const near = require('./bots').goNear;
    await near({...r, bot: floating}, job(1), -356, 72, -191, 3, {under: true});
    await near({...r, bot: floating}, job(1), -350, 64, -189, 3, {under: true});
    assert.deepStrictEqual(goals.map((g) => [g.y, g.rangeSq]), [[67, 1], [64, 9]]);
  }
  { // rearm: the optional spare pickaxe / logs / planks never end the equipment step (R2-4)
    const {JOBS, Cancelled} = require('./bots');
    const {Vec3} = require('vec3');
    const SLOT = {head: 5, torso: 6, legs: 7, feet: 8, 'off-hand': 45};
    const it = (name, count = 1) => ({name, count, type: name.length * 7 + name.charCodeAt(0), metadata: null});
    const PLANKS = {oak_planks: 900, birch_planks: 901};
    // a shared chest so two bots can race for the same stack; cap = most stacks the bot can carry
    const chestOf = (items) => ({items: items.map((i) => ({...i})), opened: 0, closed: 0});
    const botOf = (chest, {inv = [], cap = 36, craft, failAt = {}} = {}) => {
      const slots = [];
      const equipped = [];
      const bot = {
        findBlocks: () => [new Vec3(0, 64, 0)],
        blockAt: (p) => (p.y === 64 ? {name: 'chest', position: p, boundingBox: 'block', getProperties: () => ({})} : null),
        entity: {position: new Vec3(0, 64, 3), onGround: true}, game: {dimension: 'overworld'}, entities: {},
        registry: {blocksByName: {chest: {id: 1}}, itemsByName: {...Object.fromEntries(Object.entries(PLANKS).map(([k, v]) => [k, {id: v}]))}, foodsByName: {bread: {}}},
        pathfinder: {goto: async () => {}, stop() {}, setGoal() {}},
        inventory: {items: () => inv, slots},
        getEquipmentDestSlot: (s) => SLOT[s],
        openContainer: async () => {
          chest.opened++;
          return {
            containerItems: () => chest.items,
            close: () => chest.closed++,
            withdraw: async (type, _m, n) => {
              if (failAt.withdraw) throw new Error(failAt.withdraw);
              const src = chest.items.find((i) => i.type === type);
              if (!src || src.count < n) throw new Error('Server rejected transaction');
              if (!inv.some((i) => i.type === type) && inv.length >= cap) throw new Error('Inventory is full');
              src.count -= n;
              if (!src.count) chest.items.splice(chest.items.indexOf(src), 1);
              const mine = inv.find((i) => i.type === type);
              if (mine) mine.count += n; else inv.push({...src, count: n});
            },
          };
        },
        recipesFor: (id) => [{id}],
        craft: craft || (async (recipe, n) => {
          const logI = inv.findIndex((i) => /_log$/.test(i.name));
          inv[logI].count -= n; if (!inv[logI].count) inv.splice(logI, 1);
          inv.push({name: 'oak_planks', type: recipe.id, count: 4 * n});
        }),
        equip: async (item, dest) => { equipped.push(`${item.name}>${dest}`); },
      };
      return {bot, inv, equipped};
    };
    const run = (b, job = {t: {}, cancelled: false}) => {
      const infos = [];
      const r = {bot: b.bot, world: {hostilesNear: () => []}, emit: (k, m) => infos.push(m), protectedAreas: [], supplyChest: null};
      return {go: () => JOBS.rearm(r, Object.assign(job, {args: {x: 0, y: 64, z: 0}})), job, infos};
    };
    // 1. full inventory with a pickaxe and carried armour: the spare pickaxe cannot be taken, the armour is worn
    let chest = chestOf([it('iron_pickaxe'), it('bread', 20)]);
    let b = botOf(chest, {inv: [it('stone_pickaxe'), it('iron_helmet'), it('iron_chestplate')], cap: 3});
    let x = run(b);
    await x.go();
    assert.deepStrictEqual(b.equipped, ['iron_helmet>head', 'iron_chestplate>torso']);
    assert.strictEqual(chest.closed, chest.opened, 'window closed');
    assert.ok(x.infos.some((m) => /could not take iron_pickaxe/.test(m)), 'reported');
    assert.strictEqual(b.inv.filter((i) => i.name === 'iron_pickaxe').length, 0);
    // 2. the last spare is taken between containerItems() and withdraw(): rearm still equips and feeds
    chest = chestOf([it('diamond_sword'), it('iron_pickaxe'), it('bread', 20)]);
    b = botOf(chest, {inv: [it('stone_pickaxe'), it('iron_boots')]});
    const left = b.bot.openContainer;
    b.bot.openContainer = async (...a) => {
      const box = await left(...a);
      const w = box.withdraw;
      box.withdraw = async (type, m, n) => {
        if (chest.items.find((i) => i.type === type)?.name === 'iron_pickaxe') chest.items.splice(chest.items.findIndex((i) => i.type === type), 1); // another bot was faster
        return w(type, m, n);
      };
      return box;
    };
    x = run(b);
    await x.go();
    assert.deepStrictEqual(b.equipped.sort(), ['diamond_sword>hand', 'iron_boots>feet']);
    assert.strictEqual(b.inv.find((i) => i.name === 'bread')?.count, 20, 'food still taken');
    assert.strictEqual(chest.closed, 1);
    // 3. the log stack changed (a taller one than offered): not an error either
    chest = chestOf([it('oak_log', 1)]);
    b = botOf(chest, {inv: [it('stone_sword')]});
    b.bot.openContainer = ((f) => async () => { const box = await f(); const w = box.withdraw; box.withdraw = async () => { chest.items.length = 0; return w(1, null, 2); }; return box; })(b.bot.openContainer);
    await run(b).go();
    assert.deepStrictEqual(b.equipped, ['stone_sword>hand']);
    // 4. full output inventory: the planks craft fails; reported, the rest done, no throw
    chest = chestOf([it('oak_log', 2)]);
    b = botOf(chest, {inv: [it('iron_sword')], craft: async () => { throw new Error('Inventory full'); }});
    x = run(b);
    await x.go();
    assert.ok(/no planks/.test(x.job.progress), x.job.progress);
    assert.ok(x.infos.some((m) => /no planks \(oak_log: Inventory full\)/.test(m)));
    assert.deepStrictEqual(b.equipped, ['iron_sword>hand']);
    // 4b. a craft that returns but makes nothing is reported too
    b = botOf(chestOf([it('oak_log', 1)]), {craft: async () => {}});
    x = run(b);
    await x.go();
    assert.ok(/no planks/.test(x.job.progress) && x.infos.some((m) => /nothing crafted/.test(m)));
    // 5. 0 / 1 / 2 logs become planks, a woodcutter's 3+ stay logs
    for (const [logs, planks] of [[0, 0], [1, 4], [2, 8], [3, 0], [20, 0]]) {
      b = botOf(chestOf([]), {inv: logs ? [it('oak_log', logs)] : []});
      x = run(b);
      await x.go();
      const n = (re) => b.inv.filter((i) => re.test(i.name)).reduce((s, i) => s + i.count, 0);
      assert.strictEqual(n(/_planks$/), planks, `${logs} logs`);
      assert.strictEqual(n(/_log$/), planks ? 0 : logs, `${logs} logs left`);
      assert.ok(!/no planks/.test(x.job.progress), `${logs} logs: ${x.job.progress}`);
    }
    // 5b. logs from the chest: never more than 2 in total, then converted
    chest = chestOf([it('oak_log', 64)]);
    b = botOf(chest, {inv: [it('oak_log', 1)]});
    await run(b).go();
    assert.strictEqual(chest.items[0].count, 63);
    assert.strictEqual(b.inv.find((i) => /_planks/.test(i.name))?.count, 8);
    // 6. a Stop during a failed withdrawal ends the job and closes the window
    chest = chestOf([it('iron_helmet')]);
    b = botOf(chest);
    const job = {t: {}, cancelled: false};
    b.bot.openContainer = ((f) => async () => { const box = await f(); box.withdraw = async () => { job.cancelled = true; throw new Error('aborted'); }; return box; })(b.bot.openContainer);
    await assert.rejects(run(b, job).go(), Cancelled);
    assert.strictEqual(chest.closed, chest.opened);
    // 7. two bots re-arm from the same chest with one spare pickaxe: one gets it, nobody throws or duplicates
    chest = chestOf([it('iron_pickaxe'), it('bread', 40)]);
    const A = botOf(chest, {inv: [it('stone_pickaxe')]}), B = botOf(chest, {inv: [it('stone_pickaxe')]});
    await Promise.all([run(A).go(), run(B).go()]);
    const picks = [A, B].map((q) => q.inv.filter((i) => i.name === 'iron_pickaxe').reduce((s, i) => s + i.count, 0));
    assert.strictEqual(picks[0] + picks[1], 1, 'one spare, one owner');
    assert.strictEqual(chest.closed, chest.opened);
    // 8. a Stop inside the first armour equip (or the craft) starts no further equip or craft (Codex R2-3)
    for (const at of ['equip', 'craft']) {
      chest = chestOf([]);
      const carried = ['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots', 'totem_of_undying', 'diamond_sword'].map((n) => it(n));
      b = botOf(chest, {inv: [...carried, ...(at === 'craft' ? [it('oak_log', 2)] : [])]});
      const j = {t: {}, cancelled: false};
      let calls = 0;
      const stop = async () => { calls++; j.cancelled = true; };
      if (at === 'equip') b.bot.equip = stop;
      else { b.bot.craft = stop; b.bot.equip = async () => { calls++; }; }
      await assert.rejects(run(b, j).go(), Cancelled, at);
      assert.strictEqual(calls, 1, `${at}: nothing is started after the Stop`);
      assert.strictEqual(chest.closed, chest.opened);
    }
  }
  { // excavate: digs natural ground top-down, leaves placed blocks and protected areas alone
    const {JOBS, VALIDATE} = require('./bots');
    assert.deepStrictEqual(VALIDATE.excavate({x1: 5, y1: 60, z1: 5, x2: 3, y2: 58, z2: 4}), {x1: 3, y1: 58, z1: 4, x2: 5, y2: 60, z2: 5});
    assert.throws(() => VALIDATE.excavate({x1: 0, y1: 60, z1: 0, x2: 9, y2: 60, z2: 0}), /at most 9/);
    assert.throws(() => VALIDATE.excavate({x1: 0, y1: 60, z1: 0, x2: 0, y2: 65, z2: 0}), /5 high/);
    const {Vec3} = require('vec3');
    const blocks = new Map([['0,60,0', 'stone'], ['1,60,0', 'cobblestone'], ['0,59,0', 'dirt'], ['1,59,0', 'chest'], ['0,58,0', 'iron_ore']]);
    const order = [];
    const bot = {
      blockAt: (p) => (blocks.get(`${p.x},${p.y},${p.z}`) ? {name: blocks.get(`${p.x},${p.y},${p.z}`), type: 1, position: p, boundingBox: 'block', getProperties: () => ({})} : {name: 'air', type: 0, position: p, boundingBox: 'empty'}),
      entity: {position: new Vec3(0, 61, 2), onGround: true}, game: {dimension: 'overworld'}, entities: {}, food: 20,
      registry: {blocks: {}, foodsByName: {}},
      inventory: {items: () => [{type: 2, name: 'stone_pickaxe'}], emptySlotCount: () => 30, slots: []}, getEquipmentDestSlot: () => 5,
      pathfinder: {goto: async () => {}, stop() {}, setGoal() {}}, tool: {equipForBlock: async () => {}},
      dig: async (b) => { order.push(`${b.name}@${b.position.y}`); blocks.delete(`${b.position.x},${b.position.y},${b.position.z}`); },
      stopDigging() {},
    };
    const job = {t: {}, cancelled: false, type: 'excavate', args: {x1: 0, y1: 58, z1: 0, x2: 1, y2: 60, z2: 0}};
    const r = {bot, world: {hostilesNear: () => [], claim: async () => true, release() {}}, emit() {}, protectedAreas: [], supplyChest: null, combat: null};
    await JOBS.excavate(r, job);
    assert.ok(!job.noop, 'a dig that removed blocks is not "already complete"');
    assert.deepStrictEqual(order, ['stone@60', 'dirt@59', 'iron_ore@58'], 'top-down, natural ground only');
    const again = {...job, t: {}};
    await JOBS.excavate(r, again);
    assert.strictEqual(again.noop, true, 'a second dig of the same room had nothing to do');
    assert.deepStrictEqual([...blocks.values()].sort(), ['chest', 'cobblestone'], 'placed blocks stay');
    await assert.rejects(JOBS.excavate({...r, protectedAreas: [[-5, -5, 5, 5]]}, {...job, t: {}}), /protected/);
    { // 2026-10-12: a pillar block hanging over the open shaft (-277 54 -209) ended the whole shaft; it is left, the rest is dug
      for (const [k, v] of [['0,60,0', 'stone'], ['0,59,0', 'dirt'], ['0,58,0', 'iron_ore']]) blocks.set(k, v);
      order.length = 0;
      const far = {...bot, entity: {position: new Vec3(0, 61, 20), onGround: true}, pathfinder: {...bot.pathfinder, goto: async (g) => { if (g?.pos?.y === 59) throw new Error('No path to the goal!'); }}};
      const infos = [];
      await assert.rejects(JOBS.excavate({...r, bot: far, emit: (kind, text) => infos.push(text)}, {...job, t: {}}), /1 blocks of the room were not dug/);
      assert.deepStrictEqual(order, ['stone@60', 'iron_ore@58'], 'the layers below the unreachable block are still dug');
      assert.ok(infos.some((t) => /left a dirt block at 0 59 0: could not reach/.test(t)), infos.join('\n'));
      // A shaft's later passes skip what had no way to it: bot2 walked to each such block three times (2026-10-14).
      let walks = 0;
      const counting = {...far, pathfinder: {...far.pathfinder, goto: async (g) => { if (g?.pos?.y === 59) { walks++; throw new Error('No path to the goal!'); } }}};
      const pass = (unreachable) => Object.assign({...job, t: {}}, {unreachable});
      const seen = new Set();
      await assert.rejects(JOBS.excavate({...r, bot: counting, emit() {}}, pass(seen)), /were not dug/);
      const first = walks;
      assert.deepStrictEqual([...seen], ['overworld:0,59,0']);
      await assert.rejects(JOBS.excavate({...r, bot: counting, emit() {}}, pass(seen)), /1 blocks of the room were not dug/);
      assert.strictEqual(walks, first, 'no walk to it in the next pass');
    }
  }
  { // shaft: 1-high excavate layers top-down, one stair step per layer spiralling along the walls
    const {JOBS, VALIDATE, stairRing} = require('./bots');
    const {Vec3} = require('vec3');
    assert.deepStrictEqual(VALIDATE.shaft({x1: 15, z1: 0, x2: 0, z2: 15}), {x1: 0, z1: 0, x2: 15, z2: 15, top: 80, bottom: -59});
    assert.strictEqual(VALIDATE.shaft({x1: 0, z1: 0, x2: 3, z2: 3, top: 60, bottom: -64}).bottom, -59, 'never into bedrock');
    assert.throws(() => VALIDATE.shaft({x1: 0, z1: 0, x2: 16, z2: 3}), /16 x 16/);
    const ring = stairRing(0, 0, 15, 15);
    assert.strictEqual(ring.length, 60);
    for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; assert.strictEqual(Math.abs(a.x - b.x) + Math.abs(a.z - b.z), 1, 'each step is next to the one below'); }
    const blocks = new Map();
    for (let y = 58; y <= 60; y++) for (let x = 0; x <= 2; x++) for (let z = 0; z <= 2; z++) blocks.set(`${x},${y},${z}`, 'stone');
    const bot = {
      blockAt: (p) => (blocks.get(`${p.x},${p.y},${p.z}`) ? {name: 'stone', type: 1, position: p, boundingBox: 'block', getProperties: () => ({})} : {name: 'air', type: 0, position: p, boundingBox: 'empty'}),
      entity: {position: new Vec3(0, 61, 4), onGround: true}, game: {dimension: 'overworld'}, entities: {}, food: 20,
      registry: {blocks: {}, foodsByName: {}},
      inventory: {items: () => [{type: 2, name: 'stone_pickaxe'}], emptySlotCount: () => 30, slots: []}, getEquipmentDestSlot: () => 5,
      pathfinder: {goto: async () => {}, stop() {}, setGoal() {}}, tool: {equipForBlock: async () => {}},
      dig: async (b) => { blocks.delete(`${b.position.x},${b.position.y},${b.position.z}`); },
      stopDigging() {},
    };
    const job = {t: {}, cancelled: false, type: 'shaft', args: VALIDATE.shaft({x1: 0, z1: 0, x2: 2, z2: 2, top: 60, bottom: 58})};
    const dug = [];
    const dig0 = bot.dig;
    bot.dig = async (b) => { dug.push(`${b.position.x},${b.position.z}`); return dig0(b); };
    await JOBS.shaft({name: 'bot18', bot, world: {hostilesNear: () => [], claim: async () => true, release() {}}, emit() {}, protectedAreas: [], supplyChest: null, combat: null}, job);
    assert.strictEqual(dug[0], '0,2', 'bot18 (corner 2) starts at x1 z2');
    assert.deepStrictEqual([...blocks.keys()].sort(), ['0,60,0', '1,59,0', '2,58,0'], 'one step left per layer, each one further along');
    { // a gravel step is replaced with cobblestone before the layer below goes
      const {JOBS: J} = require('./bots');
      const place0 = J.place, fixed = [];
      J.place = async (r2, j) => { fixed.push(j.args); blocks.set(`${j.args.x},${j.args.y},${j.args.z}`, 'cobblestone'); };
      for (let y = 58; y <= 60; y++) for (let x = 0; x <= 2; x++) for (let z = 0; z <= 2; z++) blocks.set(`${x},${y},${z}`, 'stone');
      blocks.set('1,59,0', 'gravel');
      const name0 = bot.blockAt;
      bot.blockAt = (p) => { const n = blocks.get(`${p.x},${p.y},${p.z}`); return n ? {name: n, type: 1, position: p, boundingBox: 'block', getProperties: () => ({})} : {name: 'air', type: 0, position: p, boundingBox: 'empty'}; };
      try {
        await JOBS.shaft({name: 'bot18', bot, world: {hostilesNear: () => [], claim: async () => true, release() {}}, emit() {}, protectedAreas: [], supplyChest: null, combat: null}, {...job, t: {}});
      } finally { J.place = place0; bot.blockAt = name0; }
      assert.deepStrictEqual(fixed.map((a) => [a.item, a.x, a.y, a.z]), [['cobblestone', 1, 59, 0]]);
    }
    assert.deepStrictEqual([job.t.done, job.t.total], [3, 3]);
    { // unloaded chunks are not "done": the shaft does not finish in 0 s after a login
      await assert.rejects(JOBS.shaft({name: 'bot18', bot: {...bot, blockAt: () => null}, world: {hostilesNear: () => [], claim: async () => true, release() {}}, emit() {}, protectedAreas: [], supplyChest: null, combat: null}, {...job, t: {}}), /24 blocks were left/);
    }
    { // above the surface (an all-air layer) no step is "fixed": no floating stair
      const {JOBS: J} = require('./bots');
      const place0 = J.place, fixed = [];
      J.place = async (r2, j) => { fixed.push(j.args); };
      try {
        await JOBS.shaft({name: 'bot18', bot: {...bot, blockAt: (p) => ({name: 'air', type: 0, position: p, boundingBox: 'empty'})}, world: {hostilesNear: () => [], claim: async () => true, release() {}}, emit() {}, protectedAreas: [], supplyChest: null, combat: null}, {...job, t: {}});
      } finally { J.place = place0; }
      assert.deepStrictEqual(fixed, []);
    }
    for (let y = 58; y <= 60; y++) for (let x = 0; x <= 2; x++) for (let z = 0; z <= 2; z++) blocks.set(`${x},${y},${z}`, 'stone');
    dug.length = 0;
    await JOBS.shaft({name: 'bot17', bot, world: {hostilesNear: () => [], claim: async () => true, release() {}}, emit() {}, protectedAreas: [], supplyChest: null, combat: null}, {...job, t: {}});
    assert.strictEqual(dug[0], '2,0', 'bot17 (corner 1) starts at x2 z1');
    const {layerOrder} = require('./bots');
    assert.deepStrictEqual(layerOrder(0, 0, 2, 2, 3).slice(0, 4), [[2, 2], [1, 2], [2, 1], [1, 1]], 'growing squares from the corner');
    assert.deepStrictEqual(layerOrder(0, 0, 1, 1, -1), [[0, 0], [0, 1], [1, 0], [1, 1]], 'rooms row by row');
  }
  { // junk toss keeps one pillar stack (cobbled_deepslate here), so the bot can climb out of a deep shaft
    const {tossJunk} = require('./bots');
    const tossed = [];
    const inv = [{name: 'cobbled_deepslate', count: 64}, {name: 'andesite', count: 64}];
    const r = {bot: {inventory: {items: () => inv}, tossStack: async (it) => { tossed.push(it.name); }}};
    await tossJunk(r, {args: {}, cancelled: false});
    assert.deepStrictEqual(tossed, ['andesite'], 'keeps cobbled_deepslate, tosses andesite');
  }
  { // the floor under the supply chest and a running shaft's stair steps are never dug, by a job or a walk (Codex R4-3, R4-4)
    const {JOBS, VALIDATE, BotRunner, guardDigs, safeMovements, NATURAL} = require('./bots');
    const {Movements} = require('mineflayer-pathfinder');
    const md = require('minecraft-data')('26.1');
    const {Vec3} = require('vec3');
    const blocks = new Map([['-37,65,-200', 'chest']]);
    for (let x = -38; x <= -36; x++) for (let z = -201; z <= -199; z++) blocks.set(`${x},64,${z}`, 'stone');
    const dug = [];
    const bot = {
      blockAt: (p) => { const n = blocks.get(`${p.x},${p.y},${p.z}`); return n ? {name: n, type: md.blocksByName[n].id, position: p, boundingBox: 'block', getProperties: () => ({})} : {name: 'air', type: 0, position: p, boundingBox: 'empty', getProperties: () => ({})}; },
      entity: {position: new Vec3(-37, 66, -196), onGround: true}, game: {dimension: 'overworld'}, entities: {}, food: 20, registry: md,
      inventory: {items: () => [{type: md.itemsByName.stone_pickaxe.id, name: 'stone_pickaxe'}], emptySlotCount: () => 30, slots: []},
      pathfinder: {goto: async () => {}, stop() {}, setGoal() {}, isMining: () => true}, tool: {equipForBlock: async () => {}},
      dig: async (b) => { dug.push(b.position.toString()); blocks.delete(`${b.position.x},${b.position.y},${b.position.z}`); },
      equip: async () => {}, placeBlock: async () => {}, stopDigging() {}, on() {}, getEquipmentDestSlot: () => 5,
    };
    const runner = Object.assign(Object.create(BotRunner.prototype), {name: 'bot5', bot, world: {hostilesNear: () => [], claim: async () => true, release() {}}, emit() {}, protectedAreas: [[-80, -144, 80, 80], [112, 368, 272, 592]], supplyChest: {x: -37, y: 65, z: -200}, combat: null, current: {cancelled: false}});
    guardDigs(runner, bot);
    // the exact reproduction: a shaft over the chest's floor fails before it digs anything
    const job = {t: {}, cancelled: false, type: 'shaft', args: VALIDATE.shaft({x1: -38, z1: -201, x2: -36, z2: -199, top: 65, bottom: 64})};
    await assert.rejects(JOBS.shaft(runner, job), /holds up the supply chest/);
    assert.deepStrictEqual(dug, []);
    assert.strictEqual(blocks.get('-37,64,-200'), 'stone');
    await assert.rejects(JOBS.excavate(runner, {t: {}, cancelled: false, type: 'excavate', args: {x1: -38, y1: 64, z1: -201, x2: -36, y2: 64, z2: -199}}), /holds up the supply chest/);
    // a walk (the pathfinder) cannot dig the floor either, and does not plan to
    await assert.rejects(bot.dig(bot.blockAt(new Vec3(-37, 64, -200)), true), /holds up the base/);
    await assert.rejects(bot.dig(bot.blockAt(new Vec3(-38, 64, -201)), true), /holds up the base/);
    const mv = safeMovements(bot, runner.protectedAreas, runner);
    mv.getBlock = () => ({liquid: false, canFall: false});
    assert.ok(!mv.safeToBreak(bot.blockAt(new Vec3(-37, 64, -200))), 'never planned as a dig');
    blocks.set('-37,63,-200', 'stone');
    assert.ok(mv.safeToBreak(bot.blockAt(new Vec3(-37, 63, -200))), 'ground further down is not reserved');
    assert.deepStrictEqual(dug, []);

    // a shaft's retained steps are reserved from the start until the job ends
    blocks.clear();
    for (let y = 58; y <= 60; y++) for (let x = 0; x <= 2; x++) for (let z = 0; z <= 2; z++) blocks.set(`${x},${y},${z}`, 'stone');
    runner.supplyChest = null; runner.protectedAreas = [];
    let seen = null;
    const dig0 = bot.dig;
    let bridging = null;
    const mvShaft = safeMovements(bot, [], runner);
    const items0 = bot.inventory.items;
    bot.inventory.items = () => [...items0(), {type: md.itemsByName.cobblestone.id, name: 'cobblestone', count: 16}];
    bot.dig = async (b) => { seen ||= [...runner.keepCells].sort(); bridging ??= mvShaft.countScaffoldingItems(); return dig0(b); };
    await JOBS.shaft(runner, {t: {}, cancelled: false, type: 'shaft', args: VALIDATE.shaft({x1: 0, z1: 0, x2: 2, z2: 2, top: 60, bottom: 58})});
    assert.deepStrictEqual(seen, ['0,60,0', '1,59,0', '2,58,0']);
    assert.strictEqual(runner.keepCells, null, 'released when the job ends');
    // no scaffolding while the shaft is dug: bot2 bridged over the void and stranded on one block (2026-10-15)
    assert.strictEqual(bridging, 0, 'a walk during the shaft places none of its 16 cobblestone');
    assert.strictEqual(mvShaft.countScaffoldingItems(), 16, 'after the shaft the blocks count again');
    bot.inventory.items = items0;
    runner.keepCells = new Set(seen);
    runner.digOnly = NATURAL;
    blocks.set('0,60,0', 'stone'); blocks.set('1,60,0', 'stone');
    dug.length = 0;
    await assert.rejects(bot.dig(bot.blockAt(new Vec3(0, 60, 0)), true), /holds up the base or a shaft step/);
    const mv2 = safeMovements(bot, [], runner);
    mv2.getBlock = () => ({liquid: false, canFall: false});
    assert.ok(!mv2.safeToBreak(bot.blockAt(new Vec3(0, 60, 0))), 'a retained step is never planned as a dig');
    assert.ok(mv2.safeToBreak(bot.blockAt(new Vec3(1, 60, 0))), 'other natural ground still is');
    blocks.set('5,60,5', 'chest');
    const placeCost = (x, y, z) => Math.max(...mv2.exclusionAreasPlace.map((f) => f(bot.blockAt(new Vec3(x, y, z)))));
    assert.deepStrictEqual([placeCost(5, 61, 5), placeCost(1, 61, 0)], [100, 0], 'no block on a chest, on stone it may');
    // a zone keeps its height for digs too: a tunnel under the iron hall (y60-64) may be dug (highway route1, 2026-10-19)
    const kept = [runner.keepCells, runner.digOnly];
    runner.keepCells = null; runner.digOnly = null; runner.protectedAreas = [[0, 0, 10, 10, 60, 64]];
    blocks.set('3,57,3', 'stone'); blocks.set('3,61,3', 'stone');
    dug.length = 0;
    await bot.dig(bot.blockAt(new Vec3(3, 57, 3)), true);
    await assert.rejects(bot.dig(bot.blockAt(new Vec3(3, 61, 3)), true), /protected area/);
    assert.deepStrictEqual(dug, [new Vec3(3, 57, 3).toString()], 'under the zone yes, in it no');
    [runner.keepCells, runner.digOnly] = kept; runner.protectedAreas = [];

    // a shaft that could not dig everything is incomplete, not finished (Codex R4-5)
    runner.keepCells = null; runner.digOnly = null;
    const one = () => ({t: {}, cancelled: false, type: 'shaft', args: VALIDATE.shaft({x1: 0, z1: 0, x2: 2, z2: 2, top: 60, bottom: 60})});
    const fill = () => { blocks.clear(); for (let x = 0; x <= 2; x++) for (let z = 0; z <= 2; z++) blocks.set(`${x},60,${z}`, 'stone'); };
    fill(); dug.length = 0;
    const real = bot.blockAt;
    bot.blockAt = () => null; // nothing loaded
    await assert.rejects(JOBS.shaft(runner, one()), /the shaft reached y 60 but 8 blocks were left/);
    bot.blockAt = real;
    assert.deepStrictEqual(dug, []);
    fill();
    runner.world.claim = async () => false; // every cell held by someone else
    await assert.rejects(JOBS.shaft(runner, one()), /the shaft reached y 60 but 8 blocks were left/);
    runner.world.claim = async () => true;
    fill();
    await JOBS.shaft(runner, one());
    assert.strictEqual(blocks.size, 1, 'a complete shaft still finishes (the kept step is left)');
  }
  { // rim: a wall one block outside the shaft on the ground, with a gap at the stair entrance
    const {JOBS, VALIDATE} = require('./bots');
    const {Vec3} = require('vec3');
    const bot = {
      blockAt: (p) => (p.y <= 64 ? {name: 'grass_block', boundingBox: 'block'} : {name: 'air', boundingBox: 'empty'}),
      entity: {position: new Vec3(0, 65, -3), onGround: true}, game: {dimension: 'overworld'}, entities: {},
      pathfinder: {goto: async () => {}, stop() {}, setGoal() {}},
    };
    const placed = [];
    const place0 = JOBS.place;
    JOBS.place = async (r, j) => { placed.push(j.args); };
    try {
      const job = {t: {}, cancelled: false, type: 'rim', args: VALIDATE.rim({x1: 0, z1: 0, x2: 2, z2: 2, top: 80})};
      await JOBS.rim({bot, name: 'bot16', world: {hostilesNear: () => []}, emit() {}, protectedAreas: []}, job);
      assert.ok(placed.every((p) => p.y === 65 && p.item === 'cobblestone_wall'), 'on the ground');
      assert.ok(placed.length > 0 && placed.length < 16, 'the ring of 16 has a gap');
      assert.ok(placed.every((p) => p.x < 0 || p.x > 2 || p.z < 0 || p.z > 2), 'never inside the shaft');
    } finally {
      JOBS.place = place0;
    }
  }
  { // explore: a protected direction is skipped, not the whole search
    const {explore} = require('./bots');
    const {Vec3} = require('vec3');
    const goals = [];
    const bot = {entity: {position: new Vec3(0, 64, 0), onGround: true}, game: {dimension: 'overworld'}, entities: {},
      pathfinder: {goto: async (g) => { goals.push(g); }, stop() {}, setGoal() {}}};
    // bot17 + n 1 starts east ([1, 0]); the east target 32 0 is protected.
    await explore({bot, name: 'bot17', protectedAreas: [[20, -10, 40, 10]], emit() {}, world: {hostilesNear: () => []}}, {t: {}, cancelled: false, type: 'chop', args: {}}, 'logs', 1);
    assert.ok(goals.length >= 1, 'it still walks somewhere');
    assert.ok(!goals.some((g) => g.x === 32 && g.z === 0), 'not into the protected area');
    // A wood search walks over the ground to the next spot instead of tunnelling at its height (2026-10-14).
    goals.length = 0;
    const said = [];
    await explore({bot, name: 'bot17', protectedAreas: [], emit: (k, m) => said.push(m), world: {hostilesNear: () => []}}, {t: {}, cancelled: false, type: 'chop', args: {}}, 'logs', 1, 192, true);
    assert.deepStrictEqual(goals.map((g) => g.constructor.name), ['GoalNearXZ']);
    assert.ok(/walking 32 blocks/.test(said[0]), said[0]);
    // Over ground it keeps its heading (it walked a square round the base before, 2026-10-14); a stopped walk turns it.
    const walker = {bot, name: 'bot17', protectedAreas: [], emit() {}, world: {hostilesNear: () => []}};
    goals.length = 0;
    for (const n of [1, 2, 3]) await explore(walker, {t: {}, cancelled: false, type: 'chop', args: {}}, 'logs', n, 192, true);
    assert.deepStrictEqual(goals.map((g) => `${g.x} ${g.z}`), ['0 -32', '0 -32', '0 -32'], 'bot17 heads north three times (the fake bot stays at 0 0)');
    walker.bot = {...bot, pathfinder: {...bot.pathfinder, goto: async () => { throw new Error('No path to the goal!'); }}};
    await explore(walker, {t: {}, cancelled: false, type: 'chop', args: {}}, 'logs', 4, 192, true);
    walker.bot = bot;
    goals.length = 0;
    await explore(walker, {t: {}, cancelled: false, type: 'chop', args: {}}, 'logs', 5, 192, true);
    assert.deepStrictEqual(goals.map((g) => `${g.x} ${g.z}`), ['32 0'], 'east after the blocked walk');
  }
  { // night outside: three blocks down, a lid on top, out in the morning; nothing by day, under a roof, without a lid
    const {nightShelter} = require('./bots');
    const {Vec3} = require('vec3');
    const mk = ({time = 14000, sky = 15, lid = true, areas = [], top = 'grass_block'} = {}) => {
      const solid = (p) => p.y <= 90 && !(p.x === 0 && p.z === 0 && p.y >= 88 && p.y <= 90 && dug.has(p.y));
      const dug = new Set(), placed = [];
      const inv = lid ? [{name: 'dirt'}] : [];
      const bot = {time: {timeOfDay: time}, entity: {position: new Vec3(0.5, 91, 0.5)}, inventory: {items: () => inv},
        blockAt: (p) => (solid(p) ? {name: p.y === 90 ? top : 'dirt', boundingBox: 'block', position: p, skyLight: 0, getProperties: () => ({})} : {name: 'air', boundingBox: 'empty', position: p, skyLight: sky, getProperties: () => ({})}),
        dig: async (b) => { dug.add(b.position.y); bot.entity.position = new Vec3(0.5, b.position.y, 0.5); if (/dirt|grass/.test(b.name)) inv.push({name: 'dirt'}); },
        equip: async () => {}, placeBlock: async (ref, face) => { placed.push(ref.position.plus(face).y); dug.delete(ref.position.plus(face).y); bot.time.timeOfDay = 1000; }};
      return {r: {bot, protectedAreas: areas, emit() {}}, dug, placed};
    };
    const job = {type: 'chop', t: {}, cancelled: false};
    const a = mk();
    await nightShelter(a.r, job);
    assert.deepStrictEqual(a.placed, [90], 'a lid at the old ground level');
    assert.ok(a.dug.has(89) && a.dug.has(88) && a.dug.has(90), 'three down, and the lid dug out again in the morning');
    const e = mk({lid: false});
    await nightShelter(e.r, job);
    assert.deepStrictEqual(e.placed, [90], 'with nothing in hand the dug grass gives the lid (after a death, 2026-10-15)');
    for (const [why, o] of [['day', {time: 1000}], ['under a roof', {sky: 0}], ['no lid and stone on top', {lid: false, top: 'stone'}], ['protected', {areas: [[-5, -5, 5, 5]]}]]) {
      const b = mk(o);
      await nightShelter(b.r, job);
      assert.strictEqual(b.dug.size, 0, why);
    }
    const c = mk();
    await nightShelter(c.r, {...job, type: 'goto'});
    assert.strictEqual(c.dug.size, 0, 'an owner\'s walk is not paused');
    // a builder shelters only while unfit (bot2 without armour at the iron farm, 2026-10-17)
    const fitB = mk(), bare = mk();
    fitB.r.combat = {fit: () => true};
    bare.r.combat = {fit: () => false};
    await nightShelter(fitB.r, {...job, type: 'schematic'});
    await nightShelter(bare.r, {...job, type: 'schematic'});
    assert.deepStrictEqual([fitB.dug.size, bare.placed], [0, [90]], 'with gear it builds on, without it shelters');
    // the same for chopping and mining: in full iron the crew sat in holes all night (main server 2026-10-19)
    const fitC = mk(), bareC = mk();
    fitC.r.combat = {fit: () => true};
    bareC.r.combat = {fit: () => false};
    await nightShelter(fitC.r, job);
    await nightShelter(bareC.r, job);
    assert.deepStrictEqual([fitC.dug.size, bareC.placed], [0, [90]], 'a fit bot chops on, an unfit one shelters');
    // An agent's new job replaced the waiting one (main server 2026-10-14): back in tonight's hole it waits on
    // without digging a new one, and digs only the lid out in the morning.
    const d = mk({sky: 0});
    d.r.bot.entity.position = new Vec3(0.5, 88, 0.5);
    d.r.shelterAt = new Vec3(0, 90, 0);
    setTimeout(() => { d.r.bot.time.timeOfDay = 1000; }, 50);
    await nightShelter(d.r, job);
    assert.deepStrictEqual([...d.dug], [90], 'only the lid came out');
    assert.deepStrictEqual(d.placed, [], 'no new hole, no new lid');
    assert.strictEqual(d.r.shelterAt, null);
    // Ground it cannot dig (the sandbox's one smooth_stone layer, 42 deaths in a 2 h night, 2026-10-20): it walls itself in
    // with carried blocks and takes them back in the morning; with too few blocks it does nothing.
    const mkBox = (count) => {
      const walls = new Set(), placed = [], dug = [];
      const k = (p) => `${p.x} ${p.y} ${p.z}`;
      const bot = {time: {timeOfDay: 14000}, entity: {position: new Vec3(0.7, 91, 0.5)}, inventory: {items: () => [{name: 'cobblestone', count}]},
        blockAt: (p) => (p.y <= 90 || walls.has(k(p)) ? {name: p.y <= 90 ? 'smooth_stone' : 'cobblestone', boundingBox: 'block', position: p, skyLight: 0} : {name: 'air', boundingBox: 'empty', position: p, skyLight: 15}),
        dig: async (b) => { walls.delete(k(b.position)); dug.push(k(b.position)); }, equip: async () => {},
        placeBlock: async (ref, face) => { const p = ref.position.plus(face); walls.add(k(p)); placed.push(k(p)); if (placed.length === 10) bot.time.timeOfDay = 1000; }};
      return {r: {bot, protectedAreas: [], emit() {}, combat: {fit: () => false}}, walls, placed, dug};
    };
    const f = mkBox(64);
    await nightShelter(f.r, job);
    assert.strictEqual(f.placed.length, 10, 'four feet walls, four head walls, a roof corner and the roof');
    assert.ok(f.placed.includes('0 93 0'), 'a roof over the head');
    assert.strictEqual(f.r.bot.entity.position.x, 0.5, 'centred so no wall cell holds its own hitbox');
    assert.deepStrictEqual([f.walls.size, f.dug[0], f.r.boxAt], [0, '0 93 0', null], 'all taken back in the morning, roof first');
    // armour it carries goes on before it decides it is unfit
    const w = mkBox(64), worn = [];
    w.r.bot.getEquipmentDestSlot = (slot) => slot;
    w.r.bot.inventory.slots = {};
    const items = w.r.bot.inventory.items;
    w.r.bot.inventory.items = () => [...items(), {name: 'iron_helmet'}];
    w.r.bot.equip = async (it, slot) => { if (slot !== 'hand') worn.push(`${it.name} ${slot}`); };
    w.r.combat = {fit: () => worn.length > 0};
    await nightShelter(w.r, job);
    assert.deepStrictEqual([worn, w.placed.length], [['iron_helmet head'], 0], 'it puts the helmet on and works on');
    // its box was cleared away (the scenario teardown): it builds a new one instead of waiting in thin air
    const h = mkBox(64);
    h.r.boxAt = {feet: new Vec3(0, 91, 0), cells: [], done: true};
    await nightShelter(h.r, job);
    assert.strictEqual(h.placed.length, 10, 'a stale box is not a shelter');
    // a zombie stands in one cell for the first try: it tries again instead of giving the box up
    const z = mkBox(64);
    const place = z.r.bot.placeBlock;
    let blocked = true;
    z.r.bot.placeBlock = async (ref, face) => { if (blocked && ref.position.plus(face).x === 1) { blocked = false; return; } return place(ref, face); };
    await nightShelter(z.r, job);
    assert.strictEqual(z.placed.length, 10, 'a cell blocked once is placed on the next try');
    const g = mkBox(9);
    await nightShelter(g.r, job);
    assert.strictEqual(g.placed.length, 0, 'nine blocks are not a box');
  }
  { // digAt rechecks the block after every walk and equip: a Stop or a swapped block means no dig
    const {digAt, Cancelled} = require('./bots');
    const {Vec3} = require('vec3');
    const pos = new Vec3(5, 64, 5);
    const run = ({onEquip = () => {}, onWalk = () => {}, expect} = {}) => {
      const blocks = new Map([['5,64,5', 'blue_orchid']]);
      const job = {t: {}, cancelled: false};
      let digs = 0;
      const goalsSeen = [];
      const bot = {
        blockAt: (p) => (blocks.get(`${p.x},${p.y},${p.z}`) ? {name: blocks.get(`${p.x},${p.y},${p.z}`), position: p, boundingBox: blocks.get(`${p.x},${p.y},${p.z}`) === 'stone' ? 'block' : 'empty', getProperties: () => ({})} : null),
        entity: {position: new Vec3(3, 64, 3), onGround: true}, game: {dimension: 'overworld'}, entities: {}, inventory: {items: () => []},
        pathfinder: {goto: async (g) => { goalsSeen.push(g.constructor.name); return onWalk(blocks, job); }, stop() {}, setGoal() {}},
        tool: {equipForBlock: async () => onEquip(blocks, job)},
        dig: async () => { digs++; blocks.delete('5,64,5'); },
        stopDigging() {},
      };
      const r = {bot, world: {hostilesNear: () => []}, emit() {}};
      return {go: () => digAt(r, job, pos, expect), digs: () => digs, goalsSeen, blocks};
    };
    let x = run({onEquip: (_, job) => (job.cancelled = true)});
    await assert.rejects(x.go(), Cancelled);
    assert.strictEqual(x.digs(), 0);
    const plant = (n) => n === 'blue_orchid';
    for (const at of ['onEquip', 'onWalk']) {
      x = run({expect: plant, [at]: (blocks) => blocks.set('5,64,5', 'torch')});
      assert.strictEqual(await x.go(), false, at);
      assert.strictEqual(x.digs(), 0, at);
    }
    x = run({onWalk: (blocks) => blocks.set('5,64,5', 'chest')}); // default expect: the block seen first
    assert.strictEqual(await x.go(), false);
    assert.strictEqual(x.digs(), 0);
    x = run({expect: plant});
    assert.strictEqual(await x.go(), true);
    assert.strictEqual(x.digs(), 1);
    // a block with no collision shape is never seen by GoalLookAtBlock's raycast (wheat plot: 4 s search timeouts per cell)
    assert.deepStrictEqual(x.goalsSeen, ['GoalNear']);
    x = run({});
    x.blocks.set('5,64,5', 'stone');
    assert.strictEqual(await x.go(), true);
    assert.deepStrictEqual(x.goalsSeen, ['GoalLookAtBlock']);
  }
  { // hunt and bed (R5): validation, the pure picks, then both jobs against a fake bot
    const {JOBS, VALIDATE, Cancelled} = require('./bots');
    const H = require('./hunt');
    const {Vec3} = require('vec3');
    const A = require('./agentauth');
    assert.deepStrictEqual(VALIDATE.hunt({animal: 'sheep', count: 3, x: 1, y: 64, z: 2}), {animal: 'sheep', count: 3, x: 1, y: 64, z: 2, radius: 24});
    for (const bad of [{animal: 'wolf'}, {animal: 'constructor'}, {animal: 'cow', count: 99}, {animal: 'cow', radius: 2}]) assert.throws(() => VALIDATE.hunt({x: 1, y: 64, z: 2, ...bad}), bad.animal);
    assert.deepStrictEqual(VALIDATE.bed({x: 1, y: 60, z: 2, facing: 'north'}), {x: 1, y: 60, z: 2, facing: 'north'});
    for (const facing of ['up', 'constructor', undefined]) assert.throws(() => VALIDATE.bed({x: 1, y: 60, z: 2, facing}), /facing/);
    const pol = {agentBots: ['bot1'], supplyChest: {x: 1, y: 2, z: 3}};
    for (const type of ['hunt', 'bed']) assert.strictEqual(A.agentJobRefusal({bots: ['bot1'], type, args: {}}, pol), null, type);

    // huntTarget: nearest sheep in range; never named, baby, handled, protected, other kinds or players
    const sheep = (id, x, z, extra = {}) => ({id, name: 'sheep', position: new Vec3(x, 64, z), ...extra});
    const base = {animal: 'sheep', x: 0, y: 64, z: 0, radius: 20, areas: [[100, 100, 120, 120]], done: new Set([9]), me: new Vec3(0, 64, 0)};
    const list = [sheep(1, 10, 0), sheep(2, 3, 0, {metadata: [0, 0, {text: 'Dolly'}]}), sheep(3, 4, 0, {metadata: Object.assign([], {16: true})}), sheep(4, 5, 0, {isValid: false}),
      sheep(5, 6, 0, {type: 'player'}), sheep(9, 2, 0), sheep(6, 105, 105), sheep(7, 30, 0), {id: 8, name: 'cow', position: new Vec3(1, 64, 0)}, sheep(10, 0, 0, {metadata: [0, 0, null]})];
    assert.strictEqual(H.huntTarget(list, base).id, 10, 'a null name is no name');
    assert.strictEqual(H.huntTarget(list.filter((e) => e.id !== 10), base).id, 1, 'nearest unnamed adult sheep in range');
    assert.strictEqual(H.huntTarget(list, {...base, x: 105, z: 105, radius: 30}), undefined, 'protected (and the rest out of range)');
    assert.strictEqual(H.huntTarget(list, {...base, areas: [[5, -5, 12, 5]], me: new Vec3(10, 64, 0)})?.id, 10, 'the one at 10,0 is inside the area, so the next nearest');
    // shaft and rim torches: every 8 layers down, every 6th rim block; a wall torch never needs more than a wall
    const B = require('./bots');
    assert.deepStrictEqual([0, 7, 8, 9, 16].map((d) => B.shaftTorchDue(80, 80 - d)), [false, false, true, false, true]);
    assert.deepStrictEqual([0, 5, 6, 7, 12].map(B.rimTorchDue), [false, false, true, false, true]);
    {
      const map = new Map([['0,10,0', ['air', 'empty', 15]], ['0,9,0', ['stone', 'block']], ['0,11,0', ['air', 'empty', 15]], ['1,11,0', ['stone', 'block']]]);
      const placed = [];
      const mkr = (items, walls = true) => ({
        getSettings: () => ({torches: true}), combat: {busy: false}, protectedAreas: [], emit() {},
        bot: {
          currentWindow: null, entity: {position: new Vec3(0.5, 10, 0.5)}, heldItem: null, findBlock: () => null,
          registry: {blocksByName: {torch: {id: 1}, wall_torch: {id: 2}}},
          inventory: {items: () => items.map((name) => ({name}))},
          blockAt: (p) => { const b = map.get(`${p.x},${p.y},${p.z}`); return b && (walls || b[0] !== 'stone' || p.y !== 11) ? {name: b[0], boundingBox: b[1], light: b[2], position: p, type: 5} : null; },
          equip: async () => {}, placeBlock: async (ref) => { placed.push(ref.position.toString()); map.set('0,11,0', ['wall_torch', 'empty']); },
        },
      });
      const job = {t: {}};
      await B.lightUp(mkr([]), job, [], {wall: true}); // no torch, no coal: returns quietly, the dig goes on
      await B.lightUp(mkr(['torch'], false), job, [], {wall: true}); // no wall: nothing placed on the floor
      assert.deepStrictEqual(placed, []);
      await B.lightUp(mkr(['torch']), job, [], {wall: true}); // bright enough for an ordinary torch, but a shaft torch is placed
      assert.deepStrictEqual(placed, ['(1, 11, 0)']);
      // never on the wall it faces: in a tunnel that block is dug next and the torch falls with it (main server 2026-10-20)
      const facing = () => { const r = mkr(['torch']); r.bot.entity.yaw = -Math.PI / 2; return r; }; // looking at +x
      map.set('0,11,0', ['air', 'empty', 15]);
      placed.length = 0;
      await B.lightUp(facing(), job, [], {wall: true});
      assert.deepStrictEqual(placed, [], 'the only wall is the one ahead');
      map.set('0,11,1', ['stone', 'block']);
      await B.lightUp(facing(), job, [], {wall: true});
      assert.deepStrictEqual(placed, ['(0, 11, 1)'], 'a side wall instead');
    }
    // foodAnimal: cows, then pigs; chickens only when the meat can be cooked
    const mob = (id, name, x) => ({id, name, position: new Vec3(x, 64, 0)});
    const fo = {x: 0, y: 64, z: 0, radius: 24, areas: [], done: new Set(), me: new Vec3(0, 64, 0)};
    assert.strictEqual(H.foodAnimal([mob(1, 'pig', 3), mob(2, 'cow', 9), mob(3, 'chicken', 1)], fo, true), 'cow');
    assert.strictEqual(H.foodAnimal([mob(1, 'pig', 3), mob(3, 'chicken', 1)], fo, true), 'pig');
    assert.strictEqual(H.foodAnimal([mob(3, 'chicken', 1)], fo, true), 'chicken');
    assert.strictEqual(H.foodAnimal([mob(3, 'chicken', 1)], fo, false), undefined, 'raw chicken is not food');
    assert.strictEqual(H.foodAnimal([mob(2, 'cow', 40)], fo, false), undefined, 'out of range');
    assert.deepStrictEqual([H.MEAT.cow, H.MEAT.pig, H.MEAT.chicken], ['beef', 'porkchop', 'chicken']);

    // bed cells and checks
    const world = (cells) => (x, y, z) => cells[`${x},${y},${z}`] || null;
    const ground = {name: 'stone', boundingBox: 'block'}, air = {name: 'air', boundingBox: 'empty'};
    const flat = (extra = {}) => world({'5,59,5': ground, '5,59,6': ground, '5,60,5': air, '5,60,6': air, ...extra});
    const cells = H.bedCells({x: 5, y: 60, z: 5}, 'south');
    assert.deepStrictEqual([cells.head, cells.back(2)], [{x: 5, y: 60, z: 6}, {x: 5, y: 60, z: 3}]);
    assert.deepStrictEqual(H.bedCheck(flat(), cells, []), {});
    assert.match(H.bedCheck(flat(), cells, [[0, 0, 9, 9]]).problem, /protected/);
    assert.match(H.bedCheck(flat({'5,60,6': {name: 'chest', boundingBox: 'block'}}), cells, []).problem, /chest is in the way/);
    assert.match(H.bedCheck(flat({'5,59,6': air}), cells, []).problem, /nothing solid under 5 60 6/);
    assert.match(H.bedCheck(flat({'5,60,5': {name: 'water', boundingBox: 'empty'}}), cells, []).problem, /water is in the way/);
    assert.match(H.bedCheck(flat({'5,60,6': null}), cells, []).problem, /not loaded/);
    assert.deepStrictEqual(H.bedCheck(flat({'5,60,5': {name: 'red_bed'}, '5,60,6': {name: 'red_bed'}}), cells, []), {present: true});
    assert.deepStrictEqual(H.bedCheck(flat({'5,60,5': {name: 'white_bed'}}), cells, []), {present: true, click: {x: 5, y: 60, z: 5}}, 'one half of any bed is enough');
    assert.deepStrictEqual(H.bedCheck(flat({'5,60,6': {name: 'blue_bed'}}), cells, []), {present: true, click: {x: 5, y: 60, z: 6}});
    assert.ok(H.standable(flat({'5,59,3': ground, '5,60,3': air, '5,61,3': air}), cells.back(2)) === true && !H.standable(flat(), cells.back(2)));
    const woolOf = (o) => Object.entries(o).map(([k, count]) => ({name: `${k}_wool`, count}));
    assert.strictEqual(H.woolColour(woolOf({white: 2, red: 1})), null, 'no colour has 3');
    assert.strictEqual(H.woolColour([...woolOf({white: 2}), {name: 'white_wool', count: 1}, ...woolOf({black: 5})]), 'black', 'the most of a colour with 3+');
    assert.strictEqual(H.woolColour([{name: 'oak_planks', count: 9}]), null);

    // a fake bot: sheep that die after 3 hits (or give wool when sheared), drops, a bed that appears when placed
    const fake = ({sheeps = [], inv = [], blocks = {}, areas = [], night = false, onAttack = () => {}} = {}) => {
      const entities = {}, hits = {}, events = [], infos = [], listeners = new Set();
      for (const s of sheeps) entities[s.id] = {name: 'sheep', height: 1.3, ...s};
      const cell = new Map(Object.entries(blocks));
      const it = (name, count = 1) => ({name, count, type: name.length});
      const bot = {
        entities, inventory: {items: () => inv}, heldItem: null, game: {dimension: 'overworld'}, time: {timeOfDay: night ? 14000 : 1000}, isSleeping: false,
        entity: {position: new Vec3(0, 64, 0), onGround: true},
        pathfinder: {goto: async () => {}, setGoal() {}, stop() {}, isMoving: () => true},
        equip: async (item) => { bot.heldItem = item; events.push(`equip ${item.name}`); },
        lookAt: async () => {},
        attack: (e) => { hits[e.id] = (hits[e.id] || 0) + 1; onAttack(e, hits[e.id]); if (hits[e.id] >= 3) { delete entities[e.id]; entities[100 + e.id] = {name: 'item', position: e.position}; inv.push(it('mutton')); } },
        activateEntity: async (e) => { events.push(`shear ${e.id}`); inv.push(it('white_wool', 2)); },
        blockAt: (p) => { const c = cell.get(`${p.x},${p.y},${p.z}`); return c ? {position: p, ...c} : null; },
        placeBlock: async (ref, face) => { events.push(`place ${ref.position.x},${ref.position.y + 1},${ref.position.z}`); cell.set(`${ref.position.x},${ref.position.y + 1},${ref.position.z}`, {name: 'red_bed'}); cell.set(`${ref.position.x},${ref.position.y + 1},${ref.position.z + 1}`, {name: 'red_bed'}); },
        activateBlock: async (b) => { events.push(`click ${b.name}`); for (const l of listeners) l('Respawn point set'); },
        sleep: async () => { events.push('sleep'); bot.isSleeping = true; for (const l of listeners) l('Respawn point set'); },
        wake: async () => { events.push('wake'); bot.isSleeping = false; },
        on: (n, f) => n === 'messagestr' && listeners.add(f), off: (n, f) => listeners.delete(f),
      };
      return {bot, events, infos, hits, entities, cell, it, r: {bot, world: {hostilesNear: () => []}, combat: {busy: false, epoch: 0}, emit: (k, t) => infos.push(t), protectedAreas: areas}};
    };
    const hunt = (extra = {}) => ({t: {}, cancelled: false, type: 'hunt', args: {animal: 'sheep', count: 2, x: 0, y: 64, z: 0, radius: 20}, ...extra});

    // kills the 2 nearest sheep with the sword, leaves the third and the named one alone
    let f = fake({sheeps: [{id: 1, position: new Vec3(4, 64, 0)}, {id: 2, position: new Vec3(6, 64, 1)}, {id: 3, position: new Vec3(8, 64, 0)}, {id: 4, position: new Vec3(2, 64, 0), metadata: [0, 0, {text: 'Bob'}]}], inv: [{name: 'iron_sword', count: 1, type: 99}]});
    f.bot.entity.position = new Vec3(3.5, 64, 0); // everything within 3 blocks: no walking needed
    let job = hunt();
    await JOBS.hunt(f.r, job);
    assert.strictEqual(job.collected, 2);
    assert.ok(f.entities[3] && f.entities[4] && !f.entities[1] && !f.entities[2], 'two killed, the far and the named one alive');
    assert.ok(f.events.includes('equip iron_sword') && f.infos.some((m) => /hunted 2 sheep/.test(m)), f.infos.join('|'));
    // a sword sweep kills the sheep next to the target: it counts, and nothing is attacked twice
    f = fake({sheeps: [{id: 1, position: new Vec3(2, 64, 0)}, {id: 2, position: new Vec3(2, 64, 1)}, {id: 3, position: new Vec3(3, 64, 0)}], onAttack: (e, n) => { if (e.id === 1 && n === 3) delete f.entities[2]; }});
    job = hunt({args: {animal: 'sheep', count: 3, x: 0, y: 64, z: 0, radius: 20}});
    await JOBS.hunt(f.r, job);
    assert.ok(job.collected === 3 && f.hits[2] === undefined && f.hits[3] === 3, `sweep: ${job.collected}`);
    // not enough sheep: the job fails with the count it reached; protected sheep do not count
    f = fake({sheeps: [{id: 1, position: new Vec3(2, 64, 0)}, {id: 2, position: new Vec3(3, 64, 0)}], areas: [[2.5, -5, 10, 5]]});
    await assert.rejects(JOBS.hunt(f.r, hunt()), /1 of 2 sheep hunted: no more within 20 blocks/);
    assert.strictEqual(f.hits[2], undefined, 'nothing attacked inside the protected area');
    // a point beyond what the server sends is walked to first (bot3 from the wheat fields to sheep 170 blocks off, 2026-10-18)
    f = fake({inv: [{name: 'iron_sword', count: 1, type: 99}]});
    f.bot.pathfinder.goto = async (g) => {
      if (g.x !== undefined) f.bot.entity.position = new Vec3(g.x, 64, g.z);
      if (Math.abs(f.bot.entity.position.x - 120) < 12) f.entities[7] ||= {id: 7, name: 'sheep', height: 1.3, position: new Vec3(121, 64, 1)};
    };
    job = hunt({args: {animal: 'sheep', count: 1, x: 120, y: 64, z: 0, radius: 20}});
    await JOBS.hunt(f.r, job);
    assert.strictEqual(job.collected, 1);
    // shears: the sheep lives and the wool counts; a sheep that gives no wool is left and does not count
    f = fake({sheeps: [{id: 1, position: new Vec3(2, 64, 0)}, {id: 2, position: new Vec3(2, 64, 1)}], inv: [{name: 'shears', count: 1, type: 7}]});
    job = hunt({args: {animal: 'sheep', count: 2, x: 0, y: 64, z: 0, radius: 20}});
    await JOBS.hunt(f.r, job);
    assert.deepStrictEqual(f.events.filter((e) => e.startsWith('shear')), ['shear 1', 'shear 2']);
    assert.ok(f.entities[1] && f.entities[2] && !f.hits[1], 'sheared, not hit');
    f.bot.inventory.items().length = 1; // only the shears are left: nothing more to gain from a sheared sheep
    f.bot.activateEntity = async () => {};
    job = hunt({args: {animal: 'sheep', count: 1, x: 0, y: 64, z: 0, radius: 20}});
    await assert.rejects(JOBS.hunt(f.r, job), /0 of 1 sheep hunted/);
    // a Stop in the middle of the fight ends the job
    f = fake({sheeps: [{id: 1, position: new Vec3(2, 64, 0)}], onAttack: () => (job.cancelled = true)});
    job = hunt();
    await assert.rejects(JOBS.hunt(f.r, job), Cancelled);
    assert.strictEqual(f.hits[1], 1, 'no second blow after the Stop');

    // an animal named or walked into a protected area during the equip, the wait or the look is not hit or sheared (Codex R4-1)
    for (const [how, swap] of [['equip', 'equip'], ['look', 'lookAt']]) {
      for (const [what, change] of [
        ['named', (e) => { e.metadata = [0, 0, {text: 'Dolly'}]; }],
        ['moved into the protected area', (e) => { e.position = new Vec3(2, 64, 0); }],
      ]) {
        for (const shear of [false, true]) {
          f = fake({sheeps: [{id: 1, position: new Vec3(1, 64, 0)}], inv: shear ? [{name: 'shears', count: 1, type: 7}] : [{name: 'iron_sword', count: 1, type: 99}], areas: [[1.5, -5, 5, 5]]});
          const hold = f.bot[swap];
          f.bot[swap] = async (...a) => { change(f.entities[1]); return hold(...a); };
          await assert.rejects(JOBS.hunt(f.r, hunt({args: {animal: 'sheep', count: 1, x: 0, y: 64, z: 0, radius: 20}})), /0 of 1 sheep hunted/);
          assert.ok(!f.hits[1] && !f.events.some((ev) => ev.startsWith('shear')), `${what} during the ${how}${shear ? ' (shears)' : ''}`);
        }
      }
    }

    // bed: protected and blocked cells are refused, a bed lying there is only clicked, a new one is placed then clicked
    const floor = (z) => ({[`5,59,${z}`]: {name: 'stone', boundingBox: 'block'}, [`5,60,${z}`]: {name: 'air', boundingBox: 'empty'}, [`5,61,${z}`]: {name: 'air', boundingBox: 'empty'}});
    const field = () => ({...floor(3), ...floor(4), ...floor(5), ...floor(6)});
    const bedJob = (extra = {}) => ({t: {}, cancelled: false, type: 'bed', args: {x: 5, y: 60, z: 5, facing: 'south'}, ...extra});
    f = fake({blocks: field(), areas: [[0, 0, 9, 9]]});
    await assert.rejects(JOBS.bed(f.r, bedJob()), /protected/);
    f = fake({blocks: {...field(), '5,60,6': {name: 'chest', boundingBox: 'block'}}});
    await assert.rejects(JOBS.bed(f.r, bedJob()), /chest is in the way/);
    f = fake({blocks: field(), inv: woolOf({white: 2, red: 1}).map((w) => ({...w, type: 1}))});
    await assert.rejects(JOBS.bed(f.r, bedJob()), /need 3 wool of one colour/);
    f = fake({blocks: field(), inv: [{name: 'white_wool', count: 3, type: 1}]});
    await assert.rejects(JOBS.bed(f.r, bedJob()), /need 3 more planks and have no logs/);
    f = fake({blocks: field(), inv: [{name: 'red_bed', count: 1, type: 5}]});
    await JOBS.bed(f.r, bedJob());
    assert.deepStrictEqual(f.events, ['equip red_bed', 'place 5,60,5', 'click red_bed'], 'placed on the stone under the foot, then clicked');
    assert.ok(f.infos.some((m) => /^spawn set at 5 60 5$/.test(m)), f.infos.join('|'));
    f = fake({blocks: {...field(), '5,60,5': {name: 'red_bed'}, '5,60,6': {name: 'red_bed'}}}); // the bed is already there: click only
    await JOBS.bed(f.r, bedJob());
    assert.deepStrictEqual(f.events, ['click red_bed']);
    f = fake({blocks: {...field(), '5,60,5': {name: 'red_bed'}, '5,60,6': {name: 'red_bed'}}, night: true}); // at night it sleeps a moment and wakes
    await JOBS.bed(f.r, bedJob());
    assert.deepStrictEqual(f.events, ['sleep', 'wake']);
    f = fake({blocks: {...field(), '5,60,5': {name: 'red_bed'}, '5,60,6': {name: 'red_bed'}}, night: true}); // monsters near: sleep refuses, the click is made anyway
    f.bot.sleep = async () => { throw new Error('there are monsters nearby'); };
    await JOBS.bed(f.r, bedJob());
    assert.deepStrictEqual(f.events, ['click red_bed']);
    assert.ok(f.infos.some((m) => /could not sleep \(there are monsters nearby\)/.test(m)));
    // a Stop while walking to a bed that lies there, or while sleep fails, clicks nothing (Codex R4-2)
    const lying = () => ({...field(), '5,60,5': {name: 'red_bed'}, '5,60,6': {name: 'red_bed'}});
    f = fake({blocks: lying()});
    const arriving = bedJob();
    f.bot.pathfinder.goto = async () => { arriving.cancelled = true; };
    await assert.rejects(JOBS.bed(f.r, arriving), Cancelled);
    assert.deepStrictEqual(f.events, [], 'no click after a Stop on arrival');
    f = fake({blocks: lying(), night: true});
    const sleeping = bedJob();
    f.bot.sleep = async () => { sleeping.cancelled = true; throw new Error('there are monsters nearby'); };
    await assert.rejects(JOBS.bed(f.r, sleeping), Cancelled);
    assert.deepStrictEqual(f.events, [], 'no fallback click after a Stop');
    f = fake({blocks: field(), inv: [{name: 'red_bed', count: 1, type: 5}]}); // a Stop during the equip places nothing
    const stopped = bedJob();
    f.bot.equip = async () => { stopped.cancelled = true; };
    await assert.rejects(JOBS.bed(f.r, stopped), Cancelled);
    assert.deepStrictEqual(f.events, []);
    f = fake({blocks: field(), inv: [{name: 'red_bed', count: 1, type: 5}]}); // the server never shows the bed
    f.bot.placeBlock = async () => {};
    await assert.rejects(JOBS.bed(f.r, bedJob()), /did not take/);
  }
  { // homebed: one bed slot per bot in the storage rooms - slots, needs, the job against a fake bot
    const {JOBS, VALIDATE, Cancelled} = require('./bots');
    const HB = require('./homebed');
    const A = require('./agentauth');
    const {Vec3} = require('vec3');
    assert.deepStrictEqual(HB.slotSpot(0), {x: -272, y: 58, z: -213, facing: 'north'});
    assert.deepStrictEqual(HB.slotSpot(6), {x: -266, y: 58, z: -213, facing: 'north'}, 'room 1 ends at x -266');
    assert.deepStrictEqual(HB.slotSpot(7), {x: -272, y: 58, z: -205, facing: 'north'}, 'the 8th goes to room 2');
    assert.strictEqual(new Set(Array.from({length: HB.SLOTS}, (_, i) => JSON.stringify(HB.slotSpot(i)))).size, HB.SLOTS, 'every slot differs');
    assert.deepStrictEqual(HB.CREW.map((n) => HB.homeSpot(n, {}).x), [-272, -271, -270, -269, -268, -267, -266], 'the crew gets seven different x');
    assert.deepStrictEqual(HB.homeSpot('bot3', {slot: 8}), HB.slotSpot(8), 'an explicit slot wins');
    assert.deepStrictEqual(HB.homeSpot('bot3', {x: 1, y: 60, z: 2}), {x: 1, y: 60, z: 2, facing: 'north'});
    assert.throws(() => HB.homeSpot('bot99', {}), /no bed slot/);
    assert.throws(() => HB.homeSpot('bot1', {slot: 14}), /no bed slot/);
    const have = (o) => Object.entries(o).map(([name, count]) => ({name, count}));
    assert.deepStrictEqual(HB.bedNeeds(have({red_bed: 1})), {wool: false, planks: false});
    assert.deepStrictEqual(HB.bedNeeds(have({white_wool: 3, oak_planks: 3})), {wool: false, planks: false});
    assert.deepStrictEqual(HB.bedNeeds(have({white_wool: 3, oak_log: 1})), {wool: false, planks: false}, 'one log makes planks');
    assert.deepStrictEqual(HB.bedNeeds(have({white_wool: 2, red_wool: 1, oak_planks: 2})), {wool: true, planks: true});
    assert.deepStrictEqual(HB.searchRing({x: 10.5, y: 66, z: -4}).slice(0, 4), [{x: 80, z: -4}, {x: 10, z: 66}, {x: -60, z: -4}, {x: 10, z: -74}]);
    assert.strictEqual(HB.searchRing({x: 0, z: 0}).length, 8);
    assert.deepStrictEqual(VALIDATE.homebed({}), {});
    assert.deepStrictEqual(VALIDATE.homebed({slot: 3}), {slot: 3});
    assert.deepStrictEqual(VALIDATE.homebed({x: 1, y: 60, z: 2}), {x: 1, y: 60, z: 2, facing: 'north'});
    assert.throws(() => VALIDATE.homebed({slot: 14}), /slot/);
    assert.throws(() => VALIDATE.homebed({x: 1, y: 60, z: 2, facing: 'up'}), /facing/);
    assert.strictEqual(A.agentJobRefusal({bots: ['bot1'], type: 'homebed', args: {}}, {agentBots: ['bot1'], supplyChest: {x: 1, y: 2, z: 3}}), null);

    // bot3's slot is x -270: floor y 57, air 58..61, rows z -214 (head) and -213 (foot)
    const room = (extra = {}) => {
      const c = {};
      for (const z of [-214, -213]) { c[`-270,57,${z}`] = {name: 'stone', boundingBox: 'block'}; for (const y of [58, 59]) c[`-270,${y},${z}`] = {name: 'air', boundingBox: 'empty'}; }
      return {...c, ...extra};
    };
    const fakeHome = ({inv = [], blocks = room(), areas = []} = {}) => {
      const events = [], infos = [], listeners = new Set(), cell = new Map(Object.entries(blocks));
      const bot = {
        entities: {}, inventory: {items: () => inv}, heldItem: null, game: {dimension: 'overworld'}, time: {timeOfDay: 1000}, isSleeping: false,
        entity: {position: new Vec3(-270, 58, -216), onGround: true},
        pathfinder: {goto: async (g) => { events.push(`goto ${g.x ?? ''} ${g.z ?? ''}`.trim()); }, setGoal() {}, stop() {}, isMoving: () => false},
        equip: async (item) => { bot.heldItem = item; events.push(`equip ${item.name}`); },
        look: async (yaw) => { events.push(`look ${yaw}`); },
        lookAt: async () => {},
        blockAt: (p) => { const c = cell.get(`${p.x},${p.y},${p.z}`); return c ? {position: p, ...c} : null; },
        _placeBlockWithOptions: async (ref, face, o) => { events.push(`place ${ref.position.x},${ref.position.y + 1},${ref.position.z} ${o.forceLook}`); cell.set('-270,58,-213', {name: 'red_bed'}); cell.set('-270,58,-214', {name: 'red_bed'}); },
        activateBlock: async (b) => { events.push(`click ${b.name}`); for (const l of listeners) l('Respawn point set'); },
        on: (n, f) => n === 'messagestr' && listeners.add(f), off: (n, f) => listeners.delete(f),
      };
      return {bot, events, infos, cells: cell, r: {name: 'bot3', bot, world: {hostilesNear: () => []}, combat: {busy: false, epoch: 0}, emit: (k, t) => infos.push(t), protectedAreas: areas}};
    };
    const job = (extra = {}) => ({t: {}, cancelled: false, type: 'homebed', args: {}, ...extra});
    const bed = {name: 'red_bed', count: 1, type: 5};
    let f = fakeHome({inv: [{...bed}]});
    await JOBS.homebed(f.r, job());
    assert.deepStrictEqual(f.events.filter((e) => /^(equip|look|place|click)/.test(e)), ['equip red_bed', 'look 0', 'place -270,58,-213 ignore', 'click red_bed'], 'looks north, places on the foot cell, clicks');
    assert.ok(f.events.includes('goto -270 -214'), 'stands in the head cell to place');
    assert.ok(f.infos.some((m) => /placed red_bed at -270 58 -213/.test(m)) && f.infos.some((m) => /spawn set at -270 58 -213/.test(m)), f.infos.join('|'));
    f = fakeHome({blocks: room({'-270,58,-213': {name: 'red_bed'}, '-270,58,-214': {name: 'red_bed'}})}); // slot taken by a bed: click only, nothing fetched
    await JOBS.homebed(f.r, job());
    assert.deepStrictEqual(f.events.filter((e) => /^(equip|look|place|click)/.test(e)), ['click red_bed']);
    // a bed already stands on one cell only (other colour, turned another way): clicked, never "in the way" (lab 2026-10-10)
    f = fakeHome({blocks: room({'-270,58,-213': {name: 'white_bed'}, '-270,58,-214': {name: 'air', boundingBox: 'empty'}})});
    await JOBS.homebed(f.r, job());
    assert.deepStrictEqual(f.events.filter((e) => /^(equip|look|place|click)/.test(e)), ['click white_bed']);
    // the bot places a bed and the head lands east, not north: the spawn is still set, and the log says what is there
    f = fakeHome({inv: [{...bed}]});
    f.bot._placeBlockWithOptions = async () => { f.cells.set('-270,58,-213', {name: 'red_bed'}); f.cells.set('-269,58,-213', {name: 'red_bed'}); };
    await JOBS.homebed(f.r, job());
    assert.ok(f.events.includes('click red_bed') && f.infos.some((m) => /did not land facing north: foot red_bed, head cell air, beds next to the foot: -269 58 -213/.test(m)), f.infos.join('|'));
    { // natural blocks in the slot or the standing cell are dug, placed ones refuse
      const dug = [];
      const mk = (blocks) => {
        const cell = new Map(Object.entries(blocks));
        const bot = {blockAt: (p) => { const c = cell.get(`${p.x},${p.y},${p.z}`); return c ? {position: p, ...c} : null; }, inventory: {items: () => [{name: 'red_bed', count: 1}]}, entity: {}, equip: async () => {}, look: async () => {},
          _placeBlockWithOptions: async () => { cell.set('-270,58,-213', {name: 'red_bed'}); cell.set('-270,58,-214', {name: 'red_bed'}); }};
        const {homebed} = HB.makeHomebed({goNear: async () => {}, guard() {}, sleep: async () => {}, goals: {GoalBlock: function () {}}, crafting: {}, at: (c) => `${c.x} ${c.y} ${c.z}`, NATURAL: require('./bots').NATURAL,
          digAt: async (r, j, p, want) => { const b = bot.blockAt(p); if (!want(b.name)) return false; dug.push(b.name); cell.set(`${p.x},${p.y},${p.z}`, {name: 'air', boundingBox: 'empty'}); return true; },
          run: async (r, j, type) => { dug.push(type); }});
        return {homebed, r: {name: 'bot3', bot, emit() {}, protectedAreas: []}};
      };
      let h = mk(room({'-270,58,-213': {name: 'grass_block', boundingBox: 'block'}, '-270,59,-214': {name: 'dirt', boundingBox: 'block'}}));
      await h.homebed(h.r, job());
      assert.deepStrictEqual(dug.splice(0), ['grass_block', 'dirt', 'bed'], 'natural blocks dug before the check, then placed and clicked');
      h = mk(room({'-270,58,-213': {name: 'oak_planks', boundingBox: 'block'}}));
      await assert.rejects(h.homebed(h.r, job()), /oak_planks is in the way/);
      assert.deepStrictEqual(dug, [], 'a placed block is never dug');
      h = mk(room({'-270,58,-213': {name: 'red_bed'}, '-270,58,-214': {name: 'dirt', boundingBox: 'block'}}));
      await h.homebed(h.r, job());
      assert.deepStrictEqual(dug.splice(0), ['bed'], 'a bed in the slot: nothing is dug');
    }
    f = fakeHome({areas: [[-280, -220, -260, -200]]});
    await assert.rejects(JOBS.homebed(f.r, job()), /protected/);
    assert.deepStrictEqual(f.events, [], 'a protected slot is refused before walking');
    f = fakeHome({blocks: room({'-270,58,-214': {name: 'chest', boundingBox: 'block'}}), inv: [{...bed}]});
    await assert.rejects(JOBS.homebed(f.r, job()), /chest is in the way/);
    f = fakeHome({inv: [{...bed}]});
    f.r.name = 'bot99';
    await assert.rejects(JOBS.homebed(f.r, job()), /no bed slot/);
    await JOBS.homebed(f.r, job({args: {x: -270, y: 58, z: -213}})); // an explicit spot needs no crew slot
    f = fakeHome({inv: [{...bed}]});
    const stopped = job();
    f.bot.equip = async () => { stopped.cancelled = true; };
    await assert.rejects(JOBS.homebed(f.r, stopped), Cancelled);
    assert.ok(!f.events.some((e) => /^(look|place|click)/.test(e)), 'a Stop during the equip places and clicks nothing');
    f = fakeHome(); // no bed, no wool, no sheep around: says what is missing
    await assert.rejects(JOBS.homebed(f.r, job()), /need 3 wool of one colour/);
  }
  { // graves (AxGraves): validation, the pure decisions, then the job against a fake bot
    const {JOBS, VALIDATE, Cancelled} = require('./bots');
    const G = require('./graves');
    const A = require('./agentauth');
    const {Vec3} = require('vec3');
    assert.deepStrictEqual(VALIDATE.grave({x: 1.9, y: 64, z: -2}), {x: 1, y: 64, z: -2});
    assert.throws(() => VALIDATE.grave({x: 1, y: 999, z: 2}), /y must be/);
    assert.deepStrictEqual(VALIDATE.graves({spots: [{x: 1.8, y: 64, z: 2}]}), {spots: [{x: 1, y: 64, z: 2}]});
    assert.strictEqual(VALIDATE.graves({spots: Array.from({length: 50}, (_, x) => ({x, y: 64, z: 0}))}).spots.length, 40);
    assert.strictEqual(A.agentJobRefusal({bots: ['bot1'], type: 'grave', args: {}}, {agentBots: ['bot1'], supplyChest: {x: 1, y: 2, z: 3}}), null);

    const now = Date.now(), ev = (bot, kind, text, age = 0) => ({bot, kind, text, t: now - age});
    assert.deepStrictEqual(G.openGraves([
      ev('bot1', 'death', 'died at 1 64 1: zombie'), ev('bot1', 'death', 'died at 2 64 2: zombie', 25 * 3600000),
      ev('bot2', 'death', 'died at 3 64 3: zombie'), ev('bot1', 'done', 'finished: grave 1 64 1 (65 items)'),
    ], 'bot1', {now, chest: {x: 0, y: 64, z: 0}}), [], 'only recent, own, unfetched graves are returned');
    assert.deepStrictEqual(G.openGraves([ev('bot1', 'death', 'died at 1 64 1: zombie')], 'bot1', {now, chest: {x: 0, y: 64, z: 0}}), [{x: 1, y: 64, z: 1}]);
    // "died at" is rounded, the grave job's spot floored: a fetch a block off after the death took it; a later death there is a new grave
    assert.deepStrictEqual(G.openGraves([ev('bot1', 'death', 'died at -382 71 -238: shot', 3000), ev('bot1', 'done', 'finished: grave -383 71 -239 (227 s)', 2000)],
      'bot1', {now, chest: {x: -271, y: 66, z: -214}}), []);
    assert.deepStrictEqual(G.openGraves([ev('bot1', 'done', 'finished: grave -383 71 -239 (227 s)', 2000), ev('bot1', 'death', 'died at -382 71 -238: shot', 1000)],
      'bot1', {now, chest: {x: -271, y: 66, z: -214}}), [{x: -382, y: 71, z: -238}]);
    // a grave taken inside a graves run counts too; its "N candidates" line does not
    assert.deepStrictEqual(G.openGraves([ev('bot1', 'death', 'died at -351 62 -173: shot', 3000), ev('bot1', 'info', 'grave at -351 62 -173: 4 candidates (armor_stand)', 2000)],
      'bot1', {now, chest: {x: -271, y: 66, z: -214}}), [{x: -351, y: 62, z: -173}]);
    assert.deepStrictEqual(G.openGraves([ev('bot1', 'death', 'died at -351 62 -173: shot', 3000), ev('bot1', 'info', 'grave at -351 62 -173: 8 items back', 2000)],
      'bot1', {now, chest: {x: -271, y: 66, z: -214}}), []);

    // graveCandidates: nearest first within 3 blocks; never players, items, orbs, invalid or far entities
    const ent = (id, name, x, y, z, extra = {}) => ({id, name, type: 'other', position: new Vec3(x, y, z), ...extra});
    const around = [ent(1, 'armor_stand', 0, 65, 1), ent(2, 'text_display', 0, 66.5, 0), ent(3, 'armor_stand', 0, 64, 5), ent(4, 'item', 0, 64, 0), ent(5, 'zombie', 1, 64, 0, {type: 'mob'}), ent(6, 'x', 0, 64, 0, {type: 'player'}), ent(7, 'armor_stand', 0, 64, 1, {isValid: false}), ent(8, 'experience_orb', 0, 64, 0)];
    assert.deepStrictEqual(G.graveCandidates(around, {x: 0, y: 64, z: 0}).map((e) => e.id), [5, 1, 2]);
    assert.deepStrictEqual(G.graveCandidates([], {x: 0, y: 64, z: 0}), []);

    // graveAfterDeath: own overworld death near the base, outside protected areas, once
    const dead = {pos: new Vec3(100.7, 64.2, -50.5), dim: 'minecraft:overworld', chest: {x: 0, y: 64, z: 0}, areas: [[-80, -144, 80, 80]], jobType: 'mine', queued: []};
    assert.deepStrictEqual(G.graveAfterDeath(dead), {x: 100, y: 64, z: -51});
    for (const [why, o] of [['no chest', {chest: null}], ['nether', {dim: 'the_nether'}], ['no position', {pos: null}], ['protected', {pos: new Vec3(0, 64, 0)}],
      ['too far', {pos: new Vec3(1600, 64, 0)}], ['void', {pos: new Vec3(100, -70, 0)}], ['died on the way to a grave', {jobType: 'grave'}],
      ['already queued', {queued: [{type: 'grave', args: {x: 100, y: 64, z: -51}}]}]]) assert.strictEqual(G.graveAfterDeath({...dead, ...o}), null, why);
    assert.ok(G.graveAfterDeath({...dead, queued: [{type: 'grave', args: {x: 1, y: 2, z: 3}}]}), 'another grave in the queue does not matter');

    // armourPicks: the best piece per slot, only when better than what is worn
    const inv = ['iron_helmet', 'leather_helmet', 'diamond_boots', 'iron_boots', 'stone_sword'].map((name) => ({name, count: 1}));
    assert.deepStrictEqual(G.armourPicks(inv, {head: null, torso: null, legs: null, feet: 'iron_boots'}).map((p) => `${p.slot}:${p.item.name}`), ['head:iron_helmet', 'feet:diamond_boots']);
    assert.deepStrictEqual(G.armourPicks(inv, {head: 'diamond_helmet', torso: null, legs: null, feet: 'netherite_boots'}), []);

    // the job: a fake bot whose grave gives 65 items when right-clicked while sneaking
    const fake = ({entities = [ent(1, 'armor_stand', 0, 65, 0)], gives = [{name: 'iron_sword', count: 1}, {name: 'cobblestone', count: 64}], areas = []} = {}) => {
      const slots = new Array(46).fill(null), events = [], infos = [];
      let sneak = false;
      const bot = {
        entities: Object.fromEntries(entities.map((e) => [e.id, e])), game: {dimension: 'overworld'}, entity: {position: new Vec3(0, 64, 0)},
        inventory: {slots, items: () => slots.filter(Boolean)}, pathfinder: {goto: async () => {}, setGoal() {}, stop() {}},
        getEquipmentDestSlot: (s) => ({head: 5, torso: 6, legs: 7, feet: 8}[s]),
        setControlState: (k, v) => { if (k === 'sneak') { sneak = v; events.push(`sneak ${v}`); } },
        lookAt: async () => {},
        _client: {write: (packet, p) => {
          assert.strictEqual(packet, 'use_entity');
          if (p.mouse === 0) { events.push(`click ${bot.entities[p.target].name} sneaking=${p.sneaking}`); if (sneak && p.sneaking) gives.forEach((g, i) => (slots[9 + i] = {...g, type: i + 1})); }
        }},
        equip: async (item, slot) => events.push(`equip ${item.name} ${slot}`),
      };
      return {bot, events, infos, r: {bot, world: {hostilesNear: () => []}, combat: {busy: false, epoch: 0}, emit: (k, t) => infos.push(t), protectedAreas: areas, supplyChest: {x: 5, y: 64, z: 5}}};
    };
    const graveJob = (extra = {}) => ({t: {}, cancelled: false, type: 'grave', args: {x: 0, y: 64, z: 0}, ...extra});
    const realDeposit = JOBS.deposit;
    const deposits = [];
    JOBS.deposit = async (r, j) => { deposits.push(j.args); };
    try {
      let f = fake();
      let job = graveJob();
      await JOBS.grave(f.r, job);
      assert.deepStrictEqual(f.events, ['sneak true', 'click armor_stand sneaking=true', 'sneak false']);
      assert.strictEqual(job.collected, 65);
      assert.deepStrictEqual(deposits, [{x: 5, y: 64, z: 5}], 'deposits into the supply chest');
      assert.ok(f.infos.some((m) => /^grave at 0 64 0: 65 items back$/.test(m)), f.infos.join('|'));

      // armour that came back is put on before the deposit
      f = fake({gives: [{name: 'iron_chestplate', count: 1}]});
      await JOBS.grave(f.r, graveJob());
      assert.ok(f.events.includes('equip iron_chestplate torso'), f.events.join('|'));

      // the second candidate is tried when the first gives nothing
      f = fake({entities: [ent(1, 'armor_stand', 0, 64, 1), ent(2, 'text_display', 0, 65, 0)]});
      const write = f.bot._client.write;
      f.bot._client.write = (packet, p) => { if (p.target === 2) write(packet, p); else if (p.mouse === 0) f.events.push('click armor_stand (dud)'); };
      await JOBS.grave(f.r, graveJob());
      assert.deepStrictEqual(f.events.filter((e) => e.startsWith('click')), ['click armor_stand (dud)', 'click text_display sneaking=true']);

      // refusals and failures; sneak is always released
      await assert.rejects(JOBS.grave(fake({areas: [[-5, -5, 5, 5]]}).r, graveJob()), /protected area/);
      f = fake({entities: []});
      await assert.rejects(JOBS.grave(f.r, graveJob()), /no grave entity within 3 blocks of 0 64 0/);
      f = fake({gives: []});
      await assert.rejects(JOBS.grave(f.r, graveJob()), /gave nothing/);
      assert.strictEqual(f.events.at(-1), 'sneak false');
      deposits.length = 0;
      f = fake();
      job = graveJob();
      f.bot._client.write = () => { job.cancelled = true; };
      await assert.rejects(JOBS.grave(f.r, job), Cancelled);
      assert.deepStrictEqual([f.events.at(-1), deposits.length], ['sneak false', 0], 'a Stop releases sneak and deposits nothing');
      f = fake();
      f.r.supplyChest = null; // no chest: the loot stays in the inventory
      await JOBS.grave(f.r, graveJob());
      assert.strictEqual(deposits.length, 0);
      assert.ok(f.infos.some((m) => /65 items back \(no supply chest/.test(m)));

      f = fake();
      const graveEntities = f.bot.entities;
      const runner = G.makeGraves({goNear: async (_r, _j, x) => { if (x === 2) throw new Error('pathfinder reach error'); f.bot.entities = x === 0 ? graveEntities : {}; }, guard() {}, sleep: async () => {}, deposit: async () => {}});
      const multi = {t: {}, cancelled: false, type: 'graves', args: {spots: [{x: 1, y: 64, z: 0}, {x: 2, y: 64, z: 0}, {x: 0, y: 64, z: 0}]}};
      await runner.graves(f.r, multi);
      assert.strictEqual(multi.done, 3);
      assert.ok(f.infos.some((m) => m === 'graves: 1 of 3 fetched, 1 gone, 1 out of reach'), f.infos.join('|'));
      // a death cancels the job during a grave walk: the walk sees it, the spot stays for the resumed run
      const stopping = {t: {}, cancelled: false, type: 'graves', args: {spots: [{x: 5, y: 64, z: 0}, {x: 6, y: 64, z: 0}]}};
      let walkSaw = null;
      const dies = G.makeGraves({goNear: async (_r, j) => { stopping.cancelled = true; walkSaw = j.cancelled; if (j.cancelled) throw new Error('stopped'); }, guard: (j) => { if (j.cancelled) throw new Error('stopped'); }, sleep: async () => {}, deposit: async () => {}});
      await assert.rejects(dies.graves(f.r, stopping), /stopped/);
      assert.strictEqual(walkSaw, true, 'the grave walk sees the cancelled job');
      assert.deepStrictEqual(stopping.args.spots, [{x: 5, y: 64, z: 0}, {x: 6, y: 64, z: 0}]);
    } finally {
      JOBS.deposit = realDeposit;
    }
  }
  { // scan.js: the text map around a bot, then the hub round trip and the tidy job
    const {scanAround, MAX_TEXT} = require('./scan');
    const {tidyTargets} = require('./tidy');
    const {cleanScan, RemoteRunner} = require('./hub');
    const {JOBS, VALIDATE, Cancelled} = require('./bots');
    const A = require('./agentauth');
    const {Vec3} = require('vec3');
    // A world of stone below y 64 and air above; `set` overrides single blocks by "x,y,z".
    const worldOf = (set = {}) => (v) => {
      const k = `${v.x},${v.y},${v.z}`;
      const name = k in set ? set[k] : v.y < 64 ? 'stone' : 'air';
      return {name, boundingBox: /^(air|water|lava)$/.test(name) ? 'empty' : 'block'};
    };
    const mob = (id, name, x, y, z, extra = {}) => ({id, name, type: 'hostile', position: new Vec3(x, y, z), ...extra});
    const botOf = (set, entities = []) => ({entity: {id: 0, position: new Vec3(0.5, 64, 0.5)}, blockAt: worldOf(set), entities: Object.fromEntries([{id: 0}, ...entities].map((e) => [e.id, e]))});
    const bot0 = botOf();
    bot0.entities = {0: bot0.entity};
    assert.strictEqual(scanAround(bot0).text, 'up 10+ exits N,E,S,W', 'an empty field');

    const set = {'3,62,1': 'iron_ore', '-1,63,0': 'coal_ore', '0,55,0': 'deepslate_diamond_ore', '2,63,0': 'lava', '0,63,3': 'water', '1,63,3': 'water', '0,64,-1': 'stone', '0,69,0': 'stone',
      '4,64,0': 'chest', '4,64,1': 'chest', '-2,64,-2': 'furnace', '0,64,5': 'crafting_table', '-3,64,3': 'red_bed', '-3,64,4': 'red_bed', '9,64,9': 'barrel'};
    for (let y = 58; y <= 63; y++) set[`1,${y},0`] = 'air'; // a hole 6 deep east of the bot
    const item = (id, x, z, name) => ({id, name: 'item', position: new Vec3(x, 64, z), getDroppedItem: () => ({name})});
    const world = botOf(set, [item(1, 3.5, 0.5, 'oak_log'), item(2, 6.5, 0.5, 'dirt'), mob(3, 'zombie', 7.5, 64, 0.5), mob(4, 'creeper', 12.5, 64, 0.5), mob(5, 'x', 0.5, 64, 0.5, {type: 'player'}), ...[6, 7, 8, 9].map((i) => mob(i, 'skeleton', 8.5 + i, 64, 0.5)), mob(20, 'cow', 2.5, 64, 0.5, {type: 'passive'})]);
    const out = scanAround(world);
    assert.ok(out.text.length <= MAX_TEXT, `${out.text.length}: ${out.text}`);
    assert.deepStrictEqual(out.data.ores.map((o) => [o.name, ...o.d]), [['coal_ore', -1, -1, 0], ['iron_ore', 3, -2, 1], ['deepslate_diamond_ore', 0, -9, 0]], 'nearest first, offsets relative to the bot');
    assert.deepStrictEqual(out.data.fluids, [{name: 'lava', d: [2, -1, 0], n: 1}, {name: 'water', d: [0, -1, 3], n: 2}]);
    assert.deepStrictEqual(out.data.drops, [{dir: 'E', fall: 6}]);
    assert.deepStrictEqual([out.data.up, out.data.exits], [3, ['E', 'S', 'W']], 'the wall to the north is no exit');
    assert.deepStrictEqual(out.data.stations.map((s) => s.name), ['furnace', 'chest', 'red_bed', 'crafting_table'], 'one chest and one bed, at most 4');
    assert.deepStrictEqual(out.data.items, {n: 2, nearest: {d: [3, 0, 0], name: 'oak_log'}});
    assert.deepStrictEqual(out.data.mobs.map((m) => [m.name, m.dist]), [['zombie', 7], ['creeper', 12], ['skeleton', 14], ['skeleton', 15]], 'hostile only, nearest 4 within 16');
    assert.ok(out.text.startsWith('lava(2,-1,0) water(0,-1,3)x2; drop E6; mobs zombie 7m creeper 12m'), out.text);
    assert.ok(/ores coal\(-1,-1,0\)/.test(out.text), out.text);
    // The text is trimmed from the least important end when it is too long.
    const ores = {};
    for (let i = 0; i < 6; i++) ores[`${i + 1},${60 - i},${i}`] = `${['deepslate_redstone', 'deepslate_lapis', 'deepslate_emerald', 'deepslate_diamond', 'deepslate_copper', 'deepslate_gold'][i]}_ore`;
    const crowd = scanAround(botOf({...set, ...ores}, [1, 2, 3, 4].map((i) => mob(i, 'cave_spider', 3 + i, 64, 0))));
    assert.ok(crowd.text.length <= MAX_TEXT && crowd.text.includes('mobs cave_spider'), `${crowd.text.length}: ${crowd.text}`);
    assert.strictEqual(crowd.data.ores.length, 6, 'the data keeps all six even when the text drops some');

    // hub: a worker's scan is bounded, asked for at most once at a time, and times out
    assert.deepStrictEqual(cleanScan({text: 'x'.repeat(500), data: {a: 1}}), {text: 'x'.repeat(400), data: {a: 1}});
    assert.deepStrictEqual(cleanScan({text: 't', data: {a: 'x'.repeat(5000)}}), {text: 't', data: null});
    assert.strictEqual(cleanScan({data: 1}), null);
    {
      let now = 1000;
      const sent = [];
      const rr = new RemoteRunner('bot16', () => now);
      assert.strictEqual(await rr.askScan(), null, 'offline: nothing');
      rr.conn = {ws: {send: (m) => sent.push(JSON.parse(m))}};
      const a = rr.askScan(50), b = rr.askScan(50);
      assert.deepStrictEqual(sent, [{t: 'scan_req', bot: 'bot16'}], 'one request for two askers');
      rr.gotScan({text: 'up 3', data: null});
      assert.deepStrictEqual([await a, await b], [{text: 'up 3', data: null}, {text: 'up 3', data: null}]);
      now += 1500;
      assert.strictEqual((await rr.askScan(50)).text, 'up 3', 'reused for 2 s');
      assert.strictEqual(sent.length, 1);
      now += 1000;
      assert.strictEqual(await rr.askScan(20), null, 'no answer: null after the wait');
      assert.strictEqual(sent.length, 2);
    }
    assert.ok(A.agentEndpoint('GET', '/api/scan/bot16') && !A.agentEndpoint('POST', '/api/scan/bot16'));
    assert.strictEqual(A.agentJobRefusal({bots: ['bot16'], type: 'tidy', args: {radius: 24}}, {agentBots: ['bot16'], supplyChest: {x: 1, y: 2, z: 3}}), null);

    // tidy: validation, the pure choice of items, then the job against a fake bot
    assert.deepStrictEqual(VALIDATE.tidy({}), {radius: 16});
    assert.deepStrictEqual(VALIDATE.tidy({x: -271.5, y: 66, z: -214, radius: '24'}), {x: -272, y: 66, z: -214, radius: 24});
    assert.throws(() => VALIDATE.tidy({radius: 33}), /radius/);
    assert.throws(() => VALIDATE.tidy({x: 1, y: 2}), /z must be/);
    const drop = (id, x, y, z, extra = {}) => ({id, name: 'item', position: new Vec3(x, y, z), ...extra});
    const me = new Vec3(0, 64, 0);
    const pick = (list, extra = {}) => tidyTargets(list, {x: 0, y: 64, z: 0, radius: 16, areas: [], me, ...extra}).map((e) => e.id);
    assert.deepStrictEqual(pick([drop(1, 9, 64, 0), drop(2, 3, 64, 0), drop(3, 20, 64, 0), drop(4, 0, 90, 0), drop(5, 1, 64, 1, {isValid: false}), {id: 6, name: 'zombie', position: me}]), [2, 1], 'nearest first; not too far, too high, invalid or not an item');
    assert.deepStrictEqual(pick([drop(1, 9, 64, 0), drop(2, 3, 64, 0)], {areas: [[0, -5, 5, 5]]}), [1], 'never inside a protected area');
    assert.deepStrictEqual(pick([drop(1, 2, 64, 0), drop(2, 3, 64, 0), drop(3, 4, 64, 0)], {skip: new Set([1]), blockAt: (x, y) => (x === 3 && y === 63 ? 'lava' : null)}), [3], 'given up on, or lying in lava');

    const fake = ({items = [], areas = [], chest = {x: 5, y: 64, z: 5}, fail = false} = {}) => {
      const infos = [], slots = [];
      const ents = new Map(items.map((e) => [e.id, e]));
      const bot = {
        entities: new Proxy({}, {get: (_, k) => ents.get(Number(k)), ownKeys: () => [...ents.keys()].map(String), getOwnPropertyDescriptor: (_, k) => ({enumerable: true, configurable: true, value: ents.get(Number(k))})}),
        game: {dimension: 'overworld'}, entity: {position: new Vec3(0, 64, 0)}, blockAt: worldOf(),
        inventory: {items: () => slots, emptySlotCount: () => 36 - slots.length},
        pathfinder: {setGoal() {}, stop() {}, goto: async (g) => {
          if (fail) throw new Error('no path');
          const e = [...ents.values()].find((x) => Math.hypot(x.position.x - g.x, x.position.z - g.z) < 1);
          if (!e) return;
          ents.delete(e.id);
          slots.push({name: 'cobblestone', count: 1});
          bot.entity.position = e.position;
        }},
      };
      return {bot, infos, ents, r: {bot, world: {hostilesNear: () => []}, combat: {busy: false, epoch: 0}, emit: (k, t) => infos.push(t), protectedAreas: areas, supplyChest: chest}};
    };
    const tidyJob = (args = {}, extra = {}) => ({t: {}, cancelled: false, type: 'tidy', args: {radius: 16, ...args}, ...extra});
    const realDeposit = JOBS.deposit;
    const deposits = [];
    JOBS.deposit = async (r, j) => { deposits.push(j.args); };
    try {
      let f = fake({items: [drop(1, 10, 64, 0), drop(2, 12, 64, 3), drop(3, -4, 64, 0)], areas: [[-6, -2, -2, 2]]});
      let job = tidyJob({x: 0, y: 64, z: 0});
      await JOBS.tidy(f.r, job);
      assert.deepStrictEqual([...f.ents.keys()], [3], 'the item in the protected area stays');
      assert.deepStrictEqual([job.collected, deposits], [2, [{x: 5, y: 64, z: 5}]], 'two picked up, then the deposit job on the supply chest');
      assert.ok(f.infos.some((m) => /^tidied 2 items within 16 of 0 64 0$/.test(m)), f.infos.join('|'));

      deposits.length = 0;
      f = fake({items: [drop(1, 3, 64, 5)]});
      job = tidyJob(); // no point: the supply chest is the centre
      await JOBS.tidy(f.r, job);
      assert.strictEqual(job.collected, 1);
      f = fake({items: [drop(1, 30, 64, 5)]});
      await JOBS.tidy(f.r, tidyJob());
      assert.deepStrictEqual([f.ents.size, deposits.length], [1, 1], 'out of reach of the chest: left alone, and nothing new to deposit');

      deposits.length = 0;
      f = fake({items: [drop(1, 3, 64, 0)], fail: true});
      await JOBS.tidy(f.r, tidyJob({x: 0, y: 64, z: 0}));
      assert.deepStrictEqual([f.ents.size, deposits.length], [1, 0], 'unreachable: given up, no deposit');
      f = fake({items: [drop(1, 3, 64, 0), drop(2, 4, 64, 0)]});
      job = tidyJob({x: 0, y: 64, z: 0});
      const goto = f.bot.pathfinder.goto;
      f.bot.pathfinder.goto = async (g) => { job.cancelled = true; return goto(g); };
      await assert.rejects(JOBS.tidy(f.r, job), Cancelled);
      assert.strictEqual(deposits.length, 0, 'a Stop deposits nothing');
      f = fake({items: [drop(1, 3, 64, 0)]});
      f.r.supplyChest = null;
      await assert.rejects(JOBS.tidy(f.r, tidyJob()), /needs x, y, z or a supply chest/);
      await JOBS.tidy(f.r, tidyJob({x: 0, y: 64, z: 0}));
      assert.ok(f.infos.some((m) => /no supply chest: kept them/.test(m)));
      assert.strictEqual(deposits.length, 0);
    } finally {
      JOBS.deposit = realDeposit;
    }
    { // a far bot walks to the area before it reads the entities
      const {makeTidy} = require('./tidy');
      const log = [], infos = [];
      const ents = new Map([[1, drop(1, 2, 64, 1)]]);
      const bot = {
        get entities() { log.push('read'); return Object.fromEntries(ents); },
        entity: {position: new Vec3(100, 64, 0)}, blockAt: () => null,
        inventory: {items: () => [], emptySlotCount: () => 36},
      };
      const goNear = async (rr, j, gx, gy, gz) => {
        log.push('goNear');
        bot.entity.position = new Vec3(gx, gy, gz);
        if (gx === 2) ents.delete(1);
      };
      const tidy = makeTidy({goNear, guard: () => {}, sleep: async () => { log.push('sleep'); }, waitCalm: async () => {}, deposit: async () => {}, at: (p) => `${p.x} ${p.y} ${p.z}`});
      const r = {bot, supplyChest: null, protectedAreas: [], emit: (k, t) => infos.push(t)};
      await tidy(r, {t: {}, cancelled: false, type: 'tidy', args: {x: 0, y: 64, z: 0, radius: 24}});
      assert.deepStrictEqual(log.slice(0, 3), ['goNear', 'sleep', 'read'], log.join(','));
      assert.strictEqual(infos.length, 1, infos.join('|'));
    }
  }
  { // slayer (gaming PC) card: metrics parsing, status validation, backend counts, offline shape
    const {Slayer, parseMetrics, parseStatus, countBackends, parseCmd} = require('./slayer');
    const {EventLog} = require('./events');
    const prom = '# HELP llamacpp:prompt_tokens_seconds x\n# TYPE llamacpp:prompt_tokens_seconds gauge\nllamacpp:prompt_tokens_seconds 812.5\nllamacpp:predicted_tokens_seconds 41.25\nllamacpp:requests_processing{slot="0"} 1\nllamacpp:n_decode_total 99\nllamacpp:requests_deferred 0\nllamacpp:bogus nan\n';
    assert.deepStrictEqual(parseMetrics(prom), {promptPerSec: 812.5, predictedPerSec: 41.25, processing: 1, decodeTotal: 99});
    assert.deepStrictEqual(parseMetrics('garbage\nllamacpp:predicted_tokens_seconds NaN\nllamacpp:requests_processing -3\n<html>'), {promptPerSec: null, predictedPerSec: null, processing: null, decodeTotal: null});
    const gpu = {util: 31.6, vramUsedMB: 9000, vramTotalMB: 16376, tempC: 64};
    assert.deepStrictEqual(parseStatus(`\uFEFF${JSON.stringify({state: 'paused-game', gpu, extra: 'x'})}`), {state: 'paused-game', gpu: {...gpu, util: 32}});
    assert.deepStrictEqual(parseStatus('{}'), {state: null, gpu: null});
    for (const bad of ['not json', '[1]', 'null', JSON.stringify({state: 'on fire'}), JSON.stringify({gpu: {util: 1}}), JSON.stringify({gpu: {...gpu, tempC: '64'}}), JSON.stringify({gpu: {...gpu, util: 1e9}}), JSON.stringify({pad: 'x'.repeat(4100)}), 5, undefined]) assert.ok(parseStatus(bad).error, String(bad).slice(0, 30));
    assert.deepStrictEqual(parseCmd(''), []);
    assert.deepStrictEqual(parseCmd('["ssh","slayer","type","C:\\\\bandit-ai\\\\status.json"]'), ['ssh', 'slayer', 'type', 'C:\\bandit-ai\\status.json']);
    for (const bad of ['ssh slayer', '[]', '["a",""]', '[1]', '{"a":1}']) assert.throws(() => parseCmd(bad), /JSON array/, bad);
    assert.strictEqual(loadConfig({BOT_NAMES: 'bot1'}).slayerUrl, '');
    assert.strictEqual(loadConfig({BOT_NAMES: 'bot1', SLAYER_URL: 'http://127.0.0.1:18081/'}).slayerUrl, 'http://127.0.0.1:18081');
    assert.throws(() => loadConfig({BOT_NAMES: 'bot1', SLAYER_URL: 'file:///etc/passwd'}), /SLAYER_URL/);
    // decisions per backend, last 24 h; no backend field = the lab's model
    let now = 1e12;
    const decs = new EventLog({now: () => now});
    decs.add('bot1', 'info', 'old'); // 25 h ago
    now += 25 * 3600000;
    decs.add('bot1', 'info', 'no field');
    decs.add('bot1', 'info', 'lab').backend = 'lab';
    decs.add('bot1', 'info', 'pc').backend = 'slayer';
    decs.add('bot1', 'info', 'pc2').backend = 'slayer';
    decs.add('bot1', 'info', 'other PC').backend = 'second';
    assert.deepStrictEqual(countBackends(decs.items, now), {lab: 2, slayer: 2});
    // offline: the tunnel refuses, no PC; the answer keeps its shape
    const mk = (fetchFn, run) => new Slayer({url: 'http://127.0.0.1:18081', cmd: ['ssh', 'slayer', 'type', 'x'], decisions: decs, fetchFn, run, now: () => now});
    const off = mk(async () => { throw new Error('ECONNREFUSED'); });
    await off.poll();
    assert.deepStrictEqual(off.view(), {enabled: true, online: false, busy: false, tokensPerSec: null, promptPerSec: null, requestsToday: 2, decisions: {lab: 2, slayer: 2}, gpu: null, state: 'offline', t: now});
    assert.strictEqual(new Slayer({url: '', decisions: decs}).view().enabled, false);
    // serving + busy, GPU from the status command; paused-game while the PC is off but says so
    const res = (body, ok = true) => ({ok, text: async () => body});
    const pc = {'/health': res('{"status":"ok"}'), '/slots': res('[{"id":0,"is_processing":true}]'), '/metrics': res(prom), '/status.json': res('', false)};
    const on = mk(async (u) => pc[new URL(u).pathname], (cmd, args, opt, cb) => { on.ran = [cmd, args, opt.timeout, opt.maxBuffer]; cb(null, JSON.stringify({state: 'serving', gpu})); });
    await on.poll();
    await on.pollStatusCmd();
    assert.deepStrictEqual(on.ran, ['ssh', ['slayer', 'type', 'x'], 5000, 4096]);
    assert.deepStrictEqual([on.view().state, on.view().busy, on.view().tokensPerSec, on.view().promptPerSec, on.view().gpu], ['serving', true, 41.25, 812.5, {...gpu, util: 32}]);
    pc['/slots'] = res('not json'); // /slots broken: requests_processing still says busy
    await on.poll();
    assert.strictEqual(on.view().busy, true);
    pc['/metrics'] = res('', false);
    await on.poll();
    assert.deepStrictEqual([on.view().busy, on.view().tokensPerSec], [false, null]);
    pc['/health'] = res('{"error":"Loading model"}', false); // 503 while loading is not serving
    await on.poll();
    on.run = (c, a, o, cb) => cb(null, JSON.stringify({state: 'paused-game'}));
    await on.pollStatusCmd();
    assert.strictEqual(on.view().state, 'paused-game');
    assert.strictEqual(on.view().gpu, null);
    now += 200000; // the status file went stale (the tunnel or the watcher died)
    assert.strictEqual(on.view().state, 'offline');
    on.run = (c, a, o, cb) => cb(null, 'x'.repeat(5000)); // too long / bad output / error: kept as it was
    const before = on.status;
    await on.pollStatusCmd();
    on.run = (c, a, o, cb) => cb(new Error('timeout'));
    await on.pollStatusCmd();
    assert.strictEqual(on.status, before);
  }
  { // treefarm: validation, the pure scan, then the job against a fake bot
    const {JOBS, VALIDATE, Cancelled} = require('./bots');
    const T = require('./treefarm');
    const {Vec3} = require('vec3');
    const A = require('./agentauth');
    assert.deepStrictEqual(VALIDATE.treefarm({x1: 8, z1: 0, x2: 0, z2: 8}), {x1: 0, z1: 0, x2: 8, z2: 8}, 'corners in any order');
    for (const bad of [{x1: 0, z1: 0, x2: 24, z2: 5}, {x1: 0, z1: 0, x2: 1, z2: 5}, {x1: 0, z1: 0, x2: 5}, {x1: 'a', z1: 0, x2: 5, z2: 5}, {x1: 0.5, z1: 0, x2: 5, z2: 5}]) assert.throws(() => VALIDATE.treefarm(bad), JSON.stringify(bad));
    assert.ok(VALIDATE.treefarm({x1: 0, z1: 0, x2: 23, z2: 23}), '24 x 24 is the limit');
    assert.strictEqual(A.agentJobRefusal({bots: ['bot1'], type: 'treefarm', args: {}}, {agentBots: ['bot1'], supplyChest: {x: 1, y: 2, z: 3}}), null);
    assert.deepStrictEqual([T.gridCells({x1: 0, z1: 0, x2: 14, z2: 14}).length, T.gridCells({x1: 0, z1: 0, x2: 23, z2: 23}).length, T.gridCells({x1: 0, z1: 0, x2: 2, z2: 2})], [25, 64, [{x: 1, z: 1}]]);
    assert.deepStrictEqual(T.gridCells({x1: -5, z1: 10, x2: 3, z2: 12}).map((c) => `${c.x},${c.z}`), ['-4,11', '-1,11', '2,11'], 'a 3-block grid, one block in from the edge');
    assert.strictEqual(T.pickSapling([{name: 'jungle_sapling'}, {name: 'birch_sapling'}, {name: 'dark_oak_sapling'}, {name: 'oak_sapling'}]).name, 'oak_sapling', 'oak first, never dark_oak');
    assert.strictEqual(T.pickSapling([{name: 'dark_oak_sapling'}, {name: 'oak_log'}]), undefined, '2x2-only kinds are not planted');

    // a flat world: grass at y 64, air above; `put` overrides single blocks
    const flat = (extra = {}) => {
      const cell = new Map(Object.entries(extra));
      const blockAt = (x, y, z) => {
        const c = cell.get(`${x},${y},${z}`);
        if (c) return typeof c === 'string' ? {name: c, boundingBox: /air|sapling|short_grass|fern/.test(c) ? 'empty' : 'block'} : c;
        return y <= 64 ? {name: y === 64 ? 'grass_block' : 'dirt', boundingBox: 'block'} : {name: 'air', boundingBox: 'empty'};
      };
      return {cell, blockAt, put: (x, y, z, n) => cell.set(`${x},${y},${z}`, n)};
    };
    const box = {x1: 0, z1: 0, x2: 14, z2: 14};
    const tree = (w, x, z, n = 4, log = 'oak_log') => { for (let y = 65; y < 65 + n; y++) w.put(x, y, z, log); w.put(x, 65 + n, z, 'oak_leaves'); w.put(x + 1, 65 + n - 1, z, 'oak_leaves'); };
    let w = flat();
    let sc = T.scan(w.blockAt, box, 64, []);
    assert.deepStrictEqual([sc.free.length, sc.planted.length, sc.trees.length], [25, 0, 0]);
    assert.deepStrictEqual(sc.free[0], {x: 1, z: 1, gy: 64});
    // saplings, trees and things in the way
    w.put(1, 65, 1, 'oak_sapling'); // planted
    w.put(4, 65, 4, 'short_grass'); // grass is replaced by the sapling
    w.put(7, 65, 7, 'chest'); // not free
    w.put(10, 64, 10, 'cobblestone'); // not soil
    w.put(13, 68, 13, 'oak_planks'); // a roof within 4 blocks above
    w.put(13, 70, 1, 'oak_planks'); // far above: it counts as the ground of that column, which is no soil
    w.put(1, 66, 13, 'oak_leaves'); // leaves above are fine
    w.put(10, 65, 1, 'water'); // water in the cell
    sc = T.scan(w.blockAt, box, 64, []);
    assert.deepStrictEqual(sc.planted, [{x: 1, z: 1, gy: 64}]);
    const freeKeys = sc.free.map((c) => `${c.x},${c.z}`);
    assert.ok(freeKeys.includes('4,4') && freeKeys.includes('1,13'), 'grass and leaves above do not block');
    assert.ok(!['7,7', '10,10', '13,13', '10,1', '13,1'].some((k) => freeKeys.includes(k)), 'chest, stone, a roof and water do');
    assert.strictEqual(T.scan(w.blockAt, box, 64, [[0, 0, 5, 5]]).free.some((c) => c.x < 6 && c.z < 6), false, 'protected areas are never listed');
    // trees: a leafy natural tree counts, a bare pillar, a stripped log, a log on planks and a tree outside do not
    w = flat();
    tree(w, 4, 4, 5); // 5 logs
    w.put(5, 66, 4, 'oak_log'); w.put(6, 66, 4, 'oak_log'); // a branch
    for (let y = 65; y < 68; y++) w.put(10, y, 10, 'oak_log'); // bare pillar
    for (let y = 65; y < 68; y++) w.put(1, y, 10, 'stripped_oak_log'); w.put(1, 68, 10, 'oak_leaves');
    w.put(13, 64, 1, 'oak_planks'); w.put(13, 65, 1, 'oak_log'); w.put(13, 66, 1, 'oak_leaves');
    tree(w, 20, 4, 4); // outside the box
    sc = T.scan(w.blockAt, box, 64, []);
    assert.strictEqual(sc.trees.length, 1, JSON.stringify(sc.trees.map((t) => t.base)));
    assert.deepStrictEqual([sc.trees[0].base, sc.trees[0].logs.length, sc.trees[0].logs[0].y], [{x: 4, y: 65, z: 4}, 7, 65], 'all logs including the branch, lowest first');
    assert.strictEqual(T.scan(w.blockAt, box, 64, [[4, 4, 4, 4]]).trees.length, 0, 'a protected base column is not a tree');
    w.put(7, 66, 4, 'oak_log'); w.put(15, 66, 4, 'oak_log'); w.put(14, 66, 4, 'oak_log'); w.put(13, 66, 4, 'oak_log'); w.put(8, 66, 4, 'oak_log'); w.put(9, 66, 4, 'oak_log'); w.put(10, 66, 4, 'oak_log'); w.put(11, 66, 4, 'oak_log'); w.put(12, 66, 4, 'oak_log');
    assert.ok(!T.scan(w.blockAt, box, 64, []).trees[0].logs.some((l) => l.x > 14), 'logs outside the box are never listed');
    // drops: only saplings, apples and logs inside the box
    const drop = (x, z, name) => ({name: 'item', position: new Vec3(x + 0.5, 65, z + 0.5), getDroppedItem: () => ({name})});
    const ds = [drop(3, 3, 'oak_sapling'), drop(2, 2, 'apple'), drop(5, 5, 'dirt'), drop(20, 5, 'oak_sapling'), drop(8, 8, 'birch_log'), drop(1, 1, 'stick')];
    assert.deepStrictEqual(T.pickups(ds, box, [], new Vec3(0, 65, 0)).map((e) => e.getDroppedItem().name), ['apple', 'oak_sapling', 'birch_log']);
    assert.strictEqual(T.pickups(ds, box, [[0, 0, 4, 4]], new Vec3(0, 65, 0)).length, 1, 'not in a protected area');

    // the job: a 9 x 9 farm, 9 cells; the chest holds saplings; a grown tree is cut and replanted
    const small = {x1: 0, z1: 0, x2: 8, z2: 8};
    const fake = ({inv = [], world, stopAfterSleeps = 3, chest = true}) => {
      const events = [], infos = [], calls = {deposit: 0, withdraw: [], dig: []};
      const it = (name, count) => ({name, count, type: name.length});
      const bot = {
        entities: {}, inventory: {items: () => inv.filter((i) => i.count > 0), emptySlotCount: () => 30}, heldItem: null, game: {dimension: 'overworld'},
        entity: {position: new Vec3(0.5, 65, 0.5), onGround: true},
        blockAt: (p) => { const b = world.blockAt(p.x, p.y, p.z); return b && {position: p, ...b}; },
        equip: async (item) => { bot.heldItem = item; },
        placeBlock: async (ref) => { const held = bot.heldItem; held.count--; world.put(ref.position.x, ref.position.y + 1, ref.position.z, held.name); events.push(`plant ${held.name} ${ref.position.x},${ref.position.z}`); },
        activateBlock: async () => { events.push('bonemeal'); },
      };
      const job = {type: 'treefarm', args: small, t: {}, cancelled: false};
      let sleeps = 0;
      const tf = T.makeTreeFarm({
        goNear: async (r, j, x, y, z) => { bot.entity.position = new Vec3(x, y, z); },
        guard: (j) => { if (j.cancelled) throw new Cancelled('stopped'); },
        sleep: async () => { if (++sleeps > stopAfterSleeps) job.cancelled = true; },
        waitCalm: async () => {},
        at: (c) => `${c.x} ${c.y} ${c.z}`,
        digAt: async (r, j, pos, want) => {
          const b = world.blockAt(pos.x, pos.y, pos.z);
          if (!want(b.name)) return false;
          calls.dig.push(`${pos.x},${pos.y},${pos.z}`);
          world.put(pos.x, pos.y, pos.z, 'air');
          const log = inv.find((i) => i.name === b.name) || (inv.push(it(b.name, 0)), inv.at(-1));
          log.count++;
          return true;
        },
        deposit: async () => { calls.deposit++; for (const i of inv) if (/_log$/.test(i.name)) i.count = 0; },
        withdraw: async (r2, j, item, count) => {
          calls.withdraw.push(`${item} ${count}`);
          if (!chest || !['oak_sapling', 'dirt'].includes(item)) throw new Error(`no ${item} in the chest`);
          inv.push(it(item, count));
        },
      });
      const r = {bot, world: {claim: async () => true, release() {}}, combat: {busy: false, epoch: 0}, emit: (k, t) => infos.push(t), protectedAreas: [], supplyChest: {x: -3, y: 65, z: -3}};
      return {r, job, events, infos, calls, inv, run: () => tf.treefarm(r, job)};
    };
    w = flat();
    let f = fake({world: w});
    await assert.rejects(f.run(), Cancelled);
    assert.deepStrictEqual(f.calls.withdraw, ['oak_sapling 9'], 'birch is only tried when oak is gone; the chest was asked once');
    assert.strictEqual(f.events.filter((e) => e.startsWith('plant')).length, 9, f.events.join('|'));
    assert.match(f.job.progress, /0 logs cut, 9 saplings planted/);
    assert.deepStrictEqual(T.scan(w.blockAt, small, 64, []).planted.length, 9);
    // the trees grow (saplings become trees); the bot cuts them all, hands the logs in and replants
    for (const c of T.gridCells(small)) tree(w, c.x, c.z, 4);
    f = fake({world: w, inv: [{name: 'oak_sapling', count: 9, type: 1}]});
    await assert.rejects(f.run(), Cancelled);
    assert.strictEqual(f.calls.dig.length, 36, '9 trees x 4 logs');
    assert.ok(f.calls.deposit >= 1, 'logs go to the chest');
    assert.strictEqual(f.events.filter((e) => e.startsWith('plant')).length, 9, 'every stump is replanted');
    assert.match(f.job.progress, /36 logs cut, 9 saplings planted/);
    // a Stop during planting plants nothing more
    w = flat();
    f = fake({world: w, inv: [{name: 'oak_sapling', count: 9, type: 1}]});
    f.r.bot.equip = async (item) => { f.r.bot.heldItem = item; f.job.cancelled = true; };
    await assert.rejects(f.run(), Cancelled);
    assert.strictEqual(f.events.filter((e) => e.startsWith('plant')).length, 0);
    // no saplings anywhere: a clear failure, not an endless wait; no chest: no job
    f = fake({world: flat(), chest: false});
    await assert.rejects(f.run(), /no saplings: none carried, none in the supply chest/);
    assert.deepStrictEqual(f.calls.withdraw.length, 6, 'every allowed kind was asked for once');
    f = fake({world: flat()});
    f.r.supplyChest = null;
    await assert.rejects(f.run(), /needs the supply chest/);
    // a farm mined down to stone (the main base's, 2026-10-15): dirt from the chest on every spot, then saplings
    const stony = () => { const w2 = flat(); for (let x = 0; x <= 8; x++) for (let z = 0; z <= 8; z++) w2.put(x, 64, z, (x + z) % 2 ? 'stone' : 'andesite'); return w2; };
    assert.deepStrictEqual([T.cellState(stony().blockAt, {x: 1, z: 1}, 64), T.scan(stony().blockAt, small, 64, []).bare.length], ['bare', 9]);
    w = stony();
    f = fake({world: w, inv: [{name: 'oak_sapling', count: 9, type: 1}]});
    await assert.rejects(f.run(), Cancelled);
    assert.deepStrictEqual(f.calls.withdraw, ['dirt 9'], 'dirt from the chest, once');
    assert.strictEqual(T.scan(w.blockAt, small, 64, []).bare.length, 0, 'no bare spot left: ' + f.events.join('|'));
    assert.strictEqual(f.events.filter((e) => e.startsWith('plant oak_sapling')).length, 9, 'and a sapling on each: ' + f.events.join('|'));
    // no dirt in the chest either: a clear failure, not "nothing to farm"
    f = fake({world: stony(), chest: false});
    await assert.rejects(f.run(), /no soil: 9 planting spots are bare stone/);
    // honours the protected area: a protected farm plants nothing
    f = fake({world: flat(), inv: [{name: 'oak_sapling', count: 9, type: 1}]});
    f.r.protectedAreas = [[0, 0, 8, 8]];
    await assert.rejects(f.run(), /nothing to farm/);
    assert.strictEqual(f.events.filter((e) => e.startsWith('plant')).length, 0);
  }
  { // wheatfarm: validation, the pure scan and work choice, then the job against a fake bot
    const {JOBS, VALIDATE, Cancelled} = require('./bots');
    const W = require('./wheatfarm');
    const {Vec3} = require('vec3');
    const {OBJECTIVES, BASE} = require('./plan-config');
    assert.deepStrictEqual(VALIDATE.wheatfarm({x1: 8, z1: 0, x2: 0, z2: 8}), {x1: 0, z1: 0, x2: 8, z2: 8}, 'corners in any order');
    for (const bad of [{x1: 0, z1: 0, x2: 9, z2: 5}, {x1: 0, z1: 0, x2: 5}, {x1: 'a', z1: 0, x2: 5, z2: 5}, {x1: 0.5, z1: 0, x2: 5, z2: 5}]) assert.throws(() => VALIDATE.wheatfarm(bad), JSON.stringify(bad));
    assert.ok(VALIDATE.wheatfarm({x1: 0, z1: 0, x2: 8, z2: 8}), '9 x 9 is the limit');
    assert.deepStrictEqual(VALIDATE.wheatfarm({x1: 0, z1: 0, x2: 1, z2: 1, y: 201}), {x1: 0, z1: 0, x2: 1, z2: 1, y: 201}, 'optional ground level');
    assert.throws(() => VALIDATE.wheatfarm({x1: 0, z1: 0, x2: 1, z2: 1, y: 'a'}), /y/);
    const wf = OBJECTIVES.find((o) => o.id === 'wheat-farm');
    assert.deepStrictEqual([wf.needs, wf.onBlocked, wf.roles[0].jobs[0]], [['stock-basics'], 'skip', ['wheatfarm', BASE.wheat]]);
    assert.deepStrictEqual(OBJECTIVES.map((o) => o.id).slice(5, 7), ['tree-farm', 'wheat-farm']);
    assert.strictEqual(W.wheatAge({getProperties: () => ({age: 7})}), 7);
    assert.strictEqual(W.wheatAge({metadata: 3}), 3, 'metadata is the age when there is no property reader');
    assert.ok(Number.isNaN(W.wheatAge({})));
    assert.strictEqual(W.breadFrom(8), 2);
    assert.deepStrictEqual([W.shouldDeposit({bread: 16, emptySlots: 20}), W.shouldDeposit({bread: 3, emptySlots: 3}), W.shouldDeposit({bread: 15, emptySlots: 4})], [true, true, false]);

    // a flat world: grass at y 64; water at (x -2, y 64, z 4) wets columns up to 4 blocks away
    const wheat = (age) => ({name: 'wheat', boundingBox: 'empty', getProperties: () => ({age})});
    const flat = (extra = {}) => {
      const cell = new Map(Object.entries(extra));
      const blockAt = (x, y, z) => {
        const c = cell.get(`${x},${y},${z}`);
        if (c) return typeof c === 'string' ? {name: c, boundingBox: /air|grass|fern/.test(c) ? 'empty' : c === 'water' ? 'empty' : 'block'} : c;
        return y <= 64 ? {name: y === 64 ? 'grass_block' : 'dirt', boundingBox: 'block'} : {name: 'air', boundingBox: 'empty'};
      };
      return {cell, blockAt, put: (x, y, z, n) => cell.set(`${x},${y},${z}`, n)};
    };
    const box = {x1: 0, z1: 0, x2: 4, z2: 4};
    let w = flat({'-1,64,2': 'water'});
    w.put(0, 64, 0, 'farmland'); w.put(0, 65, 0, wheat(7)); // ripe
    w.put(1, 64, 0, 'farmland'); w.put(1, 65, 0, wheat(3)); // growing
    w.put(2, 64, 0, 'farmland'); // empty farmland
    w.put(3, 65, 0, 'short_grass'); // grass on soil
    w.put(0, 65, 4, 'oak_planks'); // not free above
    w.put(4, 64, 3, 'cobblestone'); // not soil
    w.put(2, 64, 2, 'water'); // a water cell inside the box
    let sc = W.scan(w.blockAt, box, 64, []);
    const st = (x, z) => sc.cells.find((c) => c.x === x && c.z === z);
    assert.deepStrictEqual([st(0, 0).state, st(1, 0).state, st(2, 0).state, st(3, 0).state, st(4, 0).state, st(0, 4).state, st(4, 3).state, st(2, 2).state], ['ripe', 'growing', 'plant', 'clear', 'till', 'blocked', 'blocked', 'water']);
    assert.strictEqual(sc.wet, true);
    assert.deepStrictEqual([st(3, 0).wet, st(4, 0).wet, st(4, 4).wet], [true, true, true], 'within 4 blocks of the water in the box (2,2) or beside it (-1,2)');
    assert.strictEqual(W.scan(flat().blockAt, box, 64, []).wet, false, 'no water anywhere');
    // an oak slab laid in the water source (waterlogged) still wets the field (main server field 1, 2026-10-17)
    const slab = {name: 'oak_slab', boundingBox: 'block', getProperties: () => ({type: 'bottom', waterlogged: true})};
    assert.strictEqual(W.scan(flat({'2,64,2': slab}).blockAt, box, 64, []).wet, true, 'waterlogged slab');
    assert.strictEqual(W.scan(flat({'2,64,2': {...slab, getProperties: () => ({waterlogged: false})}}).blockAt, box, 64, []).wet, false, 'a dry slab does not');
    assert.deepStrictEqual(W.scan(w.blockAt, box, 64, [[0, 0, 4, 1]]).cells.filter((c) => c.z <= 1).length, 0, 'protected columns are never listed');
    assert.strictEqual(W.scan((x, y, z) => (x === 2 && z === 2 ? null : w.blockAt(x, y, z)), box, 64, []).unloaded, 1, 'an unloaded column is counted');
    assert.strictEqual(W.centre(box).x + ',' + W.centre(box).z, '2,2');
    assert.strictEqual(sc.centre.state, 'water');
    // water one level up wets too, two levels up does not
    w = flat({'4,65,6': 'water'});
    assert.strictEqual(W.scan(w.blockAt, box, 64, []).cells.find((c) => c.x === 4 && c.z === 4).wet, true);
    w = flat({'4,66,6': 'water'});
    assert.strictEqual(W.scan(w.blockAt, box, 64, []).wet, false);
    // work: harvest, then plant (as many as seeds), clear/till wet soil only; hoe and seeds are asked for
    const cells = [
      {x: 0, z: 0, state: 'ripe', wet: true}, {x: 3, z: 0, state: 'ripe', wet: false}, {x: 1, z: 1, state: 'plant', wet: true}, {x: 2, z: 1, state: 'plant', wet: true},
      {x: 4, z: 4, state: 'till', wet: true}, {x: 3, z: 4, state: 'till', wet: false}, {x: 2, z: 4, state: 'clear', wet: true}, {x: 0, z: 3, state: 'growing', wet: true},
    ];
    let pick = W.chooseWork(cells, {me: {x: 0, z: 0}, seeds: 1, hoe: true});
    assert.deepStrictEqual(pick.harvest.map((c) => c.x), [0, 3], 'ripe wheat, nearest first (dry or not)');
    assert.deepStrictEqual([pick.plant.length, pick.clear.length, pick.till.map((c) => `${c.x},${c.z}`), pick.needHoe, pick.needSeeds], [1, 1, ['4,4'], false, false], 'dry soil is not tilled, planting is capped by the seeds');
    pick = W.chooseWork(cells, {me: {x: 0, z: 0}, seeds: 0, hoe: false});
    assert.deepStrictEqual([pick.plant.length, pick.till.length, pick.needHoe, pick.needSeeds], [0, 0, true, true]);
    assert.deepStrictEqual(W.chooseWork(cells, {me: {x: 0, z: 0}, seeds: 5, hoe: true, skip: (c) => c.state !== 'ripe' || c.x === 3}).harvest.length, 1, 'skipped cells are left alone');
    assert.deepStrictEqual(W.chooseWork([{x: 0, z: 0, state: 'growing', wet: true}], {me: {x: 0, z: 0}, seeds: 0, hoe: false}).needSeeds, false, 'nothing to plant: no seeds needed');
    // drops: wheat, seeds and bread within a block of the box
    const drop = (x, z, name) => ({name: 'item', position: new Vec3(x + 0.5, 65, z + 0.5), getDroppedItem: () => ({name})});
    assert.deepStrictEqual(W.pickups([drop(1, 1, 'wheat'), drop(5, 5, 'wheat_seeds'), drop(7, 1, 'wheat'), drop(2, 2, 'dirt'), drop(0, 0, 'bread')], box, [], new Vec3(0, 65, 0)).map((e) => e.getDroppedItem().name), ['bread', 'wheat', 'wheat_seeds']);

    // the job: wet field, seeds in the pocket, a hoe; it harvests, tills, plants, crafts bread and deposits
    const small = {x1: 0, z1: 0, x2: 3, z2: 3};
    const fake = ({inv = [], world, stopAfterSleeps = 2, chestFail = false, getWater = null, noWay = () => false, care = null}) => {
      const events = [], infos = [], calls = {deposit: [], craft: [], dig: []};
      const it = (name, count) => ({name, count, type: name.length});
      const give = (name, n) => { const e = inv.find((i) => i.name === name) || (inv.push(it(name, 0)), inv.at(-1)); e.count += n; };
      const bot = {
        entities: {}, inventory: {items: () => inv.filter((i) => i.count > 0), emptySlotCount: () => 30}, heldItem: null, game: {dimension: 'overworld'},
        entity: {position: new Vec3(0.5, 65, 0.5)}, registry: {blocksByName: {}},
        blockAt: (p) => { const b = world.blockAt(p.x, p.y, p.z); return b && {position: p, ...b}; },
        equip: async (item) => { bot.heldItem = item; },
        activateBlock: async (b) => { if (bot.heldItem?.name.endsWith('_hoe') && b.name === 'grass_block') { world.put(b.position.x, b.position.y, b.position.z, 'farmland'); events.push(`till ${b.position.x},${b.position.z}`); } },
        placeBlock: async (ref) => { bot.heldItem.count--; world.put(ref.position.x, ref.position.y + 1, ref.position.z, wheat(0)); events.push(`plant ${ref.position.x},${ref.position.z}`); },
        findBlocks: () => [],
        lookAt: async (p) => { bot.looking = p; },
        activateItem: async () => { if (bot.heldItem?.name === 'water_bucket') { world.put(Math.floor(bot.looking.x), bot.looking.y, Math.floor(bot.looking.z), 'water'); bot.heldItem.name = 'bucket'; } },
      };
      const job = {type: 'wheatfarm', args: small, t: {}, cancelled: false};
      let sleeps = 0;
      const wfm = W.makeWheatFarm({
        goNear: async (r, j, x, y, z) => { if (noWay(x, z)) throw new Error(`could not reach ${x} ${y} ${z}: No path to the goal!`); bot.entity.position = new Vec3(x, y, z); },
        guard: (j) => { if (j.cancelled) throw new Cancelled('stopped'); },
        sleep: async () => { if (++sleeps > stopAfterSleeps) job.cancelled = true; },
        waitCalm: async () => {}, at: (c) => `${c.x} ${c.y} ${c.z}`,
        digAt: async (r, j, pos, want) => {
          const b = world.blockAt(pos.x, pos.y, pos.z);
          if (!want(b.name)) return false;
          calls.dig.push(`${b.name} ${pos.x},${pos.z}`);
          world.put(pos.x, pos.y, pos.z, 'air');
          if (b.name === 'wheat') { give('wheat', 1); give('wheat_seeds', 1); }
          return true;
        },
        crafting: {count: (b, n) => inv.filter((i) => i.name === n).reduce((a, i) => a + i.count, 0), ensureItem: async (r, j, name, want) => { calls.craft.push(`${name} ${want}`); if (chestFail) throw new Error('no logs'); if (name === 'bread') { give('wheat', -3 * (want - inv.filter((i) => i.name === 'bread').reduce((a, i) => a + i.count, 0))); give('bread', want); } else give(name, 1); }},
        craftTable: () => true, base: {x: -9, y: 65, z: -9},
        deposit: async (r, j, what, keep) => {
          calls.deposit.push(keep ? `${what} keep ${JSON.stringify(keep)}` : what);
          for (const i of inv) if (i.name === what) i.count = 0;
          if (keep) for (const i of inv) if (keep[i.name] != null) i.count = Math.min(i.count, keep[i.name]);
        },
        getWater: getWater && (async (...a) => { await getWater(...a); give('water_bucket', 1); }),
        care,
      });
      const r = {bot, world: {claim: async () => true, release() {}}, combat: {busy: false, epoch: 0}, emit: (k, t) => infos.push(t), protectedAreas: [], supplyChest: {x: -3, y: 65, z: -3}};
      return {r, job, events, infos, calls, inv, run: () => wfm.wheatfarm(r, job)};
    };
    w = flat({'-1,64,1': 'water'});
    w.put(0, 64, 0, 'farmland'); w.put(0, 65, 0, wheat(7)); w.put(1, 64, 0, 'farmland'); w.put(1, 65, 0, wheat(7)); w.put(2, 64, 0, 'farmland'); w.put(2, 65, 0, wheat(7));
    let f = fake({world: w, inv: [{name: 'wooden_hoe', count: 1, type: 1}, {name: 'wheat_seeds', count: 20, type: 2}]});
    await assert.rejects(f.run(), Cancelled);
    assert.deepStrictEqual(f.calls.dig.slice(0, 3), ['wheat 0,0', 'wheat 1,0', 'wheat 2,0'], 'ripe wheat first');
    assert.deepStrictEqual(f.calls.craft.slice(0, 1), ['bread 1'], '3 wheat -> bread');
    assert.ok(f.events.filter((e) => e.startsWith('till')).length >= 12, 'every grass cell is tilled: ' + f.events.length);
    assert.ok(f.events.filter((e) => e.startsWith('plant')).length >= 15, 'and planted');
    assert.match(f.job.progress, /3 wheat harvested, \d+ planted, 1 bread/);
    assert.match(f.job.t.doing, /waiting for the wheat to grow/);
    // care (food and gear) runs in the farm loop, never in a pass for food (bot3 at food 5 on its field, 2026-10-17)
    let cared = 0;
    f = fake({world: flat({'-1,64,1': 'water'}), inv: [{name: 'wooden_hoe', count: 1, type: 1}], care: async () => { cared++; }});
    await assert.rejects(f.run(), Cancelled);
    assert.ok(cared >= 1, 'care in the loop');
    cared = 0;
    f = fake({world: flat({'-1,64,1': 'water'}), inv: [{name: 'wooden_hoe', count: 1, type: 1}], care: async () => { cared++; }});
    f.job.forFood = true;
    await f.run();
    assert.strictEqual(cared, 0, 'not in a pass for food');
    // forFood (a hungry bot, bots.js wheatFood): the bread is kept and the pass ends when nothing is left to do
    w = flat({'-1,64,1': 'water'});
    w.put(0, 64, 0, 'farmland'); w.put(0, 65, 0, wheat(7)); w.put(1, 64, 0, 'farmland'); w.put(1, 65, 0, wheat(7)); w.put(2, 64, 0, 'farmland'); w.put(2, 65, 0, wheat(7));
    f = fake({world: w, inv: [{name: 'wooden_hoe', count: 1, type: 1}, {name: 'wheat_seeds', count: 20, type: 2}, {name: 'bread', count: 16, type: 3}]});
    f.job.forFood = true;
    await f.run(); // returns, no Stop needed
    assert.deepStrictEqual(f.calls.deposit, [], 'the bread is kept, even 16 of it');
    assert.ok(f.inv.find((i) => i.name === 'bread').count > 16, 'and the harvest became bread');
    assert.ok(f.events.filter((e) => e.startsWith('plant')).length >= 15, 'the field is replanted on the way');
    // 16 bread are handed in (bread, not wheat)
    f = fake({world: flat({'-1,64,1': 'water'}), inv: [{name: 'bread', count: 16, type: 3}, {name: 'wheat', count: 2, type: 4}]});
    await assert.rejects(f.run(), Cancelled);
    assert.deepStrictEqual(f.calls.deposit.slice(0, 2), ['bread', 'wheat']);
    // seeds above 64 go out with a plain deposit (filed in the hall), 64 stay to replant (bot3 with 1154, main server 2026-10-19)
    f = fake({world: flat({'-1,64,1': 'water'}), inv: [{name: 'bread', count: 16, type: 3}, {name: 'wheat_seeds', count: 200, type: 2}]});
    await assert.rejects(f.run(), Cancelled);
    assert.deepStrictEqual(f.calls.deposit.slice(0, 2), ['bread', 'null keep {"wheat_seeds":64}']);
    // no hoe and nothing craftable: the job waits instead of failing; a Stop at the equip tills nothing
    f = fake({world: flat({'-1,64,1': 'water'}), inv: [{name: 'wheat_seeds', count: 3, type: 2}], chestFail: true});
    await assert.rejects(f.run(), Cancelled);
    assert.strictEqual(f.events.filter((e) => e.startsWith('till')).length, 0);
    assert.match(f.job.t.doing, /no hoe/);
    f = fake({world: flat({'-1,64,1': 'water'}), inv: [{name: 'wooden_hoe', count: 1, type: 1}]});
    f.r.bot.equip = async (item) => { f.r.bot.heldItem = item; f.job.cancelled = true; };
    await assert.rejects(f.run(), Cancelled);
    assert.strictEqual(f.events.filter((e) => e.startsWith('till')).length, 0);
    // no water and no bucket: a clear failure naming the spot
    f = fake({world: flat(), inv: [{name: 'wooden_hoe', count: 1, type: 1}]});
    await assert.rejects(f.run(), /no water in the field: place a water source at 1 64 1/);
    // protected: nothing to farm
    f = fake({world: flat({'-1,64,1': 'water'})});
    f.r.protectedAreas = [[0, 0, 3, 3]];
    await assert.rejects(f.run(), /nothing to farm/);
    // several fields (the dashboard's wheat zones, 2026-10-16): tended in turn before the job waits
    const field2 = {x1: 10, z1: 0, x2: 13, z2: 3};
    const seeds = () => [{name: 'wooden_hoe', count: 1, type: 1}, {name: 'wheat_seeds', count: 40, type: 2}];
    w = flat({'-1,64,1': 'water', '9,64,1': 'water'});
    for (const x of [0, 10]) { w.put(x, 64, 0, 'farmland'); w.put(x, 65, 0, wheat(7)); }
    f = fake({world: w, inv: seeds(), stopAfterSleeps: 1});
    f.job.args = {...small, fields: [small, field2]};
    await assert.rejects(f.run(), Cancelled);
    assert.ok(f.calls.dig.includes('wheat 0,0') && f.calls.dig.includes('wheat 10,0'), 'both fields harvested: ' + f.calls.dig.slice(0, 8));
    assert.ok(f.events.some((e) => e === 'plant 12,2'), 'and the second one planted');
    // a dry second field: a water bucket is fetched and poured into its centre
    const fetched = [];
    f = fake({world: flat({'-1,64,1': 'water'}), inv: seeds(), stopAfterSleeps: 6, getWater: async (r, j, fs) => fetched.push(fs.length)});
    f.job.args = {...small, fields: [small, field2]};
    await assert.rejects(f.run(), Cancelled);
    assert.deepStrictEqual(fetched, [2], 'one bucket, filled outside both fields');
    assert.strictEqual(f.r.bot.blockAt(new Vec3(11, 64, 1)).name, 'water', 'poured at the centre of field 2');
    // wet only at an edge (a pond beside it): the dry centre still gets its water
    const field3 = {x1: 20, z1: 0, x2: 28, z2: 8};
    fetched.length = 0;
    f = fake({world: flat({'-1,64,1': 'water', '29,64,8': 'water'}), inv: seeds(), stopAfterSleeps: 6, getWater: async (r, j, fs) => fetched.push(fs.length)});
    f.job.args = {...small, fields: [small, field3]};
    await assert.rejects(f.run(), Cancelled);
    assert.deepStrictEqual(fetched, [2]);
    assert.strictEqual(f.r.bot.blockAt(new Vec3(24, 64, 4)).name, 'water', 'poured at the centre of field 3');
    // no water to be had: that field waits, the other goes on (one field alone still fails, as above)
    f = fake({world: flat({'-1,64,1': 'water'}), inv: seeds(), stopAfterSleeps: 2, getWater: async () => { throw new Error('no water source within 96 blocks'); }});
    f.job.args = {...small, fields: [small, field2]};
    await assert.rejects(f.run(), Cancelled);
    assert.ok(f.infos.some((t) => /field 2 left for now \(no water source/.test(t)), f.infos.join('|'));
    assert.ok(f.events.filter((e) => e.startsWith('plant')).length >= 15, 'field 1 farmed anyway');
    // no way to a field (bot3's order ended on "could not reach -234 66 -218: No path", 2026-10-16) or to its cells:
    // that field and those cells are left: the job goes on until the Stop
    const refused = [];
    f = fake({world: flat({'-1,64,1': 'water', '29,64,1': 'water'}), inv: seeds(), stopAfterSleeps: 2, noWay: (x, z) => refused.push(`${x},${z}`)});
    f.r.bot.entity.position = new Vec3(-4.5, 65, -4.5); // near field 1 (no walk to its centre), every cell out of reach
    f.job.args = {...small, fields: [small, {x1: 30, z1: 0, x2: 33, z2: 3}]};
    await assert.rejects(f.run(), Cancelled);
    assert.ok(f.infos.some((t) => /field 2 left for now \(could not reach .*No path/.test(t)), f.infos.join('|'));
    assert.ok(refused.some((c) => c === '0,0') && !f.events.length, `cell walks refused (${refused.slice(0, 4)}), nothing tilled or planted: ${f.events}`);
    // withFields: a dashboard wheat zone stands for all of them, the asked one first
    const zones = [{x1: 0, z1: 0, x2: 8, z2: 8}, {x1: 9, z1: 0, x2: 17, z2: 8}, {x1: 18, z1: 0, x2: 26, z2: 8}];
    assert.deepStrictEqual(W.withFields({x1: 17, z1: 8, x2: 9, z2: 0}, zones).fields.map((z) => z.x1), [9, 18, 0]);
    assert.deepStrictEqual(W.withFields({x1: 50, z1: 0, x2: 52, z2: 2}, zones), {x1: 50, z1: 0, x2: 52, z2: 2}, 'not a zone: one field');
    assert.deepStrictEqual(W.withFields({x1: 0, z1: 0, x2: 8, z2: 8}, zones.slice(0, 1)).fields, undefined, 'one zone: nothing to add');
    const V = require('./bots').VALIDATE;
    assert.deepStrictEqual(V.wheatfarm({x1: 0, z1: 0, x2: 3, z2: 3, fields: [field2, {x1: 3, z1: 3, x2: 0, z2: 0}]}).fields, [field2, small]);
    assert.throws(() => V.wheatfarm({...small, fields: [small, small, small, small, small]}), /fields must be a list of 1 to 4/);
    assert.throws(() => V.wheatfarm({...small, fields: [{x1: 0, z1: 0, x2: 20, z2: 0}]}), /at most 9 x 9/);
  }
  { // activation (bone meal, a bed, shears, a grave click) looks first: a Stop or a new job in that look sends no packet (Codex R5-1)
    const {guardDigs, BotRunner} = require('./bots');
    const EventEmitter = require('node:events');
    const {Vec3} = require('vec3');
    const rig = () => {
      let release = () => {}; const packets = [];
      const bot = Object.assign(new EventEmitter(), {
        lookAt: () => new Promise((res) => { release = res; }),
        entity: {position: new Vec3(0, 64, 3)}, pathfinder: {stop() {}, setGoal() {}, isMining: () => false, isBuilding: () => false},
        equip: async () => {}, dig: async () => {}, placeBlock: async () => {},
      });
      bot.activateBlock = async (b) => { await bot.lookAt(b.position); packets.push('block_place'); }; // the native order: look, then packet
      bot.activateEntity = async () => { await bot.lookAt(new Vec3(0, 0, 0)); packets.push('use_entity'); };
      const runner = Object.assign(Object.create(BotRunner.prototype), {bot, current: {cancelled: false}, protectedAreas: []});
      guardDigs(runner, bot);
      return {bot, runner, packets, release: () => release()};
    };
    const sapling = () => ({position: new Vec3(1, 65, 1)});
    for (const [name, call] of [['activateBlock', (x) => x.bot.activateBlock(sapling())], ['activateEntity', (x) => x.bot.activateEntity({})]]) {
      let x = rig(), p = call(x);
      x.release(); await p;
      assert.strictEqual(x.packets.length, 1, `${name}: untouched, the packet goes ahead`);
      for (const [how, act] of [
        ['Stop, pump clears the job', (q) => { q.runner.cancel(); q.runner.current = null; }],
        ['Stop, then a new job', (q) => { q.runner.cancel(); q.runner.current = {cancelled: false}; }],
      ]) {
        x = rig(); p = call(x); act(x); x.release();
        await assert.rejects(p, /Activating aborted/, `${name} after: ${how}`);
        assert.deepStrictEqual(x.packets, [], `${name} packet after: ${how}`);
      }
      x = rig(); x.runner.current.cancelled = true;
      await assert.rejects(call(x), /Activating aborted/, `${name} for a job stopped before the call`);
    }
    // the grave click writes its own packets: a Stop during its look sends neither
    const {JOBS, Cancelled} = require('./bots');
    const writes = []; let release2 = () => {}, job2;
    const slots = new Array(46).fill(null);
    const bot2 = {
      entities: {1: {id: 1, name: 'armor_stand', type: 'other', position: new Vec3(0, 65, 0), height: 2}}, game: {dimension: 'overworld'}, entity: {position: new Vec3(0, 64, 0)},
      inventory: {slots, items: () => []}, pathfinder: {goto: async () => {}, setGoal() {}, stop() {}}, setControlState() {},
      lookAt: () => new Promise((res) => { release2 = res; }), _client: {write: (packet, p) => writes.push(p.mouse)}, equip: async () => {},
    };
    const r2 = {bot: bot2, world: {hostilesNear: () => []}, combat: {busy: false, epoch: 0}, emit() {}, protectedAreas: [], supplyChest: null};
    job2 = {t: {}, cancelled: false, type: 'grave', args: {x: 0, y: 64, z: 0}};
    const gp = JOBS.grave(r2, job2);
    while (release2.toString() === '() => {}') await new Promise((res) => setTimeout(res, 20)); // until the click's look is pending
    job2.cancelled = true; release2();
    await assert.rejects(gp, Cancelled);
    assert.deepStrictEqual(writes, [], 'no use_entity packet after a Stop');
  }
  { // a treefarm walk digs natural ground inside the farm box only: no log, stripped log, leaves, or anything outside (Codex R5-2)
    const {safeMovements, guardDigs, BotRunner, NATURAL, JOBS} = require('./bots');
    const {Movements} = require('mineflayer-pathfinder');
    const md = require('minecraft-data')('26.1');
    const {Vec3} = require('vec3');
    const blocks = new Map();
    const box = {x1: 10, z1: 10, x2: 12, z2: 12};
    for (const [i, n] of ['oak_log', 'stripped_oak_log', 'oak_leaves', 'stone', 'dirt'].entries()) { blocks.set(`${i},65,0`, n); blocks.set(`${10 + (i % 3)},65,${10 + (i % 3)}`, n); }
    const dug = [];
    const bot = {
      blockAt: (p) => { const n = blocks.get(`${p.x},${p.y},${p.z}`); return n ? {name: n, type: md.blocksByName[n].id, stateId: 1, position: p, boundingBox: 'block', getProperties: () => ({})} : {name: 'air', type: 0, position: p, boundingBox: 'empty', getProperties: () => ({})}; },
      entity: {position: new Vec3(0, 66, 3), onGround: true}, game: {dimension: 'overworld'}, entities: {}, food: 20, registry: md,
      inventory: {items: () => [{type: md.itemsByName.stone_pickaxe.id, name: 'stone_pickaxe'}], emptySlotCount: () => 30, slots: []},
      pathfinder: {goto: async () => {}, stop() {}, setGoal() {}, isMining: () => true}, tool: {equipForBlock: async () => {}},
      dig: async (b) => { dug.push(b.name); }, equip: async () => {}, placeBlock: async () => {}, stopDigging() {}, on() {}, getEquipmentDestSlot: () => 5,
    };
    const runner = Object.assign(Object.create(BotRunner.prototype), {name: 'bot5', bot, world: {hostilesNear: () => [], claim: async () => true, release() {}}, emit() {}, log() {}, protectedAreas: [], supplyChest: null, combat: {epoch: 0}, current: null, online: true, queue: []});
    guardDigs(runner, bot);
    const seen = {};
    const real = JOBS.treefarm;
    JOBS.treefarm = async (r) => { seen.digOnly = r.digOnly; seen.digBox = r.digBox; };
    runner.queue.push({id: 1, type: 'treefarm', args: box, status: 'queued'});
    await runner.pump();
    JOBS.treefarm = real;
    assert.strictEqual(seen.digOnly, NATURAL, 'a farm walk may dig natural ground only');
    assert.deepStrictEqual(seen.digBox, box, '... inside the farm box');
    assert.strictEqual(runner.digBox, null, 'released when the job ends');
    runner.digOnly = NATURAL; runner.digBox = box;
    const mv = safeMovements(bot, [], runner);
    mv.getBlock = () => ({liquid: false, canFall: false});
    for (const n of ['oak_log', 'stripped_oak_log', 'oak_leaves', 'stone']) {
      blocks.set('0,65,0', n);
      assert.ok(!mv.safeToBreak(bot.blockAt(new Vec3(0, 65, 0))), `${n} outside the farm is never planned as a dig`);
      await assert.rejects(bot.dig(bot.blockAt(new Vec3(0, 65, 0)), true), /not part of the job|outside the farm/, `${n} outside: the raw dig is refused`);
    }
    for (const [i, n] of ['oak_log', 'stripped_oak_log', 'oak_leaves'].entries()) {
      blocks.set(`${10 + i},65,${10 + i}`, n);
      assert.ok(!mv.safeToBreak(bot.blockAt(new Vec3(10 + i, 65, 10 + i))), `${n} inside the farm is not dug by a walk either`);
      await assert.rejects(bot.dig(bot.blockAt(new Vec3(10 + i, 65, 10 + i)), true), /not part of the job/);
    }
    blocks.set('11,65,11', 'dirt');
    assert.ok(mv.safeToBreak(bot.blockAt(new Vec3(11, 65, 11))), 'natural ground inside the farm may still be dug');
    await bot.dig(bot.blockAt(new Vec3(11, 65, 11)), true);
    assert.deepStrictEqual(dug, ['dirt']);
    // digInside: a box with a height keeps the walk out of the roof above a fill (bot51, sandbox 2026-10-20)
    assert.strictEqual(VALIDATE.schematic({file: 'fill-1.litematic', origin: {x: 0, y: 0, z: 0}, tight: true, digInside: true}).digInside, true);
    runner.digOnly = null; runner.digBox = {x1: 5, x2: 15, y1: 50, y2: 60, z1: 5, z2: 15};
    blocks.set('11,61,11', 'stone'); blocks.set('11,58,11', 'stone');
    assert.deepStrictEqual([mv.safeToBreak(bot.blockAt(new Vec3(11, 61, 11))), mv.safeToBreak(bot.blockAt(new Vec3(11, 58, 11)))], [false, true], 'the roof above the box no, the fill inside yes');
  }
  console.log('ok');
})();

// seal job: walls over the cave openings in the side faces of a box (fake world)
(async () => {
  const S = require('./seal');
  const {Vec3} = require('vec3');
  const {Cancelled} = require('./bots');
  assert.deepStrictEqual(VALIDATE.seal({x1: -274, z1: -205, x2: -293, z2: -224, y1: 70, y2: -20}), {x1: -293, z1: -224, x2: -274, z2: -205, y1: -20, y2: 70}, 'corners are normalised');
  assert.throws(() => VALIDATE.seal({x1: 0, z1: 0, x2: 24, z2: 5, y1: 0, y2: 10}), /at most 24/);
  assert.throws(() => VALIDATE.seal({x1: 0, z1: 0, x2: 5, z2: 5, y1: -60, y2: 100}), /at most 160 blocks high/);
  assert.throws(() => VALIDATE.seal({x1: 0, z1: 0, x2: 1, z2: 5, y1: 0, y2: 10}), /at least 3/);
  assert.throws(() => VALIDATE.seal({x1: 0, z1: 0, x2: 5, z2: 5, y1: -70, y2: 0}), /y must be/);
  // The box 0..8 x 0..8, y 0..3: solid rock around a hollow, a cave tunnel into its west wall at z 4 (y 0..1),
  // an air cell with rock outside at (0,0,2), water on the east wall, an air cell open to grass at (8,2,6).
  const box = {x1: 0, z1: 0, x2: 8, z2: 8, y1: 0, y2: 3};
  const world = (extra = {}) => {
    const m = new Map(Object.entries({'0,0,4': 'air', '0,1,4': 'air', '-1,0,4': 'air', '-2,0,4': 'air', '-1,1,4': 'air', '0,0,2': 'air', '8,1,2': 'water', '8,2,6': 'cave_air', '9,2,6': 'short_grass', ...extra}));
    for (let x = 1; x <= 7; x++) for (let z = 1; z <= 7; z++) for (let y = 0; y <= 3; y++) m.set(`${x},${y},${z}`, 'air');
    return m;
  };
  const SOFT = /^(air|cave_air|short_grass|torch)$/;
  const blockOf = (m, x, y, z) => {
    if (y < 0 && x >= 0 && x <= 8 && z >= 0 && z <= 8 || y < -1) return {name: 'stone', boundingBox: 'block', position: new Vec3(x, y, z)};
    const n = m.get(`${x},${y},${z}`) ?? 'stone';
    return {name: n, boundingBox: SOFT.test(n) && !/^(air|cave_air)$/.test(n) || /air|water/.test(n) ? 'empty' : 'block', position: new Vec3(x, y, z)};
  };
  const kindAt = (m) => (x, y, z) => S.kindOf(blockOf(m, x, y, z));
  { // scan: only boundary air cells with a non-solid block just outside; fluids left alone; unloaded cells counted
    const m = world();
    const r = S.scan(box, kindAt(m));
    assert.deepStrictEqual(r.walls.map((c) => `${c.x},${c.y},${c.z}`).sort(), ['0,0,4', '0,1,4', '8,2,6']);
    assert.deepStrictEqual([r.fluid, r.unloaded, r.skipped], [1, 0, 0]);
    assert.strictEqual(S.scan(box, kindAt(m), (x, y, z) => z === 4).walls.length, 1, 'skipped cells are not walls');
    assert.strictEqual(S.scan(box, kindAt(m), (x, y, z) => z === 4).skipped, 2);
    const sky = S.scan(box, kindAt(m), () => false, (x, y, z) => z !== 4);
    assert.deepStrictEqual([sky.walls.length, sky.sky], [1, 2], 'openings without a roof are counted, not walled');
    assert.strictEqual(S.scan(box, (x, y, z) => (x === 0 && y === 0 && z === 4 ? null : kindAt(m)(x, y, z))).unloaded, 1);
    assert.strictEqual(S.scan({...box, x1: -9, x2: 17, z1: -9, z2: 17}, kindAt(m)).walls.length, 0, 'no air on the faces of a bigger box except where it meets the hollow');
    // the top and bottom faces are never walled: the shaft stays open
    m.set('4,3,4', 'air'); m.set('4,4,4', 'air');
    assert.strictEqual(S.scan(box, kindAt(m)).walls.length, 3);
    const spot = S.standSpot({x: 0, y: 0, z: 4}, box, kindAt(world()));
    assert.ok(spot && spot.x >= 1 && Math.abs(spot.z - 4) <= 3 && spot.y === 0, 'stands inside, off the wall cell');
    assert.strictEqual(S.standSpot({x: 0, y: 0, z: 4}, box, (x, y, z) => 'solid') , null, 'no room to stand');
    const rf = S.refFace({x: 0, y: 0, z: 4}, kindAt(world()), new Vec3(2, 1.6, 4));
    assert.deepStrictEqual([rf.pos.x + rf.face.x, rf.pos.y + rf.face.y, rf.pos.z + rf.face.z], [0, 0, 4], 'the face points from the held block into the cell');
    assert.strictEqual(S.refFace({x: 0, y: 0, z: 4}, kindAt(world()), new Vec3(40, 1.6, 4)), null, 'out of reach');
  }
  const fake = ({m = world(), items = [['cobblestone', 64]], protectedAreas = [], supplyChest = null, stopAt = null, reach = true} = {}) => {
    const inv = items.map(([name, count]) => ({name, count}));
    const mv = {scafoldingBlocks: [1, 2]};
    const log = {placed: [], dug: 0, withdraw: [], walks: 0};
    const job = {t: {}, cancelled: false, args: box};
    const bot = {game: {dimension: 'overworld'}, entity: {position: new Vec3(4, 0, 4)}, pathfinder: {movements: mv}, inventory: {items: () => inv}, heldItem: null,
      registry: {blocksByName: {torch: {id: 5}, wall_torch: {id: 6}}},
      blockAt: (v) => blockOf(m, v.x, v.y, v.z),
      findBlock: () => [...m].some(([k, n]) => n === 'torch' && k.split(',').every((c, i) => Math.abs(Number(c) - [4, 0, 4][i]) <= 12)) || null,
      dig: async () => { log.dug++; },
      equip: async (it) => { bot.heldItem = it; if (stopAt === 'equip') job.cancelled = true; },
      placeBlock: async (ref, face) => { const t = ref.position.plus(face); log.placed.push(`${bot.heldItem.name}@${t.x},${t.y},${t.z}`); m.set(`${t.x},${t.y},${t.z}`, bot.heldItem.name); }};
    const r = {bot, protectedAreas, supplyChest, name: 'bot11', world: null, emit: (k, t) => log.walks = log.walks};
    const goNear = async (rr, jj, x, y, z, d, opts = {}) => { if (!reach && opts.goal) throw new Error(`could not reach ${x} ${y} ${z}`); if (opts.goal) bot.entity.position = new Vec3(x + 0.5, y, z + 0.5); };
    const guard = (j) => { if (j.cancelled) throw new Cancelled('stopped'); };
    const withdraw = async (rr, jj, item, count) => { log.withdraw.push([item, count]); inv.push({name: item, count}); };
    const seal = S.makeSeal({goNear, guard, sleep: async () => {}, goals: {GoalBlock: class {}}, withdraw, skipMs: 0});
    return {seal, r, job, m, log, mv, inv};
  };
  let f = fake();
  await f.seal(f.r, f.job);
  assert.deepStrictEqual(f.log.placed.filter((p) => p.startsWith('cobblestone')).sort(), ['cobblestone@0,0,4', 'cobblestone@0,1,4', 'cobblestone@8,2,6']);
  assert.strictEqual(f.log.dug, 0, 'nothing is dug');
  assert.deepStrictEqual([f.mv.scafoldingBlocks, f.r.digOnly], [[1, 2], undefined], 'pathfinder settings come back');
  assert.match(f.job.progress, /sealed 3\/3/);
  assert.ok(!f.job.noop);
  const again = {t: {}, cancelled: false, args: box};
  await f.seal(f.r, again);
  assert.strictEqual(again.noop, true, 'a second run has nothing to do');
  f = fake({items: [['cobblestone', 64], ['torch', 4]]});
  await f.seal(f.r, f.job);
  assert.strictEqual(f.log.placed.filter((p) => p.startsWith('torch')).length, 1, 'one torch while none shines within reach');
  const lit = [...f.m].filter(([, n]) => n === 'torch').map(([k]) => k);
  assert.ok(lit.length === 1 && ['1,0,4', '1,1,4', '7,2,6'].includes(lit[0]), `on the inside face of a new wall: ${lit}`);
  f = fake({items: [['dirt', 5]]}); // dirt will do, and a missing material is fetched
  await f.seal(f.r, f.job);
  assert.ok(f.log.placed.every((p) => p.startsWith('dirt')));
  f = fake({items: [['dirt', 1], ['cobbled_deepslate', 9]]});
  await f.seal(f.r, f.job);
  assert.ok(f.log.placed[0].startsWith('cobbled_deepslate'), 'cobblestone, then cobbled deepslate, then dirt');
  f = fake({items: [], supplyChest: {x: 50, y: 0, z: 50}});
  await f.seal(f.r, f.job);
  assert.deepStrictEqual(f.log.withdraw[0], ['stone_bricks', 3], 'fetches what the openings need, bricks first');
  f = fake({items: [['cobblestone', 9], ['stone_bricks', 9]]});
  await f.seal(f.r, f.job);
  assert.ok(f.log.placed.length && f.log.placed.every((p) => p.startsWith('stone_bricks')), 'stone bricks before cobblestone');
  f = fake({items: []});
  await assert.rejects(f.seal(f.r, f.job), /out of wall blocks/);
  assert.deepStrictEqual(f.mv.scafoldingBlocks, [1, 2], 'restored after a failure too');
  f = fake({protectedAreas: [[-5, 3, 20, 5]]}); // z 3..5 protected: the two west walls stay open
  await f.seal(f.r, f.job);
  assert.deepStrictEqual(f.log.placed, ['cobblestone@8,2,6']);
  f = fake({stopAt: 'equip'});
  await assert.rejects(f.seal(f.r, f.job), Cancelled);
  assert.strictEqual(f.log.placed.length, 0, 'a Stop during the equip places nothing');
  f = fake({reach: false}); // unreachable: each cell is tried twice, then the job says what is left
  await assert.rejects(f.seal(f.r, f.job), /0 walls placed, 3 openings left/);
  f = fake({m: world({'0,2,4': 'air', '-1,2,4': 'air'})});
  f.r.supplyChest = {x: 1, y: 2, z: 4}; // the cell beside the chest is never walled
  f.inv.push({name: 'cobblestone', count: 64});
  await f.seal(f.r, f.job);
  assert.ok(!f.log.placed.includes('cobblestone@0,2,4'), 'nothing next to the supply chest');
  f = fake({m: world({'0,2,5': 'red_bed'})}); // a bed in reach of (0,1,4)/(0,2,4)
  await f.seal(f.r, f.job);
  assert.ok(!f.log.placed.some((p) => /@0,1,4$/.test(p)), 'no wall beside a bed');
  console.log('ok');
})();

{ // zones (places with a box), the storage layout and the chest index; all plain objects
  const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
  const P = require('./places'), pc = require('./plan-config'), L = require('./storage-layout');
  const {WorldModel} = require('./world');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zones-'));
  const pl = new P.Places(dir);
  // a point place still works; a zone needs a box, is normalised and capped
  assert.strictEqual(pl.set({name: 'Home', kind: 'home', x: 1, y: 64, z: 2}).box, undefined);
  assert.throws(() => pl.set({name: 'Z', kind: 'shaft'}), /needs a box/);
  assert.throws(() => pl.set({name: 'Z', kind: 'shaft', box: {x1: 0, x2: 70, z1: 0, z2: 3, y1: 0, y2: 3}}), /at most 64/);
  const z = pl.set({name: 'Z', kind: 'storage', box: {x1: 5, x2: 1, z1: 9, z2: 7, y1: 60, y2: 58}});
  assert.deepStrictEqual(z.box, {x1: 1, y1: 58, z1: 7, x2: 5, y2: 60, z2: 9});
  assert.deepStrictEqual([z.x, z.y, z.z], [3, 59, 8], 'the point is the centre');
  assert.deepStrictEqual(new P.Places(dir).zone('storage').box, z.box, 'survives a restart');
  // seeding only on a first start; zoneBox reads the zone of a kind, else the fallback (BASE follows it)
  const fresh = new P.Places(fs.mkdtempSync(path.join(os.tmpdir(), 'zones-')));
  fresh.seed(pc.seedZones());
  assert.deepStrictEqual(fresh.list.map((p) => p.kind).sort(), ['base', 'protected', 'shaft', 'storage', 'storage', 'treefarm', 'wheat']);
  const n = fresh.list.length;
  fresh.seed(pc.seedZones());
  assert.strictEqual(fresh.list.length, n, 'seeded once');
  assert.deepStrictEqual(P.protectedBoxes(fresh.list), [[-265, -221, -248, -212, 57, 61]], 'the hall walls are protected, with their height');
  const was = {...pc.BASE.shaft};
  P.use(fresh);
  assert.deepStrictEqual(pc.BASE.shaft, was, 'seeded zones equal the shipped geometry');
  fresh.set({...fresh.zone('shaft'), box: {x1: -300, x2: -290, z1: -10, z2: 0, y1: -59, y2: 80}});
  assert.deepStrictEqual(pc.BASE.shaft, {x1: -300, z1: -10, x2: -290, z2: 0}, 'moving the zone moves the work');
  assert.strictEqual(pc.OBJECTIVES.find((o) => o.id === 'shaft-to-ore').roles[0].jobs[0][1].x1, -300);
  assert.ok(P.inZone('storage', -260, 59, -217) && !P.inZone('storage', -260, 70, -217));
  // jobs take zone: "<name>"
  assert.deepStrictEqual(VALIDATE.treefarm({zone: 'Tree farm'}), {x1: -262, z1: -238, x2: -248, z2: -224});
  assert.deepStrictEqual(VALIDATE.shaft({zone: 'Shaft'}), {x1: -300, z1: -10, x2: -290, z2: 0, top: 80, bottom: -59});
  assert.deepStrictEqual(VALIDATE.excavate({zone: 'Storage room'}), {x1: -272, y1: 58, z1: -219, x2: -266, y2: 60, z2: -213});
  assert.throws(() => VALIDATE.wheatfarm({zone: 'Nope'}), /no zone called Nope/);
  P.use(null);
  assert.deepStrictEqual(pc.BASE.shaft, was, 'no zones: the shipped geometry');
  assert.ok(pc.OBJECTIVES.some((o) => o.id === 'file-storage' && o.needs.includes('storage-room')));
  // layout: 56 distinct double-chest cells in 10 contiguous category runs
  assert.strictEqual(L.SLOTS.length, 56);
  assert.strictEqual(new Set(L.SLOTS.map(L.keyOf)).size, 56);
  assert.strictEqual(L.LAYOUT.reduce((s, [, k]) => s + k, 0), 56);
  assert.ok(L.SLOTS.every((s) => s.x >= -263 && s.x <= -251 && s.stand.z === (s.z <= -217 ? -218 : -215)));
  assert.ok(L.LAYOUT.every(([c, k]) => L.chestsFor(c).length === k));
  assert.deepStrictEqual(['iron_ingot', 'raw_iron', 'oak_log', 'cobblestone', 'bone', 'iron_pickaxe', 'wheat_seeds', 'redstone', 'stone_bricks', 'dandelion', 'sand'].map((i) => L.categoryOf(i)),
    ['ore', 'ore', 'wood', 'stone', 'mobs', 'tools_gear', 'farm_food', 'redstone', 'build', 'misc', 'dirt_sand']);
  assert.strictEqual(L.categoryOf('bread', (n) => n === 'bread'), 'farm_food');
  // the index: persisted, searched; withdraw order = holders (nearest first), the category run, the wall
  let t = 1000;
  const w = new WorldModel({now: () => t});
  w.persistChests(path.join(dir, 'chests.json'));
  w.noteChest('-263,58,-219', {iron_ingot: 5, coal: 2}, 20);
  w.noteChest('-251,59,-214', {iron_ingot: 9}, 0);
  t = 61000;
  const hit = w.findItems('iron');
  assert.strictEqual(hit[0].total, 14);
  assert.deepStrictEqual(hit[0].where.map((x) => [x.x, x.count, x.ageS]), [[-251, 9, 60], [-263, 5, 60]]);
  assert.deepStrictEqual(w.findItems('nothing'), []);
  const order = L.withdrawOrder({item: 'iron_ingot', match: (n) => n === 'iron_ingot', chests: w.chests, wall: pc.BASE.roomChests, exists: () => true, from: {x: -250, y: 58, z: -214}});
  assert.deepStrictEqual(order.slice(0, 2).map(L.keyOf), ['-251,59,-214', '-263,58,-219'], 'holders first, nearest first');
  const miscKeys = L.BY_CAT.misc.map(L.keyOf);
  assert.ok(miscKeys.every((k) => order.map(L.keyOf).includes(k)), 'the misc overflow chests are searched too (R7-5)');
  assert.ok(order.length < 2 + 3 + 4 + pc.BASE.roomChests.length + 1, 'holders, the ore run, misc, the wall: never all 64');
  assert.strictEqual(L.keyOf(L.order('ore', ['iron_ingot'], w.chests)[0]), '-263,58,-219');
  w.noteChest('-263,58,-219', {coal: 2}, 20); // flush path: the debounce timer is unref'd, so write now via a second instance
  const w2 = new WorldModel();
  fs.writeFileSync(path.join(dir, 'chests.json'), JSON.stringify(Object.fromEntries(w.chests)));
  w2.persistChests(path.join(dir, 'chests.json'));
  assert.strictEqual(w2.chests.get('-251,59,-214').items.iron_ingot, 9, 'reloads');
  assert.ok(require('./agentauth').agentEndpoint('GET', '/api/storage/find'));
}
// ---- Codex round 6 ----
(async () => {
  const {WorldModel} = require('./world');
  const {Vec3} = require('vec3');
  { // R6-1: another bot's retained stair steps are reserved wherever a walk digs; own strip bounds the dig
    const w = new WorldModel({now: () => 0});
    w.claim('bot1', 'shaft:0,60,0');
    w.claim('bot1', 'shaftend:2,58,2');
    assert.strictEqual(w.stepHeldByOther('bot2', 0, 60, 0), true, 'layer 0 keeps ring cell 0');
    assert.strictEqual(w.stepHeldByOther('bot2', 1, 59, 0), true, 'layer 1 keeps ring cell 1');
    assert.strictEqual(w.stepHeldByOther('bot2', 1, 60, 0), false, 'other cells of the strip are not steps');
    assert.strictEqual(w.stepHeldByOther('bot2', 1, 57, 0), false, 'below the shaft');
    assert.strictEqual(w.stepHeldByOther('bot1', 0, 60, 0), false, 'own steps are the job\'s keepCells');
    w.release('bot1', 'shaft:0,60,0');
    assert.strictEqual(w.stepHeldByOther('bot2', 0, 60, 0), false, 'released with the job');
    const runner = new BotRunner('bot2', {host: 'x', port: 1, log: () => {}, world: w, onEvent: () => {}});
    w.claim('bot1', 'shaft:0,60,0');
    assert.strictEqual(runner.reserved(0, 60, 0), true, 'BotRunner.reserved consults the shared claims');
    assert.strictEqual(runner.reserved(5, 60, 0), false);
  }
  { // R6-4: stock observations belong to their chest
    const w = new WorldModel({now: () => 0});
    const base = {x: -271, y: 66, z: -214}, supply = {x: -37, y: 65, z: -200};
    w.noteStock('bot1', {coal: 0}, 3, base);
    w.noteStock('bot2', {coal: 40}, 3, supply);
    assert.strictEqual(w.stockAt(base).items.coal, 0, 'the supply chest does not stand for the base chest');
    assert.strictEqual(w.stockAt(supply).items.coal, 40);
    assert.strictEqual(w.stockAt({x: 1, y: 2, z: 3}), null, 'a chest nobody counted');
    assert.deepStrictEqual(w.snapshot().stock.chest, supply, 'the dashboard still shows the latest');
  }
  { // R6-5: a restart keeps the whole chain behind the first long job
    const {tailFrom} = require('./bots');
    const chain = ['withdraw', 'excavate', 'withdraw', 'craft', 'place', 'place'].map((type) => ({type}));
    assert.deepStrictEqual(tailFrom(chain).map((j) => j.type), ['excavate', 'withdraw', 'craft', 'place', 'place']);
    assert.deepStrictEqual(tailFrom([{type: 'craft'}, {type: 'say'}]), [], 'no long job: nothing to bring back');
  }
  { // R6-6: Stop reaches the plan as its own signal, not as a clean finish
    const {stoppedSince} = require('./plan');
    assert.strictEqual(stoppedSince({stoppedAgoS: 5}, 1000, 20000), true);
    assert.strictEqual(stoppedSince({stoppedAgoS: 50}, 1000, 20000), false, 'a stop before the chain was given');
    assert.strictEqual(stoppedSince({stoppedAgoS: null}, 1000, 20000), false);
    const r = new BotRunner('bot1', {host: 'x', port: 1, log: () => {}, world: null, onEvent: () => {}});
    assert.strictEqual(r.snapshot().stoppedAgoS, null);
    r.enqueue('stop');
    assert.ok(r.snapshot().stoppedAgoS <= 1);
    const {Plan} = require('./plan');
    const {IDLE_MS} = require('./keeper');
    let now = 1e6;
    const snap = (o = {}) => ({online: true, dead: false, job: null, queue: [], inventory: [], lastError: '', lastErrorAgoS: null, ...o});
    const bot = {name: 'bot11', sent: [], working: false, stopped: null, snapshot() { return snap({job: this.working ? {type: 'excavate', runningS: 5} : null, stoppedAgoS: this.stopped === null ? null : Math.round((now - this.stopped) / 1000)}); }, enqueue(type, args) { this.sent.push(type); this.working = true; }};
    const objectives = [{id: 'room', label: 'room', needs: [], roles: [{count: 1, jobs: [['excavate', {}]]}]}];
    const plan = new Plan({runners: new Map([['bot11', bot]]), world: new WorldModel({now: () => now}), objectives, roster: ['bot11'], chest: {x: 1, y: 2, z: 3}, now: () => now});
    plan.setEnabled(true);
    plan.tick(); now += IDLE_MS; plan.tick();
    assert.strictEqual(bot.sent.length, 1);
    now += 6000; plan.tick(); // seen busy
    bot.working = false; bot.stopped = now; now += 6000; // Stop: idle again, no error
    plan.tick();
    assert.strictEqual(plan.completed.has('room'), false, 'a stopped chain does not close the objective');
    assert.strictEqual([...plan.results.values()].length, 0);
    now += IDLE_MS; plan.tick(); now += IDLE_MS; plan.tick();
    assert.strictEqual(bot.sent.length, 2, 'the slot is open again: the next idle bot gets the chain');
  }
  { // owner request: the plan stays on across restarts
    const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
    const {Plan} = require('./plan');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcbots-planon-')), 'plan.json');
    const mk = () => new Plan({runners: new Map(), world: new WorldModel(), objectives: [{id: 'a', label: 'a', needs: [], roles: []}], roster: [], chest: null, file});
    const p = mk();
    assert.strictEqual(p.enabled, false);
    p.setEnabled(true);
    assert.strictEqual(mk().enabled, true, 'restored on start');
    p.setEnabled(false);
    assert.strictEqual(mk().enabled, false, 'Stop all is remembered too');
  }
  { // 2026-10-12: two shaft strips "finished" 1-3 s after a deploy, 20-30 layers short, and the parked shaft stalled the plan
    const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
    const {Plan, MIN_HOLD_MS} = require('./plan');
    const {IDLE_MS} = require('./keeper');
    const HOUR = 3600 * 1000;
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcbots-planrestart-')), 'plan.json');
    let now = 1e6, bottom = 'stone';
    const snap = (o = {}) => ({online: true, dead: false, job: null, queue: [], inventory: [], lastError: '', lastErrorAgoS: null, ...o});
    const bot = {name: 'bot11', sent: [], working: false, online: true, snapshot() { return snap({online: this.online, job: this.working ? {type: 'shaft', runningS: 5} : null}); }, enqueue(type) { this.sent.push(type); this.working = true; }};
    const objectives = [
      {id: 'shaft', label: 'shaft', needs: [], onBlocked: 'park', roles: [{count: 1, jobs: [['shaft', {}]]}], done: () => bottom === 'air'},
      {id: 'later', label: 'later', needs: ['shaft'], onBlocked: 'skip', roles: [{count: 1, jobs: [['goto', {}]]}]},
    ];
    const mk = () => new Plan({runners: new Map([['bot11', bot]]), world: new WorldModel({now: () => now}), objectives, roster: ['bot11'], chest: {x: 1, y: 2, z: 3}, file, now: () => now});
    let plan = mk();
    plan.setEnabled(true);
    plan.tick(); now += IDLE_MS; plan.tick();
    assert.strictEqual(bot.sent.length, 1);
    now += 6000; plan.tick(); // seen busy
    // the deploy: a new hub, and the bot is online a moment before its job is resumed
    plan = mk();
    bot.working = false;
    bot.online = false;
    plan.tick(); // the new hub; the bot still logs in
    bot.online = true;
    now += MIN_HOLD_MS; plan.tick();
    bot.working = true;
    now += 1000; plan.tick();
    assert.strictEqual(plan.results.size, 0, 'a bot idle for a moment after a restart has not finished its chain');
    // the chain ends without an error, but the shaft bottom is still stone: the strip goes out again, as a failure
    bot.working = false;
    now += IDLE_MS; plan.tick(); now += IDLE_MS; plan.tick();
    assert.strictEqual(plan.completed.has('shaft'), false, 'every slot says done, the world says no');
    assert.strictEqual(plan.fails.get('shaft'), 1);
    now += 11 * 60 * 1000; plan.tick(); now += IDLE_MS; plan.tick();
    assert.strictEqual(bot.sent.length, 2, 'the strip is dug again after the wait');
    bottom = 'air';
    now += 6000; plan.tick();
    assert.strictEqual(plan.completed.has('shaft'), true, 'the world says done');
    // a parked step is tried again after an hour instead of stalling the plan for good
    const file2 = path.join(path.dirname(file), 'plan2.json');
    bottom = 'stone';
    const p2 = new Plan({runners: new Map([['bot11', bot]]), world: new WorldModel({now: () => now}), objectives, roster: ['bot11'], chest: {x: 1, y: 2, z: 3}, file: file2, now: () => now});
    p2.setEnabled(true);
    p2.fails.set('shaft', 3);
    p2.tick();
    assert.deepStrictEqual(p2.state().parked.map((o) => o.id), ['shaft']);
    now += HOUR - 1000; p2.tick();
    assert.strictEqual(p2.blocked.has('shaft'), true, 'parked within the hour');
    now += 2000; p2.tick();
    assert.deepStrictEqual([p2.blocked.has('shaft'), p2.fails.get('shaft') ?? 0, p2.state().current?.id], [false, 0, 'shaft'], 'tried again after the hour');
    // a block saved before its time was kept (the shaft of 2026-10-11) is tried again at once
    fs.writeFileSync(file2, JSON.stringify({enabled: true, completed: [], skipped: [], fails: {shaft: 3}, blocked: {shaft: '3 chains failed'}, assigned: {}, results: {}}));
    const p3 = new Plan({runners: new Map([['bot11', bot]]), world: new WorldModel({now: () => now}), objectives, roster: ['bot11'], chest: {x: 1, y: 2, z: 3}, file: file2, now: () => now});
    p3.tick();
    assert.strictEqual(p3.blocked.has('shaft'), false);
    // a step skipped by its block (nothing needs it) stays skipped
    const p4 = new Plan({runners: new Map([['bot11', bot]]), world: new WorldModel({now: () => now}), objectives: objectives.slice(1).map((o) => ({...o, needs: []})), roster: ['bot11'], chest: {x: 1, y: 2, z: 3}, now: () => now});
    p4.setEnabled(true);
    p4.fails.set('later', 3);
    p4.tick(); now += 2 * HOUR; p4.tick();
    assert.strictEqual(p4.skipped.has('later'), true, 'only parked steps come back');
  }
  { // 2026-10-12: strip 3 kept failing while strips 1 and 2 stood "done" 30 layers short; once every strip has ended, the done ones go out again too
    const {Plan} = require('./plan');
    const {IDLE_MS} = require('./keeper');
    let now = 1e6;
    const snap = (o = {}) => ({online: true, dead: false, job: null, queue: [], inventory: [], lastError: '', lastErrorAgoS: null, ...o});
    const fake = (name) => ({name, sent: [], working: false, err: '', snapshot() { return snap({job: this.working ? {type: 'shaft', runningS: 5} : null, lastError: this.err, lastErrorAgoS: this.err ? 1 : null}); }, enqueue(type) { this.sent.push(type); this.working = true; }});
    const bots = ['bot11', 'bot12'].map(fake);
    const objectives = [{id: 'shaft', label: 'shaft', needs: [], onBlocked: 'park', roles: [{count: 2, jobs: [['shaft', {}]]}], done: () => false}];
    const plan = new Plan({runners: new Map(bots.map((b) => [b.name, b])), world: new WorldModel({now: () => now}), objectives, roster: ['bot11', 'bot12'], chest: {x: 1, y: 2, z: 3}, now: () => now});
    plan.setEnabled(true);
    plan.tick(); now += IDLE_MS; plan.tick();
    now += 6000; plan.tick(); // both seen busy
    bots[0].working = false; // strip 1 "finishes"
    bots[1].working = false;
    bots[1].err = 'the shaft reached y -54 but 2 blocks were left'; // strip 3 fails
    now += 6000; plan.tick(); now += IDLE_MS; plan.tick();
    assert.strictEqual(plan.results.size, 0, 'the finished strip is open again: the shaft is not done');
    assert.strictEqual(plan.fails.get('shaft'), 2, 'the failure and the recheck');
    bots[1].err = '';
    now += 11 * 60 * 1000; plan.tick(); now += IDLE_MS; plan.tick();
    assert.deepStrictEqual(bots.map((b) => b.sent.length), [2, 2], 'both strips are dug again');
  }
  { // Codex R8-1: a bot waiting for its slot's retry is not put on the farm: its farm job would hold that strip for good
    const {Plan} = require('./plan');
    const {IDLE_MS} = require('./keeper');
    let now = 1e6;
    const snap = (o = {}) => ({online: true, dead: false, job: null, queue: [], inventory: [], lastError: '', lastErrorAgoS: null, ...o});
    const fake = (name) => ({name, sent: [], job: null, err: '', snapshot() { return snap({job: this.job, lastError: this.err, lastErrorAgoS: this.err ? 1 : null}); }, enqueue(type) { this.sent.push(type); this.job = {type, runningS: 0}; }});
    const [a1, b2, c3] = ['a1', 'b2', 'c3'].map(fake);
    const running = (ctx, type, s) => [...ctx.snaps.values()].some((x) => x?.job?.type === type && x.job.runningS >= s);
    const objectives = [
      {id: 'farm', label: 'farm', needs: [], onBlocked: 'skip', standing: 'wheatfarm', roles: [{count: 1, jobs: [['wheatfarm', {}]]}], done: (ctx) => running(ctx, 'wheatfarm', 120)},
      {id: 'shaft', label: 'shaft', needs: ['farm'], onBlocked: 'park', roles: [{count: 2, jobs: [['shaft', {}]]}], done: () => false},
    ];
    const plan = new Plan({runners: new Map([a1, b2, c3].map((b) => [b.name, b])), world: new WorldModel({now: () => now}), objectives, roster: ['a1', 'b2', 'c3'], chest: {x: 1, y: 2, z: 3}, now: () => now});
    plan.setEnabled(true);
    plan.tick(); now += IDLE_MS; plan.tick();
    a1.job.runningS = 200;
    now += 6000; plan.tick(); now += IDLE_MS; plan.tick();
    assert.deepStrictEqual([a1, b2, c3].map((b) => b.sent), [['wheatfarm'], ['shaft'], ['shaft']]);
    now += 6000; plan.tick(); // the strips are seen busy
    c3.job = null; // c3's strip fails and waits for its retry
    c3.err = 'the shaft reached y -54 but 2 blocks were left';
    a1.job = {type: 'mine', runningS: 5}; // the owner took the farmer for something else
    now += 6000; plan.tick(); now += IDLE_MS; plan.tick(); now += IDLE_MS; plan.tick();
    assert.ok(!c3.sent.includes('wheatfarm'), 'c3 holds a strip waiting for its retry');
    c3.err = '';
    now += 11 * 60 * 1000; plan.tick(); now += IDLE_MS; plan.tick();
    assert.deepStrictEqual(c3.sent, ['shaft', 'shaft'], 'c3 digs its strip again after the wait');
  }
  { // 2026-10-12: the wheat farm counted as done after 2 min, then nobody farmed and the chest had no bread for days
    const {Plan} = require('./plan');
    const {IDLE_MS} = require('./keeper');
    let now = 1e6;
    const snap = (o = {}) => ({online: true, dead: false, job: null, queue: [], inventory: [], lastError: '', lastErrorAgoS: null, ...o});
    const fake = (name) => ({name, sent: [], job: null, snapshot() { return snap({job: this.job}); }, enqueue(type) { this.sent.push(type); this.job = {type, runningS: 0}; }});
    const bots = ['bot11', 'bot12'].map(fake);
    const running = (ctx, type, s) => [...ctx.snaps.values()].some((x) => x?.job?.type === type && x.job.runningS >= s);
    const objectives = [
      {id: 'farm', label: 'farm', needs: [], onBlocked: 'skip', standing: 'wheatfarm', roles: [{count: 1, jobs: [['wheatfarm', {}]]}], done: (ctx) => running(ctx, 'wheatfarm', 120)},
      {id: 'dig', label: 'dig', needs: ['farm'], onBlocked: 'park', roles: [{count: 1, jobs: [['shaft', {}]]}], done: () => false},
    ];
    const plan = new Plan({runners: new Map(bots.map((b) => [b.name, b])), world: new WorldModel({now: () => now}), objectives, roster: ['bot11', 'bot12'], chest: {x: 1, y: 2, z: 3}, now: () => now});
    plan.setEnabled(true);
    plan.tick(); now += IDLE_MS; plan.tick();
    assert.deepStrictEqual(bots.map((b) => b.sent), [['wheatfarm'], []]);
    bots[0].job.runningS = 200;
    now += 6000; plan.tick(); now += IDLE_MS; plan.tick();
    assert.strictEqual(plan.completed.has('farm'), true);
    assert.deepStrictEqual(bots.map((b) => b.sent), [['wheatfarm'], ['shaft']], 'the next objective runs beside the farm');
    now += 3600 * 1000; plan.tick();
    assert.strictEqual(bots[0].sent.length, 1, 'a running farm is left alone');
    bots[0].job = null; // the farmer died, or a deploy dropped its job
    plan.tick();
    assert.strictEqual(bots[0].sent.length, 1, 'idle for IDLE_MS first');
    now += IDLE_MS; plan.tick();
    assert.deepStrictEqual(bots[0].sent, ['wheatfarm', 'wheatfarm'], 'an idle roster bot farms again');
    now += 1000; plan.tick();
    assert.strictEqual(bots.flatMap((b) => b.sent).filter((x) => x === 'wheatfarm').length, 2, 'once, not on every tick');
  }
  { // R6-2 + R6-3: smelting honours Stop after every await, and one bot at a time uses a furnace
    const {makeCrafting} = require('./crafting');
    const {Cancelled} = require('./bots');
    const guard = (job) => { if (job.cancelled) throw new Cancelled('stopped'); };
    const crafting = makeCrafting({goNear: async () => {}, guard});
    const world = new WorldModel();
    const key = 'furnace:0,64,0';
    const mkFurnace = (log) => ({log, putFuel: async () => log.push('fuel'), putInput: async () => log.push('input'), outputItem: () => ({}), takeOutput: async () => ({count: 3}), inputItem: () => null, fuelItem: () => null, takeInput: async () => log.push('takeInput'), takeFuel: async () => log.push('takeFuel'), close() { log.push('close'); }});
    const mkRunner = (name, furnace, onOpen = () => {}) => ({name, world, inventoryBusy: 0, protectedAreas: [], bot: {
      inventory: {items: () => [{name: 'raw_iron', count: 3}, {name: 'coal', count: 2}]},
      registry: {blocksByName: {furnace: {id: 1}}, itemsByName: {coal: {id: 10}, raw_iron: {id: 11}}},
      findBlock: () => ({position: new Vec3(0, 64, 0)}),
      entity: {position: new Vec3(0.5, 64, 0.5)},
      blockAt: (p) => ({position: p, name: 'furnace'}),
      openFurnace: async () => { onOpen(); return furnace; },
    }});
    // a Stop while the furnace opens: no fuel, no input, window closed, reservation released
    let log = [];
    const job = {cancelled: false, t: {}};
    let r = mkRunner('bot1', mkFurnace(log), () => { job.cancelled = true; });
    await assert.rejects(crafting.smelt(r, job, 'raw_iron', 3), Cancelled);
    assert.deepStrictEqual(log, ['close']);
    assert.strictEqual(r.inventoryBusy, 0);
    assert.strictEqual(world.claimedByOther('bot2', key), false, 'furnace released');
    // a Stop between fuel and input
    log = [];
    const job2 = {cancelled: false, t: {}};
    const f2 = mkFurnace(log);
    f2.putFuel = async () => { log.push('fuel'); job2.cancelled = true; };
    await assert.rejects(crafting.smelt(mkRunner('bot1', f2), job2, 'raw_iron', 3), Cancelled);
    assert.deepStrictEqual(log, ['fuel', 'close'], 'the input is not moved after the Stop');
    // a furnace another bot holds is not opened; a Stop ends the wait
    world.claim('bot2', key);
    log = [];
    const job3 = {cancelled: true, t: {}};
    r = mkRunner('bot1', mkFurnace(log), () => log.push('opened'));
    await assert.rejects(crafting.smelt(r, job3, 'raw_iron', 3), Cancelled);
    assert.deepStrictEqual(log, [], 'never opened');
    world.release('bot2', key);
    // a clean smelt holds the furnace for others while it runs and frees it after
    log = [];
    let heldWhile = null;
    r = mkRunner('bot1', mkFurnace(log), () => { heldWhile = world.claim('bot2', key); });
    await crafting.smelt(r, {cancelled: false, t: {}}, 'raw_iron', 3);
    assert.strictEqual(heldWhile, false, 'bot2 is refused while bot1 smelts');
    assert.deepStrictEqual(log, ['fuel', 'input', 'close']);
    assert.strictEqual(world.claimedByOther('bot2', key), false);
    // a furnace left with another input refuses ours ("destination full"): that comes out first; the same fuel stays
    log = [];
    const f5 = mkFurnace(log);
    f5.inputItem = () => ({name: 'cobblestone'});
    f5.fuelItem = () => ({name: 'coal'});
    await crafting.smelt(mkRunner('bot1', f5), {cancelled: false, t: {}}, 'raw_iron', 3);
    assert.deepStrictEqual(log, ['takeInput', 'fuel', 'input', 'close']);
    log = [];
    const f6 = mkFurnace(log);
    f6.fuelItem = () => ({name: 'oak_planks'});
    await crafting.smelt(mkRunner('bot1', f6), {cancelled: false, t: {}}, 'raw_iron', 3);
    assert.deepStrictEqual(log, ['takeFuel', 'fuel', 'input', 'close'], 'another fuel comes out too');
    log = [];
    const f7 = mkFurnace(log);
    f7.inputItem = () => ({name: 'raw_iron', count: 62});
    f7.fuelItem = () => ({name: 'coal', count: 64});
    await crafting.smelt(mkRunner('bot1', f7), {cancelled: false, t: {}}, 'raw_iron', 3);
    assert.deepStrictEqual(log, ['takeInput', 'takeFuel', 'fuel', 'input', 'close'], 'the same kind comes out when it would pass 64');
    log = [];
    const f8 = mkFurnace(log);
    f8.inputItem = () => ({name: 'raw_iron', count: 2});
    f8.fuelItem = () => ({name: 'coal', count: 5});
    await crafting.smelt(mkRunner('bot1', f8), {cancelled: false, t: {}}, 'raw_iron', 3);
    assert.deepStrictEqual(log, ['fuel', 'input', 'close'], 'what still fits stays');
  }
  { // R6-7: the 3D panel's level order is one the server accepts, or says why not
    const html = require('node:fs').readFileSync(require('node:path').join(__dirname, 'public/legacy.html'), 'utf8');
    const body = html.slice(html.indexOf('function boxJob('), html.indexOf('const VJOBS'));
    const boxJob = new Function(`${body}; return boxJob;`)();
    const box = (y1, y2) => ({x1: 0, z1: 0, x2: 8, z2: 8, y1, y2});
    const [type, args] = boxJob('level', box(-50, 60), {length: 32, branch: 8});
    assert.doesNotThrow(() => VALIDATE[type](args));
    assert.throws(() => boxJob('level', box(-59, 60), {}), /at least -58/);
    assert.throws(() => boxJob('level', box(10, 10), {}), /at least 2 high/);
    assert.doesNotThrow(() => VALIDATE.level(boxJob('level', box(-58, -57), {length: 32, branch: 8})[1]));
  }
})();
{ // an unreachable block waits 5 min, then twice as long each time, at most 2 h (2026-10-20)
  const {backoff} = require('./bots');
  assert.deepStrictEqual([1, 2, 3, 5, 6, 9].map((n) => backoff(n) / 60000), [5, 10, 20, 80, 120, 120]);
}
{ // the wait for an unreachable block is shared: a second bot sees it, it doubles, and it is forgotten after 4 h
  let t = 0;
  const w = new WorldModel({now: () => t}), key = 'reach:overworld:-208,44,-169';
  assert.strictEqual(w.learned(key), null);
  w.learn(key, {ok: false});
  assert.strictEqual(w.learned(key).blocked, true);
  t = 5 * 60000 + 1;
  assert.strictEqual(w.learned(key).blocked, false);
  w.learn(key, {ok: false}); // the second bot's failed walk: 10 min now
  t += 9 * 60000;
  assert.strictEqual(w.learned(key).blocked, true);
  t += 3 * 3600000 + 55 * 60000; // past 4 h since the last failure
  assert.strictEqual(w.learned(key).blocked, false);
  w.learn(key, {ok: false}); // the old streak is gone: 5 min again
  assert.strictEqual(w.learned(key).until - t, 300000);
  assert.throws(() => w.learn('reach:overworld:x,y,z', {ok: false}), /invalid experience/);
}

(async () => { // goLeg: "No path" at the usual budget looks further (250, then 600) and puts the budget back (2026-10-20)
  const {goNear} = require('./bots');
  const {Vec3} = require('vec3');
  const tried = [];
  const pf = {searchRadius: 80, stop() {}, setGoal() {}, goto: async () => { tried.push(pf.searchRadius); if (pf.searchRadius < 600) throw new Error('No path to the goal!'); }};
  const bot = {entity: {position: new Vec3(0, 64, 0)}, time: {timeOfDay: 1000}, game: {dimension: 'overworld'}, inventory: {items: () => []},
    blockAt: () => ({name: 'air', boundingBox: 'empty'}), pathfinder: pf};
  await goNear({bot, world: {hostilesNear: () => []}, combat: {fit: () => false}, emit() {}, protectedAreas: []}, {type: 'goto', t: {}, cancelled: false}, 3, 64, 3, 2);
  assert.deepStrictEqual([tried, pf.searchRadius], [[80, 250, 600], 80]);
})();

(async () => { // goLeg: "No path" carries the node nearest the goal: walk there (twice at most), then plan again (2026-10-20)
  const {goNear} = require('./bots');
  const {Vec3} = require('vec3');
  const run = async (gain, finish) => {
    const hops = [], pos = new Vec3(0, 64, 0), calls = {n: 0};
    const pf = {searchRadius: 600, stop() {}, setGoal() {}, goto: async (goal) => {
      if (goal.constructor.name === 'GoalBlock') { hops.push(goal.x); pos.x = goal.x; return; }
      if (finish(++calls.n)) return;
      throw Object.assign(new Error('No path to the goal!'), {best: {x: pos.x + gain, y: 64, z: 0}});
    }};
    const bot = {entity: {position: pos}, time: {timeOfDay: 1000}, game: {dimension: 'overworld'}, inventory: {items: () => []},
      blockAt: () => ({name: 'air', boundingBox: 'empty'}), pathfinder: pf};
    const out = await goNear({bot, world: {hostilesNear: () => []}, combat: {fit: () => false}, emit() {}, protectedAreas: []}, {type: 'goto', t: {}, cancelled: false}, 60, 64, 0, 2).then(() => 'ok', (e) => e.message);
    return [out, hops];
  };
  assert.deepStrictEqual(await run(10, (n) => n === 3), ['ok', [10, 20]], 'two partial hops, then the real goal is reached');
  const [out2, hops2] = await run(2, () => false);
  assert.match(out2, /could not reach/);
  assert.deepStrictEqual(hops2, [], 'a hop of 2 blocks is no progress');
  const [out3, hops3] = await run(10, () => false);
  assert.match(out3, /could not reach/);
  assert.strictEqual(hops3.length, 2, 'two hops at most');
})();

{ // a walk with no path is remembered per start chunk and goal chunk for 10 min (2026-10-20)
  const {noPathAge, chunkKey} = require('./bots');
  const {Vec3} = require('vec3');
  const k = chunkKey(40, 64, 5, new Vec3(1, 64, 1));
  assert.notStrictEqual(k, chunkKey(41, 64, 5, new Vec3(1, 64, 1)));
  const m = new Map([[k, 1000]]);
  assert.strictEqual(noPathAge(m, k, 6000), 5000);
  assert.strictEqual(noPathAge(m, k, 1000 + 600000), null);
  assert.strictEqual(noPathAge(undefined, k), null);
}
(async () => { // goLeg: the second identical failing walk fails at once without searching; arrival clears it (2026-10-20)
  const {goNear} = require('./bots');
  const {Vec3} = require('vec3');
  let calls = 0, ok = false;
  const pf = {searchRadius: 600, stop() {}, setGoal() {}, goto: async () => { calls++; if (!ok) throw new Error('No path to the goal!'); }};
  const bot = {entity: {position: new Vec3(0, 64, 0)}, time: {timeOfDay: 1000}, game: {dimension: 'overworld'}, inventory: {items: () => []},
    blockAt: () => ({name: 'air', boundingBox: 'empty'}), pathfinder: pf};
  const r = {bot, world: {hostilesNear: () => []}, combat: {fit: () => false}, emit() {}, protectedAreas: []};
  const go = () => goNear(r, {type: 'goto', t: {}, cancelled: false}, 3, 64, 3, 2).then(() => 'ok', (e) => e.message);
  assert.match(await go(), /could not reach 3 64 3: No path/);
  const n = calls;
  assert.match(await go(), /no path \(cached, \d+ s ago\)/);
  assert.strictEqual(calls, n, 'the cached failure did not search');
  ok = true;
  r.noPath.clear(); // arrival at the goal drops the entry
  assert.strictEqual(await go(), 'ok');
  assert.strictEqual(r.noPath.size, 0);
  const stopped = {type: 'goto', t: {}, cancelled: false};
  ok = false;
  pf.goto = async () => { stopped.cancelled = true; throw new Error('The goal was changed'); };
  await goNear(r, stopped, 3, 64, 3, 2).catch(() => {});
  assert.strictEqual(r.noPath.size, 0, 'a stop is no failed walk');
})();

(async () => { // walled in by its own fill: after the widest search one try without the dig box, which comes back (2026-10-20)
  const {goNear} = require('./bots');
  const {Vec3} = require('vec3');
  const box = {x1: 0, x2: 9, z1: 0, z2: 9}, seen = [], said = [];
  const r = {emit: (k, x) => said.push(x), world: {hostilesNear: () => []}, combat: {fit: () => false}, protectedAreas: [], digBox: box};
  const pf = {searchRadius: 80, stop() {}, setGoal() {}, goto: async () => { seen.push(r.digBox ? pf.searchRadius : 'free'); if (r.digBox) throw new Error('No path to the goal!'); }};
  r.bot = {entity: {position: new Vec3(0, 64, 0)}, time: {timeOfDay: 1000}, game: {dimension: 'overworld'}, inventory: {items: () => []},
    blockAt: () => ({name: 'air', boundingBox: 'empty'}), pathfinder: pf};
  await goNear(r, {type: 'schematic', t: {}, cancelled: false}, 3, 64, 3, 2);
  assert.deepStrictEqual([seen, r.digBox, pf.searchRadius], [[80, 250, 600, 'free'], box, 80]);
  assert.match(said[0], /digging out once/);
})();

{ // goLeg: the walk deadline runs while the pathfinder walks, not during a night's wait: a night used it up, and bot1
  // swam against a cave wall for an hour with no deadline (main server 2026-10-18). Mock timers stop every clock in the
  // process, so this runs in a child process of its own.
  const night = async () => {
    const assert = require('node:assert/strict');
    const {mock} = require('node:test');
    const {goNear} = require('./bots');
    const {Vec3} = require('vec3');
    mock.timers.enable({apis: ['setTimeout']});
    const flush = () => new Promise((res) => setImmediate(res));
    let pending = null, walks = 0, outcome = null;
    const bot = {entity: {position: new Vec3(0, 64, 0)}, time: {timeOfDay: 18000}, game: {dimension: 'overworld'}, inventory: {items: () => []},
      blockAt: () => ({name: 'air', boundingBox: 'empty'}),
      pathfinder: {searchRadius: -1, stop() {}, setGoal: (g) => { if (g === null && pending) pending(new Error('The goal was changed')); },
        goto: () => new Promise((_res, rej) => { walks++; pending = rej; })}};
    const r = {bot, world: {hostilesNear: () => []}, combat: {fit: () => false}, emit() {}, protectedAreas: []};
    goNear(r, {type: 'grave', t: {}, cancelled: false}, 3, 64, 3, 2).then(() => { outcome = 'arrived'; }, (e) => { outcome = e.message; });
    for (let s = 0; s < 120; s += 5) { mock.timers.tick(5000); await flush(); } // two minutes of night
    assert.strictEqual(walks, 0, 'no walk at night');
    bot.time.timeOfDay = 1000;
    mock.timers.tick(5000); await flush(); await flush();
    assert.strictEqual(walks, 1, 'the walk starts in the morning');
    mock.timers.tick(90000); await flush(); await flush(); await flush();
    assert.match(String(outcome), /no way there within 90 s/, 'the deadline still bounds the walk after the night');
    // A bot that does not move is given up after 30 s, one that keeps moving only at the 90 s deadline (2026-10-20).
    outcome = null; r.noPath = null; // each phase is a fresh walk, not the cached failure
    goNear(r, {type: 'grave', t: {}, cancelled: false}, 3, 64, 3, 2).then(() => { outcome = 'arrived'; }, (e) => { outcome = e.message; });
    await flush();
    for (let s = 0; s < 30; s += 5) { mock.timers.tick(5000); await flush(); }
    await flush(); await flush();
    assert.match(String(outcome), /no progress for 30 s/, 'a standing bot is given up early');
    outcome = null; r.noPath = null; // each phase is a fresh walk, not the cached failure
    goNear(r, {type: 'grave', t: {}, cancelled: false}, 3, 64, 3, 2).then(() => { outcome = 'arrived'; }, (e) => { outcome = e.message; });
    await flush();
    for (let s = 0; s < 85; s += 5) { bot.entity.position = new Vec3(s, 64, 0); mock.timers.tick(5000); await flush(); }
    assert.strictEqual(outcome, null, 'a walking bot is not stalled');
    mock.timers.tick(5000); await flush(); await flush(); await flush();
    assert.match(String(outcome), /no way there within 90 s/);
    console.log('goLeg: deadline after a night wait ok');
  };
  // execFile, not execFileSync: a blocked event loop failed the combat timing test next door (lastFight < 1 s).
  require('node:child_process').execFile(process.execPath, ['-e', `(${night})().catch((e) => { console.error(e); process.exit(1); })`], {cwd: __dirname, encoding: 'utf8'}, (e, out, err) => {
    if (e || !/deadline after a night wait ok/.test(out)) { console.error(err || e); process.exitCode = 1; return; }
    process.stdout.write(out);
  });
}
{ // pillars: the steps a bot climbed to a log come down again, only its own and only if unchanged (2026-10-10)
  const P = require('./pillars');
  const feet = {x: 10.5, y: 66, z: 20.5};
  assert.ok(P.isPillarStep({x: 0, y: 1, z: 0}, {x: 10, y: 65, z: 20}, feet), 'up from the block under the bot');
  assert.ok(!P.isPillarStep({x: 1, y: 0, z: 0}, {x: 9, y: 66, z: 20}, feet), 'a wall or bridge is no pillar');
  assert.ok(!P.isPillarStep({x: 0, y: 1, z: 0}, {x: 12, y: 65, z: 20}, feet), 'a block beside the bot is no pillar');
  const world = new Map([['10,66,20', 'cobblestone'], ['10,67,20', 'cobblestone'], ['10,68,20', 'dirt'], ['30,66,20', 'cobblestone'], ['10,69,20', 'cobblestone']]);
  const cells = new Map();
  for (const k of world.keys()) { const [x, y, z] = k.split(',').map(Number); P.record(cells, x, y, z, k === '10,68,20' ? 'cobblestone' : world.get(k)); }
  world.set('10,69,20', 'oak_planks'); // a player swapped it
  const blockAt = (x, y, z) => (world.has(`${x},${y},${z}`) ? {name: world.get(`${x},${y},${z}`)} : null);
  const due = (o) => P.due(cells, {blockAt, ...o}).map((c) => `${c.x},${c.y},${c.z}`);
  assert.deepStrictEqual(due({target: {x: 11, z: 20}}), ['30,66,20'], 'the ones near the next log stay');
  assert.strictEqual(cells.size, 3, 'a changed block is forgotten, not dug (10,68 was dirt, 10,69 is planks)');
  assert.deepStrictEqual(due({}), ['10,67,20', '10,66,20', '30,66,20'].sort((a, b) => b.split(',')[1] - a.split(',')[1]), 'tallest first');
  assert.deepStrictEqual(due({feet: {x: 10.5, y: 68, z: 20.5}}), ['30,66,20'], 'the cells under the bot stay (a walk ended on its pillar)');
  assert.strictEqual(cells.size, 3, 'and stay recorded');
  assert.deepStrictEqual(due({feet: {x: 20.5, y: 66, z: 20.5}, within: 5}), [], 'a walk digs back only what is within reach (30,66 is 10 away, 10,6x under 10 away)');
  assert.deepStrictEqual(due({feet: {x: 29.5, y: 66, z: 20.5}, within: 5}), ['30,66,20'], 'close ones still go');
  { // removal followed by a same-type replacement (Codex R7-4)
    const w2 = new Map([['5,60,5', 'cobblestone']]), c2 = new Map();
    P.record(c2, 5, 60, 5, 'cobblestone');
    P.changed(c2, 5, 60, 5, 'air', 'cobblestone'); // the bot's own placement arriving
    assert.strictEqual(c2.size, 1, 'own placement keeps the record');
    P.changed(c2, 5, 60, 5, 'cobblestone', 'cobblestone'); // the server sends the same block again (sandbox hut build left its bridge block standing)
    assert.strictEqual(c2.size, 1, 'a repeated update keeps the record');
    P.changed(c2, 5, 60, 5, 'cobblestone', 'air'); // a player removes it ...
    P.changed(c2, 5, 60, 5, 'air', 'cobblestone'); // ... and places their own
    assert.strictEqual(c2.size, 0);
    assert.deepStrictEqual(P.due(c2, {blockAt: (x, y, z) => ({name: w2.get(`${x},${y},${z}`)})}), [], 'the replacement is not dug');
  }
  { // the runner reports what stays standing, once
    const say = [], fake = {pillars: new Map(), emit: (k, x) => say.push(x)};
    P.record(fake.pillars, 3, 64, 4, 'dirt');
    require('./bots').BotRunner.prototype.reportScaffold.call(fake);
    require('./bots').BotRunner.prototype.reportScaffold.call(fake);
    assert.deepStrictEqual(say, ['scaffold left standing: 1 blocks: 3 64 4 dirt']);
  }
  { // unloaded cells are kept, take() hands them over and empties the map, the map is capped
    const c3 = new Map();
    P.record(c3, 1, 60, 1, 'dirt'); P.record(c3, 2, 60, 1, 'dirt');
    assert.deepStrictEqual(P.due(c3, {blockAt: (x) => (x === 1 ? null : {name: 'stone'})}), [], 'unloaded: not due, not forgotten');
    assert.deepStrictEqual([...c3.keys()], ['1,60,1'], 'a loaded, different block is forgotten');
    assert.deepStrictEqual(P.take(c3).map((c) => c.x), [1]);
    assert.strictEqual(c3.size, 0);
    for (let i = 0; i < 600; i++) P.record(c3, i, 60, 0, 'dirt');
    assert.ok(c3.size === 512 && !c3.has('0,60,0') && c3.has('599,60,0'), 'oldest dropped at 512');
  }
  const {insideAreas} = require('./world');
  assert.strictEqual(due({protectedAt: (x, z, y) => insideAreas([[0, 0, 40, 40, 70, 80]], x, z, y)}).length, 3, 'under a zone with a height: still dug back');
  assert.deepStrictEqual(due({protectedAt: (x) => x === 10}), ['30,66,20'], 'never in a protected area');
  assert.strictEqual(cells.size, 1);
  // open above: sky or a tree's leaves yes; a stone roof or unloaded blocks no
  const sky = (roof) => (x, y, z) => (roof && y === roof.y ? {name: roof.name, boundingBox: 'block'} : {name: 'air', boundingBox: 'empty'});
  assert.ok(P.openAbove(sky(null), 0, 66, 0));
  assert.ok(P.openAbove(sky({y: 72, name: 'oak_leaves'}), 0, 66, 0));
  assert.ok(!P.openAbove(sky({y: 80, name: 'stone'}), 0, 66, 0));
  assert.ok(!P.openAbove(() => null, 0, 66, 0));
}
{ // server admin (admin.js): RCON packets, validation, restart, no agent access (2026-10-10)
  const AD = require('./admin');
  const net = require('node:net');
  const p = AD.encode(7, 2, 'list');
  assert.strictEqual(p.readInt32LE(0), 14); assert.strictEqual(p.length, 18);
  const dec = AD.decode(Buffer.concat([p, AD.encode(8, 0, 'hi'), Buffer.from([1, 2])]));
  assert.deepStrictEqual(dec.packets, [{id: 7, type: 2, body: 'list'}, {id: 8, type: 0, body: 'hi'}]);
  assert.strictEqual(dec.rest.length, 2, 'a partial packet stays buffered');
  assert.throws(() => AD.decode(Buffer.from([0xff, 0xff, 0xff, 0x7f, 0, 0, 0, 0])), /length/);
  for (const n of ['Steve_1', 'a'.repeat(16)]) assert.strictEqual(AD.build('kick', {name: n}), `minecraft:kick ${n}`);
  for (const n of ['', 'a'.repeat(17), 'a b', 'a\nop', 'x;y', 5, undefined]) assert.throws(() => AD.build('op', {name: n}), /name/);
  assert.strictEqual(AD.build('ban', {name: 'Bob', reason: 'griefing'}), 'minecraft:ban Bob griefing');
  assert.throws(() => AD.build('ban', {name: 'Bob', reason: 'a\nb'}), /reason/);
  assert.throws(() => AD.build('command', {cmd: 'say hi\nstop'}), /command/);
  assert.throws(() => AD.build('command', {cmd: 'x'.repeat(201)}), /command/);
  assert.strictEqual(AD.build('command', {cmd: '/list'}), 'list');
  assert.throws(() => AD.build('time', {value: 'noon'}), /day or night/);
  assert.throws(() => AD.build('rm', {}), /unknown/);
  assert.deepStrictEqual(AD.parse.players('There are 3 of a max of 12 players online: bot1, Steve, bot2'), ['bot1', 'Steve', 'bot2']);
  assert.deepStrictEqual(AD.parse.players('There are 0 of a max of 12 players online: '), []);
  assert.deepStrictEqual(AD.parse.bans('Bob was banned by Console: x\nAl was banned by Console: y'), ['Bob', 'Al']);
  const t = AD.parse.tps('§6TPS from last 1m, 5m, 15m: §a19.98, §a20.0, §a*20.0\nCurrent Memory Usage: 3,459/8,192 mb (Max: 8192 mb)');
  assert.deepStrictEqual([t.tps, t.memUsedMb, t.memTotalMb], [[19.98, 20, 20], 3459, 8192]);
  // the client against a fake server that behaves like Minecraft's: it drops a client whose read holds
  // more than one packet, and splits a long reply into 4096-byte pieces
  const piece = 'x'.repeat(4096);
  const srv = net.createServer((s) => {
    s.on('data', (d) => {
      const r = AD.decode(d);
      if (r.packets.length !== 1 || r.rest.length) return s.destroy();
      const q = r.packets[0];
      if (q.type === 3) s.write(AD.encode(q.body === 'pw' ? q.id : -1, 2, ''));
      else if (q.type === 2 && q.body === 'exact') s.write(AD.encode(q.id, 0, piece)); // exactly one full piece
      else if (q.type === 2) { s.write(AD.encode(q.id, 0, piece)); s.write(AD.encode(q.id, 0, `echo ${q.body}`)); }
      else s.write(AD.encode(q.id, 0, 'Unknown request 64'));
    });
  });
  srv.listen(0, '127.0.0.1', async () => {
    const o = {host: '127.0.0.1', port: srv.address().port, password: 'pw'};
    const call = AD.queued(o);
    assert.deepStrictEqual(await call(['a', 'b']), [`${piece}echo a`, `${piece}echo b`]);
    assert.deepStrictEqual(await call(['exact', 'b']), [piece, `${piece}echo b`], 'a reply of exactly 4096 bytes ends too (R7-7)');
    await assert.rejects(AD.rcon({...o, password: 'bad'}, ['a']), /refused the password/);
    // the Admin actions: events log, restart countdown and cancel
    const sent = [], timers = [];
    const events = new (require('./events').EventLog)();
    const ad = new AD.Admin({call: async (c) => { sent.push(...c); return c.map(() => 'ok'); }, events, botNames: ['bot1'], setTimer: (f, ms) => timers.push({f, ms}) && timers.length, clearTimer: () => {}});
    assert.ok(ad.isBot('bot1') && ad.isBot('bot17') && !ad.isBot('Steve'));
    await ad.act('kick', {name: 'Steve', reason: 'afk'});
    assert.ok(events.since(0).some((e) => e.bot === 'admin' && /admin: kick Steve/.test(e.text)));
    await assert.rejects(ad.act('kick', {name: 'a b'}), /name/);
    await ad.act('restart');
    assert.deepStrictEqual(timers.map((x) => x.ms), [0, 30000, 50000, 60000]);
    await assert.rejects(ad.act('restart'), /already/);
    await ad.act('restart-cancel');
    await ad.act('restart');
    srv.close();
  });
  const A2 = require('./agentauth');
  for (const [m, u] of [['GET', '/api/admin/status'], ['GET', '/api/admin/query'], ['GET', '/api/admin/console'], ['POST', '/api/admin/action']]) assert.ok(!A2.agentEndpoint(m, u), `agent token must not reach ${u}`);
  const cfgAdmin = require('./config').loadConfig;
  assert.throws(() => cfgAdmin({BOT_NAMES: 'bot1', RCON_HOST: 'minecraft'}), /RCON_HOST and RCON_PASSWORD/);
  assert.deepStrictEqual(cfgAdmin({BOT_NAMES: 'bot1', RCON_HOST: 'minecraft', RCON_PASSWORD: 'x', BOT_PASSWORD_SEED: 's'}).rcon, {host: 'minecraft', port: 25575, password: 'x'});
}
{ // block log: what counts, dedupe, aggregation, export, persistence, bot hook
  const B = require('./blocklog');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), {EventEmitter} = require('node:events');
  assert.strictEqual(B.classify('stone', 'air'), 'removed');
  assert.strictEqual(B.classify('air', 'oak_planks'), 'built');
  assert.strictEqual(B.classify('stone', 'oak_planks'), 'built');
  assert.strictEqual(B.classify('stone', 'water'), 'removed');
  for (const [a, b] of [['wheat', 'wheat'], ['air', 'water'], ['water', 'lava'], ['lava', 'air'], ['cave_air', 'air'], [null, 'stone'], ['stone', undefined]]) assert.strictEqual(B.classify(a, b), null, `${a}>${b}`);
  assert.deepStrictEqual(B.areaBoxes([], ''), [B.DEFAULT_AREA]);
  assert.deepStrictEqual(B.areaBoxes([{dim: 'overworld', box: {x1: 0, z1: 0, x2: 4, z2: 4}}, {dim: 'the_nether', box: {x1: 99, z1: 99, x2: 99, z2: 99}}], ''), [{x1: -16, z1: -16, x2: 20, z2: 20}]);
  assert.deepStrictEqual(B.areaBoxes([], '5,6,1,2'), [{x1: 1, z1: 2, x2: 5, z2: 6}]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocklog-'));
  let clock = 1e12;
  const file = path.join(dir, 'log.jsonl');
  const mk = () => new B.BlockLog({file, now: () => clock, areas: () => [{x1: 0, z1: 0, x2: 10, z2: 10}], max: 5});
  const log = mk();
  assert.ok(log.record({x: 1, y: 60, z: 1, from: 'air', to: 'stone', by: 'world'}));
  assert.ok(!log.record({x: 1, y: 60, z: 1, from: 'air', to: 'stone', by: 'bot3'}), 'same change seen by a second bot');
  assert.strictEqual(log.list[0].by, 'bot3', 'the named bot wins over "world"');
  assert.ok(!log.record({x: 50, y: 60, z: 1, from: 'air', to: 'stone'}), 'outside the area');
  assert.ok(!log.record({x: 2, y: 60, z: 2, from: 'water', to: 'air'}), 'flow');
  clock += 2500;
  assert.ok(log.record({x: 1, y: 60, z: 1, from: 'stone', to: 'air'}));
  assert.ok(log.record({x: 1, y: 60, z: 1, from: 'air', to: 'stone'}), 'the same change again after 2 s is a new one');
  for (let i = 0; i < 20; i++) log.record({x: 3, y: i, z: 3, from: 'air', to: 'dirt'});
  assert.ok(log.list.length <= 5 * 1.1 + 1, 'ring is capped');
  log.flush();
  assert.strictEqual(mk().list.length, 5, 'reloaded from the file, capped');
  fs.appendFileSync(file, '{"torn');
  assert.strictEqual(mk().list.length, 5, 'a torn last line is skipped');
  const big = new B.BlockLog({file: path.join(dir, 'rot.jsonl'), rotateBytes: 50, areas: () => [{x1: 0, z1: 0, x2: 10, z2: 10}]});
  big.record({x: 1, y: 1, z: 1, from: 'air', to: 'stone'}); big.record({x: 2, y: 1, z: 1, from: 'air', to: 'stone'}); big.flush();
  assert.ok(fs.existsSync(path.join(dir, 'rot.jsonl.1')) && !fs.existsSync(path.join(dir, 'rot.jsonl')), 'rotated');
  { // aggregation: last change per block, window, cap, newest first
    const t0 = 1e12, c = (x, t, from, to) => ({t, x, y: 1, z: 1, from, to, by: 'world'});
    const out = B.aggregate([c(1, t0 - 90000000, 'air', 'stone'), c(2, t0 - 5000, 'air', 'stone'), c(2, t0 - 1000, 'stone', 'air'), c(3, t0 - 3000, 'air', 'dirt')], {now: t0, windowMs: 86400000});
    assert.deepStrictEqual(out.map((e) => [e.x, e.k]), [[2, 'removed'], [3, 'built']], 'old dropped, block 2 ends removed');
    assert.strictEqual(B.aggregate([c(1, t0, 'air', 'stone'), c(2, t0 - 1, 'air', 'stone')], {now: t0, cap: 1}).length, 1);
  }
  { // export: written once, rewritten only on change, zones overworld boxes only
    const out = path.join(dir, 'web'); fs.mkdirSync(out);
    const places = [{name: 'Shaft', kind: 'shaft', dim: 'overworld', box: {x1: 0, y1: -40, z1: 0, x2: 3, y2: 60, z2: 3}}, {name: 'Home', kind: 'home', dim: 'overworld'}, {name: 'N', kind: 'base', dim: 'the_nether', box: {x1: 0, y1: 0, z1: 0, x2: 1, y2: 1, z2: 1}}];
    const ex = new B.Exporter({log: mk(), places: () => places, dir: out, now: () => clock});
    ex.tick();
    const ch = JSON.parse(fs.readFileSync(path.join(out, 'changes.json'), 'utf8')), zs = JSON.parse(fs.readFileSync(path.join(out, 'zones.json'), 'utf8'));
    assert.ok(ch.changes.length && ch.changes[0].k && 'x' in ch.changes[0] && ch.generated === clock);
    assert.deepStrictEqual(zs.zones.map((z) => z.name), ['Shaft']);
    const before = fs.statSync(path.join(out, 'zones.json')).mtimeMs;
    clock += 15000; ex.tick();
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(out, 'changes.json'), 'utf8')).generated, ch.generated, 'unchanged: not rewritten');
    assert.strictEqual(fs.statSync(path.join(out, 'zones.json')).mtimeMs, before);
  }
  { // the bot hook: own digs/places are attributed, other changes are "world", other dimensions are ignored
    const bot = new EventEmitter();
    bot.game = {dimension: 'minecraft:overworld'};
    bot.dig = async () => {}; bot.placeBlock = async () => {};
    const seen = [];
    B.watchBlocks(bot, 'bot7', (c) => seen.push(c), () => clock);
    const blk = (name, x, y, z) => ({name, position: {x, y, z}});
    bot.dig(blk('stone', 1, 2, 3));
    bot.emit('blockUpdate', blk('stone', 1, 2, 3), blk('air', 1, 2, 3));
    bot.placeBlock(blk('stone', 5, 5, 5), {x: 0, y: 1, z: 0});
    bot.emit('blockUpdate', blk('air', 5, 6, 5), blk('cobblestone', 5, 6, 5));
    bot.emit('blockUpdate', blk('air', 9, 9, 9), blk('stone', 9, 9, 9));
    bot.emit('blockUpdate', blk('water', 9, 9, 9), blk('air', 9, 9, 9));
    clock += 20000;
    bot.emit('blockUpdate', blk('stone', 1, 2, 3), blk('air', 1, 2, 3));
    bot.game.dimension = 'minecraft:the_nether';
    bot.emit('blockUpdate', blk('stone', 1, 2, 3), blk('air', 1, 2, 3));
    assert.deepStrictEqual(seen.map((c) => c.by), ['bot7', 'bot7', 'world', 'world']);
  }
  { // mineflayer installs dig/placeBlock after createBot: wrapping must still attribute (the log said "world" for every bot)
    const bot = new EventEmitter();
    bot.game = {dimension: 'minecraft:overworld'};
    const seen = [];
    B.watchBlocks(bot, 'bot8', (c) => seen.push(c), () => clock);
    bot.dig = async () => {}; bot.placeBlock = async () => {}; // the plugin, after the hook
    bot.emit('spawn');
    const blk = (name, x, y, z) => ({name, position: {x, y, z}});
    bot.dig(blk('stone', 1, 2, 3));
    bot.emit('blockUpdate', blk('stone', 1, 2, 3), blk('air', 1, 2, 3));
    assert.deepStrictEqual(seen.map((c) => c.by), ['bot8']);
  }
  fs.rmSync(dir, {recursive: true});
}
{ // worker block changes reach the hub's log through the observe frame, validated
  const {Hub} = require('./hub');
  const seen = [];
  const fake = {world: {noteChange: (c) => seen.push(c), noteMob() {}, noteBlock() {}, forgetMob() {}, noteStock() {}}};
  Hub.prototype.observe.call(fake, {bots: new Set(['bot3'])}, {changes: [
    {x: 1, y: 2, z: 3, from: 'air', to: 'stone', by: 'bot3'}, {x: 1, y: 2, z: 3, from: 'air', to: 'stone', by: 'bot99'},
    {x: 1.5, y: 2, z: 3, from: 'air', to: 'stone'}, {x: 1, y: 2, z: 3, from: 'a b', to: 'stone'}, 'junk']});
  assert.deepStrictEqual(seen.map((c) => c.by), ['bot3', 'world'], 'bad frames dropped, foreign bot names become "world"');
}

(async () => { // settledGoto: only goal_reached is an arrival (pathfinder 2.4.5 resolves goto on any empty path)
  const {EventEmitter} = require('node:events');
  const {settledGoto, goNear} = require('./bots');
  const mk = () => {
    const bot = new EventEmitter();
    bot.pathfinder = {setGoal: (g) => bot.emit('goal_updated', g, false)};
    return bot;
  };
  const tick = () => new Promise((res) => setTimeout(res, 5));
  const goal = {};
  let bot = mk(), settled = null;
  settledGoto(bot, goal).then(() => (settled = 'ok'), (e) => (settled = e.message));
  bot.emit('path_update', {status: 'partial', path: []}); // still searching: no arrival
  await tick();
  assert.strictEqual(settled, null, 'a partial empty path is no arrival');
  bot.emit('goal_reached', goal);
  await tick();
  assert.strictEqual(settled, 'ok');
  assert.strictEqual(bot.listenerCount('path_update') + bot.listenerCount('goal_reached') + bot.listenerCount('goal_updated') + bot.listenerCount('path_stop'), 0, 'no listener left behind');
  for (const [act, want] of [[(b) => b.emit('path_update', {status: 'noPath', path: []}), /No path/], [(b) => b.emit('path_update', {status: 'timeout', path: [1]}), /Took to long/],
    [(b) => b.pathfinder.setGoal(null), /goal was changed/], [(b) => b.emit('path_stop'), /stopped/]]) {
    bot = mk();
    const p = settledGoto(bot, goal);
    act(bot);
    await assert.rejects(p, want);
  }
  { // on farmland (15/16 high) the search starts one up and finds the goal reached, but the plugin checks the
    // floored position and never says goal_reached: an empty successful path there is an arrival (sandbox wheat field)
    const {Vec3} = require('vec3');
    const onFarmland = {isEnd: (p) => p.y === 68};
    bot = mk();
    let cleared = false;
    bot.entity = {position: new Vec3(3301.3, 67.94, 2980.5)};
    bot.pathfinder.setGoal = (g) => { if (g === null) cleared = true; bot.emit('goal_updated', g, false); };
    settled = null;
    settledGoto(bot, onFarmland).then(() => (settled = 'ok'), (e) => (settled = e.message));
    bot.emit('path_update', {status: 'success', path: []});
    await tick();
    assert.deepStrictEqual([settled, cleared], ['ok', true]);
    bot = mk();
    bot.entity = {position: new Vec3(0.5, 64, 0.5)};
    settled = null;
    settledGoto(bot, onFarmland).then(() => (settled = 'ok'), (e) => (settled = e.message));
    bot.emit('path_update', {status: 'success', path: []});
    await tick();
    assert.strictEqual(settled, null, 'an empty path away from the goal is no arrival');
  }
  { // the pathfinder plugin arrives after createBot: goto is swapped at spawn
    const {useSettledGoto} = require('./bots');
    const b = new EventEmitter();
    useSettledGoto(b);
    const upstream = async () => {};
    b.pathfinder = {goto: upstream}; // what loadPlugin installs later
    b.emit('spawn');
    assert.notStrictEqual(b.pathfinder.goto, upstream);
  }
  // goNear: a walk interrupted by a fight waits for it and is not a failed try
  const {Vec3} = require('vec3');
  let calls = 0, busy = false;
  const b2 = Object.assign(new EventEmitter(), {entity: {position: new Vec3(0, 64, 0)}, game: {dimension: 'overworld'},
    pathfinder: {goto: async () => { calls++; if (calls <= 5) { busy = true; setTimeout(() => (busy = false), 10); throw new Error('The goal was changed before it could be completed!'); } }, stop() {}, setGoal() {}}});
  const r = {bot: b2, world: {hostilesNear: () => []}, emit() {}, protectedAreas: [], combat: {get busy() { return busy; }}};
  await goNear(r, {t: {}, cancelled: false}, 10, 64, 0, 1);
  assert.strictEqual(calls, 6, 'five fight interruptions, then the walk');
  // ... also when the fight's end changed the goal: release() clears it while busy is already false, and bot2's
  // shaft failed 60 times in 6 h with "The goal was changed" (main server, 2026-10-15). A changed combat epoch is
  // no failed try either.
  calls = 0;
  const combat = {busy: false, epoch: 0};
  b2.pathfinder.goto = async () => { calls++; if (calls <= 5) { combat.epoch++; throw new Error('The goal was changed before it could be completed!'); } };
  await goNear({...r, combat}, {t: {}, cancelled: false}, 10, 64, 0, 1);
  assert.strictEqual(calls, 6, 'five fights that ended mid-walk, then the walk');
  // a climb with no way up digging natural ground only digs anything, then the job's limit is back (bot3, wheatfarm,
  // in a sandstone cave under a cobblestone lid, 2026-10-16)
  const seen = [], infos = [];
  const b3 = Object.assign(new EventEmitter(), {entity: {position: new Vec3(0.5, 59, 0.5)}, game: {dimension: 'overworld'}, inventory: {items: () => [{name: 'iron_pickaxe'}]},
    blockAt: (p) => (p.y === 63 ? {boundingBox: 'block', name: 'cobblestone'} : {boundingBox: 'empty', name: 'air'}),
    pathfinder: {searchRadius: -1, stop() {}, setGoal() {}, goto: async () => {
      seen.push(!!r3.digOnly);
      if (b3.entity.position.y >= 64) return;
      if (r3.digOnly) throw new Error('No path to the goal!');
      b3.entity.position = new Vec3(0.5, 68, 0.5);
    }}});
  const {NATURAL} = require('./bots');
  const r3 = {bot: b3, world: {hostilesNear: () => []}, emit: (k, t) => infos.push(t), protectedAreas: [], combat: {busy: false, epoch: 0}, digOnly: NATURAL, digBox: {x1: 50, z1: 50, x2: 60, z2: 60}};
  await goNear(r3, {t: {}, cancelled: false}, 0, 68, 0, 1);
  assert.ok(seen[0] && seen.includes(false) && seen.at(-1), `limited, then out digging anything, then the walk with the limit: ${seen}`);
  assert.ok(r3.digOnly === NATURAL && r3.digBox && infos.some((t) => /climbing out digging anything/.test(t)), infos.join('|'));
  // a job that digs nothing at all (seal, level) keeps that: no way up stays "No path"
  b3.entity.position = new Vec3(0.5, 59, 0.5);
  r3.digOnly = /(?!)/;
  await assert.rejects(goNear(r3, {t: {}, cancelled: false}, 0, 68, 0, 1), /No path/);
})();

{ // smelt takes what goes in, not what comes out nor an ore that drops its item
  const {VALIDATE} = require('./bots');
  assert.deepStrictEqual(VALIDATE.smelt({item: 'raw_iron', count: 8}), {item: 'raw_iron', count: 8});
  assert.throws(() => VALIDATE.smelt({item: 'iron_ingot', count: 9}), /what comes out: smelt raw_iron/);
  assert.throws(() => VALIDATE.smelt({item: 'coal_ore', count: 4}), /mine the ore/);
  assert.doesNotThrow(() => VALIDATE.smelt({item: 'beef', count: 4}));
}

{ // the model's plain words: crafted items are not mined, and craft takes the real item name
  const {VALIDATE} = require('./bots');
  assert.throws(() => VALIDATE.mine({block: 'torches', count: 10}), /crafted, not mined/);
  assert.deepStrictEqual(VALIDATE.mine({block: 'iron_ore', count: 3}), {block: 'iron_ore', count: 3});
  assert.deepStrictEqual(VALIDATE.craft({item: 'planks', count: 4}), {item: 'oak_planks', count: 4});
}

(async () => { // evictBots: bots on the real server are kicked (Velocity moves them to the sandbox), players stay
  const {Admin} = require('./admin');
  const sent = [];
  const a = new Admin({call: async (cmds) => { sent.push(...cmds); return cmds.map((c) => (c === 'minecraft:list' ? 'There are 3 of a max of 12 players online: bot3, MidariBread, bot17' : '')); }, events: {add() {}}});
  assert.deepStrictEqual(await a.evictBots(), ['bot3', 'bot17']);
  assert.deepStrictEqual(sent.slice(1), ['minecraft:kick bot3 bots play in the sandbox', 'minecraft:kick bot17 bots play in the sandbox']);
})();

(async () => { // ensureItem: an ingredient that cannot be crafted comes from the base chest before giving up
  const {makeCrafting} = require('./crafting');
  const items = [{name: 'cobblestone', count: 1}];
  const bot = {registry: {itemsByName: {cobblestone: {id: 1}}}, inventory: {items: () => items}, recipesAll: () => []};
  const asked = [];
  const c = makeCrafting({goNear: async () => {}, guard() {}, fetch: async (r, job, item, n) => { asked.push([item, n]); items[0].count += n; }});
  await c.ensureItem({bot}, {}, 'cobblestone', 3);
  assert.deepStrictEqual(asked, [['cobblestone', 2]]);
  const none = makeCrafting({goNear: async () => {}, guard() {}, fetch: async () => {}});
  await assert.rejects(none.ensureItem({bot}, {}, 'cobblestone', 9), /need 6 more cobblestone/);
})();

(async () => { // ensureItem: with neither stone at hand, a stone pickaxe is planned from cobblestone, not cobbled_deepslate (bot1, 2026-10-16)
  const {makeCrafting} = require('./crafting');
  const items = [{name: 'stick', count: 2}];
  const names = {1: 'cobbled_deepslate', 2: 'cobblestone', 3: 'stick', 4: 'stone_pickaxe'};
  const variant = (stone) => ({requiresTable: false, result: {count: 1}, delta: [{id: stone, count: -3}, {id: 3, count: -2}, {id: 4, count: 1}]});
  const bot = {registry: {itemsByName: {stone_pickaxe: {id: 4}, cobblestone: {id: 2}, cobbled_deepslate: {id: 1}, stick: {id: 3}}, items: Object.fromEntries(Object.entries(names).map(([id, name]) => [id, {name}]))},
    inventory: {items: () => items}, recipesAll: (id) => (id === 4 ? [variant(1), variant(2)] : []),
    recipesFor: () => [{result: {count: 1}}], craft: async () => items.push({name: 'stone_pickaxe', count: 1})};
  const asked = [];
  const c = makeCrafting({goNear: async () => {}, guard() {}, fetch: async (r, job, item, n) => { asked.push(item); items.push({name: item, count: n}); }});
  await c.ensureItem({bot}, {}, 'stone_pickaxe', 1);
  assert.deepStrictEqual(asked, ['cobblestone']);
})();

(async () => { // bookCraft: the server lays out a recipe from the bot's recipe book, the result comes out with a shift-click
  const {EventEmitter} = require('events');
  const {trackRecipeBook, bookCraft} = require('./crafting');
  const client = new EventEmitter(), sent = [], clicks = [];
  const window = new EventEmitter();
  window.id = 3;
  const bot = Object.assign(new EventEmitter(), {_client: client, openBlock: async () => window, closeWindow: (w) => sent.push(['close', w.id]), clickWindow: async (...a) => clicks.push(a)});
  client.write = (name, data) => { sent.push([name, data.recipeId]); if (data.recipeId === 8) setImmediate(() => window.emit('updateSlot:0', null, {name: 'campfire'})); };
  trackRecipeBook(bot);
  bot.emit('inject_allowed');
  const shaped = (id, displayId) => ({recipe: {displayId, display: {type: 'crafting_shaped', data: {result: {type: 'item', data: id}}}}});
  client.emit('recipe_book_add', {replace: true, entries: [shaped(145, 7), shaped(145, 8), {recipe: {displayId: 9, display: {type: 'furnace', data: {result: {type: 'item', data: 145}}}}}]});
  assert.deepStrictEqual([...bot.recipeBook.get(145)], [7, 8]); // a furnace recipe is no craft
  assert.strictEqual(await bookCraft(bot, 145, {}), true); // recipe 7 cannot be laid out (2 s), 8 can
  assert.deepStrictEqual(sent, [['craft_recipe_request', 7], ['craft_recipe_request', 8], ['close', 3]]);
  assert.deepStrictEqual(clicks, [[0, 0, 1]]);
  assert.strictEqual(await bookCraft(bot, 999, {}), false); // not in the book: bot.craft() does it
  client.emit('recipe_book_remove', {recipeIds: [7, 8]});
  assert.strictEqual(await bookCraft(bot, 145, {}), false);
  // a table that does not open is named, with how far it is from the eyes
  const {Vec3} = require('vec3');
  const shut = {entity: {position: new Vec3(0, 64, 0)}, recipeBook: new Map([[5, new Set([1])]]), openBlock: async () => { throw new Error('Event windowOpen did not fire'); }};
  await assert.rejects(bookCraft(shut, 5, {name: 'crafting_table', position: new Vec3(3, 64, 0)}), /did not fire \(the crafting_table at 3 64 0, 3\.7 from the eyes\)/);
})();

(async () => { // ensureItem: bot.craft(recipe, 9) made 1 campfire and threw "missing ingredient"; the rest come in more rounds (sandbox 2026-10-17)
  const {makeCrafting} = require('./crafting');
  const items = [{name: 'campfire', count: 0}];
  const bot = {registry: {itemsByName: {campfire: {id: 1}}, items: {1: {name: 'campfire'}}}, inventory: {items: () => items},
    recipesAll: () => [{requiresTable: false, result: {count: 1}, delta: [{id: 1, count: 1}]}], recipesFor: () => [{result: {count: 1}}],
    craft: async (recipe, n) => { items[0].count++; if (n > 1) throw new Error('missing ingredient'); }};
  await makeCrafting({goNear: async () => {}, guard() {}}).ensureItem({bot}, {}, 'campfire', 9);
  assert.strictEqual(items[0].count, 9);
  bot.craft = async () => { throw new Error('missing ingredient'); }; // no progress at all: the error, after 3 rounds
  await assert.rejects(makeCrafting({goNear: async () => {}, guard() {}}).ensureItem({bot}, {}, 'campfire', 10), /missing ingredient/);
})();

(async () => { // ensureItem: a fetch that walks far is followed by a table near the bot, not the one found first (2026-10-18)
  const {makeCrafting} = require('./crafting');
  const {Vec3} = require('vec3');
  const items = [];
  const at = (n) => items.find((i) => i.name === n);
  const tables = [], craftedAt = [];
  const bot = {
    entity: {position: new Vec3(0.5, 64, 0.5)},
    registry: {itemsByName: {furnace: {id: 1}, cobblestone: {id: 2}}, items: {1: {name: 'furnace'}, 2: {name: 'cobblestone'}}, blocksByName: {crafting_table: {id: 50}}},
    inventory: {items: () => items},
    recipesAll: (id) => (id === 1 ? [{requiresTable: true, result: {count: 1}, delta: [{id: 2, count: -8}, {id: 1, count: 1}]}] : []),
    recipesFor: () => [{result: {count: 1}}],
    findBlock: () => { const p = bot.entity.position.floored().offset(1, 0, 0); tables.push(p.x); return {name: 'crafting_table', position: p}; },
    blockAt: (p) => ({name: 'crafting_table', position: p}),
    craft: async (_recipe, _n, where) => { craftedAt.push(where.position.x); at('cobblestone').count -= 8; items.push({name: 'furnace', count: 1}); },
  };
  const fetch = async (_r, _job, item, n) => { items.push({name: item, count: n}); bot.entity.position = new Vec3(85.5, 64, 0.5); }; // the supply chest
  await makeCrafting({goNear: async () => {}, guard() {}, fetch}).ensureItem({bot}, {}, 'furnace', 1);
  assert.deepStrictEqual([tables, craftedAt], [[1, 86], [86]], 'crafted at the table by the supply chest');
})();

(async () => { // ensurePlanks: no logs in hand come from the base chest (bot3 could not make a hoe beside 87 logs, 2026-10-15)
  const {makeCrafting} = require('./crafting');
  const items = [];
  const bot = {registry: {itemsByName: {oak_planks: {id: 5}}}, inventory: {items: () => items}, recipesFor: () => [{}],
    craft: async (recipe, n) => { items.find((i) => i.name === 'oak_log').count -= n; items.push({name: 'oak_planks', count: 4 * n}); }};
  const asked = [];
  const c = makeCrafting({goNear: async () => {}, guard() {}, fetch: async (r, job, item, n) => { asked.push([item, n]); items.push({name: 'oak_log', count: n}); }});
  await c.ensurePlanks({bot}, {}, 6);
  assert.deepStrictEqual(asked, [['logs', 2]]);
  assert.ok(items.some((i) => i.name === 'oak_planks' && i.count >= 6));
  const none = makeCrafting({goNear: async () => {}, guard() {}, fetch: async () => {}});
  await assert.rejects(none.ensurePlanks({bot: {...bot, inventory: {items: () => []}}}, {}, 2), /no logs/);
})();

(async () => { // only a fit bot walks up to a mob, never to a creeper; an unfit one still hits what comes close (2026-10-16)
  const {Combat} = require('./combat');
  const {Vec3} = require('vec3');
  const mob = (name, x) => ({id: x, name, type: 'hostile', position: new Vec3(x, 64, 0), height: 1.8});
  const run = async (gear, ents) => {
    const c = Object.create(Combat.prototype);
    const goals = [], hits = [];
    const slots = {head: gear ? {name: 'iron_helmet'} : null, torso: gear ? {name: 'iron_chestplate'} : null};
    const bot = {
      health: 20, food: 20, entity: {position: new Vec3(0, 64, 0)}, entities: Object.fromEntries(ents.map((e) => [e.id, e])),
      inventory: {items: () => (gear ? [{name: 'iron_sword'}] : []), slots: {1: slots.head, 2: slots.torso}},
      getEquipmentDestSlot: (s) => ({head: 1, torso: 2, legs: 3, feet: 4})[s],
      registry: {blocksByName: {}}, findBlock: () => null, game: {dimension: 'overworld'},
      pathfinder: {setGoal: (g) => goals.push(g)},
    };
    Object.assign(c, {r: {bot, online: true, name: 'b', world: {noteMob() {}}, getSettings: () => ({defend: true, fightRange: 8, retreatHealth: 8}), log() {}},
      epoch: 0, busy: false, mode: null, ignore: new Map(), ticks: 1, eat: async () => {}, fight: async (t) => hits.push(t.name), scanBlocks() {}});
    await c.tick();
    return {mode: c.mode, hits};
  };
  assert.strictEqual((await run(true, [mob('zombie', 6)])).mode, 'hunt', 'armoured and armed: it goes for the zombie');
  assert.strictEqual((await run(false, [mob('zombie', 6)])).mode, null, 'bare: it lets the zombie come');
  assert.deepStrictEqual((await run(false, [mob('zombie', 3)])).hits, ['zombie'], 'and hits it once it is close');
  assert.strictEqual((await run(true, [mob('creeper', 7)])).mode, null, 'a creeper 7 blocks off is never hunted');
})();

(async () => { // shield: up between swings, down for the swing; a creeper is kited, struck from range (2026-10-17)
  const {Combat, hasShield} = require('./combat');
  const {Vec3} = require('vec3');
  const mk = (shield, mobs) => {
    const log = [], goals = [];
    const bot = {health: 20, food: 20, entity: {position: new Vec3(0, 64, 0), onGround: false, velocity: {y: -1}}, game: {dimension: 'overworld'},
      entities: Object.fromEntries(mobs.map((m) => [m.id, m])), heldItem: {name: 'iron_sword', type: 1},
      inventory: {items: () => [{name: 'iron_sword', type: 1}], slots: {45: shield ? {name: 'shield'} : null}}, getEquipmentDestSlot: (s) => (s === 'off-hand' ? 45 : 5),
      registry: {blocksByName: {}}, findBlock: () => null, blockAt: () => ({name: 'air'}), lookAt: async () => {}, setControlState() {}, waitForTicks: async () => {},
      activateItem: (off) => log.push(off ? 'up' : 'use'), deactivateItem: () => log.push('down'), attack: (e) => log.push(`hit ${e.name}`),
      pathfinder: {setGoal: (g) => goals.push(g)}};
    const c = new Combat({bot, online: true, name: 'bot1', world: {noteMob() {}}, log() {}, getSettings: () => ({defend: true, retreatHealth: 8, fightRange: 8})});
    c.stop();
    return {c, bot, log, goals};
  };
  const mob = (name, x) => ({id: x, name, type: 'hostile', position: new Vec3(x, 64, 0), height: 1.8});
  let t = mk(true, [mob('zombie', 2)]);
  assert.strictEqual(hasShield(t.bot), true);
  await t.c.tick();
  assert.deepStrictEqual(t.log, ['down', 'hit zombie', 'up'].slice(t.log[0] === 'down' ? 0 : 1), 'down for the swing, up again at once: ' + t.log);
  t.c.lastAttack = Date.now(); // cooling down: the next tick only raises (it is up already)
  await t.c.tick();
  assert.strictEqual(t.log.at(-1), 'up');
  t = mk(false, [mob('zombie', 2)]);
  await t.c.tick();
  assert.deepStrictEqual(t.log, ['hit zombie'], 'no shield: no blocking');
  for (const shield of [true, false]) {
    t = mk(shield, [mob('creeper', 3)]);
    t.bot.waitForTicks = async () => { t.bot.entities[3].isValid = false; }; // gone after a tick
    await t.c.tick();
    assert.ok(t.log.includes('hit creeper') && t.c.mode === null, `kited and struck, shield ${shield}: ${t.log}`);
  }
})();

(async () => { // air: under water with little left the bot surfaces before anything else, then goes on (6 drownings, 2026-10-17)
  const {Combat} = require('./combat');
  const {Vec3} = require('vec3');
  const controls = {}, goals = [];
  let roof = true; // a stone roof at y 57 over the bot: it needs the pathfinder to the air at 2 60 0
  const water = (p) => (roof && p.y === 57 && p.x === 0 ? {name: 'stone', boundingBox: 'block'} : p.y < 60 ? {name: 'water', boundingBox: 'empty'} : {name: 'air', boundingBox: 'empty'});
  const bot = {health: 20, food: 20, ownAir: 6, oxygenLevel: 20, entity: {position: new Vec3(0.5, 55, 0.5)}, entities: {}, game: {dimension: 'overworld'},
    registry: {blocksByName: {air: {id: 0}, cave_air: {id: 1}}}, blockAt: water, setControlState: (k, v) => { controls[k] = v; },
    findBlock: ({useExtraInfo}) => [new Vec3(1, 50, 0), new Vec3(2, 60, 0), new Vec3(3, 61, 0)].map((p) => ({position: p})).find(useExtraInfo) ?? null,
    pathfinder: {setGoal: (g) => goals.push(g)}, inventory: {items: () => [], slots: {}}, getEquipmentDestSlot: () => 5};
  const c = new Combat({bot, online: true, name: 'bot1', world: {noteMob() {}}, log() {}, getSettings: () => ({defend: true, retreatHealth: 8, fightRange: 8})});
  c.stop();
  await c.tick();
  assert.deepStrictEqual([c.mode, c.busy, controls.jump], ['air', true, true]);
  assert.deepStrictEqual([goals[0].x, goals[0].y, goals[0].z], [2, 59, 0], 'feet in the water under the air at 2 60 0, not the cave at 1 50 0');
  bot.ownAir = 19;
  await c.tick();
  assert.deepStrictEqual([c.mode, c.busy, controls.jump], [null, false, false], 'breathing again: on with the job');
  // open water up to the air: straight up, no pathfinder goal (it let go of the jump, sandbox 2026-10-17)
  roof = false;
  bot.ownAir = 5;
  await c.tick();
  assert.deepStrictEqual([c.mode, controls.jump, goals.at(-1)], ['air', true, null]);
  // on dry land a low air reading (another entity's, via mineflayer's oxygenLevel) is ignored (all three bots, 2026-10-17)
  c.release();
  bot.entity.position = new Vec3(0.5, 61, 0.5);
  bot.ownAir = 5;
  bot.oxygenLevel = 5;
  await c.tick();
  assert.strictEqual(c.mode, null, 'head in the air: no surfacing');
})();

(async () => { // air within reach: it swims there itself; no air at all: it digs the roof (bot1 drowned beside air, 2026-10-19)
  const {Combat} = require('./combat');
  const {Vec3} = require('vec3');
  const controls = {}, goals = [], ticks = [], dug = [];
  let air = [new Vec3(1, 57, 0)];
  const blockAt = (p) => (p.y === 57 && p.x === 0 ? {name: 'stone', boundingBox: 'block', position: p} : p.y < 58 ? {name: 'water', boundingBox: 'empty'} : {name: 'air', boundingBox: 'empty'});
  const bot = {health: 20, food: 20, ownAir: 6, oxygenLevel: 20, entity: {position: new Vec3(0.5, 55, 0.5), onGround: true}, entities: {}, game: {dimension: 'overworld'},
    registry: {blocksByName: {air: {id: 0}, cave_air: {id: 1}}}, blockAt, setControlState: (k, v) => { controls[k] = v; },
    findBlock: ({useExtraInfo}) => air.map((p) => ({position: p})).find(useExtraInfo) ?? null, lookAt: async () => {},
    on: (e, f) => ticks.push(f), removeListener: (e, f) => ticks.splice(ticks.indexOf(f), 1), canDigBlock: () => true, dig: async (b) => dug.push(b.name),
    pathfinder: {setGoal: (g) => goals.push(g)}, inventory: {items: () => [], slots: {}}, getEquipmentDestSlot: () => 5};
  const c = new Combat({bot, online: true, name: 'bot1', protectedAreas: [], world: {noteMob() {}}, log() {}, getSettings: () => ({defend: true, retreatHealth: 8, fightRange: 8})});
  c.stop();
  await c.tick();
  assert.deepStrictEqual([c.mode, goals.at(-1), ticks.length, controls.forward, controls.jump], ['air', null, 1, true, true], 'air 1.3 away: swims, no pathfinder');
  c.release();
  assert.deepStrictEqual([ticks.length, controls.forward], [0, false], 'steering ends with the mode');
  air = [];
  await c.tick();
  await new Promise((res) => setImmediate(res));
  assert.deepStrictEqual([c.mode, dug, controls.jump, c.straightUp], ['air', ['stone'], true, true], 'no air: the roof is dug, then up');
})();

{ // an enderman is left alone until one hits: then those near are threats (2026-10-20)
  const {provoked} = require('./combat');
  const {Vec3} = require('vec3');
  const me = new Vec3(0, 64, 0), now = 100000;
  const ender = (x) => ({name: 'enderman', position: new Vec3(x, 64, 0)});
  assert.strictEqual(provoked(ender(2), [], me, now), false, 'no hit: left alone');
  assert.strictEqual(provoked(ender(2), [{t: now - 3000, by: 'enderman'}], me, now), true, 'hit 3 s ago: fought');
  assert.strictEqual(provoked(ender(9), [{t: now - 3000, by: 'enderman'}], me, now), false, 'too far');
  assert.strictEqual(provoked(ender(2), [{t: now - 15000, by: 'enderman'}], me, now), false, 'an old hit');
  assert.strictEqual(provoked(ender(2), [{t: now - 3000, by: 'zombie'}], me, now), false, 'hit by something else');
}

{ // a guard job fights even with the defend setting off
  const {Combat} = require('./combat');
  const c = Object.create(Combat.prototype);
  c.r = {getSettings: () => ({defend: false, fightRange: 8}), current: {type: 'guard'}};
  assert.strictEqual(c.settings().defend, true);
  c.r.current = {type: 'mine'};
  assert.strictEqual(c.settings().defend, false);
}

(async () => { // rescue: three no-path failures in a row, or 8 min climbing on one spot, teleport the bot to the base
  const {Rescue, STUCK_MS} = require('./rescue');
  const sent = [], said = [];
  let t = 0, online = ['bot4', 'bot2'];
  let reply = 'Teleported bot4 to -269.500000, 66.000000, -215.500000';
  const call = async (c) => (c[0] === 'minecraft:list' ? [`There are ${online.length} of a max of 12 players online: ${online.join(', ')}`] : (sent.push(...c), [reply]));
  const r = new Rescue({call, events: {add: (b, k, x) => said.push(x)}, target: () => ({x: -270, y: 66, z: -216}), now: () => t});
  const settle = () => new Promise((res) => setImmediate(() => setImmediate(res)));
  const fail = (bot, why = 'could not reach 1 2 3: No path to the goal!') => r.event({bot, kind: 'fail', text: `failed: goto 1 2 3 - ${why}`});
  fail('bot4'); fail('bot4');
  r.event({bot: 'bot4', kind: 'done', text: 'finished: mine stone 2'}); // a success in between resets
  fail('bot4'); fail('bot4');
  fail('bot4', 'chest full'); // another failure too
  fail('bot4'); fail('bot4'); fail('bot4');
  await settle();
  // only onto ground with room to stand (the old landing on the main server had air under it, 2026-10-19)
  assert.deepStrictEqual(sent, ['execute unless block -270 65 -216 #minecraft:air if block -270 66 -216 #minecraft:air if block -270 67 -216 #minecraft:air run minecraft:tp bot4 -269.5 66 -215.5']);
  assert.match(said[0], /rescued: no path 3 times in a row, teleported to the base \(sandbox\)/);
  fail('bot4'); fail('bot4'); fail('bot4'); // within 10 min: not again
  await settle();
  assert.strictEqual(sent.length, 1);
  t += 600000; fail('bot4'); fail('bot4'); fail('bot4');
  await settle();
  assert.strictEqual(sent.length, 2);
  r.event({bot: 'bad name;op x', kind: 'fail', text: 'No path to the goal'}); r.event({bot: 'bad name;op x', kind: 'fail', text: 'No path to the goal'}); r.event({bot: 'bad name;op x', kind: 'fail', text: 'No path to the goal'});
  await settle();
  assert.strictEqual(sent.length, 2, 'only bot names reach the console');
  // a bot on the other server is left alone: no tp, nothing claimed (bot2 and bot3 "rescued" by the sandbox, 2026-10-15)
  online = ['bot4']; said.length = 0;
  fail('bot2'); fail('bot2'); fail('bot2');
  await settle();
  assert.deepStrictEqual([sent.length, said], [2, []]);
  // no room to land: said, not claimed
  online = ['bot2']; reply = '';
  fail('bot2'); fail('bot2'); fail('bot2');
  await settle();
  assert.match(said.at(-1), /rescue failed \(sandbox\): no room to land at -270 66 -216/);

  // stuck: climbing on one spot for 8 min (bot2 in the shaft under the plaza, 2026-10-19); waiting or a move resets it
  const m = new Rescue({call, events: {add: (b, k, x) => said.push(x)}, target: () => ({x: -273, y: 66, z: -211}), now: () => t, label: 'main server'});
  online = ['bot2', 'bot3']; reply = 'Teleported bot2 to -272.5, 66, -210.5'; sent.length = 0; said.length = 0;
  const snap = (name, pos, activity = 'climbing to Y 58 towards -252 58 -197') => ({name, online: true, job: {type: 'light'}, pos, activity});
  m.watch([snap('bot2', [-276, 47, -213]), snap('bot3', [-254, 66, -241], 'waiting for the wheat to grow')]);
  t += STUCK_MS - 60000; m.watch([snap('bot2', [-276, 48, -213]), snap('bot3', [-254, 66, -241], 'waiting for the wheat to grow')]);
  await settle();
  assert.strictEqual(sent.length, 0, 'not yet');
  t += 60000; m.watch([snap('bot2', [-276, 47, -213]), snap('bot3', [-254, 66, -241], 'waiting for the wheat to grow')]);
  await settle();
  assert.deepStrictEqual([sent.length, /tp bot2 -272.5 66 -210.5$/.test(sent[0])], [1, true], 'bot2 out, the waiting bot3 left alone');
  assert.match(said[0], /rescued: stuck 8 min at -276 47 -213 \(climbing to Y 58/);
  m.watch([snap('bot3', [0, 64, 0], 'walking to 1 2 3')]);
  t += STUCK_MS; m.watch([snap('bot3', [8, 64, 0], 'walking to 1 2 3')]);
  await settle();
  assert.strictEqual(sent.length, 1, 'a bot that moves is not stuck');
})();

(async () => { // litematic: packed states cross longs; signed sizes locate the min corner
  const nbt = require('prismarine-nbt');
  const {gzipSync} = require('node:zlib');
  const {parseLitematic, billOfMaterials} = require('./schematic');
  const xyz = (p) => ({type: 'compound', value: Object.fromEntries(Object.entries(p).map(([k, value]) => [k, {type: 'int', value}]))});
  const palette = Array.from({length: 32}, () => ({Name: {type: 'string', value: 'minecraft:stone'}}));
  for (const [i, name] of ['air', 'cave_air', 'void_air', 'structure_void'].entries()) palette[i].Name.value = `minecraft:${name}`;
  palette[17] = {Name: {type: 'string', value: 'minecraft:oak_log'}, Properties: {type: 'compound', value: {axis: {type: 'string', value: 'z'}}}};
  const region = (position, size, states) => {
    // Pack as one integer, then slice longs independently of the reader's two-word extraction.
    const packed = states.reduce((n, state, i) => n | (BigInt(state) << BigInt(i * 5)), 0n);
    const longs = Array.from({length: Math.ceil(states.length * 5 / 64)}, (_, i) => {
      const word = packed >> BigInt(i * 64);
      return [Number(BigInt.asIntN(32, word >> 32n)), Number(BigInt.asIntN(32, word))];
    });
    return {type: 'compound', value: {Position: xyz(position), Size: xyz(size),
      BlockStatePalette: {type: 'list', value: {type: 'compound', value: palette}}, BlockStates: {type: 'longArray', value: longs}}};
  };
  const states = Array(32).fill(0);
  states[1] = 1; states[2] = 2; states[3] = 3;
  states[12] = 31; states[25] = 17; states[31] = 31;
  const neg = Array(12).fill(0); neg[0] = 17; neg[11] = 31;
  const regions = {
    positive: region({x: 10, y: 9, z: -5}, {x: 4, y: 2, z: 4}, states),
    negative: region({x: -4, y: 8, z: 3}, {x: -3, y: -2, z: -2}, neg),
  };
  const encode = (value) => gzipSync(nbt.writeUncompressed({type: 'compound', name: '', value}));
  const root = {Metadata: {type: 'compound', value: {Name: {type: 'string', value: 'packed test'}}}, Regions: {type: 'compound', value: regions}};
  const noAir = ({air, ...rest}) => rest; // explicit air cells (for tight builds) are checked with the highways
  assert.deepStrictEqual(noAir(await parseLitematic(encode(root))), {name: 'packed test', size: {x: 20, y: 4, z: 7}, offset: {x: -6, y: 7, z: -3}, blocks: [
    {x: 16, y: 2, z: 1, name: 'stone', props: {}},
    {x: 17, y: 3, z: 0, name: 'oak_log', props: {axis: 'z'}},
    {x: 19, y: 3, z: 1, name: 'stone', props: {}},
    {x: 0, y: 0, z: 5, name: 'oak_log', props: {axis: 'z'}},
    {x: 2, y: 1, z: 6, name: 'stone', props: {}},
  ]});
  { // schematicPlan applies a substitution: stone -> cobblestone, the oak log and its state stay (iron farm, 2026-10-15)
    const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcbots-subst-'));
    fs.writeFileSync(path.join(dir, 'packed.litematic'), encode(root));
    const plan = await require('./build').schematicPlan(dir, {file: 'packed.litematic', origin: {x: 0, y: 64, z: 0}, substitute: {stone: 'cobblestone'}});
    const names = new Set(plan.targets.map((t) => t.name));
    assert.ok(names.has('cobblestone') && !names.has('stone') && names.has('oak_log'), [...names].join());
    assert.strictEqual(plan.targets.find((t) => t.name === 'oak_log').props.axis, 'z');
    // fluids are no build targets (the builders waited on "water"); the sources are kept for a bucket step
    const str = (value) => ({type: 'string', value});
    palette[5] = {Name: str('minecraft:water'), Properties: {type: 'compound', value: {level: str('0')}}};
    palette[6] = {Name: str('minecraft:water'), Properties: {type: 'compound', value: {level: str('3')}}};
    palette[7] = {Name: str('minecraft:bubble_column'), Properties: {type: 'compound', value: {drag: str('false')}}};
    palette[8] = {Name: str('minecraft:lava'), Properties: {type: 'compound', value: {level: str('0')}}};
    const st = [31, 5, 6, 7, 8, 0, 0, 0]; // stone, water source, flowing water, bubble column, lava source
    fs.writeFileSync(path.join(dir, 'fluids.litematic'), encode({Metadata: root.Metadata, Regions: {type: 'compound', value: {r: region({x: 0, y: 0, z: 0}, {x: 2, y: 2, z: 2}, st)}}}));
    const wet = await require('./build').schematicPlan(dir, {file: 'fluids.litematic', origin: {x: 0, y: 64, z: 0}});
    assert.deepStrictEqual(wet.targets.map((t) => t.name), ['stone']);
    assert.deepStrictEqual(wet.fluids.map((f) => f.name).sort(), ['lava', 'water', 'water'], 'the source, the bubble column and the lava; not the flowing water');
    fs.rmSync(dir, {recursive: true});
  }
  await assert.rejects(parseLitematic(encode({})), /missing Regions/);
  const bad = region({x: 0, y: 0, z: 0}, {x: 1, y: 1, z: 1}, [0]);
  bad.value.BlockStatePalette.value.value = [];
  await assert.rejects(parseLitematic(encode({Regions: {type: 'compound', value: {bad}}})), /bad palette/);
  const short = region({x: 0, y: 0, z: 0}, {x: 4, y: 2, z: 4}, states);
  short.value.BlockStates.value.pop();
  await assert.rejects(parseLitematic(encode({Regions: {type: 'compound', value: {short}}})), /truncated BlockStates/);
  const index = region({x: 0, y: 0, z: 0}, {x: 1, y: 1, z: 1}, [31]);
  index.value.BlockStatePalette.value.value = palette.slice(0, 2);
  await assert.rejects(parseLitematic(encode({Regions: {type: 'compound', value: {index}}})), /bad palette index/);
  const empty = region({x: 0, y: 0, z: 0}, {x: 1, y: 1, z: 1}, [0]);
  assert.deepStrictEqual(noAir(await parseLitematic(encode({Regions: {type: 'compound', value: {empty}}}))), {name: '', size: {x: 0, y: 0, z: 0}, offset: {x: 0, y: 0, z: 0}, blocks: []});

  const b = (name, props = {}) => ({name, props});
  const bom = billOfMaterials([
    b('oak_door', {half: 'lower'}), b('oak_door', {half: 'upper'}),
    b('red_bed', {part: 'foot'}), b('red_bed', {part: 'head'}), b('stone_slab', {type: 'double'}),
    b('wall_torch'), b('potted_poppy'), b('candle', {candles: '4'}), b('not_a_block'), b('not_a_block'),
    b('sunflower', {half: 'upper'}),
  ]);
  assert.deepStrictEqual(bom, {items: {candle: 4, stone_slab: 2, flower_pot: 1, oak_door: 1, poppy: 1, red_bed: 1, torch: 1}, unknown: ['not_a_block']});
  assert.deepStrictEqual(Object.values(bom.items), [4, 2, 1, 1, 1, 1, 1]);
  assert.deepStrictEqual(billOfMaterials([
    b('soul_wall_torch'), b('redstone_wall_torch'), b('oak_wall_sign'), b('oak_wall_hanging_sign'),
    b('white_wall_banner'), b('player_wall_head'), b('skeleton_wall_skull'), b('redstone_wire'), b('tripwire'),
    b('sea_pickle', {pickles: '3'}), b('turtle_egg', {eggs: '2'}), b('snow', {layers: '8'}),
    ...['water', 'lava', 'fire', 'soul_fire', 'bubble_column', 'piston_head', 'moving_piston', 'frosted_ice', 'light'].map((name) => b(name)),
  ]), {items: {snow: 8, sea_pickle: 3, turtle_egg: 2, oak_hanging_sign: 1, oak_sign: 1, player_head: 1, redstone: 1,
    redstone_torch: 1, skeleton_skull: 1, soul_torch: 1, string: 1, white_banner: 1}, unknown: []});
  assert.deepStrictEqual(billOfMaterials([b('zzz'), b('aaa'), b('zzz')]).unknown, ['zzz', 'aaa']);
  console.log('schematic: packed regions and bill of materials ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });

// Material plans merge needs before rounding shared intermediates.
{
  const assert = require('node:assert/strict');
  const {planMaterials: plan} = require('./recipes');
  const gathered = (p) => Object.fromEntries(p.gather.map(({item, count}) => [item, count]));
  const c = (item, count, crafts, ingredients, table = false) => ({item, count, crafts, ingredients, table});
  const s = (item, count, from) => ({item, count, from, per: 1});
  const emptyFuel = {item: 'coal', count: 0};

  const torch = plan({torch: 8});
  assert.deepStrictEqual(gathered(torch), {oak_log: 1, coal: 2});
  assert.deepStrictEqual(torch.craft, [c('oak_planks', 2, 1, {oak_log: 1}),
    c('stick', 2, 1, {oak_planks: 2}), c('torch', 8, 2, {coal: 2, stick: 2})]);
  assert.deepStrictEqual(torch.smelt, []);
  assert.deepStrictEqual(torch.fuel, emptyFuel);
  assert.deepStrictEqual(torch.unknown, []);
  assert.deepStrictEqual(torch.gather.map(({how}) => how), ['chop oak_log', 'mine coal_ore']);

  for (const items of [{oak_stairs: 8, oak_planks: 5}, {oak_planks: 5, oak_stairs: 8}]) {
    const p = plan(items);
    assert.deepStrictEqual(gathered(p), {oak_log: 5});
    assert.deepStrictEqual(p.craft, [c('oak_planks', 17, 5, {oak_log: 5}), c('oak_stairs', 8, 2, {oak_planks: 12}, true)]);
  }
  const glass = plan({glass: 12});
  assert.deepStrictEqual(gathered(glass), {sand: 12, coal: 2});
  assert.deepStrictEqual(glass.smelt, [s('glass', 12, 'sand')]);
  assert.deepStrictEqual(glass.craft, []);
  assert.deepStrictEqual(glass.fuel, {item: 'coal', count: 2});

  const bricks = plan({stone_bricks: 8});
  assert.deepStrictEqual(gathered(bricks), {cobblestone: 8, coal: 1});
  assert.deepStrictEqual(bricks.smelt, [s('stone', 8, 'cobblestone')]);
  assert.deepStrictEqual(bricks.craft, [c('stone_bricks', 8, 2, {stone: 8})]);
  assert.deepStrictEqual(bricks.fuel, {item: 'coal', count: 1});

  const iron = plan({iron_block: 1});
  assert.deepStrictEqual(gathered(iron), {raw_iron: 9, coal: 2});
  assert.deepStrictEqual(iron.smelt, [s('iron_ingot', 9, 'raw_iron')]);
  assert.deepStrictEqual(iron.craft, [c('iron_block', 1, 1, {iron_ingot: 9}, true)]);
  const chest = plan({chest: 2});
  assert.deepStrictEqual(gathered(chest), {oak_log: 4});
  assert.deepStrictEqual(chest.craft, [c('oak_planks', 16, 4, {oak_log: 4}), c('chest', 2, 2, {oak_planks: 16}, true)]);
  assert.deepStrictEqual(plan({white_wool: 1}), {gather: [], smelt: [], craft: [], fuel: emptyFuel, unknown: ['white_wool']});

  const stocked = plan({oak_stairs: 8, oak_planks: 5}, {have: {oak_planks: 5, oak_log: 1}});
  assert.deepStrictEqual(gathered(stocked), {oak_log: 2});
  assert.deepStrictEqual(stocked.craft, [c('oak_planks', 12, 3, {oak_log: 3}), c('oak_stairs', 8, 2, {oak_planks: 12}, true)]);
  assert.deepStrictEqual(gathered(plan({glass: 12}, {have: {glass: 4, sand: 3, coal: 1}})), {sand: 5});
  assert.deepStrictEqual(plan({white_wool: 1}, {have: {string: 4}}).craft, [c('white_wool', 1, 1, {string: 4})]);
  const shared = plan({oak_stairs: 8, torch: 8});
  assert.deepStrictEqual(gathered(shared), {oak_log: 4, coal: 2});
  assert.strictEqual(shared.craft.filter(({item}) => item === 'oak_planks').length, 1);
  assert.deepStrictEqual(shared.craft[0], c('oak_planks', 14, 4, {oak_log: 4}));

  for (const items of [{iron_ingot: 9, iron_block: 1}, {iron_block: 1, iron_ingot: 9}]) {
    const p = plan(items);
    assert.deepStrictEqual(gathered(p), {raw_iron: 18, coal: 3});
    assert.deepStrictEqual(p.smelt, [s('iron_ingot', 18, 'raw_iron')]);
    assert.deepStrictEqual(p.craft, [c('iron_block', 1, 1, {iron_ingot: 9}, true)]);
    assert.deepStrictEqual(p.unknown, []);
  }
  const smooth = plan({smooth_stone: 8});
  assert.deepStrictEqual(gathered(smooth), {cobblestone: 8, coal: 2});
  assert.deepStrictEqual(smooth.smelt, [s('stone', 8, 'cobblestone'), s('smooth_stone', 8, 'stone')]);
  assert.deepStrictEqual(plan({spruce_log: 2}).gather, [{item: 'spruce_log', count: 2, how: 'chop spruce_log'}]);
  // Mined deepslate drops cobbled_deepslate; stripped logs come from an axe, not a tree.
  assert.deepStrictEqual(plan({deepslate: 2}).gather, [{item: 'cobbled_deepslate', count: 2, how: 'mine deepslate'}, {item: 'coal', count: 1, how: 'mine coal_ore'}]);
  assert.deepStrictEqual(plan({stripped_oak_log: 1}).unknown, ['stripped_oak_log']);
  assert.deepStrictEqual(plan({}), {gather: [], smelt: [], craft: [], fuel: emptyFuel, unknown: []});
  // Unpacking only when nothing else makes the item: nuggets from ingots, but never ingots from blocks.
  assert.deepStrictEqual(gathered(plan({iron_nugget: 25})), {raw_iron: 3, coal: 1});
  assert.deepStrictEqual(plan({iron_nugget: 25}).craft, [c('iron_nugget', 27, 3, {iron_ingot: 3})].map((x) => ({...x, count: 25})));
  assert.throws(() => plan({}, {version: 'not-a-version'}), /unsupported Minecraft version/);
  console.log('recipes: material plans ok');
}

{
  const assert = require('node:assert/strict');
  const placing = require('./placing');
  const {placement, skip, matches, itemOf, YAW, DIRS} = placing;
  assert.deepStrictEqual(Object.keys(placing).sort(), ['DIRS', 'YAW', 'itemOf', 'matches', 'placement', 'skip']);
  assert.deepStrictEqual(YAW, {north: 0, west: Math.PI / 2, south: Math.PI, east: 3 * Math.PI / 2});
  assert.deepStrictEqual(DIRS, {north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0]});
  const all = [
    {against: [0, -1, 0], face: [0, 1, 0], cursor: null, look: null},
    {against: [1, 0, 0], face: [-1, 0, 0], cursor: null, look: null},
    {against: [-1, 0, 0], face: [1, 0, 0], cursor: null, look: null},
    {against: [0, 0, 1], face: [0, 0, -1], cursor: null, look: null},
    {against: [0, 0, -1], face: [0, 0, 1], cursor: null, look: null},
    {against: [0, 1, 0], face: [0, -1, 0], cursor: null, look: null},
  ];
  const bottom = [all[0],
    {...all[1], cursor: [0, 0.25, 0.5]}, {...all[2], cursor: [1, 0.25, 0.5]},
    {...all[3], cursor: [0.5, 0.25, 0]}, {...all[4], cursor: [0.5, 0.25, 1]},
  ];
  const top = [
    {...all[1], cursor: [0, 0.75, 0.5]}, {...all[2], cursor: [1, 0.75, 0.5]},
    {...all[3], cursor: [0.5, 0.75, 0]}, {...all[4], cursor: [0.5, 0.75, 1]}, all[5],
  ];
  const looking = (ways, look) => ways.map((w) => ({...w, look}));
  const again = {against: [0, 0, 0], face: [0, 1, 0], cursor: null, look: null};
  const cases = [
    ['oak_log', {axis: 'x'}, ['axis'], [all[1], all[2]]],
    ['oak_log', {axis: 'y'}, ['axis'], [all[0], all[5]]],
    ['oak_log', {axis: 'z'}, ['axis'], [all[3], all[4]]],
    ['oak_slab', {type: 'bottom'}, ['type'], bottom],
    ['oak_slab', {type: 'top'}, ['type'], top],
    ['oak_slab', {type: 'double'}, ['type'], bottom, again],
    ['oak_trapdoor', {facing: 'north', half: 'top'}, ['facing', 'half'],
      [{...all[3], cursor: [0.5, 0.75, 0]}, {...all[5], look: 'south'}]],
    ['oak_trapdoor', {facing: 'east', half: 'bottom'}, ['facing', 'half'],
      [{...all[0], look: 'west'}, {...all[2], cursor: [1, 0.25, 0.5]}]],
    ['furnace', {facing: 'east', lit: 'true'}, ['facing'], looking(all, 'west')],
    ['barrel', {facing: 'up'}, ['facing'], looking(all, 'down')],
    ['barrel', {facing: 'down'}, ['facing'], looking(all, 'up')],
    ['oak_fence_gate', {facing: 'south'}, ['facing'], looking(all, 'south')],
    ['campfire', {facing: 'west'}, ['facing'], looking(all, 'west')],
    ['soul_campfire', {facing: 'east'}, ['facing'], looking(all, 'east')],
    ['red_bed', {part: 'foot', facing: 'north'}, ['facing'], looking([all[0]], 'north')],
    ['wall_torch', {facing: 'west'}, ['facing'], [all[1]]],
    ['soul_wall_torch', {facing: 'north'}, ['facing'], [all[3]]],
    ['redstone_wall_torch', {facing: 'east', lit: 'false'}, ['facing'], [all[2]]],
    ['torch', {}, [], [all[0]]], ['soul_torch', {}, [], [all[0]]], ['redstone_torch', {lit: 'true'}, [], [all[0]]],
    ['lantern', {hanging: 'true'}, ['hanging'], [all[5]]],
    ['lantern', {hanging: 'false'}, ['hanging'], [all[0]]],
    ['soul_lantern', {hanging: 'true'}, ['hanging'], [all[5]]],
    ['ladder', {facing: 'south'}, ['facing'], [all[4]]],
    ['white_carpet', {}, [], [all[0]]], ['oak_pressure_plate', {powered: 'true'}, [], [all[0]]],
    ['flower_pot', {}, [], [all[0]]], ['glass', {}, [], all],
    ['oak_fence', {north: 'true', south: 'false', east: 'false', west: 'true', waterlogged: 'false'}, [], all],
    ['oak_leaves', {persistent: 'true', distance: '1'}, [], all],
  ];
  for (const facing of ['north', 'south', 'east', 'west']) for (const half of ['bottom', 'top']) {
    cases.push(['oak_stairs', {facing, half, shape: 'straight', waterlogged: 'false'}, ['facing', 'half'], looking(half === 'top' ? top : bottom, facing)]);
  }
  for (const [facing, left, right] of [
    ['north', [0.25, 1, 0.5], [0.75, 1, 0.5]], ['south', [0.75, 1, 0.5], [0.25, 1, 0.5]],
    ['east', [0.5, 1, 0.25], [0.5, 1, 0.75]], ['west', [0.5, 1, 0.75], [0.5, 1, 0.25]],
  ]) for (const [hinge, cursor] of [['left', left], ['right', right]]) {
    cases.push(['oak_door', {facing, half: 'lower', hinge}, ['facing', 'half'], [{...all[0], cursor, look: facing}]]);
  }
  for (const name of ['smoker', 'blast_furnace', 'chest', 'trapped_chest', 'ender_chest', 'carved_pumpkin',
    'jack_o_lantern', 'loom', 'stonecutter', 'lectern', 'beehive', 'bee_nest', 'chiseled_bookshelf',
    'end_portal_frame', 'blue_glazed_terracotta']) cases.push([name, {facing: 'north'}, ['facing'], looking(all, 'south')]);
  for (const [name, props, check, ways, second] of cases) {
    const expected = {item: itemOf(name), check, ways, ...(second ? {again: second} : {})};
    assert.deepStrictEqual(placement(name, props), expected, `${name} ${JSON.stringify(props)}`);
    assert.deepStrictEqual(placement(`minecraft:${name}`, props), expected);
    for (const w of ways) {
      assert.ok(w.cursor === null || w.cursor.every((v) => v >= 0 && v <= 1));
      assert.deepStrictEqual(w.face, w.against.map((v) => v ? -v : 0));
    }
  }
  for (const [name, props] of [
    ['oak_sign', {rotation: '0'}], ['stone_button', {face: 'wall', facing: 'up'}],
    ['repeater', {facing: 'north', delay: '5'}], ['rail', {}], ['hopper', {facing: 'up'}],
    ['white_shulker_box', {}], ['note_block', {note: '25'}], ['candle', {}], ['sea_pickle', {}], ['stone', {candles: '2'}],
    ['stone', {pickles: '2'}], ['stone', {rotation: '0'}], ['bell', {attachment: 'floor'}],
    ['comparator', {}], ['piston', {}], ['sticky_piston', {}], ['observer', {}],
    ['dispenser', {}], ['dropper', {}], ['crafter', {}], ['powered_rail', {}], ['oak_wall_sign', {}],
    ['white_banner', {}], ['vine', {}], ['scaffolding', {}], ['anvil', {}], ['chipped_anvil', {}],
    ['damaged_anvil', {}], ['stone', {facing: 'north'}], ['stone', {half: 'bottom'}],
    ['stone', {type: 'left'}], ['stone', {hinge: 'left'}], ['stone', {part: 'foot'}],
    ['oak_log', {axis: 'bad'}], ['oak_stairs', {facing: 'up', half: 'bottom'}],
  ]) assert.strictEqual(placement(name, props), null, name);
  // Redstone parts, rails, buttons, shulker boxes, double chests (vanilla rules; tools/mcbots-placetest checks them live).
  const w = (against, look = null, cursor = null) => ({against, face: against.map((v) => v ? -v : 0), cursor, look});
  const six = (look) => [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].map((a) => w(a, look));
  const cyc = (prop, values) => ({cycle: {prop, values}});
  assert.deepStrictEqual(placement('hopper', {facing: 'east', enabled: 'true'}), {item: 'hopper', check: ['facing'], ways: [w([1, 0, 0])]});
  assert.deepStrictEqual(placement('hopper', {facing: 'down'}).ways, [w([0, -1, 0]), w([0, 1, 0])]);
  assert.deepStrictEqual(placement('repeater', {facing: 'north', delay: '3'}), {item: 'repeater', check: ['facing', 'delay'], ways: [w([0, -1, 0], 'south')], ...cyc('delay', ['1', '2', '3', '4'])});
  assert.deepStrictEqual(placement('comparator', {facing: 'west', mode: 'subtract'}).ways, [w([0, -1, 0], 'east')]);
  assert.deepStrictEqual(placement('dropper', {facing: 'up'}).ways, six('down'));
  assert.deepStrictEqual(placement('sticky_piston', {facing: 'north', extended: 'true'}).ways, six('south'));
  assert.deepStrictEqual(placement('observer', {facing: 'down'}).ways, six('down'));
  assert.deepStrictEqual(placement('note_block', {note: '7', instrument: 'harp'}).cycle.values.length, 25);
  assert.deepStrictEqual(placement('white_shulker_box', {facing: 'west'}).ways, [w([1, 0, 0])]);
  assert.deepStrictEqual(placement('powered_rail', {shape: 'ascending_south', powered: 'false'}), {item: 'powered_rail', check: [], ways: [w([0, -1, 0], 'north')], final: ['shape']});
  assert.strictEqual(placement('rail', {shape: 'north_east'}).ways[0].look, null);
  assert.deepStrictEqual(placement('redstone_wire', {north: 'side', power: '0'}).ways, [w([0, -1, 0])]);
  assert.deepStrictEqual(placement('stone_button', {face: 'wall', facing: 'north'}).ways, [w([0, 0, 1])]);
  assert.deepStrictEqual(placement('oak_wall_sign', {facing: 'north', waterlogged: 'false'}), {item: 'oak_sign', check: ['facing'], ways: [w([0, 0, 1])]});
  assert.strictEqual(placement('oak_wall_hanging_sign', {facing: 'north'}), null, 'a hanging sign stays out');
  assert.deepStrictEqual(placement('lever', {face: 'ceiling', facing: 'east'}).ways, [w([0, 1, 0], 'east')]);
  const chest = placement('chest', {facing: 'north', type: 'left'});
  assert.deepStrictEqual([chest.check, chest.final, chest.ways[0]], [['facing'], ['type'], w([1, 0, 0], 'south')]); // partner east of a north chest
  assert.deepStrictEqual(placement('chest', {facing: 'south', type: 'right'}).ways[0], w([1, 0, 0], 'north'));
  assert.deepStrictEqual(placement('chest', {facing: 'east', type: 'single'}).ways, six('west'));
  assert.ok(matches({name: 'repeater', props: {facing: 'north', delay: '1'}}, {name: 'repeater', props: {facing: 'north', delay: 1, powered: true}}));
  assert.ok(!matches({name: 'repeater', props: {facing: 'north', delay: '2'}}, {name: 'repeater', props: {facing: 'north', delay: 1}}));
  assert.ok(matches({name: 'repeater', props: {facing: 'north'}}, {name: 'repeater', props: {facing: 'north', delay: 1}}));
  assert.ok(matches({name: 'rail', props: {shape: 'north_east'}}, {name: 'rail', props: {shape: 'east_west'}}));
  assert.ok(!matches({name: 'rail', props: {shape: 'north_east'}}, {name: 'rail', props: {shape: 'east_west'}}, {final: true}));
  assert.ok(matches({name: 'chest', props: {facing: 'north', type: 'left'}}, {name: 'chest', props: {facing: 'north', type: 'left'}}, {final: true}));
  for (const name of ['piston_head', 'moving_piston']) assert.ok(skip(name, {}));
  for (const [name, props] of [['oak_door', {half: 'upper'}], ['red_bed', {part: 'head'}], ['tall_grass', {half: 'upper'}]]) {
    assert.strictEqual(skip(name, props), true);
    assert.strictEqual(skip(`minecraft:${name}`, props), true);
    assert.strictEqual(placement(name, props), null);
  }
  for (const [name, props] of [['oak_door', {half: 'lower'}], ['red_bed', {part: 'foot'}], ['glass', {}]]) assert.strictEqual(skip(name, props), false);
  assert.strictEqual(skip('stone'), false);
  assert.deepStrictEqual(placement('glass'), {item: 'glass', check: [], ways: all});
  const b = (name, props = {}) => ({name, props});
  for (const [want, have] of [
    [b('oak_stairs', {facing: 'north', half: 'bottom', shape: 'straight'}), b('oak_stairs', {facing: 'north', half: 'bottom', shape: 'inner_left', waterlogged: 'true'})],
    [b('oak_fence', {north: 'true'}), b('minecraft:oak_fence', {north: 'false'})],
    [b('minecraft:glass', {waterlogged: 'false'}), b('glass', {waterlogged: 'true'})],
    [b('lantern', {hanging: 'true'}), b('lantern', {hanging: true})],
    [b('oak_door', {facing: 'east', half: 'lower', hinge: 'left'}), b('oak_door', {facing: 'east', half: 'lower', hinge: 'right'})],
  ]) assert.strictEqual(matches(want, have), true);
  for (const [want, have] of [
    [b('oak_log', {axis: 'x'}), b('oak_log', {axis: 'z'})],
    [b('oak_slab', {type: 'double'}), b('oak_slab', {type: 'bottom'})],
    [b('oak_stairs', {facing: 'north', half: 'bottom'}), b('oak_stairs', {facing: 'south', half: 'bottom'})],
    [b('oak_stairs', {facing: 'north', half: 'bottom'}), b('oak_stairs', {facing: 'north', half: 'top'})],
    [b('lantern', {hanging: 'true'}), b('lantern', {hanging: 'false'})],
    [b('glass'), b('stone')], [b('oak_sign', {rotation: '0'}), b('oak_sign', {rotation: '0'})],
  ]) assert.strictEqual(matches(want, have), false);
  for (const [name, item] of [['wall_torch', 'torch'], ['soul_wall_torch', 'soul_torch'], ['oak_wall_sign', 'oak_sign'],
    ['oak_wall_hanging_sign', 'oak_hanging_sign'], ['white_wall_banner', 'white_banner'],
    ['player_wall_head', 'player_head'], ['skeleton_wall_skull', 'skeleton_skull'],
    ['redstone_wire', 'redstone'], ['tripwire', 'string'], ['stone', 'stone']]) {
    assert.strictEqual(itemOf(name), item);
    assert.strictEqual(itemOf(`minecraft:${name}`), item);
  }
  // a bed of any colour does (owner, 2026-10-18): one material, and a gray bed fills a white bed's cell, facing kept
  assert.deepStrictEqual(['gray_bed', 'red_bed', 'white_bed'].map(itemOf), ['white_bed', 'white_bed', 'white_bed']);
  const bedCell = {name: 'white_bed', props: {part: 'foot', facing: 'north'}};
  assert.ok(matches(bedCell, {name: 'gray_bed', props: {part: 'foot', facing: 'north'}}));
  assert.ok(!matches(bedCell, {name: 'gray_bed', props: {part: 'foot', facing: 'east'}}), 'the facing still counts');
  assert.ok(!matches({name: 'torch', props: {}}, {name: 'wall_torch', props: {facing: 'north'}}), 'other blocks stay apart');
  console.log('placing: block states ok');
}

(async () => {
  const assert = require('node:assert/strict');
  const {placeSchematic, buildOrder, parseLitematic} = require('./schematic');
  const b = (x, y, z, name, props = {}) => ({x, y, z, name, props});
  const parsed = {offset: {x: -2, y: 3, z: 1}, blocks: [
    b(0, 0, 0, 'oak_stairs', {facing: 'north', half: 'bottom', shape: 'inner_left'}),
    b(2, 0, 1, 'oak_log', {axis: 'x'}), b(1, 1, 2, 'rail', {shape: 'north_east'}),
    b(3, 1, 0, 'observer', {facing: 'up'}),
  ]};
  const snapshot = JSON.stringify(parsed), origin = {x: 10, y: 20, z: 30};
  const positions = [
    ['none', 0, [[8, 23, 31], [10, 23, 32], [11, 24, 31], [9, 24, 33]]],
    ['none', 90, [[8, 23, 30], [9, 23, 28], [7, 24, 29], [9, 24, 31]]],
    ['none', 180, [[10, 23, 28], [12, 23, 29], [11, 24, 27], [9, 24, 29]]],
    ['none', 270, [[11, 23, 32], [12, 23, 30], [11, 24, 29], [13, 24, 31]]],
    ['left_right', 0, [[10, 23, 28], [8, 23, 29], [9, 24, 27], [11, 24, 29]]],
    ['left_right', 90, [[11, 23, 28], [12, 23, 30], [13, 24, 29], [11, 24, 31]]],
    ['left_right', 180, [[12, 23, 31], [10, 23, 32], [9, 24, 31], [11, 24, 33]]],
    ['left_right', 270, [[8, 23, 30], [9, 23, 32], [9, 24, 29], [7, 24, 31]]],
    ['front_back', 0, [[12, 23, 31], [10, 23, 32], [9, 24, 31], [11, 24, 33]]],
    ['front_back', 90, [[8, 23, 30], [9, 23, 32], [9, 24, 29], [7, 24, 31]]],
    ['front_back', 180, [[10, 23, 28], [8, 23, 29], [9, 24, 27], [11, 24, 29]]],
    ['front_back', 270, [[11, 23, 28], [12, 23, 30], [13, 24, 29], [11, 24, 31]]],
  ];
  for (const [mirror, rotation, expected] of positions) {
    const placed = placeSchematic(parsed, {origin, mirror, rotation});
    assert.deepStrictEqual(placed.map(({x, y, z}) => [x, y, z]), expected.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]), `${mirror} ${rotation}`);
    assert.deepStrictEqual(placed.map(({name}) => name).sort(), parsed.blocks.map(({name}) => name).sort());
    assert.strictEqual(placed.find(({name}) => name === 'observer').props.facing, 'up');
  }
  assert.deepStrictEqual(placeSchematic(parsed, {origin}), placeSchematic(parsed, {origin, rotation: 0, mirror: 'none'}));
  const state = (name, props, rotation = 0, mirror = 'none') => placeSchematic({offset: {x: 0, y: 0, z: 0}, blocks: [b(0, 0, 0, name, props)]}, {origin, rotation, mirror})[0].props;
  assert.strictEqual(state('oak_stairs', {facing: 'north'}, 90).facing, 'east');
  assert.strictEqual(state('oak_log', {axis: 'x'}, 90).axis, 'z');
  assert.strictEqual(state('oak_log', {axis: 'y'}, 270).axis, 'y');
  assert.strictEqual(state('rail', {shape: 'north_east'}, 90).shape, 'south_east');
  assert.strictEqual(state('rail', {shape: 'north_east'}, 0, 'left_right').shape, 'south_east');
  assert.strictEqual(state('rail', {shape: 'ascending_north'}, 180).shape, 'ascending_south');
  assert.strictEqual(state('rail', {shape: 'north_south'}, 270).shape, 'east_west');
  assert.strictEqual(state('rail', {shape: 'east_west'}, 90).shape, 'north_south');
  assert.deepStrictEqual(state('chest', {facing: 'east', type: 'left'}, 0, 'front_back'), {facing: 'west', type: 'right'});
  assert.strictEqual(state('chest', {type: 'left'}, 90).type, 'left');
  assert.strictEqual(state('oak_door', {hinge: 'left'}, 0, 'left_right').hinge, 'right');
  assert.strictEqual(state('oak_door', {hinge: 'right'}, 90, 'front_back').hinge, 'left');
  assert.strictEqual(state('oak_door', {hinge: 'left'}, 90).hinge, 'left');
  for (const shape of ['inner_left', 'outer_right']) for (const mirror of ['left_right', 'front_back']) {
    assert.strictEqual(state('oak_stairs', {shape}, 90, mirror).shape, shape === 'inner_left' ? 'inner_right' : 'outer_left');
  }
  const sides = {north: 'side', east: 'up', south: 'none', west: 'side', power: '0'};
  assert.deepStrictEqual(state('redstone_wire', sides, 90), {east: 'side', south: 'up', west: 'none', north: 'side', power: '0'});
  assert.deepStrictEqual(state('redstone_wire', sides, 90, 'left_right'), {west: 'side', south: 'up', east: 'none', north: 'side', power: '0'});
  assert.deepStrictEqual(state('oak_fence', {north: 'true', west: 'false'}, 0, 'front_back'), {north: 'true', east: 'false'});
  assert.strictEqual(state('oak_sign', {rotation: '3'}, 90).rotation, '7');
  assert.strictEqual(state('oak_sign', {rotation: '3'}, 0, 'left_right').rotation, '13');
  assert.strictEqual(state('oak_sign', {rotation: '3'}, 90, 'left_right').rotation, '1');
  assert.strictEqual(state('oak_sign', {rotation: '3'}, 270, 'front_back').rotation, '1');
  for (const rotation of [45, -90, 360, '90', null]) assert.throws(() => placeSchematic(parsed, {origin, rotation}), /invalid rotation/);
  assert.throws(() => placeSchematic(parsed, {origin, mirror: 'bad'}), /invalid mirror/);
  assert.strictEqual(JSON.stringify(parsed), snapshot);

  const targets = [b(0, 1, 0, 'redstone_torch'), b(0, 1, 1, 'redstone_wire'),
    b(1, 0, 0, 'observer', {facing: 'up'}), b(1, 1, 0, 'repeater', {facing: 'north'}),
    b(2, 1, 0, 'oak_door', {half: 'upper'}), b(2, 0, 0, 'oak_door', {half: 'lower', facing: 'north', hinge: 'left'}),
    b(3, 0, 0, 'oak_sign', {rotation: '3'}), b(0, 0, 1, 'hopper', {facing: 'down'}), b(0, 0, 0, 'stone')];
  const before = JSON.stringify(targets);
  assert.deepStrictEqual(buildOrder(targets), {order: [targets[8], targets[5], targets[7], targets[3], targets[1], targets[2], targets[0]],
    deferred: new Set(['1,0,0', '0,1,0']), unsupported: [{x: 3, y: 0, z: 0, name: 'oak_sign'}], skipped: 1});
  assert.strictEqual(JSON.stringify(targets), before);
  assert.deepStrictEqual(buildOrder([]), {order: [], deferred: new Set(), unsupported: [], skipped: 0});
  const extras = [b(1, 0, 0, 'minecraft:oak_pressure_plate'), b(0, 0, 0, 'redstone_block'),
    b(0, 1, 0, 'oak_sign'), b(0, 0, 1, 'crafter'), b(2, 0, 0, 'red_bed', {part: 'head'}), b(3, 0, 0, 'piston_head')];
  assert.deepStrictEqual(buildOrder(extras), {order: [extras[1], extras[0]], deferred: new Set(['0,0,0', '1,0,0']),
    unsupported: [{x: 0, y: 0, z: 1, name: 'crafter'}, {x: 0, y: 1, z: 0, name: 'oak_sign'}], skipped: 2});
  const attached = [b(0, 0, 0, 'rail', {shape: 'north_south'}), b(1, 0, 0, 'stone_button', {face: 'floor', facing: 'north'}),
    b(2, 0, 0, 'white_carpet'), b(3, 0, 0, 'oak_trapdoor', {facing: 'north', half: 'bottom'}), b(4, 0, 0, 'stone')];
  assert.deepStrictEqual(buildOrder(attached).order, [attached[4], ...attached.slice(0, 4)]);

  // Rebuild the packed-region fixture above, whose helpers are scoped to its test block.
  const nbt = require('prismarine-nbt'), {gzipSync} = require('node:zlib');
  const xyz = (p) => ({type: 'compound', value: Object.fromEntries(Object.entries(p).map(([k, value]) => [k, {type: 'int', value}]))});
  const palette = Array.from({length: 32}, () => ({Name: {type: 'string', value: 'minecraft:stone'}}));
  for (const [i, name] of ['air', 'cave_air', 'void_air', 'structure_void'].entries()) palette[i].Name.value = `minecraft:${name}`;
  palette[17] = {Name: {type: 'string', value: 'minecraft:oak_log'}, Properties: {type: 'compound', value: {axis: {type: 'string', value: 'z'}}}};
  const region = (position, size, states) => {
    const packed = states.reduce((n, state, i) => n | (BigInt(state) << BigInt(i * 5)), 0n);
    const longs = Array.from({length: Math.ceil(states.length * 5 / 64)}, (_, i) => {
      const word = packed >> BigInt(i * 64);
      return [Number(BigInt.asIntN(32, word >> 32n)), Number(BigInt.asIntN(32, word))];
    });
    return {type: 'compound', value: {Position: xyz(position), Size: xyz(size),
      BlockStatePalette: {type: 'list', value: {type: 'compound', value: palette}}, BlockStates: {type: 'longArray', value: longs}}};
  };
  const states = Array(32).fill(0); states[1] = 1; states[2] = 2; states[3] = 3; states[12] = 31; states[25] = 17; states[31] = 31;
  const neg = Array(12).fill(0); neg[0] = 17; neg[11] = 31;
  const fixture = await parseLitematic(gzipSync(nbt.writeUncompressed({type: 'compound', name: '', value: {
    Metadata: {type: 'compound', value: {Name: {type: 'string', value: 'packed test'}}},
    Regions: {type: 'compound', value: {
      positive: region({x: 10, y: 9, z: -5}, {x: 4, y: 2, z: 4}, states),
      negative: region({x: -4, y: 8, z: 3}, {x: -3, y: -2, z: -2}, neg),
    }},
  }})));
  assert.deepStrictEqual(buildOrder(fixture.blocks), {order: [fixture.blocks[3], fixture.blocks[4], fixture.blocks[0], fixture.blocks[1], fixture.blocks[2]],
    deferred: new Set(), unsupported: [], skipped: 0});
  console.log('schematic: placement and build order ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });

// Container contents ride on their block, sorted by slot, and count in the bill of materials.
(async () => {
  const assert = require('node:assert/strict');
  const nbt = require('prismarine-nbt');
  const {gzipSync} = require('node:zlib');
  const {parseLitematic, billOfMaterials, placeSchematic} = require('./schematic');
  const c = (value) => ({type: 'compound', value});
  const item = (slot, id, count) => ({Slot: {type: 'byte', value: slot}, id: {type: 'string', value: id}, Count: {type: 'byte', value: count}});
  const region = c({
    Position: c({x: {type: 'int', value: 0}, y: {type: 'int', value: 0}, z: {type: 'int', value: 0}}),
    Size: c({x: {type: 'int', value: 2}, y: {type: 'int', value: 1}, z: {type: 'int', value: 1}}),
    BlockStatePalette: {type: 'list', value: {type: 'compound', value: [{Name: {type: 'string', value: 'minecraft:air'}}, {Name: {type: 'string', value: 'minecraft:hopper'}}]}},
    BlockStates: {type: 'longArray', value: [[0, 4]]}, // cell 0 air, cell 1 hopper (2 bits each)
    TileEntities: {type: 'list', value: {type: 'compound', value: [
      {x: {type: 'int', value: 1}, y: {type: 'int', value: 0}, z: {type: 'int', value: 0}, Items: {type: 'list', value: {type: 'compound', value: [item(1, 'minecraft:shears', 1), item(0, 'minecraft:snowball', 2)]}}},
      {x: {type: 'int', value: 0}, y: {type: 'int', value: 0}, z: {type: 'int', value: 0}, Items: {type: 'list', value: {type: 'compound', value: []}}},
    ]}},
  });
  const buf = gzipSync(nbt.writeUncompressed({type: 'compound', name: '', value: {Regions: c({r: region})}}));
  const s = await parseLitematic(buf);
  const want = [{slot: 0, name: 'snowball', count: 2}, {slot: 1, name: 'shears', count: 1}];
  assert.deepStrictEqual(s.blocks, [{x: 0, y: 0, z: 0, name: 'hopper', props: {}, items: want}]);
  assert.deepStrictEqual(billOfMaterials(s.blocks).items, {snowball: 2, hopper: 1, shears: 1});
  assert.deepStrictEqual(placeSchematic(s, {origin: {x: 5, y: 6, z: 7}})[0].items, want);
  console.log('schematic: container contents ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });

// guardDigs: mineflayer's openContainer calls activateBlock without awaiting it; a refusal for a stopped
// job must not be an unhandled rejection (it ended the whole process, sandbox 2026-10-13).
(async () => {
  const assert = require('node:assert/strict');
  const {guardDigs} = require('./bots');
  const {Vec3} = require('vec3');
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  const bot = {dig: async () => {}, equip: async () => {}, placeBlock: async () => {}, entity: {position: new Vec3(0, 62, 0)},
    blockAt: () => null, activateBlock: async () => 'clicked', openContainer: async () => 'window'};
  const runner = {current: {cancelled: false}, protectedAreas: []};
  guardDigs(runner, bot);
  assert.strictEqual(await bot.activateBlock({}), 'clicked');
  assert.strictEqual(await bot.openContainer({}), 'window');
  runner.current.cancelled = true;
  bot.activateBlock({}); // not awaited, as mineflayer's openBlock does
  await assert.rejects(bot.activateBlock({}), /Activating aborted/); // an awaiting caller still sees it
  await new Promise((r) => setImmediate(r));
  process.off('unhandledRejection', onUnhandled);
  assert.deepStrictEqual(unhandled, []);
  console.log('guardDigs: refused activations are handled');
})().catch((e) => { console.error(e); process.exitCode = 1; });

// Owner orders use packet identity and structured chat, never text pattern events.
(async () => {
  const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
  const {EventEmitter} = require('node:events');
  const {isOwnerMessage, parseOrder, translate, makeSayer, makeDemoLog, loadRole, saveRole} = require('./owner');
  const {BotRunner} = require('./bots');
  const {loadConfig, loadWorkerConfig} = require('./config');
  const uuid = '623c7ee4-71ca-487a-b92a-a4564e43fbb9', other = '123c7ee4-71ca-487a-b92a-a4564e43fbb9';
  assert.equal(isOwnerMessage({sender: uuid.replace(/-/g, '').toUpperCase(), position: 'chat'}, [uuid]), true);
  for (const m of [{sender: null, position: 'system'}, {sender: uuid, position: 'system'}, {sender: other, position: 'chat'},
    {sender: other, position: 'chat', text: '[fancy8869 -> bot1] stopp'}, {sender: null, position: 'chat'}, {sender: 'bad', position: 'chat'}]) assert.equal(isOwnerMessage(m, [uuid]), false);
  assert.equal(isOwnerMessage({sender: uuid, position: 'chat'}, []), false);
  assert.deepEqual(parseOrder('BOT1 KOMM', 'bot1', {}), {all: false, words: ['KOMM']});
  assert.deepEqual(parseOrder('alle stopp', 'bot1', {}), {all: true, words: ['stopp']});
  assert.deepEqual(parseOrder('komm', 'bot1', {whisper: true}), {all: false, words: ['komm']});
  for (const s of ['komm', 'bot12 komm', '[fancy8869 -> bot1] stopp', 'bot1komm']) assert.equal(parseOrder(s, 'bot1', {}), null);
  const ctx = {owner: 'fancy8869', ownerPos: {x: 1.9, y: 64.5, z: -2.1}}, tr = (s, c = ctx) => translate(s.split(' '), c);
  for (const [word, type] of [['KOMM', 'come'], ['folge', 'follow']]) assert.deepEqual(tr(word), {type, args: {player: ctx.owner}});
  for (const word of ['stopp', 'bleib', 'fertig']) assert.deepEqual(tr(word), {stop: true});
  assert.deepEqual(tr('status'), {status: true});
  assert.deepEqual(tr('wache'), {type: 'guard', args: {player: ctx.owner, radius: 16}});
  assert.deepEqual(tr('wache hier'), {type: 'guard', args: {x: 1, y: 64, z: -3, radius: 16}});
  assert.deepEqual(tr('wache hier', {...ctx, ownerPos: null}), {unknown: true});
  for (const role of ['helfer', 'sammler', 'farmer', 'wache']) assert.deepEqual(tr(`ROLLE ${role.toUpperCase()}`), {role});
  for (const [word, block] of [['eisen', 'iron_ore'], ['kohle', 'coal_ore'], ['stein', 'stone'], ['diamond_ore', 'diamond_ore']]) assert.deepEqual(tr(`hol 16 ${word}`), {type: 'mine', args: {block, count: 16}});
  assert.deepEqual(tr('hol 256 holz'), {type: 'chop', args: {count: 256}});
  assert.deepEqual(tr('hol 1 stein'), {type: 'mine', args: {block: 'stone', count: 1}});
  for (const text of ['', 'rolle chef', 'rolle', 'komm jetzt', 'wache dort', 'hol 0 eisen', 'hol 257 eisen', 'hol -1 eisen', 'hol 1.5 eisen', 'hol NaN eisen', 'hol 1 eisen extra', 'hol 1 stone/../', 'nonsense']) assert.deepEqual(tr(text), {unknown: true});
  const sent = [], say = makeSayer((text) => sent.push({text, t: Date.now()}), {gapMs: 40, max: 4});
  say('abcdef'); say('old'); say('newest');
  assert.deepEqual(sent.map((s) => s.text), ['abcd']);
  await new Promise((r) => setTimeout(r, 150)); // generous: the lab builds this under load
  assert.deepEqual(sent.map((s) => s.text), ['abcd', 'newe']);
  // A timer may fire a millisecond before Date.now() says the gap is over (39 ms on the lab, 2026-10-13).
  assert.ok(sent[1].t - sent[0].t >= 38, `one line per gap: ${sent[1].t - sent[0].t} ms`);
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mcbots-owner-'));
  try {
    const file = path.join(dir, 'demo.jsonl'), log = makeDemoLog(file);
    const entry = {bot: 'bot1', via: 'whisper', text: 'komm', command: tr('komm'), state: {health: 20}};
    const id = log.add(entry);
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1);
    log.outcome(id, 'finished', 'finished: come');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(lines[0], {...entry, id, t: lines[0].t, outcome: null});
    assert.ok(Number.isFinite(Date.parse(lines[0].t)));
    assert.deepEqual(lines[1], {id, outcome: {t: lines[1].outcome.t, result: 'finished', text: 'finished: come'}});
    const rotated = path.join(dir, 'rotate.jsonl'), small = makeDemoLog(rotated, {maxBytes: 1});
    small.add(entry); assert.ok(fs.existsSync(`${rotated}.1`)); assert.equal(fs.existsSync(rotated), false);
    small.add({...entry, text: 'folge'});
    assert.equal(JSON.parse(fs.readFileSync(`${rotated}.1`, 'utf8')).text, 'folge');
    const noop = makeDemoLog(null); noop.outcome(noop.add(entry), 'finished', 'ok');
    const roles = path.join(dir, 'roles.json');
    assert.equal(loadRole(roles, 'bot2'), 'sammler');
    saveRole(roles, 'bot1', 'wache'); saveRole(roles, 'bot2', 'farmer');
    assert.equal(loadRole(roles, 'bot1'), 'wache'); assert.equal(loadRole(roles, 'bot2'), 'farmer');
    const bot = new EventEmitter(), whispers = [];
    bot.players = {fancy8869: {uuid, username: 'fancy8869', entity: {position: ctx.ownerPos}}};
    bot.whisper = (name, text) => whispers.push({name, text});
    const outcomes = [], orders = [];
    const runner = new BotRunner('bot1', {log: () => {}, ownerUuids: [uuid], demoLog: {add: (e) => { orders.push(e); return String(orders.length); }, outcome: (...a) => outcomes.push(a)}});
    runner.bot = bot; runner.online = true;
    runner.snapshot = () => ({health: 20, food: 18, job: null, role: runner.role, strangerOrders: runner.strangerOrders});
    runner.pump = () => {}; // keep the real enqueue/validation; no Minecraft work
    runner.bindOwner(bot);
    const enqueued = [], enqueue = runner.enqueue.bind(runner);
    runner.enqueue = (...args) => { enqueued.push(args); return enqueue(...args); };
    const msg = (text, incoming = false) => ({translate: incoming ? 'commands.message.display.incoming' : 'chat.type.text', with: [{toString: () => 'fancy8869'}, {toString: () => text}]});
    bot.emit('message', msg('bot1 komm'), 'chat', uuid, true);
    assert.deepEqual(enqueued[0], ['come', {player: 'fancy8869'}, {replace: true}]);
    assert.deepEqual(whispers, [{name: 'fancy8869', text: 'ok: komme'}]);
    bot.emit('message', msg('bot1 stopp'), 'chat', other, true);
    assert.equal(runner.snapshot().strangerOrders, 1); assert.equal(whispers.length, 1); assert.equal(enqueued.length, 1);
    bot.emit('message', msg('[fancy8869 -> bot1] stopp'), 'system', null);
    assert.equal(enqueued.length, 1);
    const job = runner.queue[0];
    runner.emit('done', 'finished: come', job.id + 1); assert.equal(outcomes.length, 0);
    runner.emit('done', 'finished: come', job.id); assert.deepEqual(outcomes[0], ['1', 'finished', 'finished: come']);
    runner.emit('done', 'finished: come', job.id); assert.equal(outcomes.length, 1);
    runner.say = (text) => bot.whisper('fancy8869', text);
    runner.rolesFile = roles;
    bot.emit('message', msg('rolle sammler', true), 'chat', uuid);
    assert.equal(runner.role, 'sammler'); assert.equal(loadRole(roles, 'bot1'), 'sammler');
    bot.emit('message', msg('status', true), 'chat', uuid);
    assert.match(whispers.at(-1).text, /Leben 20, Essen 18, frei, Rolle sammler/);
    bot.emit('message', msg('folge', true), 'chat', uuid);
    assert.equal(runner.queue[0].type, 'follow');
    bot.emit('message', msg('hol 1 torch', true), 'chat', uuid);
    assert.match(whispers.at(-1).text, /^geht nicht:/); assert.equal(runner.queue[0].type, 'follow');
    bot.emit('message', msg('stopp', true), 'chat', uuid);
    assert.equal(runner.queue.length, 0); assert.ok(outcomes.some((o) => o[1] === 'stopped'));
    // the main server sends the format text instead of the key: no bot ever answered there (probe 2026-10-15)
    const asText = (m, t) => ({...m, translate: t}), heard = whispers.length;
    bot.emit('message', asText(msg('bot1 status'), '<%s> %s'), 'chat', uuid, false);
    assert.match(whispers.at(-1).text, /^ok: Leben 20/); assert.equal(whispers.length, heard + 1);
    bot.emit('message', asText(msg('status', true), '%s whispers to you: %s'), 'chat', uuid, false);
    assert.equal(whispers.length, heard + 2);
    const disabled = new BotRunner('bot1', {log: () => {}}); disabled.bindOwner(bot);
    const env = {BOT_NAMES: 'bot1', BOT_PASSWORD_SEED: 'test', OWNER_UUIDS: uuid};
    assert.deepEqual(loadConfig(env).ownerUuids, [uuid]);
    assert.throws(() => loadConfig({...env, OWNER_UUIDS: 'bad'}), /OWNER_UUIDS/);
    assert.deepEqual(loadWorkerConfig({...env, HUB_URL: 'ws://localhost/worker', HUB_TOKEN: 'test', MC_HOST: 'localhost'}, ['bot1']).ownerUuids, [uuid]);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  console.log('owner: in-game orders ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });

// Production: the next chain for a project, crafts with ingredients in the store first, then smelts, then gathering.
{
  const assert = require('node:assert/strict');
  const {nextChain} = require('./production');
  const store = {x: 1, y: 64, z: 2};
  const craft = nextChain({need: {hopper: 10}, stock: {iron_ingot: 20, chest: 10}, store});
  assert.deepStrictEqual(craft, {key: 'craft:hopper', label: 'craft 4 hopper', chain: [
    ['withdraw', {item: 'iron_ingot', count: 20, ...store}], ['withdraw', {item: 'chest', count: 4, ...store}],
    ['craft', {item: 'hopper', count: 4}], ['deposit', {...store, only: 'hopper'}]]});
  const smelt = nextChain({need: {hopper: 2}, stock: {raw_iron: 10, coal: 2}, store});
  assert.deepStrictEqual(smelt.chain, [['withdraw', {item: 'raw_iron', count: 10, ...store}], ['withdraw', {item: 'coal', count: 2, ...store}],
    ['smelt', {item: 'raw_iron', count: 10}], ['deposit', {...store, only: 'iron_ingot'}]]);
  assert.strictEqual(nextChain({need: {stone: 200}, stock: {cobblestone: 200, coal: 25}, store}).chain[2][1].count, 64, 'a smelt takes 64 at most');
  assert.strictEqual(nextChain({need: {stone: 200}, stock: {cobblestone: 200, coal: 2}, store}).chain[2][1].count, 16, 'no more than the fuel lasts');
  const gather = nextChain({need: {hopper: 2}, store});
  assert.match(gather.key, /^gather:/);
  assert.deepStrictEqual(gather.chain[1], ['deposit', {...store, only: gather.key.slice(7)}]);
  // the whole gather amount rides along, so produce can take it from storage first (1600 stored cobblestone, 2026-10-16)
  assert.deepStrictEqual(nextChain({need: {cobblestone: 1529}, store}).gather, {item: 'cobblestone', count: 1529});
  assert.deepStrictEqual(nextChain({need: {oak_planks: 4}, store}).chain[0], ['mine', {block: 'oak_log', count: 1}], 'oak stays oak');
  assert.deepStrictEqual(nextChain({need: {snowball: 64}, store}).chain[0], ['mine', {block: 'snow_block', count: 16}], 'four snowballs a snow block');
  // a step that just ran rests while another one is open, and runs again when it is the only one (2026-10-18)
  const both = {need: {cobblestone: 64, sand: 10}, store};
  assert.deepStrictEqual([nextChain(both).key, nextChain({...both, resting: new Set(['gather:sand'])}).key], ['gather:sand', 'gather:cobblestone'], 'the other material gets its turn');
  assert.strictEqual(nextChain({need: {sand: 10}, store, resting: new Set(['gather:sand'])}).key, 'gather:sand', 'alone it goes on');
  const {rawUnknown} = require('./recipes');
  assert.deepStrictEqual(rawUnknown({comparator: 5, sticky_piston: 2, shulker_box: 1}), {quartz: 5, slime_ball: 2, shulker_shell: 2}, 'the raw items the owner brings');
  assert.deepStrictEqual(rawUnknown({comparator: 5}, {have: {quartz: 3}}), {quartz: 2}, 'net of what the chests hold');
  assert.deepStrictEqual(rawUnknown({sticky_piston: 22}), {slime_ball: 22}, 'not round the slime block');
  assert.deepStrictEqual(nextChain({need: {hopper: 1}, stock: {iron_ingot: 5, chest: 1}, store, taken: new Set(['craft:hopper'])}), {idle: 'the other bots have the open steps', left: []});
  assert.deepStrictEqual(nextChain({need: {}, store}), {idle: 'the project has all it needs', left: []});
  assert.deepStrictEqual(nextChain({need: {white_wool: 2}, store}), {idle: 'nothing the bots can make: white_wool', left: ['white_wool']}); // the producer asks acquire.js for these
  console.log('production: next chains ok');
}

(async () => { // Project cards count placed cells, unique chests, and only materials with no acquire plan (main server 2026-10-18).
  const assert = require('node:assert/strict');
  const bots = require('./bots');
  const {projectPlaced, projectChests, projectOwner} = bots;
  const targets = [
    {p: {item: 'stone', again: false}}, {p: {item: 'stone', again: false}}, {p: {item: 'oak_slab', again: true}},
  ];
  assert.strictEqual(projectPlaced(3, targets, {stone: 1, oak_slab: 2}), 1, 'remaining blocks map to missing cells');
  const chest = {x: 1, y: 64, z: 2};
  assert.deepStrictEqual(projectChests({store: chest, chests: [chest, {x: 2, y: 64, z: 2}]}), [chest, {x: 2, y: 64, z: 2}], 'store/chests are unique by position');
  const data = require('minecraft-data')('26.1');
  const world = {data, have: {}, stores: [], blockNear: () => null, mobNear: (mob) => mob === 'sheep' ? 20 : null, canKill: (mob) => mob === 'sheep'};
  assert.deepStrictEqual(projectOwner({white_wool: 4, nether_star: 1}, world), {nether_star: 1}, 'sheep makes wool acquirable; impossible drops stay on the owner list');
  const build = require('./build'), old = {plan: build.schematicPlan, needed: build.stillNeeded, stock: build.chestStock};
  const storeChest = {x: 1, y: 64, z: 2}, job = {type: 'produce', args: {file: 'fake.litematic', origin: {x: 0, y: 64, z: 0}, store: storeChest, chests: [storeChest]}};
  let scans = 0;
  const pos = {x: 0, y: 64, z: 0, distanceTo: () => 20};
  const bot = {entity: {position: pos}, game: {dimension: 'overworld'}, registry: data, inventory: {items: () => []}, blockAt: () => ({}), findBlock: () => null, findBlocks: () => [], world: {getColumn: () => null},
    nearestEntity: (match) => { const sheep = {name: 'sheep', position: pos}; return match(sheep) ? sheep : null; }};
  const runner = {current: job, bot, world: {chests: new Map()}, acquireFailed: new Map(), protectedAreas: []};
  build.schematicPlan = async () => ({lo: {x: 0, y: 64, z: 0}, hi: {x: 1, y: 64, z: 0}, targets: [{p: {item: 'white_wool'}}, {p: {item: 'white_wool'}}]});
  build.stillNeeded = () => { scans++; return {white_wool: 1}; };
  build.chestStock = () => new Map();
  try {
    const m = await bots.projectMaterials(runner);
    assert.deepStrictEqual([m.placed, m.chests, m.counted, m.owner], [1, 1, 1, {}], 'materials show exact remaining cells and do not ask for sheep drops');
    m.lacking.white_wool = 99;
    const cached = await bots.projectMaterials(runner);
    assert.deepStrictEqual(cached.lacking, {white_wool: 1}, 'API consumers cannot mutate the cached result');
    assert.strictEqual(scans, 1, 'dashboard polls reuse one bot result for a minute');
  } finally { build.schematicPlan = old.plan; build.stillNeeded = old.needed; build.chestStock = old.stock; }
  console.log('project materials: progress, chest dedupe, and acquire owner list ok');
})();

// hostilesNear with a height: a mob in a cave far below the target is not near it.
{
  const assert = require('node:assert/strict');
  const {WorldModel} = require('./world');
  const w = new WorldModel();
  w.mobs.set('overworld:1', {id: 1, type: 'zombie', x: 0, y: 64, z: 0, dim: 'overworld', t: w.now()});
  w.mobs.set('overworld:2', {id: 2, type: 'zombie', x: 3, y: 30, z: 0, dim: 'overworld', t: w.now()});
  assert.strictEqual(w.hostilesNear(0, 0, 'overworld', 8).length, 2, 'without a height as before');
  assert.deepStrictEqual(w.hostilesNear(0, 0, 'overworld', 8, 66).map((m) => m.id), [1]);
  console.log('world: hostiles near a height ok');
}

// archive: a full file becomes FILE.1 and the FILE.1 before it is kept, never overwritten; only events and
// states files are served.
{
  const assert = require('node:assert/strict');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const archive = require('./archive');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcbots-archive-'));
  const file = path.join(dir, 'sub', 'events.jsonl');
  archive.append(file, {n: 1}, {maxBytes: 5}); // over the limit at once: FILE.1
  archive.append(file, {n: 2}, {maxBytes: 5}); // FILE.1 -> FILE.<ms>, FILE -> FILE.1
  const names = fs.readdirSync(path.dirname(file));
  const kept = names.find((n) => /^events\.jsonl\.\d{4,}$/.test(n));
  assert.deepEqual(names.sort(), ['events.jsonl.1', kept].sort());
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(path.dirname(file), kept), 'utf8')), {n: 1});
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.1`, 'utf8')), {n: 2});
  for (const ok of ['events.jsonl', 'states.jsonl.1', 'states.jsonl.1792026990411']) assert.ok(archive.ARCHIVE_NAME.test(ok), ok);
  for (const bad of ['../events.jsonl', 'events.jsonl/x', 'chests.json', 'settings.json', 'events.jsonl.1x', '.events.jsonl']) assert.ok(!archive.ARCHIVE_NAME.test(bad), bad);
  fs.rmSync(dir, {recursive: true});
  console.log('archive: rotation keeps old files ok');
}

(async () => { // fluids: the sources a schematic leaves out, poured from buckets (the iron farm's 140, 2026-10-15)
  const assert = require('node:assert/strict');
  const F = require('./fluids');
  const {Vec3} = require('vec3');
  const {Cancelled} = require('./bots');
  const world = () => {
    const cells = new Map();
    const blockAt = (x, y, z) => {
      const c = cells.get(`${x},${y},${z}`);
      const name = c ? c.name : y <= 63 ? 'stone' : 'air';
      return {name, boundingBox: /water|lava|air/.test(name) ? 'empty' : 'block', getProperties: () => ({level: c?.level ?? 0}), position: new Vec3(x, y, z)};
    };
    return {cells, blockAt, put: (x, y, z, name, level = 0) => cells.set(`${x},${y},${z}`, {name, level})};
  };
  let w = world();
  const fl = [{x: 0, y: 64, z: 0, name: 'water'}, {x: 1, y: 65, z: 0, name: 'water'}, {x: 2, y: 64, z: 0, name: 'lava'}];
  assert.deepStrictEqual(F.missing(fl, w.blockAt, {x: 0, z: 0}).map((f) => `${f.name}${f.y}`), ['water64', 'water65', 'lava64'], 'lowest first, lava last');
  w.put(0, 64, 0, 'water'); w.put(1, 65, 0, 'water', 3);
  assert.deepStrictEqual(F.missing(fl, w.blockAt, {x: 0, z: 0}).map((f) => `${f.name}${f.y}`), ['water65', 'lava64'], 'a source is done, flowing water is not');
  assert.deepStrictEqual(F.aim(w.blockAt, {x: 5, y: 64, z: 5}), {x: 5.5, y: 64, z: 5.5}, 'the floor\'s top face');
  assert.strictEqual(F.aim(w.blockAt, {x: 5, y: 70, z: 5}), null, 'nothing solid around');
  w.put(6, 70, 5, 'cobblestone');
  assert.deepStrictEqual(F.aim(w.blockAt, {x: 5, y: 70, z: 5}), {x: 6, y: 70.5, z: 5.5}, 'else a side');
  w.put(10, 64, 0, 'water'); w.put(11, 64, 0, 'water'); w.put(12, 64, 0, 'water');
  assert.ok(F.refills(w.blockAt, {x: 11, y: 64, z: 0}) && !F.refills(w.blockAt, {x: 10, y: 64, z: 0}), 'the middle of a row of three refills, its end not');
  const box1 = {lo: {x: 0, y: 64, z: 0}, hi: {x: 2, y: 64, z: 0}};
  w.put(0, 65, 0, 'water'); w.put(20, 64, 0, 'water');
  const ok = F.fillable(w.blockAt, box1, 'water', new Set(['0,65,0']));
  assert.deepStrictEqual([ok(w.blockAt(0, 65, 0)), ok(w.blockAt(20, 64, 0)), ok(w.blockAt(11, 64, 0))], [false, true, true], 'not a source the build itself needs (above its box), yes a pond or a refilling row');

  // the job: an empty bucket from the chest, filled at the pond outside the build, poured into each missing cell; no
  // lava anywhere, so the lava cell is left and reported
  w = world();
  w.put(30, 64, 0, 'water');
  const inv = [], infos = [];
  let looking = null;
  const bot = {
    entity: {position: new Vec3(0, 64, 0)},
    inventory: {items: () => inv},
    blockAt: (p) => w.blockAt(p.x, p.y, p.z),
    equip: async () => {},
    lookAt: async (p) => { looking = p; },
    activateItem: async () => {
      const hand = inv.find((i) => /bucket/.test(i.name));
      if (hand.name === 'bucket') { hand.name = 'water_bucket'; return; }
      w.put(Math.floor(looking.x), looking.y, Math.floor(looking.z), 'water');
      hand.name = 'bucket';
    },
    findBlocks: ({matching, count}) => [...w.cells.keys()].map((k) => k.split(',').map(Number)).map(([x, y, z]) => w.blockAt(x, y, z)).filter(matching).slice(0, count).map((b) => b.position),
  };
  const asked = [];
  const {fluids} = F.makeFluids({
    goNear: async (r, j, x, y, z) => { bot.entity.position = new Vec3(x, y, z); },
    guard: (j) => { if (j.cancelled) throw new Cancelled('stopped'); },
    sleep: async () => {}, at: (c) => `${c.x} ${c.y} ${c.z}`,
    plan: async () => ({fluids: [{x: 0, y: 64, z: 0, name: 'water'}, {x: 1, y: 64, z: 0, name: 'water'}, {x: 2, y: 64, z: 0, name: 'lava'}], lo: {x: 0, y: 64, z: 0}, hi: {x: 2, y: 64, z: 0}}),
    withdraw: async (r, j, item) => { asked.push(item); if (item === 'bucket') inv.push({name: 'bucket', count: 1}); },
    craft: async () => {},
  });
  await fluids({bot, world: {claim: async () => true, release() {}}, emit: (k, t) => infos.push(t)}, {t: {}, args: {}, cancelled: false});
  assert.ok(F.isSource(w.blockAt(0, 64, 0), 'water') && F.isSource(w.blockAt(1, 64, 0), 'water'), 'both water cells poured');
  assert.deepStrictEqual(asked, ['bucket'], 'one bucket, refilled at the pond');
  assert.ok(infos.some((t) => /fluids: 2 poured, 1 left: lava at 2 64 0/.test(t)), infos.join('|'));
  console.log('fluids: bucket pour ok');
})();

(async () => { // unroof: out of a cave under sand, the column dug from beside (bot1 at -181 58 -218, 2026-10-15)
  const assert = require('node:assert/strict');
  const U = require('./unroof');
  const {Vec3} = require('vec3');
  const {Cancelled} = require('./bots');
  const world = () => {
    const cells = new Map();
    const name = (x, y, z) => cells.get(`${x},${y},${z}`) ?? (y <= 57 ? 'granite' : 'air');
    const blockAt = (x, y, z) => ({name: name(x, y, z), boundingBox: /air|water|lava/.test(name(x, y, z)) ? 'empty' : 'block', position: new Vec3(x, y, z)});
    const put = (x, y, z, n) => cells.set(`${x},${y},${z}`, n);
    // dig, then let what stands on it fall to the next floor (sand and gravel only)
    const dig = (x, y, z) => {
      put(x, y, z, 'air');
      for (let yy = y + 1; U.GRAVITY.test(name(x, yy, z)); yy++) {
        const n = name(x, yy, z);
        put(x, yy, z, 'air');
        let land = yy - 1;
        while (blockAt(x, land - 1, z).boundingBox === 'empty') land--;
        put(x, land, z, n);
      }
    };
    return {cells, blockAt, put, dig};
  };
  // bot1's pocket: open to the north, sandstone walls, one sandstone and two sand overhead, sky from 63
  let w = world();
  const p = {x: 0, y: 58, z: 0};
  for (const [x, z] of [[1, 0], [-1, 0], [0, -1]]) for (const y of [58, 59, 60]) w.put(x, y, z, 'sandstone');
  w.put(0, 60, 0, 'sandstone'); w.put(0, 61, 0, 'sand'); w.put(0, 62, 0, 'sand');
  assert.ok(U.sandRoof(w.blockAt, p), 'sand in the roof');
  assert.deepStrictEqual(U.nextDig(w.blockAt, p), {x: 0, y: 60, z: 0}, 'the lowest solid cell first');
  assert.deepStrictEqual(U.side(w.blockAt, p), {x: 0, y: 58, z: 1, dig: []}, 'the open cell beside');
  const stone = world();
  stone.put(0, 60, 0, 'stone'); stone.put(0, 61, 0, 'stone');
  assert.ok(!U.sandRoof(stone.blockAt, p), 'a stone roof is the walk\'s own business');
  stone.put(0, 62, 0, 'gravel');
  assert.ok(U.sandRoof(stone.blockAt, p), 'gravel on the stone roof');
  const shut = world();
  for (const [x, z] of [[1, 0], [-1, 0], [0, -1], [0, 1]]) for (const y of [58, 59]) shut.put(x, y, z, 'stone');
  shut.put(1, 60, 0, 'sand'); // never dig a side with sand on it: it would fall into the bot's own cell
  assert.deepStrictEqual(U.side(shut.blockAt, p), {x: -1, y: 58, z: 0, dig: [{x: -1, y: 58, z: 0}, {x: -1, y: 59, z: 0}]}, 'a closed side is dug, not the one under sand');

  // the job: steps north, digs the sandstone (the sand falls into the column), digs the sand twice, done
  const dug = [], infos = [];
  const bot = {
    entity: {position: new Vec3(0.5, 58, 0.5)},
    blockAt: (q) => w.blockAt(q.x, q.y, q.z),
    dig: async (b) => {
      const me = bot.entity.position.floored();
      assert.ok(!(b.position.x === me.x && b.position.z === me.z), `never digs the column it stands in (${b.position})`);
      dug.push(`${b.name}${b.position.y}`);
      w.dig(b.position.x, b.position.y, b.position.z);
    },
  };
  const {unroof} = U.makeUnroof({
    goBlock: async (r, j, c) => { bot.entity.position = new Vec3(c.x + 0.5, c.y, c.z + 0.5); },
    guard: (j) => { if (j.cancelled) throw new Cancelled('stopped'); },
    sleep: async () => {}, unsafe: () => null, at: (c) => `${c.x} ${c.y} ${c.z}`,
  });
  assert.strictEqual(await unroof({bot, emit: (k, t) => infos.push(t)}, {t: {}, cancelled: false}), true);
  assert.deepStrictEqual(dug, ['sandstone60', 'sand58', 'sand58'], 'the roof from beside, then the fallen sand');
  assert.ok(!U.sandRoof(w.blockAt, p) && w.blockAt(0, 58, 0).name === 'air', 'the column is open');
  assert.ok(infos.some((t) => /dug the sand out of the roof over 0 58 0/.test(t)), infos.join('|'));
  // a stone roof: nothing to do here
  bot.entity.position = new Vec3(0.5, 58, 0.5);
  w = stone;
  w.put(0, 62, 0, 'stone');
  assert.strictEqual(await unroof({bot, emit: () => {}}, {t: {}, cancelled: false}), false);
  // water beside the roof: sealed first, then dug; without a seal the dig is refused
  for (const sealOk of [true, false]) {
    const wet = world();
    wet.put(0, 60, 0, 'sand'); wet.put(1, 60, 0, 'water');
    w = wet;
    bot.entity.position = new Vec3(0.5, 58, 0.5);
    dug.length = 0;
    let sealed = false;
    const {unroof: u2} = U.makeUnroof({
      goBlock: async (r, j, c) => { bot.entity.position = new Vec3(c.x + 0.5, c.y, c.z + 0.5); },
      guard: () => {}, sleep: async () => {}, at: (c) => `${c.x} ${c.y} ${c.z}`,
      unsafe: (b, q) => (!sealed && q.y === 60 ? 'water next to it' : null),
      seal: async () => (sealed = sealOk),
    });
    if (sealOk) { assert.strictEqual(await u2({bot, emit: () => {}}, {t: {}, cancelled: false}), true); assert.ok(dug.includes('sand60'), 'sealed, then dug: ' + dug); }
    else await assert.rejects(u2({bot, emit: () => {}}, {t: {}, cancelled: false}), /unsafe: water next to it/);
  }
  console.log('unroof: sand roof dug from beside ok');
})();

(async () => { // tools: never dig with a sword; a stone shovel for soil when the shovels are worn out (bot2, 2026-10-16)
  const assert = require('node:assert/strict');
  const {unarm} = require('./bots');
  const item = (name) => ({name});
  const mk = (held, items, empty) => {
    const calls = [];
    return {calls, bot: {heldItem: held && item(held), registry: {foodsByName: {bread: {}}},
      inventory: {items: () => items.map(item), emptySlotCount: () => empty},
      unequip: async (d) => calls.push(['unequip', d]), equip: async (it, d) => calls.push(['equip', it.name, d])}};
  };
  let t = mk('diamond_sword', ['diamond_sword', 'bread', 'dirt'], 1);
  await unarm(t.bot); assert.deepStrictEqual(t.calls, [['unequip', 'hand']], 'a free slot: empty hand');
  t = mk('diamond_sword', ['diamond_sword', 'stone_pickaxe', 'bread', 'dirt'], 0);
  await unarm(t.bot); assert.deepStrictEqual(t.calls, [['equip', 'dirt', 'hand']], 'full: a plain block, not a tool or food');
  t = mk('stone_shovel', ['stone_shovel'], 0);
  await unarm(t.bot); assert.deepStrictEqual(t.calls, [], 'a real tool stays');

  // The pathfinder digs its way with a tool only when it is faster than a hand, else with a plain block (bot50 dug
  // stone with its sword, sandbox 2026-10-18).
  const {pathTool} = require('./bots');
  const inv = (names) => ({entity: {effects: {}}, registry: {foodsByName: {bread: {}}}, inventory: {items: () => names.map((name, i) => ({name, type: i}))}});
  const firstItem = (b) => (bb) => b.inventory.items()[0];
  const block = (fast) => ({digTime: (type) => (type !== null && fast.includes(type) ? 400 : 7500)});
  let b = inv(['iron_sword', 'bread', 'cobblestone']);
  assert.strictEqual(pathTool(b, block([]), firstItem(b)).name, 'cobblestone', 'stone without a pickaxe: no sword');
  b = inv(['iron_sword', 'stone_pickaxe']);
  assert.strictEqual(pathTool(b, block([1]), (bb) => b.inventory.items()[1]).name, 'stone_pickaxe', 'a pickaxe that helps is used');
  assert.strictEqual(pathTool(b, block([0]), firstItem(b)).name, 'iron_sword', 'a sword where it is faster (cobweb)');
  assert.strictEqual(pathTool(b, block([]), firstItem(b)), null, 'only tools: none chosen');

  // the right tool, best first from what is carried (bot2 chopped by hand between wooden axes, 2026-10-19)
  const {toolsToMake} = require('./bots');
  const stack = (name, count = 1) => ({name, count});
  assert.deepStrictEqual(toolsToMake([stack('oak_log', 4), stack('cobblestone', 2)], 'axe'), ['wooden_axe'], 'too little stone: wood');
  assert.deepStrictEqual(toolsToMake([stack('oak_log', 4), stack('cobblestone', 6)], 'axe'), ['stone_axe', 'wooden_axe'], 'stone first, wood if that fails');
  assert.deepStrictEqual(toolsToMake([stack('stick', 2), stack('iron_ingot', 3), stack('cobblestone', 3)], 'pickaxe'), ['iron_pickaxe', 'stone_pickaxe'], 'iron before stone');
  assert.deepStrictEqual(toolsToMake([stack('wooden_axe'), stack('oak_planks', 2), stack('cobbled_deepslate', 3)], 'axe'), ['stone_axe'], 'a wooden one is replaced, not by wood');
  assert.deepStrictEqual(toolsToMake([stack('golden_shovel'), stack('stick', 2), stack('cobblestone')], 'shovel'), ['stone_shovel'], 'gold counts as wood');
  assert.deepStrictEqual(toolsToMake([stack('stone_axe'), stack('iron_ingot', 9), stack('stick', 9)], 'axe'), [], 'stone held: the iron stays for armour');
  assert.deepStrictEqual(toolsToMake([stack('iron_pickaxe'), stack('oak_log', 9)], 'axe'), ['wooden_axe'], 'a pickaxe is no axe');
  assert.deepStrictEqual(toolsToMake([stack('bread')], 'shovel'), [], 'nothing to make it from');
  // nothing mined under the base: 11 500 hollow cells beneath it (main server 2026-10-19)
  const {underBase} = require('./bots');
  const home = {x: -271, y: 66, z: -214};
  assert.deepStrictEqual([underBase(home, {x: -258, z: -196}), underBase(home, {x: -271, z: -160}), underBase(null, {x: 0, z: 0})], [true, false, false]);
  const {outOfBase} = require('./bots');
  const [ox, oz] = outOfBase(home, {x: -258, z: -210}, 4);
  assert.ok(!underBase(home, {x: ox, z: oz}) && Math.hypot(ox - home.x, oz - home.z) < 53 && ox > home.x && oz > home.z, `${ox} ${oz}`);
  assert.deepStrictEqual(outOfBase(home, home, 4), [home.x + 52, home.z]);
  const {shiftLeash} = require('./bots');
  // T04: the walk aims at the nearest free blocks, never at skipped ones, and at most k of them
  {
    const {topTargets} = require("./bots");
    const blocks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((x) => ({x}));
    assert.deepStrictEqual(topTargets(blocks, (p) => p.x === 1 || p.x === 3, 3).map((p) => p.x), [2, 4, 5]);
    assert.deepStrictEqual(topTargets(blocks, () => true), []);
    assert.strictEqual(topTargets(blocks, () => false).length, 8, 'default k is 8');
  }
  assert.deepStrictEqual([shiftLeash(home, {x: -269, z: -211}, false), shiftLeash(home, {x: home.x + 100, z: home.z}, false), shiftLeash(home, {x: -269, z: -211}, true), shiftLeash(home, null, false)], [112, 64, 240, 64], 'a shift anchored under the base reaches past the circle');
  const {ensureTool} = require('./bots');
  const crafted = [], infos = [];
  let carried = [stack('cobblestone', 6), stack('stick', 4)];
  const r = {bot: {inventory: {items: () => carried}}, emit: (k, x) => infos.push(x)};
  const make = async (rr, j, it) => { crafted.push(it); };
  await ensureTool(r, {t: {}}, {material: 'mineable/pickaxe'}, make);
  assert.deepStrictEqual(crafted, ['stone_pickaxe'], 'stone without a pickaxe: one is made');
  await ensureTool(r, {t: {}}, {material: 'mineable/shovel'}, make);
  await ensureTool(r, {t: {}}, {material: 'plant;mineable/axe'}, make);
  assert.deepStrictEqual(crafted, ['stone_pickaxe', 'stone_shovel', 'stone_axe'], 'each kind on its own timer, any material string');
  await ensureTool(r, {t: {}}, {material: 'mineable/shovel'}, make);
  assert.equal(crafted.length, 3, 'not again within 2 min');
  await ensureTool(r, {t: {}}, {material: 'leaves;mineable/hoe'}, make);
  assert.equal(crafted.length, 3, 'no hoes');
  r.toolTriedAt = {}; carried = [stack('stone_shovel')];
  await ensureTool(r, {t: {}}, {material: 'mineable/shovel'}, make);
  assert.equal(crafted.length, 3, 'a stone shovel at hand: nothing to make');
  carried = [stack('cobblestone', 3), stack('oak_planks', 5)]; r.toolTriedAt = {};
  await ensureTool(r, {t: {}, cancelled: false}, {material: 'mineable/axe'}, async () => { throw new Error('no crafting table'); });
  assert.match(infos.at(-1), /^no axe made: no crafting table/, 'a failed craft is reported, the dig goes on');
  // bread from stored wheat (104 hungry bots in 48 h beside 106 stored wheat, 2026-10-16)
  const {storedBread} = require('./bots');
  let wheat = 0;
  const baked = [], said = [];
  const rb = {bot: {inventory: {items: () => (wheat ? [{name: 'wheat', count: wheat, type: 1}] : [])}, registry: {itemsByName: {wheat: {id: 1}}}}, emit: (k, x) => said.push(x)};
  await storedBread(rb, {t: {}}, {withdraw: async (rr, j, item, n) => { assert.equal(item, 'wheat'); wheat += Math.min(n, 7); }, bake: async (rr, j, n) => baked.push(n)});
  assert.deepStrictEqual(baked, [2], 'only 7 in store: 2 bread');
  wheat = 0; baked.length = 0;
  await storedBread(rb, {t: {}}, {withdraw: async () => { throw new Error('none'); }, bake: async (rr, j, n) => baked.push(n)});
  assert.deepStrictEqual(baked, [], 'none in store: nothing baked, no error');
  // iron for a bucket: stored raw iron smelted when no ingots are stored (bot3's dry wheat fields, 2026-10-16)
  const {ironIngots} = require('./bots');
  const inv2 = [];
  const add = (name, n) => { const e = inv2.find((i) => i.name === name) || (inv2.push({name, count: 0}), inv2.at(-1)); e.count += n; };
  const ri = {bot: {inventory: {items: () => inv2.filter((i) => i.count > 0)}}, supplyChest: {x: 0, y: 64, z: 0}};
  const store = {raw_iron: 39, coal: 5}, asked2 = [], smelted = [];
  const take2 = async (rr, j, item, n) => { asked2.push(item); if (!store[item]) throw new Error(`no ${item} in the chest`); const k = Math.min(n, store[item]); store[item] -= k; add(item, k); };
  await ironIngots(ri, {t: {}}, 3, {take: take2, smelt: async (rr, j, k) => { smelted.push(k); add('raw_iron', -k); add('iron_ingot', k); }});
  assert.deepStrictEqual([asked2, smelted], [['iron_ingot', 'raw_iron', 'coal'], [3]], 'ingots asked first, then raw iron and coal, smelted');
  asked2.length = 0;
  await ironIngots(ri, {t: {}}, 3, {take: take2, smelt: async () => smelted.push('again')});
  assert.deepStrictEqual(asked2, [], 'three ingots at hand: nothing to do');
  // shaft escape: the stair steps near a bot stranded inside the footprint (bot2 on old pillars, 2026-10-16)
  const {shaftSteps, stairRing} = require('./bots');
  const sa = {x1: -291, z1: -222, x2: -276, z2: -207, top: 80, bottom: -59};
  const sr = stairRing(sa.x1, sa.z1, sa.x2, sa.z2);
  assert.deepStrictEqual(shaftSteps(sr, sa, {x: -285, y: 47, z: -208}).slice(0, 2), [{x: -280, y: 47, z: -207}, {x: -281, y: 46, z: -207}], 'bot2 on the pillar at -285 46 -208: the steps of layers 46 and 45');
  assert.strictEqual(shaftSteps(sr, sa, {x: -285, y: 47, z: -208}).length, 4);
  assert.deepStrictEqual(shaftSteps(sr, sa, {x: -280, y: 47, z: -207}), [], 'on a step: nothing to escape');
  assert.deepStrictEqual(shaftSteps(sr, sa, {x: -300, y: 47, z: -208}), [], 'outside the shaft');
  // a perch with no way down: one more try with a longer fall, bounded by health (bot1 on a scaffold top, 2026-10-16)
  const {dropDown} = require('./bots');
  const mv = {maxDropDown: 4}, seen = [];
  const rp = {bot: {health: 20, pathfinder: {movements: mv}}};
  await dropDown(rp, async () => seen.push(mv.maxDropDown), new Error('No path'));
  assert.deepStrictEqual([seen, mv.maxDropDown], [[12], 4], 'up to 12 at full health, restored after');
  rp.bot.health = 9;
  await dropDown(rp, async () => seen.push(mv.maxDropDown), new Error('No path'));
  assert.deepStrictEqual(seen, [12, 6], '9 health: a 6-block fall leaves 6');
  rp.bot.health = 7;
  await assert.rejects(dropDown(rp, async () => seen.push('walked'), new Error('No path')), /No path/, 'too hurt: the walk fails as before');
  // support glass as the hoppers call for it (iron farm: 9 hoppers, not the sorter's 320 glass, 2026-10-16)
  const {supportStock} = require('./bots');
  const hop = (n) => ({targets: Array.from({length: n}, () => ({name: 'hopper'})).concat([{name: 'cobblestone'}])});
  assert.deepStrictEqual([supportStock(hop(9)).glass, supportStock(hop(40)).glass, supportStock(hop(347)).glass, supportStock(hop(0)).dirt], [16, 40, 320, 128]);
  {
    const {helpOnce, JOBS} = require('./bots');
    const needs = [
      {bot: 'bot1', item: 'dirt', count: 1, to: {x: 0, y: 1, z: 0}, t: 1},
      {bot: 'bot2', item: 'hopper', count: 80, to: {x: 1, y: 2, z: 3}, t: 2},
      {bot: 'bot4', item: 'iron_ingot', count: 3, to: {x: 4, y: 5, z: 6}, t: 3},
    ];
    const held = new Set(), calls = [];
    const world = {openNeeds: () => needs, claimedByOther: () => false, claim: async (_by, key) => !held.has(key) && (held.add(key), true), release: (_by, key) => held.delete(key)};
    const oldGet = JOBS.get, oldDeposit = JOBS.deposit;
    let limits = null;
    JOBS.get = async (r, j) => { limits = [r.digOnly, r.digBox]; calls.push(['get', j.args.item, j.args.count]); if (j.args.item === 'hopper') throw new Error('no route'); };
    JOBS.deposit = async (_r, j) => calls.push(['deposit', j.args.only, j.args.x]);
    const box = {x1: 0, z1: 0, x2: 8, z2: 8}, natural = new Set(['dirt']);
    const runner = {name: 'bot1', world, emit() {}, digOnly: natural, digBox: box}; // a wheat farmer helping
    const parent = {type: 'help', args: {}, cancelled: false};
    try {
      assert.strictEqual(await helpOnce(runner, parent), true);
      assert.deepStrictEqual(calls, [['get', 'hopper', 64]], 'oldest other bot is tried, capped at 64; own need is ignored');
      calls.length = 0;
      assert.strictEqual(await helpOnce(runner, parent), true);
      assert.deepStrictEqual(calls, [['get', 'iron_ingot', 3], ['deposit', 'iron_ingot', 4]], 'failed need rests while the next one is served');
      assert.deepStrictEqual(limits, [null, null], 'the help digs outside the farm box');
      assert.deepStrictEqual([runner.digOnly, runner.digBox], [natural, box], 'and the farm limits come back');
      // what the planner cannot make (soul sand, the owner's part) is passed over without a try
      const {Vec3} = require('vec3');
      const helper = {name: 'bot3', world: {...world, chests: new Map(), openNeeds: () => [
        {bot: 'bot2', item: 'soul_sand', count: 4, to: {x: 1, y: 2, z: 3}, t: 1}, {bot: 'bot2', item: 'iron_ingot', count: 5, to: {x: 1, y: 2, z: 3}, t: 2}]},
      emit() {}, acquireFailed: new Map(), protectedAreas: [], bot: {entity: {position: new Vec3(0, 64, 0)}, registry: require('minecraft-data')('26.1'),
        inventory: {items: () => [{name: 'iron_ingot', count: 5}]}, findBlock: () => null, findBlocks: () => [], world: {getColumn: () => null}, nearestEntity: () => null}};
      calls.length = 0;
      assert.strictEqual(await helpOnce(helper, parent), true);
      assert.deepStrictEqual(calls, [['deposit', 'iron_ingot', 1]], 'soul sand skipped, the iron it carries delivered without a get');
    } finally { JOBS.get = oldGet; JOBS.deposit = oldDeposit; }
  }
  console.log('tools: no sword digging, shovel replaced ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });

(async () => { // tunnel highways: a written .litematic reads back, the tunnel's shape, rock walls (highway.js, 2026-10-18)
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const {writeLitematic} = require('./litematic-write');
  const {parseLitematic} = require('./schematic');
  const {tunnel, schematic, legs} = require('./highway');
  const {matches} = require('./placing');
  // Round trip: 6 states (3 bits, entries spanning two longs), props kept, air returned, structure_void (unset) not.
  const names = ['stone', 'cobblestone', 'oak_planks', 'glass', 'dirt'];
  const blocks = [];
  for (let x = 0; x < 5; x++) for (let z = 0; z < 5; z++) blocks.push({x, y: 0, z, name: names[(x + z) % 5], props: {}});
  blocks.push({x: 2, y: 1, z: 2, name: 'cobblestone_stairs', props: {facing: 'east', half: 'bottom', shape: 'straight', waterlogged: 'false'}});
  blocks.push({x: 1, y: 1, z: 1, name: 'air', props: {}});
  const parsed = await parseLitematic(writeLitematic({name: 't', regions: [{name: 'r', position: {x: 0, y: 0, z: 0}, size: {x: 5, y: 3, z: 5}, blocks}]}));
  assert.strictEqual(parsed.blocks.length, 26);
  for (const b of blocks.filter((c) => c.name !== 'air')) assert.ok(parsed.blocks.some((p) => p.x === b.x && p.y === b.y && p.z === b.z && p.name === b.name && JSON.stringify(p.props) === JSON.stringify(b.props)), `${b.name} at ${b.x},${b.y},${b.z}`);
  assert.deepStrictEqual(parsed.air, [{x: 1, y: 1, z: 1}]);
  // A straight leg east: 3 wide walkway, 3 high, walls, floor and ceiling; a torch every 6 blocks pointing in.
  const at = (r, x, y, z) => r.blocks.find((b) => b.x === x && b.y === y && b.z === z)?.name ?? (r.air.some((a) => a.x === x && a.y === y && a.z === z) ? 'air' : null);
  let t = tunnel([{x: 0, y: 60, z: 0}, {x: 12, y: 60, z: 0}]);
  for (const z of [-1, 0, 1]) for (const y of [60, 61]) assert.strictEqual(at(t, 4, y, z), 'air', `walkway ${y} ${z}`);
  assert.deepStrictEqual([at(t, 4, 59, 0), at(t, 4, 63, 0), at(t, 4, 60, -2), at(t, 4, 62, 2)], ['cobblestone', 'cobblestone', 'cobblestone', 'cobblestone']);
  const torches = t.blocks.filter((b) => b.name === 'wall_torch');
  assert.deepStrictEqual(torches.map((b) => [b.x, b.y, b.z, b.props.facing]), [[6, 62, -1, 'south'], [12, 62, 1, 'north']]);
  assert.ok(!t.air.some((a) => a.x === 6 && a.y === 62 && a.z === -1), 'a torch cell is no air to clear');
  // An L: the corner is open both ways (air wins over the walls of either leg).
  t = tunnel([{x: 0, y: 60, z: 0}, {x: 8, y: 60, z: 0}, {x: 8, y: 60, z: 8}]);
  assert.deepStrictEqual([at(t, 9, 60, 0), at(t, 8, 60, 1), at(t, 7, 60, 0), at(t, 10, 60, 4)], ['air', 'air', 'air', 'cobblestone']);
  // Rising 3 over 9 blocks: flat, three steps whose floor is a stair facing uphill, flat; headroom 3 over each step.
  t = tunnel([{x: 0, y: 60, z: 0}, {x: 0, y: 63, z: 9}]);
  const steps = t.blocks.filter((b) => b.name === 'cobblestone_stairs' && b.x === 0);
  assert.deepStrictEqual(steps.map((b) => [b.y, b.z, b.props.facing]), [[60, 4, 'south'], [61, 5, 'south'], [62, 6, 'south']]);
  for (const s of steps) for (const h of [1, 2, 3]) assert.strictEqual(at(t, 0, s.y + h, s.z), 'air', `headroom over the step at z ${s.z}`);
  // Down is the same tunnel walked the other way.
  assert.deepStrictEqual(tunnel([{x: 0, y: 63, z: 9}, {x: 0, y: 60, z: 0}]).blocks.filter((b) => b.name === 'cobblestone_stairs').length, t.blocks.filter((b) => b.name === 'cobblestone_stairs').length);
  assert.throws(() => tunnel([{x: 0, y: 60, z: 0}, {x: 0, y: 70, z: 5}]), /rises no more/);
  assert.throws(() => tunnel([{x: 0, y: 60, z: 0}, {x: 3, y: 60, z: 5}]), /along x or z/);
  // The file the CLI writes builds where it should: its region at 0,0,0, the origin at the lowest corner.
  const s = schematic([{x: 100, y: 60, z: 50}, {x: 110, y: 60, z: 50}]);
  assert.deepStrictEqual(s.origin, {x: 100, y: 59, z: 48});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-'));
  fs.writeFileSync(path.join(dir, 'hw.litematic'), s.buffer);
  const plan = await require('./build').schematicPlan(dir, {file: 'hw.litematic', origin: s.origin, anySolid: ['cobblestone']});
  assert.ok(plan.air.has('104,60,50') && plan.air.has('104,62,51') && !plan.air.has('104,63,50'), 'the walkway, not the ceiling, is air to clear');
  assert.ok(plan.byKey.get('104,59,50').anySolid && plan.byKey.get('104,63,50').anySolid, 'floor and ceiling take any rock');
  assert.ok(!plan.byKey.get('106,62,49')?.anySolid, 'a torch is a torch');
  // A file replaced under its name is parsed again: a leg was built from the old copy (sandbox 2026-10-18).
  fs.writeFileSync(path.join(dir, 'hw.litematic'), schematic([{x: 100, y: 60, z: 50}, {x: 104, y: 60, z: 50}]).buffer);
  const again = await require('./build').schematicPlan(dir, {file: 'hw.litematic', origin: s.origin, anySolid: ['cobblestone']});
  assert.ok(again.targets.length < plan.targets.length, 'the new file, not the cached plan');
  // A clean-up schematic is air alone: its site spans that air ("NaN Infinity NaN" before, sandbox 2026-10-19).

  fs.writeFileSync(path.join(dir, 'clean.litematic'), writeLitematic({name: 'clean', regions: [{name: 'c', size: {x: 1, y: 3, z: 2}, position: {x: 0, y: 0, z: 0},
    blocks: [{x: 0, y: 0, z: 0, name: 'air'}, {x: 0, y: 2, z: 1, name: 'air'}]}]}));
  const clean = await require('./build').schematicPlan(dir, {file: 'clean.litematic', origin: {x: -244, y: 60, z: -184}});
  assert.strictEqual(clean.targets.length, 0);
  assert.deepStrictEqual([clean.lo, clean.hi], [{x: -244, y: 60, z: -184}, {x: -244, y: 62, z: -183}]);
  fs.rmSync(dir, {recursive: true, force: true});
  // Rock is as good as a cobblestone wall; gravel and water are not, nor rock where no anySolid was asked.
  assert.strictEqual(matches({name: 'cobblestone', props: {}, anySolid: true}, {name: 'stone', props: {}}), true);
  assert.strictEqual(matches({name: 'cobblestone', props: {}, anySolid: true}, {name: 'deepslate_iron_ore', props: {}}), true);
  assert.strictEqual(matches({name: 'cobblestone', props: {}, anySolid: true}, {name: 'gravel', props: {}}), false);
  assert.strictEqual(matches({name: 'cobblestone', props: {}, anySolid: true}, {name: 'water', props: {}}), false);
  assert.strictEqual(matches({name: 'cobblestone', props: {}}, {name: 'stone', props: {}}), false);
  // Legs cut from one route never wall what another leg walks through: made apart, two legs narrowed their corner to
  // one block (sandbox 2026-10-18).
  const air = new Set(), solid = new Set();
  for (const leg of legs([{x: 0, y: 60, z: 0}, {x: 10, y: 60, z: 0}, {x: 10, y: 60, z: 10}])) {
    const p = await parseLitematic(leg.buffer), k = (c) => `${c.x + leg.origin.x},${c.y + leg.origin.y},${c.z + leg.origin.z}`;
    for (const c of p.air) air.add(k(c));
    for (const c of p.blocks) if (c.name !== 'wall_torch') solid.add(k(c));
  }
  assert.deepStrictEqual([...air].filter((c) => solid.has(c)), [], 'no cell is wall in one leg and walkway in another');
  assert.ok(air.has('8,60,1') && air.has('10,60,2'), 'the corner stays 3 wide');
  console.log('highways: litematic round trip, tunnel shape, rock walls, joined legs ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });
// ---- light jobs and keeper lighting ----
(async () => {
{
  const {VALIDATE, lightCandidates, spawnerTorchSpot} = require('./bots');
  const {NOTABLE_BLOCKS, WorldModel} = require('./world');
  assert.deepStrictEqual(VALIDATE.light({x1: 0, y1: 0, z1: 0, x2: 63, y2: 47, z2: 63}), {x1: 0, y1: 0, z1: 0, x2: 63, y2: 47, z2: 63});
  assert.throws(() => VALIDATE.light({x1: 0, y1: 0, z1: 0, x2: 64, y2: 1, z2: 1}), /64 x 64/);
  assert.throws(() => VALIDATE.light({x1: 0, y1: 0, z1: 0, x2: 1, y2: 48, z2: 1}), /48 blocks high/);
  assert.deepStrictEqual(VALIDATE.light({spawner: {x: 1, y: 2, z: 3}}), {spawner: {x: 1, y: 2, z: 3}});
  assert.throws(() => VALIDATE.mine({block: 'spawner'}), /placed block/);
  assert.ok(NOTABLE_BLOCKS.includes('spawner'));
  const blocks = new Map();
  const put = (x, y, z, name, boundingBox = 'empty', light = 0) => blocks.set(`${x},${y},${z}`, {name, boundingBox, light});
  const at = (x, y, z) => blocks.get(`${x},${y},${z}`) || null;
  for (let x = 0; x <= 40; x += 8) {
    put(x, 0, 0, 'grass_block', 'block'); put(x, 1, 0, 'air', 'empty', 0); put(x, 2, 0, 'air');
  }
  put(8, 0, 0, 'farmland', 'block');
  put(16, 1, 0, 'water');
  const picks = lightCandidates({x1: 0, y1: 0, z1: 0, x2: 40, y2: 2, z2: 0}, at, (x) => x === 32, (x) => x === 24);
  assert.deepStrictEqual(picks, [{x: 0, y: 1, z: 0}, {x: 40, y: 1, z: 0}], 'only safe dark grass remains: farmland, water, nearby torch and protected zone are skipped');
  { // a dark flat floor: every spot ends with light >= 8 (a torch shines 14, 1 less per block), with few torches (2026-10-20)
    const floor = new Map(), dim = 25;
    for (let x = 0; x < dim; x++) for (let z = 0; z < dim; z++) { floor.set(`${x},0,${z}`, {name: 'stone', boundingBox: 'block'}); floor.set(`${x},1,${z}`, {name: 'air', boundingBox: 'empty', light: 0}); floor.set(`${x},2,${z}`, {name: 'air', boundingBox: 'empty', light: 0}); }
    const spots = lightCandidates({x1: 0, y1: 0, z1: 0, x2: dim - 1, y2: 2, z2: dim - 1}, (x, y, z) => floor.get(`${x},${y},${z}`) || null);
    let worst = 0;
    for (let x = 0; x < dim; x++) for (let z = 0; z < dim; z++) worst = Math.max(worst, Math.min(...spots.map((p) => Math.abs(p.x - x) + Math.abs(p.z - z))));
    assert.ok(worst <= 6, `a spot ${worst} from the nearest torch is lit ${14 - worst} only`);
    assert.ok(spots.length <= 15, `${spots.length} torches for a ${dim} x ${dim} floor`);
    const lit = lightCandidates({x1: 0, y1: 0, z1: 0, x2: dim - 1, y2: 2, z2: dim - 1}, (x, y, z) => { const b = floor.get(`${x},${y},${z}`); return b && y === 1 ? {...b, light: 9} : b || null; });
    assert.deepStrictEqual(lit, [], 'a floor already at 9 needs nothing');
  }
  assert.deepStrictEqual(spawnerTorchSpot({x: 0, y: 1, z: 0}, (x, y, z) => at(x, y, z)), {spot: {x: 0, y: 2, z: 0}, face: new (require('vec3').Vec3)(0, 1, 0)});
  put(0, 2, 0, 'stone', 'block'); put(1, 1, 0, 'air');
  assert.deepStrictEqual(spawnerTorchSpot({x: 0, y: 1, z: 0}, at).spot, {x: 1, y: 1, z: 0}, 'blocked top selects an open side');
}

{
  const {Keeper, IDLE_MS} = require('./keeper');
  const {WorldModel} = require('./world');
  let now = 1000000;
  const world = new WorldModel({now: () => now});
  world.noteStock('bot1', {oak_log: 1});
  world.noteBlock('bot1', 'spawner', {x: 5, y: 20, z: 5}, 'overworld');
  const zone = {name: 'Base', kind: 'base', dim: 'overworld', box: {x1: 0, y1: 60, z1: 0, x2: 8, y2: 64, z2: 8}};
  const runner = {name: 'bot1', sent: [], idle: true, fit: true, snapshot() { return {online: true, dead: false, job: this.idle ? null : {label: 'lighting'}, queue: [], isDay: true, fit: this.fit}; }, enqueue(type, args) { this.sent.push([type, args]); this.idle = false; }};
  const keeper = new Keeper({runners: new Map([[runner.name, runner]]), world, chest: {x: 1, y: 2, z: 3}, quotas: [], places: () => ({list: [zone]}), now: () => now});
  keeper.setEnabled(true); keeper.tick(); now += IDLE_MS; keeper.tick();
  assert.deepStrictEqual(runner.sent[0], ['light', {...zone.box, zone: 'Base'}], 'daylight idle bot receives zone lighting');
  keeper.tick(); // observe that the bot started its job
  runner.idle = true; keeper.tick(); // finish the zone job
  runner.fit = false;
  runner.sent.length = 0;
  keeper.tick();
  assert.strictEqual(runner.sent.some(([type, args]) => type === 'light' && args.spawner), false, 'unfit bot does not receive a spawner job');
  now += 30 * 60 * 1000; keeper.tick();
  // The chest numbers are old by now: the bot counts the chest first, with no light job on top.
  assert.deepStrictEqual(runner.sent.map(([type]) => type), ['stock'], 'one job at a time');
  world.noteStock('bot1', {oak_log: 1}); runner.idle = true; keeper.tick(); now += IDLE_MS; keeper.tick();
  assert.strictEqual(runner.sent.some(([type, args]) => type === 'light' && args.zone === 'Base'), true, 'zone is scheduled again after 30 minutes');
  keeper.tick();
  runner.idle = true; keeper.tick();
  runner.fit = true; runner.idle = true; keeper.places = () => ({list: []}); keeper.tick();
  // Seen again lately (world blocks live 10 min) and idle long enough.
  now += IDLE_MS; world.noteBlock('bot1', 'spawner', {x: 5, y: 20, z: 5}, 'overworld'); keeper.tick();
  assert.strictEqual(runner.sent.some(([type, args]) => type === 'light' && args.spawner), true, 'known spawner goes to a fit bot');
}
})().catch((e) => { console.error(e); process.exitCode = 1; });

(async () => { // night fixes 2026-10-19: the gear fetches iron from far storage
  { // withdraw far: indexed chests near the supply chest, nearest first; Nether-far and dead ones never end the withdraw
    const {JOBS} = require('./bots');
    const {Vec3} = require('vec3');
    const {WorldModel} = require('./world');
    const pc = require('./plan-config'), L = require('./storage-layout');
    const world = new WorldModel();
    world.noteChest('-354,66,-165', {iron_ingot: 7}, 0);
    world.noteChest('-354,66,-163', {iron_ingot: 5}, 0);
    world.noteChest('-354,66,-100', {iron_ingot: 4}, 0); // its chest is gone
    world.noteChest('-800,66,-165', {iron_ingot: 99}, 0); // out of the 200 range
    const it = (name, count) => ({name, count, type: 7, metadata: null});
    const held = {[L.keyOf(pc.BASE.chest)]: [], '-354,66,-165': [it('iron_ingot', 7)], '-354,66,-163': [it('iron_ingot', 5)]};
    const walks = [];
    const bot = {
      entity: {position: new Vec3(-271, 66, -214), onGround: true}, game: {dimension: 'overworld'}, entities: {}, inventory: {items: () => []},
      blockAt: (p) => (held[L.keyOf(p)] ? {name: 'chest', position: p, boundingBox: 'block', getProperties: () => ({})} : p.x === -354 && p.z === -100 ? {name: 'air', position: p} : null),
      pathfinder: {searchRadius: -1, stop() {}, setGoal() {}, goto: async (g) => { walks.push(`${g.x},${g.z}`); }},
      openContainer: async (b) => { const items = held[L.keyOf(b.position)]; return {containerItems: () => items, close() {}, withdraw: async (_t, _m, n) => { items[0].count -= n; if (!items[0].count) items.shift(); }}; },
    };
    const r = {bot, world, sheltered: true, emit() {}, protectedAreas: []};
    const job = (count, far) => ({type: 'withdraw', t: {}, cancelled: false, args: {...pc.BASE.chest, item: 'iron_ingot', count, ...(far ? {far} : {})}});
    await assert.rejects(JOBS.withdraw(r, job(3, false)), /no iron_ingot/, 'without far the farm chests are not looked at');
    assert.deepStrictEqual(walks.filter((w) => w.startsWith('-354')), []);
    await JOBS.withdraw(r, job(11, true));
    assert.deepStrictEqual([held['-354,66,-163'], held['-354,66,-165']].map((l) => l.map((i) => i.count)), [[1], []], 'nearest first (-165 is nearer the bot), 11 taken');
    assert.ok(!walks.some((w) => w.startsWith('-800')), 'beyond 200 blocks of the supply chest: not visited');
    await JOBS.withdraw(r, job(5, true)); // 1 left in the nearest; the gone chest after it is skipped, not fatal
    assert.ok(r.unreachableChests.has('-354,66,-100'), 'the dead chest is passed over for 30 min');
    // at night only a fit bot goes that far (review 2026-10-19: no walk into the dark to the iron farm unarmed)
    held['-354,66,-163'] = [it('iron_ingot', 4)];
    world.noteChest('-354,66,-163', {iron_ingot: 4}, 0);
    walks.length = 0;
    bot.time = {timeOfDay: 18000};
    r.combat = {busy: false, fit: () => false};
    await assert.rejects(JOBS.withdraw(r, job(3, true)), /no iron_ingot/);
    assert.deepStrictEqual(walks.filter((w) => w.startsWith('-354')), [], 'unfit at night: the far chests wait for the day');
    r.combat.fit = () => true;
    await JOBS.withdraw(r, job(3, true));
    assert.deepStrictEqual(held['-354,66,-163'].map((i) => i.count), [1], 'fit at night: it goes');
  }
  // a light block counts as empty for every build (it cannot be dug in survival; plaza sandbox build 2026-10-19)
  assert.ok(require('./build').REPLACEABLE.has('light'));
  { // waitSafe: an enderman by the target does not hold the walk (bot1 in a cave, main server 2026-10-19)
    const {waitSafe} = require('./bots');
    const {WorldModel} = require('./world');
    const world = new WorldModel();
    world.noteMob('bot2', {id: 1, name: 'enderman', position: {x: 2, y: 64, z: 0}}, 'overworld');
    const r = {bot: {game: {dimension: 'overworld'}, time: {timeOfDay: 1000}, entity: {}}, combat: {busy: false, fit: () => false}, world, emit() {}};
    const t0 = Date.now();
    await waitSafe(r, {t: {}, cancelled: false, type: 'goto'}, 0, 0, 64);
    assert.ok(Date.now() - t0 < 500, 'no wait for an enderman');
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });

(async () => { // night fixes 2026-10-19: the keeper remembers on/off
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  { // keeper: on/off survives a restart; a bad or missing file is off
    const {Keeper} = require('./keeper');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keeper-')), file = path.join(dir, 'keeper.json');
    const mk = (extra = {}) => new Keeper({runners: new Map(), world: new (require('./world').WorldModel)(), chest: {x: 1, y: 2, z: 3}, quotas: [], file, ...extra});
    assert.strictEqual(mk().enabled, false, 'no file: off');
    mk().setEnabled(true);
    assert.strictEqual(mk().enabled, true, 'on stays on after a restart');
    mk().setEnabled(true); // already on: no change
    const k = mk(); k.setEnabled(false);
    assert.strictEqual(mk().enabled, false);
    fs.writeFileSync(file, '{nope');
    assert.strictEqual(mk().enabled, false, 'bad file: off');
    fs.writeFileSync(file, JSON.stringify({enabled: true}));
    assert.strictEqual(mk({chest: null}).enabled, false, 'no supply chest: nothing to keep, off');
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
(async () => { // humanlook: bounded turn rate outside a fight, instant in one (2026-10-20)
  const H = require('./humanlook');
  const fake = (yaw0) => {
    const bot = {entity: {yaw: yaw0}, calls: [], waitForTicks: async () => {}};
    bot.look = async (yaw, pitch) => { bot.calls.push(yaw); bot.entity.yaw = yaw; };
    return bot;
  };
  const maxDelta = (bot, from) => bot.calls.reduce((m, y, i) => Math.max(m, Math.abs(Math.atan2(Math.sin(y - (i ? bot.calls[i - 1] : from)), Math.cos(y - (i ? bot.calls[i - 1] : from))))), 0);
  let b = fake(0);
  H.install(b);
  await b.look(Math.PI, 0);
  assert.ok(maxDelta(b, 0) <= H.MAX_STEP + 1e-9, 'a 180 degree turn goes in steps of at most 40 degrees');
  assert.ok(b.calls.length >= 5 && b.calls.at(-1) === Math.PI, 'and ends exactly on the target');
  b = fake(3);
  H.install(b);
  await b.look(-3, 0);
  assert.ok(b.calls.length === 1 && b.calls[0] === -3, 'across the +-pi seam the short way (0.28 rad) is one step');
  b = fake(0);
  H.install(b, {fighting: () => true});
  await b.look(Math.PI, 0);
  assert.deepStrictEqual(b.calls, [Math.PI], 'in a fight the turn is instant');
  b = fake(0);
  H.install(b);
  const first = b.look(Math.PI, 0);
  await b.look(0.1, 0);
  await first;
  assert.ok(Math.abs(b.entity.yaw - 0.1) < 1e-9, 'the latest look wins');
  const smp = new H.Sampler(() => 5);
  smp.tick(0, false); smp.tick(Math.PI / 2, false); smp.tick(Math.PI / 2 + 0.1, true); smp.tick(-Math.PI + 0.1, false);
  assert.deepStrictEqual(smp.flush(), {t: 5, out: 90, fight: 5.7}, 'sampler keeps the largest turn per tick, fights apart; seam handled');
})().catch((e) => { console.error(e); process.exitCode = 1; });

{ // nearestOutside: the get plan must not use mineflayer's per-position scan (useExtraInfo), which stalled the event loop ~40 s
  const {nearestOutside} = require('./bots');
  const {Vec3} = require('vec3');
  let asked;
  const bot = {entity: {position: new Vec3(0, 64, 0)}, findBlocks: (o) => { asked = o; return [new Vec3(3, 64, 0), new Vec3(10, 64, 0)]; }};
  assert.strictEqual(nearestOutside(bot, 5, [[0, -5, 5, 5]]), 10, 'the nearest find inside a protected area is skipped');
  assert.strictEqual(asked.useExtraInfo, undefined, 'no useExtraInfo: the palette scan stays fast');
  assert.strictEqual(nearestOutside(bot, 5, [[0, -5, 20, 5]]), null, 'every find protected: none');
  assert.strictEqual(nearestOutside(bot, 5, []), 3);
  assert.strictEqual(nearestOutside(bot, 5, [], new Set([4])), null, 'a type no section holds: no scan at all');
  asked = null; assert.strictEqual(nearestOutside(bot, 5, [], new Set([5])), 3); assert.ok(asked, 'a type that is present is searched');
  const world = {getColumn: (x, z) => (x === 0 && z === 0 ? {sections: [null, {palette: [10, 11]}, {palette: [12]}]} : null)};
  const reg = {blocksByStateId: {10: {id: 1}, 11: {id: 2}, 12: {id: 1}}};
  const b2 = {entity: {position: new Vec3(0, 64, 0)}, world, registry: reg};
  assert.deepStrictEqual([...require('./bots').presentTypes(b2)].sort(), [1, 2], 'block types from the section palettes');
  { // makeBlockNear: a plan's scans stay inside the budget, finds are remembered
    let t = 0, scans = 0;
    const r = {bot: {entity: {position: new Vec3(0, 64, 0)}, registry: {blocksByName: {a: {id: 1}, b: {id: 2}, c: {id: 3}}}, world: {getColumn: () => ({sections: [{}]})}, findBlocks: () => { scans++; t += 200; return [new Vec3(4, 64, 0)]; }}, protectedAreas: []};
    const near = require('./bots').makeBlockNear(r, {now: () => t, budgetMs: 300});
    assert.deepStrictEqual([near('a'), near('b'), near('c')], [4, 4, null], 'the third name finds the budget spent');
    assert.strictEqual(scans, 2);
    assert.strictEqual(near('a'), 4); assert.strictEqual(scans, 2, 'a find is remembered');
    const next = require('./bots').makeBlockNear(r, {now: () => t, budgetMs: 300});
    assert.strictEqual(next('c'), 4, 'the next plan gets a new budget');
  }
  world.getColumn = () => ({sections: [{}]});
  assert.strictEqual(require('./bots').presentTypes(b2), null, 'a section without a palette: nothing can be ruled out');
}
