import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renameAccount, ccKey, CC_UNKNOWN, norm, spendingStats, budgetMonth, committedBy, SAVE_A, SAVE_S, transferSources, TO, groupRows, assignTargets, setAssigned, moveAssigned, makeBudget, unassignedSources, allSources, tripKey, SAVE_KEY, NONE_KEY, monthsBetween, srcLabel } from '../../public/envelopes.js';

const cfg = () => ({ start: '2026-10-10', accounts: ['Deutsche Bank', 'Wise Common', 'Wise Sulekha', 'DB Card', 'IDFC Card'], opening: 2000, trips: true,
  groups: [
    { id: 'g1', name: 'Fixed', envs: [{ id: 'rent', name: 'Rent', src: ['Housing›Rent'] }, { id: 'net', name: 'Internet & phone', src: ['Utilities›Internet', 'Utilities›Phone'] }] },
    { id: 'g2', name: 'Flexible', envs: [{ id: 'food', name: 'Food', src: ['Groceries', 'Eating out›Dinner'] }, { id: 'bakery', name: 'Bakery', src: ['Groceries›Bakery'] }] },
  ],
  targets: { rent: 800, food: 400, gone: 99 }, assigned: {} });
const data = {
  items: [
    { date: '2026-10-05', amount: 99, category: 'Groceries', account: 'Deutsche Bank' },                               // before the start
    { date: '2026-10-11', amount: 120, category: 'Groceries', subcategory: 'Supermarket', account: 'Wise Common' },   // whole category → Food
    { date: '2026-10-12', amount: 15, category: 'Groceries', subcategory: 'Bakery', account: 'DB Card' },             // specific wins → Bakery
    { date: '2026-10-12', amount: 70, category: 'Eating out', subcategory: 'Dinner', account: 'Wise Sulekha' },
    { date: '2026-10-12', amount: 40, category: 'Eating out', subcategory: 'Coffee', account: 'Wise Sulekha' },       // no envelope
    { date: '2026-10-13', amount: 999, category: 'Shopping', account: 'HDFC NRE' },                                   // not a budget account
    { date: '2026-10-14', amount: 200, category: 'Flights', tripId: 'rome', account: 'Deutsche Bank' },
    { date: '2026-11-01', amount: 800, category: 'Housing', subcategory: 'Rent', account: 'Deutsche Bank' },
  ],
  income: [{ date: '2026-10-28', amount: 3000, account: 'Deutsche Bank' }],
  transfers: [{ date: '2026-10-16', amount: 400, from: 'Deutsche Bank', to: 'DB Card' }, { date: '2026-10-17', amount: 500, from: 'Deutsche Bank', to: 'Scalable' }],
};

test('envelopes: your structure decides where spending goes; the most specific source wins', () => {
  const { keyFor } = makeBudget(cfg());
  assert.equal(keyFor({ category: 'Groceries', subcategory: 'Supermarket' }), 'food');
  assert.equal(keyFor({ category: 'Groceries', subcategory: 'Bakery' }), 'bakery');
  assert.equal(keyFor({ category: 'Utilities', subcategory: 'Phone' }), 'net');
  assert.equal(keyFor({ category: 'Eating out', subcategory: 'Coffee' }), NONE_KEY);
  assert.equal(keyFor({ category: 'Flights', tripId: 'rome' }), tripKey('rome'));
  assert.equal(srcLabel('Groceries'), 'Groceries (all)'); assert.equal(srcLabel('Utilities›Phone'), 'Utilities › Phone');
  assert.deepEqual(monthsBetween('2026-11', '2027-01'), ['2026-11', '2026-12', '2027-01']);
});

test('envelopes: ready to assign, assigned, activity, available; not assigned and savings', () => {
  const c = cfg(); c.assigned = assignTargets(c, '2026-10').assigned;
  assert.deepEqual(c.assigned['2026-10'], { rent: 800, food: 400 }, 'targets of deleted envelopes are skipped');
  const oct = budgetMonth(c, '2026-10', data), by = Object.fromEntries(oct.rows.map(r => [r.key, r]));
  assert.equal(oct.ready, 2000 + 3000 - 1200);
  assert.deepEqual([by.food.activity, by.food.available], [-190, 210], 'supermarket 120 + dinner 70');
  assert.equal(by.bakery.available, -15); assert.equal(by[NONE_KEY].activity, -40); assert.equal(by[SAVE_KEY].activity, -500);
  const G = groupRows(c, oct.rows).map(g => g.group);
  assert.deepEqual(G, ['Not assigned', 'Fixed', 'Flexible', 'Travel', 'Savings']);
  assert.deepEqual(unassignedSources(c, data.items, '2026-10-10'), [{ src: 'Eating out›Coffee', amount: 40 }], 'only spending on budget accounts');
  assert.deepEqual(allSources(data.items).slice(0, 4), ['Eating out', 'Eating out›Coffee', 'Eating out›Dinner', 'Flights']);
});

