const calendar = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit'});
const units = {day:'天', week:'周', month:'个月', year:'年'};

function readDate(value) {
  const date = new Date(value + 'T00:00:00Z');
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('请填写有效的年月日');
  return date;
}

function toolValidity(input) {
  if (input == null) return null;
  if (input.mode === 'fixed') {
    readDate(input.expiresOn);
    return {mode:'fixed', expiresOn:input.expiresOn};
  }
  if (input.mode !== 'duration') throw new Error('请选择有效期的计算方式');
  const {start, count, unit} = input;
  const date = readDate(start);
  if (!Number.isSafeInteger(count) || count <= 0 || !Object.hasOwn(units,unit)) throw new Error('请填写正整数时长并选择单位');
  if (unit === 'day' || unit === 'week') {
    date.setUTCDate(date.getUTCDate() + count * (unit === 'week' ? 7 : 1));
  } else {
    const day = date.getUTCDate();
    // Find the last day in the destination month before restoring the original day.
    date.setUTCMonth(date.getUTCMonth() + count * (unit === 'year' ? 12 : 1) + 1, 0);
    date.setUTCDate(Math.min(day,date.getUTCDate()));
  }
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) throw new Error('到期日超出支持范围');
  return {mode:'duration', start, count, unit, expiresOn:date.toISOString().slice(0,10)};
}

function validityLabel(validity, today = calendar.format(new Date())) {
  if (!validity) return '';
  const state = today >= validity.expiresOn ? '已到期' : today < validity.start ? '未生效' : '有效期内';
  return state + ' · ' + validity.expiresOn + ' 到期';
}

module.exports = {toolValidity, validityLabel, units};
