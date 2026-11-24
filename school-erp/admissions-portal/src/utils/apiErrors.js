// Turns a failed registration request into something a parent can act on.
// Never surfaces raw server text for 5xx responses (could contain internals);
// only the specific, curated messages the API returns for 4xx are shown.

export const ERROR_KIND = {
  NETWORK: 'network',       // request never got an HTTP response (offline, DNS, CORS block)
  ROUTING: 'routing',       // reached a host, but not the API (404/405/HTML) — deployment misconfiguration
  VALIDATION: 'validation',
  DUPLICATE: 'duplicate',
  RATE_LIMIT: 'rate_limit',
  SERVER: 'server',
  UNKNOWN: 'unknown',
}

const looksLikeHtml = data => typeof data === 'string' && /<\s*(!doctype|html)/i.test(data)

export function classifyRegistrationError(err) {
  const res = err?.response

  if (!res) {
    return {
      kind: ERROR_KIND.NETWORK,
      message: 'We could not reach the admissions server. Please check your internet connection and try again. Your details have not been lost.',
      fieldErrors: {},
    }
  }

  const { status, data } = res

  // The SPA host answered instead of the API (e.g. rewrite sent /api to index.html).
  if (looksLikeHtml(data) || status === 404 || status === 405) {
    return {
      kind: ERROR_KIND.ROUTING,
      message: 'The registration service is temporarily unavailable. Please try again later or contact the school office. (Your account was not created.)',
      fieldErrors: {},
    }
  }

  if (status === 400 && data && typeof data === 'object') {
    const fieldErrors = {}
    if (data.fields && typeof data.fields === 'object') {
      Object.assign(fieldErrors, data.fields)
    } else if (Array.isArray(data.errors)) {
      for (const e of data.errors) {
        const key = e.path || e.param
        if (key && !fieldErrors[key]) fieldErrors[key] = e.msg
      }
    }
    return {
      kind: ERROR_KIND.VALIDATION,
      message: Object.keys(fieldErrors).length
        ? 'Please correct the highlighted fields.'
        : (typeof data.error === 'string' ? data.error : 'Please check the details you entered.'),
      fieldErrors,
    }
  }

  if (status === 409) {
    return {
      kind: ERROR_KIND.DUPLICATE,
      message: (typeof data?.error === 'string' && data.error) || 'An account already exists with this email address.',
      fieldErrors: {},
    }
  }

  if (status === 429) {
    return {
      kind: ERROR_KIND.RATE_LIMIT,
      message: 'Too many attempts. Please wait a few minutes and try again.',
      fieldErrors: {},
    }
  }

  if (status >= 500) {
    return {
      kind: ERROR_KIND.SERVER,
      message: 'Registration failed on our side. Please try again in a few minutes. If it keeps happening, contact the school office.',
      fieldErrors: {},
    }
  }

  return {
    kind: ERROR_KIND.UNKNOWN,
    message: 'Registration failed. Please try again.',
    fieldErrors: {},
  }
}

// A 2xx whose body is not the API's JSON object (e.g. index.html served for /api)
// must not be treated as a successful registration.
export const isApiJson = data => data !== null && typeof data === 'object'
