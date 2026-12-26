import { z } from 'zod';
import { checked, count, empty, segment } from '../../contracts/common.js';
import type { Registry, Result } from '../../contracts/types.js';
import { account, groups } from './account.js';
import { chat } from './chat.js';

const strings = z.array(z.string());
const tier = z.object({
  upto: z.number().nullable(),
  input_price: z.number().nullable(),
  output_price: z.number().nullable(),
  cache_read_price: z.number().nullable().optional(),
  cache_write_price: z.number().nullable().optional(),
});
export const pricing = z.object({
  tiers: z.array(tier),
  image_billing_mode: z.string().nullish(),
  audio_billing_mode: z.string().nullish(),
  image: z.object({ price_per_image: z.number().optional() }).nullish(),
  audio: z
    .object({
      price_per_second: z.number().optional(),
      price_per_character: z.number().optional(),
      minimum_seconds: z.number().optional(),
      minimum_characters: z.number().optional(),
    })
    .nullish(),
});
export const inbound = z.array(z.object({ protocol: z.string(), operation: z.string() }));
const model = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  vendor: z.string(),
  display_name: z.string().nullable(),
  protocols: strings,
  route_groups: strings,
  inbound,
  context_window: count.nullable(),
  max_tokens: count.nullable(),
  recommended_protocol: z.string().optional(),
  input_modalities: strings.nullish(),
  output_modalities: strings.nullish(),
  tags: strings.optional(),
  pricing_profile: pricing.nullish(),
  regions: strings.optional(),
});
const provider = z.object({
  id: z.string(),
  display_name: z.string(),
  model_count: count,
  protocols: strings,
  route_groups: strings,
  input_modalities: strings.optional(),
  output_modalities: strings.optional(),
  latest_released_at: z.string().nullish(),
});
const ref = 'packages/proxy/src/routes/catalog.ts';
function catalog(body: unknown, item: z.ZodType, kind: 'list' | 'model'): Result {
  const { data, billing_currency, generated_at } = checked(
    z.object({
      object: z.literal(kind),
      data: item,
      billing_currency: z.string().regex(/^[A-Za-z]{3}$/),
      generated_at: z.iso.datetime({ offset: true }),
    }),
    body,
  );
  return { data, meta: { currency: billing_currency, generatedAt: generated_at } };
}
export const registry: Registry = {
  ...account,
  'token.chat': chat,
  'token.catalog.list': {
    zh: '查询公开模型目录、能力和价格',
    en: 'List public models, capabilities and prices',
    example: 'cina token catalog list --route-groups default,free',
    keywords: ['查询公开模型', '可用模型', '模型列表', 'pricing'],
    input: z.strictObject({ 'route-groups': groups.optional() }),
    query: { 'route-groups': 'route_groups' },
    output: z.array(model),
    columns: ['id', 'vendor', 'slug', 'context_window'],
    ref,
    project: (body) => catalog(body, z.array(model), 'list'),
  },
  'token.catalog.get': {
    zh: '按供应商和 slug 获取公开模型详情',
    en: 'Get a public model by vendor and slug',
    example: 'cina token catalog get example demo-model',
    ref,
    positions: ['vendor', 'slug'],
    preview: ['vendor', 'slug'],
    input: z.strictObject({ vendor: segment.max(80), slug: segment.regex(/^[A-Za-z0-9._:~-]+$/) }),
    output: model,
    columns: ['id', 'vendor', 'slug', 'context_window', 'max_tokens'],
    project: (body) => catalog(body, model, 'model'),
  },
  'token.providers.list': {
    zh: '查看公开模型供应商及模型数量',
    en: 'List public providers and model counts',
    example: 'cina token providers list',
    ref,
    input: empty,
    output: z.array(provider),
    columns: ['id', 'display_name', 'model_count'],
    project: (body) => catalog(body, z.array(provider), 'list'),
  },
};
