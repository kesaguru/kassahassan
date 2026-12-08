const { test } = require('node:test');
const assert = require('node:assert/strict');
const c = require('./calculator.js');

test('empty fields and valid nonnegative whole counts', () => {
  for (const value of ['', ' ', '0', '000']) assert.equal(c.parseCount(value), 0);
  assert.equal(c.parseCount('12'), 12);
  assert.equal(c.parseCount('999999'), 999999);
  for (const value of ['-1', '1.5', '1,5', '1e3', 'Infinity', 'abc', '1000000']) assert.equal(c.parseCount(value), null);
});

test('money is parsed to exact integer cents', () => {
  assert.equal(c.parseMoney(''), 0);
  assert.equal(c.parseMoney('300,50'), 30050);
  assert.equal(c.parseMoney('300.5'), 30050);
  assert.equal(c.parseMoney('1 234,56'), 123456);
  assert.equal(c.parseMoney('0,01'), 1);
  for (const value of ['-300', '1,001', '1e5', 'NaN', '12.34,56', '10000000']) assert.equal(c.parseMoney(value), null);
});

test('rolls stay in the cash total and form part of the retained float', () => {
  // EUR 600 loose cash + EUR 100 rolls; EUR 300 stays, EUR 400 loose cash is deposited.
  const counts = { 'note-100': 6, 'roll-2': 2 };
  const result = c.totals(counts, 30000);
  assert.equal(result.total, 70000);
  assert.equal(result.groups.rolls, 10000);
  assert.equal(result.deposit, 40000);
  assert.equal(result.total - result.deposit, 30000);
  verify(counts, result.deposit, 'exact');
});

test('a till containing only rolls never has a deposit, even with no float', () => {
  const counts = Object.fromEntries(c.denominations.filter(d => d.group === 'rolls').map(d => [d.id, 2]));
  for (const base of [0, 1000, 30000]) {
    const result = c.totals(counts, base);
    assert.equal(result.deposit, 0);
    assert.equal(result.total, 21900);
    verify(counts, result.deposit, 'exact');
  }
  verify(counts, 5000, 'impossible');
});

test('rolls above the requested float cannot inflate the deposit beyond loose cash', () => {
  const counts = { 'note-50': 1, 'roll-2': 4 };
  const result = c.totals(counts, 10000);
  assert.equal(result.total, 25000);
  assert.equal(result.deposit, 5000);
  assert.equal(result.total - result.deposit, 20000);
  const breakdown = verify(counts, result.deposit, 'exact');
  assert.deepEqual(breakdown.items.map(d => [d.id, d.count]), [['note-50', 1]]);
});

test('a roll cannot substitute for a note with the same monetary value', () => {
  verify({ 'roll-2': 10 }, 5000, 'impossible');
  const result = verify({ 'note-50': 1, 'roll-2': 10 }, 5000, 'exact');
  assert.deepEqual(result.items.map(d => [d.id, d.count]), [['note-50', 1]]);
});

test('rolls cannot be used to manufacture an otherwise impossible deposit', () => {
  verify({ 'note-50': 1, 'roll-5': 4 }, 1000, 'impossible');
  verify({ 'note-50': 1, 'roll-2': 5 }, 10000, 'impossible');
});

test('shortage never becomes a positive deposit', () => {
  const result = c.totals({ 'note-20': 5, 'roll-2': 2 }, 30000);
  assert.equal(result.total, 20000);
  assert.equal(result.shortage, 10000);
  assert.equal(result.deposit, 0);
});

test('all denominations total exactly and coin cents do not disappear', () => {
  const counts = Object.fromEntries(c.denominations.map(d => [d.id, 1]));
  const expected = c.denominations.reduce((sum, d) => sum + d.cents, 0);
  assert.equal(c.totals(counts, 30000).total, expected);
  assert.equal(c.totals({ 'coin-10': 9 }, 0).deposit, 90);
  verify({ 'coin-10': 9, 'roll-5': 10 }, 90, 'exact');
  verify({}, 0, 'exact');
});

test('largest possible loose denominations are selected first', () => {
  const counts = { 'note-50': 2, 'note-20': 10, 'note-10': 10, 'roll-2': 20 };
  const result = verify(counts, 16000, 'exact');
  assert.deepEqual(result.items.map(d => [d.id, d.count]), [['note-50', 2], ['note-20', 3]]);
});

test('fallback finds exact combinations when greedy cannot, without using rolls', () => {
  const result = verify({ 'note-50': 1, 'note-20': 3, 'roll-2': 2 }, 6000, 'exact');
  assert.deepEqual(result.items.map(d => [d.id, d.count]), [['note-20', 3]]);
  verify({ 'note-100': 1, 'note-50': 1, 'note-20': 3 }, 16000, 'exact');
});

