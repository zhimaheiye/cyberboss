const { preview } = require('./run-progress');
const { definitionHash } = require('./learned-skills');

// Only classify a terminal failure from the Codex runtime itself. A failed tool
// or a willRetry progress message must never be treated as permission to replay.
const CONNECT = /\b(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT)\b|os error (?:10051|10061|10065|11001)\b|dns (?:error|resolution failed|lookup failed)|failed to (?:lookup address|resolve host|establish a connection)|connection refused|network is unreachable|connect(?:ion)? (?:timed out|timeout)|无法解析主机|连接被拒绝|无法访问网络/i;
const SETUP = /workspace routing discovery timed out|(?:request|network|TLS handshake) timed out|connection (?:was )?reset|network error|error sending request for url|\b(?:ETIMEDOUT|ECONNRESET)\b|网络连接失败|网络超时/i;
const EXCLUDE = /Codex RPC timed out|stream disconnected|stream closed|unexpected EOF|cancelled|canceled|interrupt|unauthorized|unauthenticated|forbidden|invalid (?:key|token)|permission denied|rate limit|quota|usage limit|HTTP(?:\/\S+)?\s+[45]\d\d|\b(?:401|403|429)\b|证书|certificate|登录|鉴权|权限|额度|限流|取消|停止/i;

function networkFailure(active, error) {
  const { run } = active;
  if (!run || run.reviewTargets || run.cancelRequested || run.userStoppedAt || run.routing?.fallback ||
      active.executionSeen || active.uncertainDelivery || run.steps?.length || run.updates?.length ||
      run.checkAttempts?.length || run.delegations?.length) return null;
  const reason = String(error?.message || '');
  if (EXCLUDE.test(reason)) return null;
  // During setup no user turn has been sent. After submission, accept only
  // an explicit rejection or a proven failure to establish the first connection.
  const setup = !active.turnRequested && !active.threadId && !run.turnId;
  const rejected = error.rejectedRpc === 'turn/start' && !active.turnId && !run.turnId;
  if (setup || rejected) {
    if (!CONNECT.test(reason) && !SETUP.test(reason)) return null;
  } else if (!error.firstConnectionFailed || !CONNECT.test(reason)) return null;
  return { phase: setup ? 'setup' : rejected ? 'rejected' : 'connect', reason: preview(reason, 1000), at: new Date().toISOString() };
}

function turnError(detail, fallback) {
  const error = new Error(detail?.message || fallback);
  const info = detail?.codexErrorInfo;
  // HTTP responses (including limits, server errors and authorization failures)
  // do not establish that the model never ran.
  if (info?.httpConnectionFailed && info.httpConnectionFailed.httpStatusCode == null) {
    error.firstConnectionFailed = true;
    if (detail.additionalDetails) error.message = preview([error.message, detail.additionalDetails].join(' · '), 1200);
  }
  return error;
}

function connectionOnlyRetry(detail) {
  const error = turnError(detail, '');
  return error.firstConnectionFailed && CONNECT.test(error.message) && !EXCLUDE.test(error.message);
}

function stillEligible(app, run) {
  if (app.stopped || run.cancelRequested || run.userStoppedAt || run.status !== 'running') return false;
  if (!run.jobId) return !run.background || app.store.data.settings.checkinEnabled === true;
  const job = app.jobs.list().find(j => j.id === run.jobId);
  const now = Date.now();
  return job?.status === 'active' && (!run.definitionHash || definitionHash(job) === run.definitionHash)
    && !(Date.parse(job.suppressUntil) > now) && !(Date.parse(job.activeFrom) > now) && !(Date.parse(job.activeUntil) < now);
}

module.exports = { networkFailure, turnError, stillEligible, connectionOnlyRetry };