test('envelopes: rollover; overspending comes out of next month; deleted envelopes return their money', () => {
  const c = cfg(); c.assigned = assignTargets(c, '2026-10').assigned;
  const oct = budgetMonth(c, '2026-10', data);
  const nov = budgetMonth(c, '2026-11', data), by = Object.fromEntries(nov.rows.map(r => [r.key, r]));
  assert.deepEqual([by.rent.carry, by.rent.activity, by.rent.available], [800, -800, 0]);
  assert.equal(by.bakery.available, 0); assert.equal(nov.overspentLast, 15 + 40 + 200 + 500);
  assert.equal(nov.ready, oct.ready - 755);
  c.groups[1].envs = c.groups[1].envs.filter(e => e.id !== 'food');
  assert.equal(budgetMonth(c, '2026-10', data).ready, oct.ready + 400, 'Food deleted: its 400 is back');
});

test('envelopes: set and move assigned money', () => {
  const c = cfg();
  c.assigned = setAssigned(c, '2026-10', 'food', 300);
  c.assigned = moveAssigned(c, '2026-10', 'food', 'bakery', 20);
  assert.deepEqual(c.assigned['2026-10'], { food: 280, bakery: 20 });
  c.assigned = setAssigned(c, '2026-10', 'bakery', 0);
  assert.deepEqual(c.assigned['2026-10'], { food: 280 });
  assert.ok(budgetMonth(c, '2026-09', data).before);
});

test('envelopes: running totals per source and per envelope to help pick a target', () => {
  const c = cfg(), items = [
    { date: '2026-07-03', amount: 300, category: 'Groceries', subcategory: 'Supermarket', account: 'Wise Common' },
    { date: '2026-08-03', amount: 240, category: 'Groceries', subcategory: 'Supermarket', account: 'Wise Common' },
    { date: '2026-09-03', amount: 210, category: 'Groceries', subcategory: 'Supermarket', account: 'DB Card' },
    { date: '2026-09-05', amount: 30, category: 'Groceries', subcategory: 'Bakery', account: 'DB Card' },
    { date: '2026-09-06', amount: 500, category: 'Groceries', account: 'HDFC NRE' },                        // not a budget account
    { date: '2026-09-07', amount: 90, category: 'Groceries', tripId: 'rome', account: 'Deutsche Bank' },    // trip
    { date: '2026-10-02', amount: 75, category: 'Groceries', subcategory: 'Supermarket', account: 'Wise Common' },
    { date: '2026-06-02', amount: 999, category: 'Groceries', account: 'Wise Common' },                     // too old
  ];
  const S = spendingStats(c, items, '2026-10');
  assert.deepEqual(S.src[norm('Groceries')], { cur: 75, last: 240, avg: 260 }, 'whole category: (300 + 240 + 240) / 3');
  assert.deepEqual(S.src[norm('Groceries›Bakery')], { cur: 0, last: 30, avg: 10 });
  assert.deepEqual(S.env.food, { cur: 75, last: 210, avg: 250 }, 'Food gets Groceries except Bakery, which has its own envelope');
  assert.deepEqual(S.env.bakery, { cur: 0, last: 30, avg: 10 });
});