test('an impossible deposit has no misleading partial breakdown', () => {
  verify({ 'note-50': 1 }, 2000, 'impossible');
  verify({ 'note-50': 1 }, 4999, 'impossible');
  verify({}, 5, 'impossible');
});

test('very large fallback searches return an explicit limit with no partial breakdown', () => {
  verify({ 'note-50': 5000, 'note-20': 5000, 'roll-2': 999999 }, 10006000, 'limit');
});

test('separate rolls do not fill the loose cash float or enter the deposit', () => {
  const counts = { 'note-50': 3, 'roll-2': 2 };
  const rules = { rolls: 'separate' };
  const result = c.totals(counts, 10000, rules);
  assert.equal(result.total, 25000);
  assert.equal(result.deposit, 5000);
  assert.deepEqual(c.depositBreakdown(counts, result.deposit, rules).items.map(d => d.id), ['note-50']);
  assert.equal(c.totals(counts, 20000, rules).shortage, 5000);
});

test('allowing rolls makes them available to form an exact deposit', () => {
  const counts = { 'note-50': 1, 'roll-2': 2 };
  const rules = { rolls: 'deposit' };
  const result = c.totals(counts, 5000, rules);
  assert.equal(result.deposit, 10000);
  const breakdown = c.depositBreakdown(counts, result.deposit, rules);
  assert.equal(breakdown.status, 'exact');
  assert.deepEqual(breakdown.items.map(d => [d.id, d.count]), [['note-50', 1], ['roll-2', 1]]);
});

test('smallest-first preference survives both exact-change searches', () => {
  const counts = { 'coin-5': 1, 'coin-10': 2, 'coin-20': 2 };
  const rules = { order: 'smallest' };
  for (const [target, expected] of [[20, [['coin-10', 2]]], [40, [['coin-10', 2], ['coin-20', 1]]]]) {
    const breakdown = c.depositBreakdown(counts, target, rules);
    assert.equal(breakdown.status, 'exact');
    assert.deepEqual(breakdown.items.map(d => [d.id, d.count]), expected);
  }
  assert.deepEqual(c.depositBreakdown(counts, 20).items.map(d => [d.id, d.count]), [['coin-20', 1]]);
});

function verify(counts, target, expected) {
  const result = c.depositBreakdown(counts, target);
  assert.equal(result.status, expected, JSON.stringify({ counts, target, result }));
  assert.ok(result.items.every(item => item.group !== 'rolls'));
  if (expected === 'exact') {
    assert.equal(result.items.reduce((sum, d) => sum + d.count * d.cents, 0), target);
    let previousValue = Infinity;
    for (const item of result.items) {
      assert.ok(item.count > 0 && item.count <= counts[item.id]);
      assert.ok(item.cents <= previousValue);
      previousValue = item.cents;
    }
  } else assert.deepEqual(result.items, []);
  return result;
}

test('1000 wallets match exhaustive reachability and largest-denomination preference', () => {
  let seed = 7391;
  const random = max => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
  const loose = c.denominations.filter(d => d.group !== 'rolls');
  const rolls = c.denominations.filter(d => d.group === 'rolls');
  for (let trial = 0; trial < 1000; trial++) {
    const counts = {};
    for (let i = 0; i < 5; i++) counts[loose[random(loose.length)].id] = random(4);
    for (let i = 0; i < 3; i++) counts[rolls[random(rolls.length)].id] = random(6);
    const available = loose.filter(d => counts[d.id] > 0);
    const optimal = new Map();
    const visit = (index, sum, chosen) => {
      if (index === available.length) {
        // Descending DFS reaches the lexicographically largest count vector first.
        if (!optimal.has(sum)) optimal.set(sum, chosen.slice());
        return;
      }
      const item = available[index];
      for (let n = counts[item.id]; n >= 0; n--) {
        chosen.push(n);
        visit(index + 1, sum + n * item.cents, chosen);
        chosen.pop();
      }
    };
    visit(0, 0, []);
    const looseTotal = available.reduce((sum, d) => sum + counts[d.id] * d.cents, 0);
    const targets = [0, looseTotal, Math.floor(looseTotal / 10) * 5, random(Math.floor(looseTotal / 5) + 1) * 5];
    for (const target of targets) {
      const expected = optimal.get(target);
      const result = verify(counts, target, expected ? 'exact' : 'impossible');
      if (expected) assert.deepEqual(available.map(d => result.items.find(item => item.id === d.id)?.count || 0), expected);
    }
    const base = random(20000);
    const result = c.totals(counts, base);
    assert.ok(result.deposit >= 0 && result.deposit <= looseTotal);
    assert.ok(result.total - result.deposit >= result.groups.rolls);
    if (result.shortage > 0) assert.equal(result.deposit, 0);
    else assert.ok(result.total - result.deposit >= base);
    if (result.groups.rolls > base) assert.equal(result.deposit, looseTotal);
  }
});
