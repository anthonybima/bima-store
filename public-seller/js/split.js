// Companies and the branch splitting rule. Seller site only.
export const BRANCHES = { // code: name, PPN company (price already includes 11 %)
  BB: { name: 'CV. Bima Bearindo Jaya', short: 'BBJ', ppn: true },
  BA: { name: 'Bima Auto Parts', short: 'BAP', ppn: false },
  PS: { name: 'Anugrah Bima Parts', short: 'ABP', ppn: false },
  BD: { name: 'Budiyanto', short: 'Budiyanto', ppn: true },
};

// ---- one order -> one invoice per branch.
// lines [{c,q,p}], stock {code:{w:{BRANCH:{WAREHOUSE:qty}}}}, prio ['BB',...],
// mode 'priority' = take from the first branch, then the next; 'whole' = prefer the first branch that can fill the whole line.
// Never changes `stock`. Returns {invoices:[{branch,lines:[{c,q,p,wh:[[warehouse,qty]]}],total,dpp,ppn}], short:[{c,q}]}
export function splitOrder(lines, stock, prio, mode = 'priority') {
  const used = {}, inv = new Map(), short = [];
  for (const l of lines) {
    const w = stock[l.c]?.w || {};
    const free = b => Object.entries(w[b] || {}).map(([g, n]) => [g, n - (used[l.c + b + g] || 0)]).filter(x => x[1] > 0);
    const sum = b => free(b).reduce((a, x) => a + x[1], 0);
    let left = l.q, order = prio;
    if (mode === 'whole') { const one = prio.find(b => sum(b) >= l.q); if (one) order = [one] }
    for (const b of order) { if (left <= 0) break;
      const wh = []; let got = 0;
      for (const [g, n] of free(b)) { const k = Math.min(n, left); if (k <= 0) break; wh.push([g, k]); used[l.c + b + g] = (used[l.c + b + g] || 0) + k; left -= k; got += k }
      if (got) { if (!inv.has(b)) inv.set(b, []); inv.get(b).push({ c: l.c, q: got, p: l.p, wh }) } }
    if (left > 0) short.push({ c: l.c, q: left });
  }
  return { invoices: prio.filter(b => inv.has(b)).map(b => { const L = inv.get(b), total = L.reduce((a, x) => a + x.q * x.p, 0), dpp = BRANCHES[b].ppn ? Math.round(total / 1.11) : total; return { branch: b, lines: L, total, dpp, ppn: total - dpp } }), short };
}