test('envelopes: spending in envelope categories from accounts outside the budget is reported, not counted; excluded accounts stay quiet', () => {
  const c = { start: '2026-10-01', accounts: ['Deutsche Bank'], opening: 0, groups: [{ id: 'g', name: 'Fixed', envs: [{ id: 'rent', name: 'Rent', src: ['Rent'] }] }], assigned: {} };
  const items = [{ date: '2026-10-01', amount: 900, category: 'Rent', account: 'Raiffeisen Bank' }, { date: '2026-10-01', amount: 880, category: 'Rent', account: 'Deutsche Bank' },
    { date: '2026-10-02', amount: 50, category: 'Hobby', account: 'Raiffeisen Bank' }, { date: '2026-10-03', amount: 20, category: 'Rent', account: 'HDFC NRE' }];
  const B = budgetMonth(c, '2026-10', { items }), rent = B.rows.find(r => r.key === 'rent');
  assert.equal(rent.activity, -880);
  assert.deepEqual(B.outside, { total: 920, byAcc: [{ acc: 'Raiffeisen Bank', amount: 900 }, { acc: 'HDFC NRE', amount: 20 }], byKey: { rent: 920 } }, 'Hobby has no envelope, so it is not reported');
  assert.equal(budgetMonth({ ...c, excluded: ['hdfc nre'] }, '2026-10', { items }).outside.total, 900);
});

test('envelopes: categories match whatever their case or spacing; the list shows each once', () => {
  const c = { start: '2026-10-01', accounts: ['Wise - Common'], opening: 0, groups: [{ id: 'g', name: 'Daily', envs: [{ id: 'eat', name: 'Eating out', src: ['Eating Out'] }] }], assigned: {} };
  const items = [{ date: '2026-10-02', amount: 20, category: 'Eating out', account: 'wise - common' }, { date: '2026-10-03', amount: 30, category: 'eating out ', account: 'Wise - Common' },
    { date: '2026-10-04', amount: 10, category: 'Eating Out', subcategory: 'Coffee', account: 'Wise - Common' }];
  assert.equal(budgetMonth(c, '2026-10', { items }).rows.find(r => r.key === 'eat').activity, -60);
  assert.deepEqual(allSources(items), ['Eating out', 'Eating out›Coffee']);
});

test('envelopes: credit cards the YNAB way (card spending moves to the card envelope, payments and bills logged as spending come out of it, old debt is not taken off Ready to Assign)', () => {
  const A = { 'deutsche bank': { type: 'bank' }, 'wise - common': { type: 'bank' }, 'amex': { type: 'card' }, 'idfc': { type: 'card', currency: 'INR' } };
  const acc = n => A[norm(n)];
  const c = { start: '2026-10-01', accounts: ['Deutsche Bank', 'Wise - Common', 'AMEX', 'IDFC'], opening: 2100, openingBy: { 'Deutsche Bank': 2000, 'Wise - Common': 500, 'AMEX': -300, 'IDFC': -100 },
    groups: [{ id: 'g', name: 'Daily', envs: [{ id: 'food', name: 'Groceries', src: ['Groceries'] }, { id: 'eat', name: 'Eating out', src: ['Eating out'] }] }], assigned: {} };
  const data = { acc,
    items: [{ date: '2026-10-02', amount: 50, category: 'Groceries', account: 'AMEX' }, { date: '2026-10-03', amount: 30, category: 'Eating out', account: 'Wise - Common' },
      { date: '2026-10-05', amount: 300, category: 'Credit Card', store: 'Amex payment', account: 'Deutsche Bank' }, { date: '2026-10-06', amount: 100, category: 'Credit Card', store: 'IDFC bill', account: 'Deutsche Bank' },
      { date: '2026-10-07', amount: 20, category: 'Credit Card', store: 'Card', account: 'Deutsche Bank' }],
    transfers: [{ date: '2026-10-08', amount: 50, from: 'Deutsche Bank', to: 'AMEX' }] };
  const B = budgetMonth(c, '2026-10', data), by = Object.fromEntries(B.rows.map(r => [r.key, r]));
  assert.equal(B.opening, 2500, 'cash only; card debt is not taken off Ready to Assign');
  assert.equal(by.food.activity, -50, 'card spending comes out of its category');
  assert.deepEqual([by[ccKey('AMEX')].activity, by[ccKey('AMEX')].debtAtStart], [50 - 300 - 50, 300], 'spending moved in, bill and transfer paid out');
  assert.equal(by[ccKey('IDFC')].activity, -100, 'the IDFC bill found by name');
  assert.equal(by[CC_UNKNOWN].activity, -20, 'a bill naming no card');
  assert.equal(by[NONE_KEY], undefined, 'card bills are not spending');
  const cash = 2000 - 300 - 100 - 20 - 50 + 500 - 30, avail = B.rows.reduce((s, r) => s + r.available, 0);
  assert.equal(Math.round((B.ready + avail) * 100) / 100, cash, 'Ready to Assign + all envelopes = cash in the budget accounts');
  assert.deepEqual(groupRows(c, B.rows).map(g => g.group), ['Credit Card Payments', 'Daily']);
});

