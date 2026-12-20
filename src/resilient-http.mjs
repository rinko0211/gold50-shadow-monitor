/** Bounded transport retries. No payloads, URLs or credentials in diagnostics. */
export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const transient = new Set([408, 425, 429, 500, 502, 503, 504]);
export const fault = code => Object.assign(Error(code), {diagnosticCode: code});
export function retryPolicy(response, now = Date.now()) {
  const status = response?.status ?? 0;
  const header = name => response?.headers?.get?.(name);
  const after = header('retry-after');
  const reset = Number(header('x-ratelimit-reset'));
  const primary = status === 403 && header('x-ratelimit-remaining') === '0';
  const secondary = status === 403 && after != null;
  let wait = after == null ? 0 : /^\d+(\.\d+)?$/.test(after)
    ? Number(after) * 1000 : Math.max(0, Date.parse(after) - now);
  if (primary && Number.isFinite(reset)) wait = Math.max(wait, reset * 1000 - now + 1000);
  return {retry: transient.has(status) || primary || secondary,
    code: primary ? 'RATE_LIMIT_PRIMARY' : secondary ? 'RATE_LIMIT_SECONDARY' : 'HTTP_' + status,
    waitMs: Number.isFinite(wait) ? Math.max(0, wait) : 0};
}
export function transportFailure(error){
 const code=error?.cause?.code??error?.code;
 if(['CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','ERR_TLS_CERT_ALTNAME_INVALID'].includes(code))
  return {code:'TLS_VERIFICATION_FAILED_'+code,retry:false};
 if(error?.cause?.message==='unexpected redirect')return {code:'REDIRECT_REJECTED',retry:false};
 if(['TimeoutError','AbortError'].includes(error?.name))return {code:'NETWORK_OR_TIMEOUT_'+error.name.toUpperCase(),retry:true};
 const safe=typeof code==='string'&&/^[A-Z0-9_]{2,64}$/.test(code)?'_'+code:'';
 return {code:'NETWORK_OR_TIMEOUT'+safe,retry:true};
}
export async function requestText(fetcher, url, {headers = {}, stage = 'UPSTREAM', kind = 'json',
  sleep = delay, random = Math.random, clock = Date.now, attempts = 3, timeoutMs = 20000,
  maxWaitMs = 60000, maxBytes = 1500000} = {}) {
  if (!/^[A-Z0-9_]+$/.test(stage)) throw fault('INVALID_REQUEST_STAGE');
  let code;
  for (let i = 0; i < attempts; i++) {
    let waitMs = 0;
    try {
      const r = await fetcher(url, {method: 'GET', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs), headers});
      if (!r?.ok || r.status !== 200) {
        const p = retryPolicy(r, clock());
        code = stage + '_' + p.code; waitMs = p.waitMs;
        if (!p.retry || waitMs > maxWaitMs) throw fault(code);
      } else {
        const body = await r.text();
        const contentType = r.headers?.get?.('content-type') ?? '';
        if (body.length > maxBytes) throw fault(stage + '_BODY_TOO_LARGE');
        if (!body.trim()) code = stage + '_EMPTY_BODY';
        else if (/text\/html/i.test(contentType) || /^\s*</.test(body)) code = stage + '_HTML_RESPONSE';
        else if (kind === 'json') {
          try { JSON.parse(body); return body; } catch { code = stage + '_INVALID_JSON'; }
        } else return body;
      }
    } catch (e) {
      if (e?.diagnosticCode) throw e;
      const failure=transportFailure(e);code=stage+'_'+failure.code;
      if(!failure.retry)throw fault(code);
    }
    if (i === attempts - 1) throw fault(code);
    await sleep(Math.max(waitMs, 1000 * 2 ** i + Math.floor(random() * 500)));
  }
  throw fault(stage + '_RETRIES_EXHAUSTED');
}
