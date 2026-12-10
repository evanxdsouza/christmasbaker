// Double-entry books generated from orders, expenses and manual journal entries.
// Nothing is stored except the manual entries: the journal is rebuilt on every request,
// so editing an order or expense always keeps the books in step.
const { orderTotals } = require('./invoice');
const Costing = require('./public/js/costing');

const ACCOUNTS = [
  { code: '1000', name: 'Cash & bank', type: 'Asset' },
  { code: '1100', name: 'Customers owe you', type: 'Asset' },
  { code: '1200', name: 'Baking stock', type: 'Asset' }, // ingredients, packaging & gas bought but not yet sold as cakes
  { code: '1500', name: 'Equipment', type: 'Asset' },
  { code: '2000', name: 'Customer advances', type: 'Liability' },
  { code: '2100', name: 'Loans & bills to pay', type: 'Liability' },
  { code: '3000', name: "Owner's capital", type: 'Equity' },
  { code: '3100', name: "Owner's drawings", type: 'Equity' },
  { code: '4000', name: 'Sales', type: 'Income' },
  { code: '4100', name: 'Delivery charges collected', type: 'Income' },
  { code: '4900', name: 'Discounts given', type: 'Income' }, // contra-income, normally a debit
  { code: '5050', name: 'Cost of cakes sold', type: 'Expense' },
  { code: '5000', name: 'Ingredients', type: 'Expense' },
  { code: '5100', name: 'Packaging', type: 'Expense' },
  { code: '5200', name: 'Delivery costs', type: 'Expense' },
  { code: '5300', name: 'Marketing', type: 'Expense' },
  { code: '5400', name: 'Gas & utilities', type: 'Expense' },
  { code: '5900', name: 'Other expenses', type: 'Expense' },
];
// Ingredients, packaging and gas are bought into stock; they reach profit as "Cost of cakes sold" when an order is delivered.
const EXPENSE_ACCOUNT = { Ingredients: '1200', Packaging: '1200', 'Gas & utilities': '1200', Delivery: '5200', Marketing: '5300', Equipment: '1500' };
const DEBIT_NORMAL = new Set(['Asset', 'Expense']);

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const r2 = (n) => Math.round(n * 100) / 100;
const dr = (account, amount) => ({ account, debit: r2(amount), credit: 0 });
const cr = (account, amount) => ({ account, debit: 0, credit: r2(amount) });
const entry = (e) => ({ ...e, lines: e.lines.filter((l) => l.debit > 0 || l.credit > 0) });

// The variant an order line was made from ("Rich Fruit Cake 800 g Gift Box" → the 800 g variant).
function variantOf(p, item) {
  const d = String(item.description || item.name || '').trim();
  return p.variants.find((v) => d === `${p.name} ${v.label}`) || p.variants.find((v) => v.label && d.endsWith(v.label)) || (p.variants.length === 1 ? p.variants[0] : null);
}

// What one unit of an order line cost to make, leaving out your own time (that is what the profit pays you for).
// The cost saved on the line at order time is used when there is one; lines saved with no cost fall back to the
// product's current cost, so adding a recipe later still costs older orders.
function unitCost(item, { products = [], ingredients = [], settings = {} }) {
  const p = products.find((x) => x.id === item.productId);
  const v = p && variantOf(p, item);
  let materialShare = 1, current = 0;
  if (v && Costing.hasRecipe(v)) {
    const c = Costing.recipeCost(v.recipe, ingredients, settings).each;
    current = c.total - c.labour;
    materialShare = c.total > 0 ? current / c.total : 1;
  } else if (v) current = Number(v.cost) || 0;
  return Number(item.cost) > 0 ? Number(item.cost) * materialShare : current;
}

function orderCost(o, ctx) {
  let cost = 0;
  const uncosted = [];
  for (const i of o.items) {
    const each = unitCost(i, ctx);
    if (each > 0) cost += each * (Number(i.qty) || 0);
    else uncosted.push(i.description || i.name);
  }
  return { cost: r2(cost), uncosted };
}

// The items already handed over, grouped by the day they were. Orders marked Delivered before per-day ticks
// existed have no stamps: all their items count as delivered on the day the order was.
function deliveredBatches(o) {
  const whole = ([...o.history].reverse().find((h) => h.status === 'Delivered') || {}).at || o.created;
  const days = new Map();
  for (const i of o.items) {
    const at = i.deliveredAt || (o.status === 'Delivered' ? whole : 0);
    if (!at) continue;
    const d = day(at);
    days.set(d, [...(days.get(d) || []), i]);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => ({ date, items }));
}

