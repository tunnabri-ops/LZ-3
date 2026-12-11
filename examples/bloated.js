// A deliberately bloated sample. Run:  node ../src/cli.js audit .
// TODO: clean this file up one day

export function getUserDisplayName(user) {
  return displayName(user);
}

function displayName(user) {
  try {
    return user.first + ' ' + user.last;
  } catch (e) {}
}

export function legacyScoreCalculatorV2(points) {
  const base = points * 10;
  const bonus = base > 100 ? 5 : 0;
  const total = base + bonus;
  return total;
}

// const oldTotal = computeOldTotal(items);
// if (oldTotal > 0) { return oldTotal; }
// return fallbackTotal;

function invoiceTotal(items) {
  let sum = 0;
  for (const item of items) {
    if (item.active) {
      sum += item.price * item.qty;
    }
  }
  return sum;
}

function quoteTotal(items) {
  let sum = 0;
  for (const item of items) {
    if (item.active) {
      sum += item.price * item.qty;
    }
  }
  return sum;
}

console.log(getUserDisplayName({ first: 'Ada', last: 'L' }));
console.log(invoiceTotal([]), quoteTotal([]));
