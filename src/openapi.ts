import type { Application } from 'express';
import { env } from './config/env.js';
import { z } from 'zod';

/**
 * Builds an OpenAPI 3.1 document from the routes that are actually mounted on the app.
 * Every path and method is listed. Bodies registered with documentBody (all CRUD resources) carry their fields;
 * the rest are described in docs/04-api-contract.md,
 * and the shared envelopes (list, error, money) are given as components here.
 */

type Layer = {
  readonly name: string;
  readonly rawPath?: string;
  readonly route?: { readonly path: string; readonly methods: Readonly<Record<string, boolean>> };
  readonly handle: { readonly stack?: readonly Layer[] };
};

type Endpoint = { readonly path: string; readonly method: string; readonly body?: z.ZodType };

/** Request body schemas, per router, keyed by "method path" as the router mounts them. */
const BODIES = new WeakMap<object, Map<string, z.ZodType>>();

/** Records the body schema of a route so the OpenAPI document can show its fields. */
export function documentBody(router: object, method: string, path: string, schema: z.ZodType): void {
  const known = BODIES.get(router) ?? new Map<string, z.ZodType>();
  BODIES.set(router, known.set(`${method} ${path}`, schema));
}

const bodyOf = (owner: object, method: string, path: string): z.ZodType | undefined => BODIES.get(owner)?.get(`${method} ${path}`);

const API_PREFIX = '/api/v1';
const PUBLIC_PATHS: ReadonlySet<string> = new Set([
  '/api/v1/health', '/api/v1/health/ready', '/api/v1/auth/login', '/api/v1/auth/refresh', '/api/v1/openapi.json',
]);
const IGNORED_METHODS: ReadonlySet<string> = new Set(['_all', 'head', 'options']);

const joinPath = (base: string, part: string): string => `${base}${part === '/' ? '' : part}`;

const mountPath = (layer: Layer): string => (typeof layer.rawPath === 'string' ? layer.rawPath : '');

const collect = (owner: object, stack: readonly Layer[], base: string): Endpoint[] =>
  stack.flatMap((layer): Endpoint[] => {
    const route = layer.route;
    if (route) {
      const path = joinPath(base, route.path);
      return Object.keys(route.methods)
        .filter((method) => !IGNORED_METHODS.has(method))
        .map((method) => ({ path, method, body: bodyOf(owner, method, route.path) }));
    }
    if (layer.name === 'router' && layer.handle.stack) return collect(layer.handle, layer.handle.stack, joinPath(base, mountPath(layer)));
    return [];
  });

const GENERIC_BODY = { type: 'object' };

/** JSON Schema of a request body; schemas with parts JSON Schema cannot express fall back to a plain object. */
const jsonSchemaOf = (schema: z.ZodType | undefined): object => {
  if (!schema) return GENERIC_BODY;
  try {
    return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  } catch {
    return GENERIC_BODY;
  }
};

/**
 * An Express path parameter. Example: matches ":id" in "/loans/:id/approve"; "/loans/12" has no match.
 * https://regex101.com/?regex=%3A(%5BA-Za-z0-9_%5D%2B)&flags=g&testString=%2Floans%2F%3Aid%2Fapprove
 */
const PARAM_PATTERN = /:([A-Za-z0-9_]+)/g;

/**
 * A curly brace of an OpenAPI path. Example: matches "{" and "}" in "/loans/{id}"; "/loans/12" has no match.
 * https://regex101.com/?regex=%5B%7B%7D%5D&flags=g&testString=%2Floans%2F%7Bid%7D
 */
const BRACES = /[{}]/g;

const toOpenApiPath = (path: string): string => path.replace(PARAM_PATTERN, '{$1}');

const paramNames = (path: string): string[] => [...path.matchAll(PARAM_PATTERN)].map((match) => match[1] ?? '');

const tagOf = (path: string): string => path.slice(API_PREFIX.length).split('/').find((segment) => segment.length > 0) ?? 'root';

const errorResponse = (description: string): object => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});

const operation = (endpoint: Endpoint): object => {
  const isPublic = PUBLIC_PATHS.has(endpoint.path);
  return {
    tags: [tagOf(endpoint.path)],
    operationId: `${endpoint.method}${toOpenApiPath(endpoint.path).slice(API_PREFIX.length).replace(BRACES, '')}`,
    parameters: paramNames(endpoint.path).map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
    ...(['post', 'put', 'patch'].includes(endpoint.method)
      ? { requestBody: { content: { 'application/json': { schema: jsonSchemaOf(endpoint.body) } } } }
      : {}),
    ...(isPublic ? { security: [] } : {}),
    responses: {
      '200': { description: 'OK. Lists return `{data, meta}`; single records return the record.' },
      '400': errorResponse('VALIDATION_ERROR'),
      ...(isPublic ? {} : { '401': errorResponse('UNAUTHENTICATED'), '403': errorResponse('FORBIDDEN') }),
      '404': errorResponse('NOT_FOUND'),
      '409': errorResponse('DUPLICATE / CONFLICT / IN_USE'),
      '422': errorResponse('BUSINESS_RULE (see details[0].rule)'),
    },
  };
};

const COMPONENTS = {
  securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
  schemas: {
    Money: { type: 'string', description: 'Fixed two-decimal amount, e.g. "1250.00"' },
    ListMeta: {
      type: 'object',
      required: ['page', 'pageSize', 'total'],
      properties: { page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' } },
    },
    List: {
      type: 'object',
      required: ['data', 'meta'],
      properties: { data: { type: 'array', items: { type: 'object' } }, meta: { $ref: '#/components/schemas/ListMeta' } },
    },
    Error: {
      type: 'object',
      required: ['error'],
      properties: {
        error: {
          type: 'object',
          required: ['code', 'message'],
          properties: {
            code: { type: 'string' },
            message: { type: 'string' },
            details: {
              type: 'array',
              items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' }, rule: { type: 'string' } } },
            },
          },
        },
      },
    },
  },
};

/** Lists the mounted endpoints of the app, sorted by path then method. */
export function listEndpoints(app: Application): Endpoint[] {
  const router = (app as unknown as { router: { stack: readonly Layer[] } }).router;
  return collect(router, router.stack, '')
    .filter((endpoint) => endpoint.path.startsWith(API_PREFIX))
    .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

/** Builds the OpenAPI document of the app. */
export function buildOpenApi(app: Application, version: string): object {
  const paths = listEndpoints(app).reduce<Record<string, Record<string, object>>>((acc, endpoint) => {
    const key = toOpenApiPath(endpoint.path);
    return { ...acc, [key]: { ...(acc[key] ?? {}), [endpoint.method]: operation(endpoint) } };
  }, {});
  return {
    openapi: '3.1.0',
    info: {
      title: `${env.APP_NAME} API`,
      version,
      description: 'Generated from the mounted routes. Request and response fields per endpoint: docs/04-api-contract.md.',
    },
    servers: [{ url: '/' }],
    security: [{ bearer: [] }],
    components: COMPONENTS,
    paths,
  };
}