function journal(data) {
  const { orders, expenses, journal: manual = [] } = data;
  const out = [];
  for (const o of orders) {
    if (o.status === 'Cancelled' || o.status === 'Pending') continue;
    const t = orderTotals(o);
    const batches = deliveredBatches(o);
    if (!batches.length) {
      // Money taken before delivery is owed to the customer until the order is handed over
      if (t.paid > 0) out.push(entry({ date: day(o.created), ref: o.number, source: 'order', sourceId: o.id, memo: `Advance from ${o.customerName}`, lines: [dr('1000', t.paid), cr('2000', t.paid)] }));
      continue;
    }
    const costEntry = (date, items, memo) => {
      const c = orderCost({ ...o, items }, data);
      out.push({ ...entry({ date, ref: o.number, source: 'order', sourceId: o.id, memo, lines: [dr('5050', c.cost), cr('1200', c.cost)] }), uncosted: c.uncosted });
    };
    if (o.status === 'Delivered' && batches.length === 1) {
      // Handed over in one go: one sale with the payment
      const date = batches[0].date;
      out.push(entry({
        date, ref: o.number, source: 'order', sourceId: o.id, memo: `Sale to ${o.customerName}`,
        lines: [
          dr('1000', t.paid),
          dr('1100', Math.max(0, t.total - t.paid)),
          dr('4900', t.discount),
          cr('4000', t.sub),
          cr('4100', t.shipping),
          cr('2000', Math.max(0, t.paid - t.total)), // overpaid: still owed back
        ],
      }));
      costEntry(date, o.items, `Cost of cakes for ${o.customerName}`);
      continue;
    }
    // Delivered over several days: the payment sits as an advance and each day's sale uses it up.
    // Shipping and discount are booked with the last day, once the whole order is handed over.
    if (t.paid > 0) out.push(entry({ date: day(o.created), ref: o.number, source: 'order', sourceId: o.id, memo: `Advance from ${o.customerName}`, lines: [dr('1000', t.paid), cr('2000', t.paid)] }));
    let advance = t.paid;
    batches.forEach((bt, n) => {
      const last = o.status === 'Delivered' && n === batches.length - 1;
      const sub = bt.items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0), 0);
      const value = Math.max(0, sub + (last ? t.shipping - t.discount : 0));
      const used = Math.min(advance, value);
      advance -= used;
      const part = `${o.customerName} (${last ? 'last' : 'part'} delivery)`;
      out.push(entry({
        date: bt.date, ref: o.number, source: 'order', sourceId: o.id, memo: `Sale to ${part}`,
        lines: [dr('2000', used), dr('1100', value - used), dr('4900', last ? t.discount : 0), cr('4000', sub), cr('4100', last ? t.shipping : 0)],
      }));
      costEntry(bt.date, bt.items, `Cost of cakes for ${part}`);
    });
  }
  for (const e of expenses) {
    out.push(entry({ date: e.date || day(e.created), ref: 'EXP', source: 'expense', sourceId: e.id, memo: e.title, lines: [dr(EXPENSE_ACCOUNT[e.category] || '5900', e.amount), cr('1000', e.amount)] }));
  }
  for (const m of manual) out.push(entry({ date: m.date, ref: 'JNL', source: 'manual', sourceId: m.id, memo: m.memo, lines: m.lines }));
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
}

function balances(entries) {
  const b = Object.fromEntries(ACCOUNTS.map((a) => [a.code, { ...a, debit: 0, credit: 0 }]));
  for (const e of entries) for (const l of e.lines) if (b[l.account]) { b[l.account].debit += l.debit; b[l.account].credit += l.credit; }
  for (const a of Object.values(b)) {
    a.debit = r2(a.debit); a.credit = r2(a.credit);
    a.balance = r2(DEBIT_NORMAL.has(a.type) ? a.debit - a.credit : a.credit - a.debit); // in the account's normal direction
  }
  return b;
}

// Profit & loss for [from, to]; balance sheet as at `to`.
function report(data, { from = '', to = '' } = {}) {
  const all = journal(data);
  const upTo = all.filter((e) => !to || e.date <= to);
  const period = upTo.filter((e) => !from || e.date >= from);
  const pb = balances(period);
  const bb = balances(upTo);
  const pick = (b, type) => Object.values(b).filter((a) => a.type === type && (a.debit || a.credit));
  const sum = (list) => r2(list.reduce((s, a) => s + a.balance, 0));

  const income = pick(pb, 'Income'), expense = pick(pb, 'Expense');
  const profit = r2(sum(income) - sum(expense));
  const profitToDate = r2(sum(pick(bb, 'Income')) - sum(pick(bb, 'Expense')));
  const assets = pick(bb, 'Asset'), liabilities = pick(bb, 'Liability'), equity = pick(bb, 'Equity');
  const equityTotal = r2(sum(equity) + profitToDate);

  const trial = Object.values(pb).filter((a) => a.debit || a.credit).map((a) => {
    const net = r2(a.debit - a.credit);
    return { code: a.code, name: a.name, type: a.type, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
  });
  const uncosted = {};
  for (const e of period) for (const n of e.uncosted || []) uncosted[n] = (uncosted[n] || 0) + 1;

  const tDr = r2(trial.reduce((s, a) => s + a.debit, 0)), tCr = r2(trial.reduce((s, a) => s + a.credit, 0));

  return {
    accounts: ACCOUNTS,
    journal: period.filter((e) => e.lines.length),
    uncosted: Object.keys(uncosted), // delivered items with no cost set, so their cost is missing from profit
    trial: { rows: trial, debit: tDr, credit: tCr, balanced: Math.abs(tDr - tCr) < 0.01 },
    pnl: { income, expense, totalIncome: sum(income), totalExpense: sum(expense), profit },
    balanceSheet: {
      assets, liabilities, equity, profitToDate,
      totalAssets: sum(assets), totalLiabilities: sum(liabilities), totalEquity: equityTotal,
      balanced: Math.abs(sum(assets) - sum(liabilities) - equityTotal) < 0.01,
    },
    stock: bb['1200'].balance,
    cash: bb['1000'].balance, receivable: bb['1100'].balance, advances: bb['2000'].balance,
  };
}

module.exports = { ACCOUNTS, journal, report, orderCost, deliveredBatches };
