// A partial first interval keeps the game's current tick after calibration.
function recoveryAt(item, at) {
  const { base, delay, interval, value, cap, amount } = item;
  if (value >= cap) return { value, fullAt: null, next: null };
  const period = interval * 60000;
  const first = base + delay;
  const ticks = at < first ? 0 : 1 + Math.floor((at - first) / period);
  const fullAt = first + (Math.ceil((cap - value) / amount) - 1) * period;
  return {
    value: Math.min(cap, value + ticks * amount),
    next: at < fullAt ? first + ticks * period : null,
    fullAt,
  };
}

function spendRecovery(item, cost, base) {
  const current = recoveryAt(item, base);
  if (!Number.isSafeInteger(cost) || cost <= 0) throw new Error('请填写正整数消耗量');
  if (cost > current.value) throw new Error('消耗量超过当前值，请先校准');
  const delay = current.next ? current.next - base : item.interval * 60000;
  return { ...item, base, delay, value: current.value - cost };
}

module.exports = { recoveryAt, spendRecovery };