test('envelopes: assigning in a later month (YNAB) takes it from Ready to Assign now; that month starts with what this one leaves', () => {
  const c = cfg(); c.assigned = assignTargets(c, '2026-10').assigned;
  const now = '2026-10', d = { ...data, now };
  const before = budgetMonth(c, '2026-10', d).ready;
  c.assigned = setAssigned(c, '2026-11', 'food', 250);
  c.assigned = setAssigned(c, '2026-12', 'rent', 800);
  const oct = budgetMonth(c, '2026-10', d);
  assert.equal(oct.future, 1050); assert.equal(oct.ready, before - 1050, 'November and December assignments are spoken for');
  const nov = budgetMonth(c, '2026-11', d), food = nov.rows.find(r => r.key === 'food');
  assert.deepEqual([food.carry, food.assigned, food.available], [210, 250, 460], 'October leftover + November assignment');
  assert.equal(nov.future, 800, 'December still counts against November');
  assert.equal(nov.ready, before - 755 - 250 - 800, 'November: October overspending, its own and December’s assignments');
  const dec = budgetMonth(c, '2026-12', d);
  assert.equal(dec.future, 0); assert.equal(dec.rows.find(r => r.key === 'rent').available, 800 - 800 + 800, 'rent carried 0 after November’s bill, then 800');
  // A month already over isn't rewritten by later plans.
  assert.equal(budgetMonth(c, '2026-10', { ...data, now: '2026-12' }).future, 0);
  // Money in a deleted envelope's future plan doesn't count.
  c.assigned = setAssigned(c, '2026-11', 'gone', 99);
  assert.equal(budgetMonth(c, '2026-10', d).future, 1050);
});

test('envelopes: whose money each envelope is; savings per account owner; what is still set aside for each of you', () => {
  const c = cfg();
  c.groups[0].envs[0].split = { Anubhav: 860, Sulekha: 900 };   // Rent
  c.groups[1].envs[1].owner = 'Sulekha';                        // Bakery
  c.groups.push({ id: 'g3', name: 'Life', envs: [{ id: 'wed', name: 'Wedding', src: ['Wedding'], owner: 'Anubhav' }] });
  const owners = { 'Deutsche Bank': 'Anubhav', 'Wise Sulekha': 'Sulekha', 'Wise Common': 'Shared', 'DB Card': 'Anubhav' };
  const acc = n => owners[n] ? { name: n, owner: owners[n], type: /Card/.test(n) ? 'card' : 'bank' } : null;
  const transfers = [...data.transfers, { date: '2026-10-18', amount: 100, from: 'Wise Sulekha', to: 'Fineco' }, { date: '2026-10-19', amount: 50, from: 'Wise Common', to: 'Fineco' }];
  c.assigned = { '2026-10': { rent: 1760, food: 400, bakery: 30, wed: 1000, [SAVE_A]: 600, [SAVE_S]: 100 }, '2026-11': { wed: 200 } };
  const d = { ...data, transfers, acc, now: '2026-10' }, oct = budgetMonth(c, '2026-10', d), by = Object.fromEntries(oct.rows.map(r => [r.key, r]));
  assert.deepEqual([by[SAVE_A].activity, by[SAVE_S].activity, by[SAVE_KEY].activity], [-500, -100, -50], 'each from the account it left');
  assert.equal(by[SAVE_A].name, 'Investing & India · Anubhav');
  assert.deepEqual(groupRows(c, oct.rows).find(g => g.group === 'Savings').rows.map(r => r.key), [SAVE_A, SAVE_S, SAVE_KEY]);
  assert.deepEqual(oct.futureBy, { wed: 200 });
  const W = committedBy(c, oct.rows, { futureBy: oct.futureBy, tripOwner: id => id === 'rome' ? 'Anubhav' : 'Both' });
  // Rent 1760 not paid yet in October: 860 / 900. Wedding 1000 + 200 planned for November. Savings left 100 (A), 0 (S).
  // Food 210 left → Both. Bakery 30 − 15 = 15 → Sulekha. Rome trip overspent → nothing. Card envelope and Not assigned left out.
  assert.deepEqual(W, { Anubhav: 860 + 1200 + 100, Sulekha: 900 + 15, Both: 210 });
});

