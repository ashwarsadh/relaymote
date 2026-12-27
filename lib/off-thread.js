'use strict';
// off-thread.js — 08-Nov: the scans behind the remaining 2-5 s event-loop stalls run in worker threads, so the phone's
// requests are answered while they read. All of this is file work; anything that drives Claude Desktop stays on the main
// thread. Two lanes run one task at a time each: 'slow' for the periodic builds, 'fast' for what a phone is waiting on,
// so a 5 s hygiene pass never delays opening a session. RELAYMOTE_OFF_THREAD=0 runs everything inline.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

const TIMEOUT_MS = Number(process.env.RELAYMOTE_OFF_THREAD_TIMEOUT_MS) || 10 * 60000;

const TASKS = {
  // Handed back as its JSON form (what index.json holds), so the main thread can adopt it instead of re-reading the file.
  'index.build': async (opts) => JSON.parse(JSON.stringify(await require('./projects').build(opts || {}))),
  'hygiene.cycle': () => require('./hygiene').cycle({}),
  // The whole board object stays behind: the caller only logs the outcome, and the phone reads the file.
  'board.build': async () => { const r = await require('./board-build').build({}); return { written: r.written, file: r.file, reason: r.reason }; },
  'accounts.run': async (opts) => { const s = require('./account-sync'); return s.slimRun(await s.run(opts || {})); },
  'accounts.status': async () => JSON.parse(JSON.stringify(await require('./account-sync').status())),
  // 17-Nov: the relaunch check copies and parses Desktop's leveldb; it ran on the main thread every tick.
  'groups.countStore': async (store) => ({ counts: await require('./account-sync/groups').countStore(store), thread: require('worker_threads').threadId }),
  // 18-Nov: Windows creates a process synchronously, so a `tasklist` spawn under load held the daemon's loop for 7.5 s
  // (17-Nov 03:32Z, leaf spawn). It runs on its own 'proc' lane, where a long account pass cannot delay it.
  'proc.claudeUp': () => new Promise(r => require('child_process').execFile('tasklist', ['/FI', 'IMAGENAME eq claude.exe', '/NH'],
    { windowsHide: true }, (e, out) => r(e ? null : { up: /claude\.exe/i.test(String(out)), thread: require('worker_threads').threadId }))),
  'view.read': ({ sess, opts }) => require('../mobile/sessions').transcript(sess, opts),
  'find.run': (arg) => require('./smart-search').search(arg.q, arg),
  'find.recent': (arg) => require('./smart-search').recent(arg.kind, arg),
  'bg.scan': ({ file }) => require('../mobile/sessions').backgroundFromFile(file),
  'bg.live': ({ file }) => require('../mobile/sessions').backgroundFromFile(file, { all: true }).map(j => ({ id: j.id, name: j.name, description: j.description, startedAt: j.startedAt })),
};
if (process.env.RELAYMOTE_OFF_THREAD_TEST) {
  TASKS['test.where'] = () => require('worker_threads').threadId;
  TASKS['test.busy'] = ({ ms }) => { const e = Date.now() + ms; while (Date.now() < e); return ms; };
  TASKS['test.hang'] = () => new Promise(() => {});
  TASKS['test.throw'] = () => { throw new RangeError('thrown in the task'); };
  TASKS['test.die'] = () => { process.exit(7); };
  // The worker has its own presence module: a test fakes Claude Desktop's state there too.
  TASKS['test.presence'] = ({ state }) => { require('./account-sync/presence').setProbe(async () => ({ state, procs: [] })); return state; };
}

const lanes = new Map();   // name -> { worker, queue, current }

function settle(lane, fn) {
  const cur = lane.current;
  lane.current = null;
  if (cur) { clearTimeout(cur.timer); fn(cur); }
  next(lane);
}

function drop(lane, why) {
  const w = lane.worker;
  lane.worker = null;
  if (w) { w.removeAllListeners(); w.on('error', () => {}); w.terminate().catch(() => {}); }
  settle(lane, (cur) => cur.reject(new Error(why)));
}

function startWorker(lane) {
  const w = new Worker(__filename, { workerData: { offThread: true } });
  w.unref();
  w.on('message', (m) => settle(lane, (cur) => {
    if (m.error) cur.reject(Object.assign(new Error(m.error.message), { name: m.error.name }));
    else cur.resolve(m.value);
  }));
  w.on('error', (e) => drop(lane, 'worker failed: ' + e.message));
  w.on('exit', (code) => { if (lane.worker === w) drop(lane, 'worker exited with code ' + code); });
  return w;
}

function next(lane) {
  if (lane.current || !lane.queue.length) return;
  const job = lane.queue.shift();
  try {
    if (!lane.worker) lane.worker = startWorker(lane);
    lane.current = job;
    // A hung task must not hold the ticks that await it for ever; its worker goes with it. Not rerun inline: what hung
    // there would hang the phone's thread here.
    job.timer = setTimeout(() => drop(lane, `${job.task} took longer than ${Math.round(TIMEOUT_MS / 1000)} s`), TIMEOUT_MS);
    if (job.timer.unref) job.timer.unref();
    lane.worker.ref();     // the answer is awaited; unref again once nothing is
    lane.worker.postMessage({ task: job.task, arg: job.arg });
  } catch (e) {
    // 09-Nov review (R3), fixed 24-Nov: postMessage throws on an argument it cannot clone (DataCloneError). The timer was
    // already armed, and 10 min later it dropped the lane: it ended a healthy worker and rejected an unrelated job in
    // this one's name.
    clearTimeout(job.timer);
    lane.current = null; job.reject(e); next(lane);
  }
}

/** Run a named task on a lane; resolves with its value (structured-cloned) and rejects with its error. */
function run(laneName, task, arg) {
  if (!TASKS[task]) return Promise.reject(new Error('no such off-thread task: ' + task));
  if (process.env.RELAYMOTE_OFF_THREAD === '0') return (async () => TASKS[task](arg))();
  let lane = lanes.get(laneName);
  if (!lane) lanes.set(laneName, lane = { worker: null, queue: [], current: null });
  return new Promise((resolve, reject) => {
    const done = (fn) => (v) => { if (lane.worker && !lane.current && !lane.queue.length) lane.worker.unref(); fn(v); };
    lane.queue.push({ task, arg, resolve: done(resolve), reject: done(reject) });
    next(lane);
  });
}

if (!isMainThread && workerData && workerData.offThread) {
  parentPort.on('message', async ({ task, arg }) => {
    try { parentPort.postMessage({ value: await TASKS[task](arg) }); }
    catch (e) { parentPort.postMessage({ error: { name: e && e.name, message: String((e && e.message) || e) } }); }
  });
}

module.exports = { run };
