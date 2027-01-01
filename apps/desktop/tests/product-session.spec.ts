import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { packagedProductOrigin, productHostHome, ProductSession } from '../src/product-session.ts'
import { forwardWebRequest } from '../src/web-document.ts'
const roots: string[] = []
it('separates installed Host profiles by origin and keeps each stable across upgrades', () => {
  const home = productHostHome('/app', 'https://business.example:48433')
  expect(productHostHome('/app', 'https://business.example:48433')).toEqual(home)
  expect(productHostHome('/app', 'https://business.example:48430')).not.toEqual(home)
  expect(productHostHome('/app', 'https://other.example:48433')).not.toEqual(home)
})
const unsigned = { DSH_DESKTOP_APP_ID: 'com.example.test', DSH_DESKTOP_UNSIGNED: '1' }
const product = { ...unsigned, DSH_CLIENT_BUILD_PROFILE: 're-vash', RE_VASH_BRAND_ASSETS: '/assets' }
it('ships the product HTTPS origin with its port only in the product composition', () => {
  const origin = 'https://platform.example:48433'
  const config = createElectronBuilderConfig({ ...product, RE_VASH_PLATFORM_URL: origin }, 'darwin', 'arm64')
  expect(packagedProductOrigin(config.extraMetadata)).toBe(origin)
  const ordinary = createElectronBuilderConfig({ ...unsigned, RE_VASH_PLATFORM_URL: origin }, 'darwin', 'arm64')
  expect(ordinary.extraMetadata).not.toHaveProperty('reVashPlatformUrl')
})
it.each([undefined, 'http://localhost:3701', 'https://x.example/api', 'https://name@x.example', 'https://x.example?secret', 'invalid'])(
  'rejects an invalid installed origin at packaging and startup (%s)', (value) => {
    expect(() => createElectronBuilderConfig({ ...product, RE_VASH_PLATFORM_URL: value }, 'darwin', 'arm64')).toThrow(/HTTPS/)
    expect(() => packagedProductOrigin({ reVashPlatformUrl: value })).toThrow(/origin/)
  })
afterEach(async () => { vi.unstubAllGlobals(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })
it('retains product login across shell restart and deletes it on logout without exposing it to the renderer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'product-session-')); roots.push(root)
  const file = join(root, 'session.json')
  const first = new ProductSession(file, 'https://product.example')
  await first.load()
  const expires = new Date(Date.now() + 86400000).toUTCString()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{}', { headers: { 'set-cookie': `revash_session=synthetic; Expires=${expires}; HttpOnly` } })))
  const response = await forwardWebRequest(new Request('dsh-app://app/product/api/auth/login', { method: 'POST', body: '{}' }), 'http://127.0.0.1:1234/', 'dsh-auth=carrier', first)
  expect(response.headers.get('set-cookie')).toBeNull()
  expect(first.cookie()).toBe('revash_session=synthetic')
  if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600)
  const second = new ProductSession(file, 'https://product.example'); await second.load()
  expect(second.cookie()).toBe(first.cookie())
  const other = new ProductSession(file, 'https://other.example'); await other.load()
  expect(other.cookie()).toBe('')
  const fetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', fetch)
  await forwardWebRequest(new Request('dsh-app://app/api/me'), 'http://127.0.0.1:1234/', 'dsh-auth=carrier', second)
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('cookie')).toBe('dsh-auth=carrier; revash_session=synthetic')
  await second.accept('revash_session=; Expires=Thu, 01 Jan 1970 00:00:00 GMT')
  const third = new ProductSession(file, 'https://product.example'); await third.load()
  expect(third.cookie()).toBe('')
})