test('envelopes: inside each group the biggest come first (assigned, then spent, then available)', () => {
  const c = cfg(); c.assigned = { '2026-10': { food: 400, rent: 800, net: 50 } };
  const G = groupRows(c, budgetMonth(c, '2026-10', { ...data, now: '2026-10' }).rows);
  assert.deepEqual(G.find(g => g.group === 'Fixed').rows.map(r => r.key), ['rent', 'net']);
  assert.deepEqual(G.find(g => g.group === 'Flexible').rows.map(r => r.key), ['food', 'bakery'], 'Bakery: nothing assigned, spent 15');
  const none = { '2026-10': {} }; c.assigned = none;
  assert.deepEqual(groupRows(c, budgetMonth(c, '2026-10', { ...data, now: '2026-10' }).rows).find(g => g.group === 'Flexible').rows.map(r => r.key), ['food', 'bakery'], 'nothing assigned: by spending (190 vs 15)');
});

test('envelopes: an envelope can take the transfers to an account (Transfers to T212); the rest still goes to Savings by owner', () => {
  const c = cfg(); c.groups.push({ id: 'g4', name: 'Goals', envs: [{ id: 'inv', name: 'Investments', src: [TO + 'Scalable'], owner: 'Anubhav' }] });
  const acc = n => ({ 'Deutsche Bank': { owner: 'Anubhav', type: 'bank' }, 'Wise Sulekha': { owner: 'Sulekha', type: 'bank' }, 'DB Card': { owner: 'Anubhav', type: 'card' } })[n] || null;
  const transfers = [...data.transfers, { date: '2026-10-18', amount: 100, from: 'Wise Sulekha', to: 'India' }];
  const by = Object.fromEntries(budgetMonth(c, '2026-10', { ...data, transfers, acc, now: '2026-10' }).rows.map(r => [r.key, r]));
  assert.equal(by.inv.activity, -500, 'Deutsche Bank → Scalable lands in Investments');
  assert.equal(by[SAVE_A]?.activity || 0, 0); assert.equal(by[SAVE_S].activity, -100, 'the rest still by owner');
  assert.equal(srcLabel(TO + 'T212'), 'Transfers to T212');
  assert.deepEqual(transferSources(c, transfers), [TO + 'India', TO + 'Scalable'], 'only money leaving the budget; the card payment is inside it');
  const S = spendingStats(c, data.items, '2026-10', transfers);
  assert.deepEqual(S.src[norm(TO + 'Scalable')], { cur: 500, last: 0, avg: 0 }); assert.deepEqual(S.env.inv, { cur: 500, last: 0, avg: 0 });
});

test('envelopes: an adjustment from reconciling goes into Ready to Assign in its month (not before the start), and is shown', () => {
  const c = { ...cfg(), adjust: [{ id: 'a1', date: '2026-10-20', amount: 896, note: 'reconciled' }, { id: 'a2', date: '2026-11-03', amount: -50 }, { id: 'a3', date: '2026-09-30', amount: 1000 }, { id: 'bad', date: 'x', amount: 5 }] };
  const acc = n => ({ 'DB Card': { type: 'card' }, 'IDFC Card': { type: 'card' } })[n] || { type: 'bank' };
  const base = budgetMonth(cfg(), '2026-10', { ...data, acc, now: '2026-10' }), oct = budgetMonth(c, '2026-10', { ...data, acc, now: '2026-10' }), nov = budgetMonth(c, '2026-11', { ...data, acc, now: '2026-11' });
  assert.equal(oct.ready, base.ready + 896); assert.equal(oct.adjusted, 896); assert.equal(oct.inflow, base.inflow + 896);
  assert.equal(nov.adjusted, -50);
  assert.equal(nov.ready, budgetMonth(cfg(), '2026-11', { ...data, acc, now: '2026-11' }).ready + 846);
});


