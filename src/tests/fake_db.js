/* An in-memory stand-in for Redis with just the commands the BTC5 server uses (for tests). */
function fakeDb() {
  const kv = new Map(), z = new Map(), lists = new Map(), hll = new Map(), hashes = new Map();
  const zset = k => z.get(k) || (z.set(k, new Map()), z.get(k));
  const sorted = k => [...zset(k).entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const run = c => {
    const [cmd, ...a] = c.map(String);
    switch (cmd) {
      case 'GET': return kv.has(a[0]) ? kv.get(a[0]) : null;
      case 'MGET': return a.map(k => (kv.has(k) ? kv.get(k) : null));
      case 'SET': { if (a.includes('NX') && kv.has(a[0])) return null; kv.set(a[0], a[1]); return 'OK'; }
      case 'DEL': return kv.delete(a[0]) ? 1 : 0;
      case 'INCR': { const n = Number(kv.get(a[0]) || 0) + 1; kv.set(a[0], String(n)); return n; }
      case 'EXPIRE': return 1;
      case 'LPUSH': { const l = lists.get(a[0]) || []; for (const v of a.slice(1)) l.unshift(v); lists.set(a[0], l); return l.length; }
      case 'LTRIM': { const l = lists.get(a[0]) || []; lists.set(a[0], l.slice(Number(a[1]), Number(a[2]) + 1)); return 'OK'; }
      case 'LRANGE': return (lists.get(a[0]) || []).slice(Number(a[1]), Number(a[2]) + 1);
      case 'ZADD': zset(a[0]).set(a[2], Number(a[1])); return 1;
      case 'ZREM': return zset(a[0]).delete(a[1]) ? 1 : 0;
      case 'ZINCRBY': { const m = zset(a[0]); m.set(a[2], (m.get(a[2]) || 0) + Number(a[1])); return String(m.get(a[2])); }
      case 'ZSCORE': return zset(a[0]).has(a[1]) ? String(zset(a[0]).get(a[1])) : null;
      case 'ZREVRANK': { const i = sorted(a[0]).findIndex(x => x[0] === a[1]); return i < 0 ? null : i; }
      case 'ZREVRANGE': return sorted(a[0]).slice(Number(a[1]), Number(a[2]) + 1).flatMap(x => [x[0], String(x[1])]);
      case 'ZCARD': return zset(a[0]).size;
      case 'PFADD': { const h = hll.get(a[0]) || new Set(), n = h.size; a.slice(1).forEach(v => h.add(v)); hll.set(a[0], h); return h.size > n ? 1 : 0; }
      case 'PFCOUNT': { const u = new Set(); a.forEach(k => (hll.get(k) || []).forEach(v => u.add(v))); return u.size; }
      case 'HINCRBY': { const h = hashes.get(a[0]) || new Map(); h.set(a[1], (h.get(a[1]) || 0) + Number(a[2])); hashes.set(a[0], h); return h.get(a[1]); }
      case 'HGETALL': return [...(hashes.get(a[0]) || new Map()).entries()].flatMap(([k, v]) => [k, String(v)]);
      default: throw new Error('fake db: ' + cmd);
    }
  };
  const db = async cmds => cmds.map(run);
  return { db, kv, z, lists };
}
module.exports = fakeDb;
