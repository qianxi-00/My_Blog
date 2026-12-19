import React, { useMemo } from 'react';

export type JsonLdPrimitive = string | number | boolean | null;
export type JsonLdValue = JsonLdPrimitive | JsonLdObject | JsonLdValue[];
export interface JsonLdObject {
  '@context'?: string;
  '@type': string;
  [key: string]: JsonLdValue | undefined;
}

export interface JsonLdSchemaProps {
  /** Schema.org 结构化数据对象或对象数组（自动补齐 @context 并安全转义 </script> 防 XSS） */
  data: JsonLdObject | JsonLdObject[];
  /** 可选 script 节点 id，便于去重与调试 */
  id?: string;
}

export const DEFAULT_SCHEMA_CONTEXT = 'https://schema.org';
export const DEFAULT_SITE_ORIGIN = 'https://blog.qianxi7988.me';

/**
 * 将 JSON-LD 对象序列化并严格转义 HTML/JS 边界字符，彻底阻断 `</script>` 闭合注入 XSS。
 */
export function escapeJsonLd(data: unknown): string {
  const raw = JSON.stringify(data) ?? 'null';
  return raw
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function withContext(node: JsonLdObject): JsonLdObject {
  if (node['@context']) return node;
  return {
    '@context': DEFAULT_SCHEMA_CONTEXT,
    ...node,
  };
}

export function getSiteOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin && /^https?:\/\//.test(window.location.origin)) {
    return window.location.origin;
  }
  return DEFAULT_SITE_ORIGIN;
}

export function buildWebSiteJsonLd(options?: {
  name?: string;
  url?: string;
  description?: string;
  searchUrlTemplate?: string;
}): JsonLdObject {
  const baseUrl = (options?.url || getSiteOrigin()).replace(/\/+$/, '');
  const searchTarget = options?.searchUrlTemplate || `${baseUrl}/hotspots?search={search_term_string}`;
  return {
    '@context': DEFAULT_SCHEMA_CONTEXT,
    '@type': 'WebSite',
    name: options?.name || 'DevLog · 千禧的个人博客',
    url: `${baseUrl}/`,
    ...(options?.description ? { description: options.description } : {}),
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: searchTarget,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

export interface CourseJsonLdOptions {
  name: string;
  description: string;
  url: string;
  providerName?: string;
  numberOfLessons?: number;
  educationalLevel?: string;
}

export function buildCourseJsonLd(options: CourseJsonLdOptions): JsonLdObject {
  return {
    '@context': DEFAULT_SCHEMA_CONTEXT,
    '@type': 'Course',
    name: options.name,
    description: options.description,
    url: options.url,
    provider: {
      '@type': 'Organization',
      name: options.providerName || 'DevLog · 千禧的个人博客',
      sameAs: `${getSiteOrigin()}/`,
    },
    ...(options.educationalLevel ? { educationalLevel: options.educationalLevel } : {}),
    ...(typeof options.numberOfLessons === 'number'
      ? {
          hasCourseInstance: {
            '@type': 'CourseInstance',
            courseMode: 'online',
            courseWorkload: `${options.numberOfLessons} lessons`,
          },
        }
      : {}),
  };
}

export interface ItemListEntry {
  name: string;
  url: string;
  description?: string;
  datePublished?: string;
}

export function buildItemListJsonLd(options: {
  name: string;
  url?: string;
  description?: string;
  items: ItemListEntry[];
}): JsonLdObject {
  return {
    '@context': DEFAULT_SCHEMA_CONTEXT,
    '@type': 'ItemList',
    name: options.name,
    ...(options.url ? { url: options.url } : {}),
    ...(options.description ? { description: options.description } : {}),
    numberOfItems: options.items.length,
    itemListElement: options.items.map((entry, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: entry.name,
      url: entry.url,
      ...(entry.description ? { description: entry.description } : {}),
      ...(entry.datePublished ? { datePublished: entry.datePublished } : {}),
    })),
  };
}

export function buildCollectionPageJsonLd(options: {
  name: string;
  url: string;
  description: string;
  items: ItemListEntry[];
}): JsonLdObject {
  const itemList = buildItemListJsonLd({
    name: options.name,
    url: options.url,
    description: options.description,
    items: options.items,
  });
  const { '@context': _ignored, ...mainEntity } = itemList;
  return {
    '@context': DEFAULT_SCHEMA_CONTEXT,
    '@type': 'CollectionPage',
    name: options.name,
    url: options.url,
    description: options.description,
    mainEntity,
  };
}

/**
 * 安全的 Schema.org JSON-LD 注入组件：所有输出均经 `escapeJsonLd` 严格转义，防止 `</script>` 闭合 XSS。
 */
export const JsonLdSchema: React.FC<JsonLdSchemaProps> = ({ data, id }) => {
  const serialized = useMemo(() => {
    const normalized = Array.isArray(data) ? data.map(withContext) : withContext(data);
    return escapeJsonLd(normalized);
  }, [data]);

  return (
    <script
      id={id}
      type="application/ld+json"
      // 安全边界：serialized 已由 escapeJsonLd 转义 < > & U+2028 U+2029，杜绝 </script> XSS
      dangerouslySetInnerHTML={{ __html: serialized }}
    />
  );
};

export default JsonLdSchema;
