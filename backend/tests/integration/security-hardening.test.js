// Purpose: Security boundaries at the HTTP edge: the metrics token in production, CORS, and response headers.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { assertProductionSecrets, loadConfig } from '../../src/config/env.js';

const METRICS_TOKEN = 'metrics-scrape-token-0123456789';

/** @param {Record<string, string>} env */
const config = (env = {}) => loadConfig({ ...process.env, ...env });

describe('METRICS_TOKEN in production', () => {
  it('the API refuses to start in production without a 16+ character metrics token', () => {
    expect(() =>
      assertProductionSecrets(config({ NODE_ENV: 'production', METRICS_TOKEN: '' }))
    ).toThrow('METRICS_TOKEN');
    expect(() =>
      assertProductionSecrets(config({ NODE_ENV: 'production', METRICS_TOKEN: 'short' }))
    ).toThrow('METRICS_TOKEN');
    expect(() =>
      assertProductionSecrets(config({ NODE_ENV: 'production', METRICS_TOKEN }))
    ).not.toThrow();
    expect(() =>
      assertProductionSecrets(config({ NODE_ENV: 'test', METRICS_TOKEN: '' }))
    ).not.toThrow();
  });

  it('production /metrics needs the metrics token, even from loopback, and never the ML token', async () => {
    const app = createApp({ config: config({ NODE_ENV: 'production', METRICS_TOKEN }) });
    expect((await request(app).get('/metrics')).status).toBe(403);
    const mlToken = await request(app)
      .get('/metrics')
      .set(
        'X-Internal-Token',
        String(process.env['ML_INTERNAL_TOKEN'] ?? config().ML_INTERNAL_TOKEN)
      );
    expect(mlToken.status).toBe(403);
    const wrong = await request(app).get('/metrics').set('X-Metrics-Token', `${METRICS_TOKEN}x`);
    expect(wrong.status).toBe(403);
    const right = await request(app).get('/metrics').set('X-Metrics-Token', METRICS_TOKEN);
    expect(right.status).toBe(200);
    expect(right.text).toContain('supplychainx_http_requests_total');
  });

  it('outside production loopback scrapes still work without a token', async () => {
    const app = createApp({ config: config({ NODE_ENV: 'test', METRICS_TOKEN: '' }) });
    expect((await request(app).get('/metrics')).status).toBe(200);
  });
});

describe('CORS', () => {
  const corsApp = () => createApp({ config: config({ CORS_ORIGIN: 'https://app.example.test' }) });

  it('allows the configured origin with credentials', async () => {
    const res = await request(corsApp()).get('/health').set('Origin', 'https://app.example.test');
    expect(res.headers['access-control-allow-origin']).toBe('https://app.example.test');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not grant any other origin', async () => {
    const res = await request(corsApp()).get('/health').set('Origin', 'https://evil.example.test');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers a preflight only for the configured origin', async () => {
    const app = corsApp();
    const ok = await request(app)
      .options('/api/v1/products')
      .set('Origin', 'https://app.example.test')
      .set('Access-Control-Request-Method', 'POST');
    expect(ok.status).toBe(204);
    expect(ok.headers['access-control-allow-origin']).toBe('https://app.example.test');
    const evil = await request(app)
      .options('/api/v1/products')
      .set('Origin', 'https://evil.example.test')
      .set('Access-Control-Request-Method', 'POST');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('security headers', () => {
  it('sets the hardening headers and hides the framework', async () => {
    const res = await request(createApp({ config: config() })).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('ML_SERVICE_URL from a platform host:port', () => {
  it('a bare host:port (Render fromService hostport) is read as http://host:port', () => {
    expect(config({ ML_SERVICE_URL: 'supplychainx-ml:10000' }).ML_SERVICE_URL).toBe(
      'http://supplychainx-ml:10000'
    );
    expect(config({ ML_SERVICE_URL: 'https://ml.example.test' }).ML_SERVICE_URL).toBe(
      'https://ml.example.test'
    );
    expect(() => config({ ML_SERVICE_URL: 'not a url at all' })).toThrow('ML_SERVICE_URL');
  });
});

describe('refresh cookie SameSite', () => {
  /** @param {Record<string, string>} env */
  const registerCookie = async (env) => {
    const res = await request(createApp({ config: config(env) }))
      .post('/api/v1/auth/register')
      .send({
        orgName: `Cookie Org ${Math.random()}`,
        name: 'Owner',
        email: `cookie-${Date.now()}-${Math.random()}@test.dev`,
        password: 'StrongPassword123!',
      });
    return String(res.headers['set-cookie']?.[0] ?? '');
  };

  it('defaults to Lax', async () => {
    expect(await registerCookie({})).toMatch(/SameSite=Lax/i);
  });

  it('can be None for a web app on another site, and is then always Secure', async () => {
    const cookie = await registerCookie({ COOKIE_SAMESITE: 'none', NODE_ENV: 'test' });
    expect(cookie).toMatch(/SameSite=None/i);
    expect(cookie).toMatch(/;\s*Secure/i);
    expect(cookie).toMatch(/HttpOnly/i);
  });

  it('refuses anything else', () => {
    expect(() => config({ COOKIE_SAMESITE: 'whatever' })).toThrow('COOKIE_SAMESITE');
  });
});
