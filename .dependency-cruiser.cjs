/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'No circular dependencies allowed anywhere in backend/src',
      from: { path: '^backend/src' },
      to: { circular: true },
    },
    {
      name: 'routes-no-model-or-repo',
      severity: 'error',
      comment: 'Routes may only depend on controllers, schemas, middleware, or utils',
      from: { path: '^backend/src/modules/[^/]+/routes\\.js$' },
      to: { path: '(model|models|repository)\\.js$' },
    },
    {
      name: 'controllers-no-model-or-repo',
      severity: 'error',
      comment: 'Controllers delegate to services and must not import models or repositories',
      from: { path: '^backend/src/modules/[^/]+/controller\\.js$' },
      to: { path: '(model|models|repository)\\.js$' },
    },
    {
      name: 'services-no-express',
      severity: 'error',
      comment: 'Services and domain helpers take plain values + actor and never import express',
      from: {
        path: '^backend/src/(modules/[^/]+/.*(service|Service|Helper|Helpers|Predictor)|workflows/.*)\\.js$',
      },
      to: { path: '^node_modules/express(/|$)' },
    },
    {
      name: 'no-direct-model-outside-repositories',
      severity: 'error',
      comment: 'Services, workflows, app, and worker must access persistence via repositories',
      from: {
        path: '^backend/src/',
        pathNot: [
          'repository\\.js$',
          'model\\.js$',
          'models\\.js$',
          '^backend/src/config/db\\.js$',
        ],
      },
      to: { path: '^backend/src/(modules/[^/]+/model|queues/models)\\.js$' },
    },
    {
      name: 'repositories-no-http-layer',
      severity: 'error',
      comment: 'Repositories must not depend on controllers, routes, services, or express',
      from: { path: 'repository\\.js$' },
      to: { path: '(controller|routes|service|Service)\\.js$|^node_modules/express(/|$)' },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    tsConfig: {
      fileName: 'tsconfig.check.json',
    },
  },
};
