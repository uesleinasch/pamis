import { describe, it, expect } from 'vitest'
import { APIErrorCode, APIResponseError, RequestTimeoutError } from '@notionhq/client'
import { isNotionResourceGone } from './notionErrors'

const apiError = (code: APIErrorCode, status: number): APIResponseError =>
  new APIResponseError({ code, status, message: code, headers: {}, rawBodyText: '' })

describe('isNotionResourceGone', () => {
  it('404 e 401 contam como database perdido', () => {
    expect(isNotionResourceGone(apiError(APIErrorCode.ObjectNotFound, 404))).toBe(true)
    expect(isNotionResourceGone(apiError(APIErrorCode.Unauthorized, 401))).toBe(true)
  })

  it('erro passageiro não conta', () => {
    expect(isNotionResourceGone(apiError(APIErrorCode.RateLimited, 429))).toBe(false)
    expect(isNotionResourceGone(apiError(APIErrorCode.InternalServerError, 500))).toBe(false)
    expect(isNotionResourceGone(apiError(APIErrorCode.ServiceUnavailable, 503))).toBe(false)
    expect(isNotionResourceGone(apiError(APIErrorCode.RestrictedResource, 403))).toBe(false)
    expect(isNotionResourceGone(new RequestTimeoutError())).toBe(false)
    expect(isNotionResourceGone(new TypeError('fetch failed'))).toBe(false)
    expect(isNotionResourceGone(null)).toBe(false)
  })
})