test('reimbursed office trips: owed, received and your own cost; the budget waits for the money and puts the refund back in the trip', async () => {
  const { reimbData } = await import('../../public/envelopes.js');
  const trips = [{ id: 'pl', type: 'office', reimb: true, name: 'Poland' }, { id: 'h', type: 'holiday', reimb: true }];
  const items = [{ date: '2026-10-02', amount: 210, tripId: 'pl', category: 'Flights', account: 'Deutsche Bank' }, { date: '2026-10-03', amount: 180, tripId: 'pl', category: 'Hotel', account: 'Deutsche Bank' },
    { date: '2026-10-04', amount: 130, tripId: 'pl', category: 'Eating out', account: 'Deutsche Bank' }];
  // Nothing claimed yet: all of it is owed.
  let R = reimbData(trips, items, []);
  assert.deepEqual(Object.keys(R.trips), ['pl'], 'only office trips');
  assert.equal(R.trips.pl.spent, 520); assert.equal(R.trips.pl.owed, 520); assert.equal(R.trips.pl.own, 0);
  // Claimed 450 (flight, hotel, per diem): 70 is yours right away.
  R = reimbData([{ ...trips[0], reimbClaim: 450 }], items, []);
  assert.equal(R.trips.pl.owed, 450); assert.equal(R.trips.pl.own, 70); assert.equal(Math.round(R.trips.pl.f * 1000) / 1000, Math.round(450 / 520 * 1000) / 1000);
  // 440 came in November: 10 still owed against the claim; "that's all" (claim = 440) leaves 80 yours.
  const inc = [{ id: 'r1', date: '2026-11-10', amount: 440, account: 'Deutsche Bank' }];
  R = reimbData([{ ...trips[0], reimbClaim: 450, reimbIds: ['r1'] }], items, inc);
  assert.equal(R.trips.pl.got, 440); assert.equal(R.trips.pl.owed, 10); assert.deepEqual(R.refunds.r1, { trip: 'pl', k: 1 });
  R = reimbData([{ ...trips[0], reimbIds: ['r1'] }], items, inc);
  assert.equal(R.trips.pl.owed, 0, 'a refund without a claim is all of it'); assert.equal(R.trips.pl.own, 80);
  // The budget: October waits for the 440 (only 80 is overspent), November's refund goes back to the trip.
  const cfg = { start: '2026-10-01', accounts: ['Deutsche Bank'], opening: 1000, trips: true, groups: [], assigned: {} };
  const acc = () => ({ type: 'bank' });
  const oct = budgetMonth(cfg, '2026-10', { items, income: inc, acc, now: '2026-11', reimb: R }), nov = budgetMonth(cfg, '2026-11', { items, income: inc, acc, now: '2026-11', reimb: R });
  assert.equal(oct.rows.find(r => r.key === 't_pl').available, -520); assert.equal(oct.waiting.t_pl, 440);
  const t = nov.rows.find(r => r.key === 't_pl');
  assert.equal(t.available, 0, '−440 waited for, +440 back; the 80 beyond it came out of November’s Ready to Assign');
  assert.equal(nov.ready, 1000 - 80, 'the refund isn’t income for Ready to Assign');
  assert.equal(nov.overspentLast, 80);
});

test('renaming an account: the budget follows it, so the account and its starting amount stay in', () => {
  const cfg = { start: '2026-10-01', accounts: ['Deutsche Bank', 'Wise Sulekha'], excluded: ['wise sulekha'], opening: 6842.09,
    openingBy: { 'Deutsche Bank': 2445.09, 'Wise Sulekha': 4397 }, groups: [{ id: 'g', name: 'Savings', envs: [{ id: 'e', name: 'To Sulekha', src: ['→Wise Sulekha', 'Gift'] }] }] };
  const p = renameAccount(cfg, 'Wise Sulekha', 'Wise - Sulekha');
  assert.deepEqual(p.accounts, ['Deutsche Bank', 'Wise - Sulekha']);
  assert.deepEqual(p.excluded, ['Wise - Sulekha']);
  assert.deepEqual(p.openingBy, { 'Deutsche Bank': 2445.09, 'Wise - Sulekha': 4397 });
  assert.deepEqual(p.groups[0].envs[0].src, ['→Wise - Sulekha', 'Gift']);
  // Ready to Assign is the same before and after: the entries were renamed too.
  const acc = () => ({ type: 'bank' }), items = [{ date: '2026-10-05', amount: 100, category: 'Gift', account: 'Wise Sulekha' }];
  const before = budgetMonth(cfg, '2026-10', { items, acc, now: '2026-10' }), after = budgetMonth({ ...cfg, ...p }, '2026-10', { items: items.map(i => ({ ...i, account: 'Wise - Sulekha' })), acc, now: '2026-10' });
  assert.equal(after.ready, before.ready);
  assert.equal(renameAccount(cfg, 'Revolut', 'Revolut EUR'), null, 'an account the budget doesn’t use changes nothing');
});
