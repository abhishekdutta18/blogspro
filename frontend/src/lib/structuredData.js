/**
 * structuredData.js — schema.org JSON-LD for search engines.
 *
 * Builds the objects (plain data, no Astro) so pages stay thin and the shapes can be tested with node --test:
 *  - siteStructuredData(site): Organization + WebSite for the home page;
 *  - articleStructuredData(site, article): Article for a research page.
 * serializeJsonLd() turns either into text that is safe inside <script type="application/ld+json">.
 */

/** "Oct 20, 2026" (or any Date.parse-able text) → "2026-10-20"; undefined when unparseable. */
export function toIsoDate(label) {
  const time = Date.parse(label);
  if (!Number.isFinite(time)) return undefined;
  const date = new Date(time);
  // "Oct 20, 2026" is parsed as local midnight, so its day is read in local time; the rest are already UTC.
  const isLocalLabel = !/:|^\d{4}-\d{2}-\d{2}$/.test(label);
  const utc = isLocalLabel ? new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) : date;
  return utc.toISOString().slice(0, 10);
}

function organization(site) {
  return {
    '@type': 'Organization',
    '@id': `${site.url}/#organization`,
    name: site.name,
    url: `${site.url}/`,
    logo: { '@type': 'ImageObject', url: `${site.url}/logo.svg` },
  };
}

/** Organization and WebSite nodes for the home page, linked by @id. */
export function siteStructuredData(site) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      organization(site),
      {
        '@type': 'WebSite',
        '@id': `${site.url}/#website`,
        name: site.name,
        url: `${site.url}/`,
        description: site.description,
        publisher: { '@id': `${site.url}/#organization` },
        inLanguage: 'en',
      },
    ],
  };
}

/**
 * Article node for /p/<slug>.html. `article` is an entry of data/articles.ts;
 * the date is its display label ("Oct 20, 2026") and is left out when it cannot be read.
 */
export function articleStructuredData(site, article) {
  const url = `${site.url}/p/${article.slug}.html`;
  const published = toIsoDate(article.date);
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.excerpt,
    url,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    author: { '@type': 'Person', name: article.author || site.author?.name },
    publisher: organization(site),
    articleSection: article.category,
    inLanguage: 'en',
  };
  if (published) {
    data.datePublished = published;
    data.dateModified = published;
  }
  if (article.tags?.length) data.keywords = article.tags.join(', ');
  return data;
}

/**
 * JSON text that cannot close its <script> tag early: "<" is written as <,
 * and the line/paragraph separators some parsers treat as newlines are escaped too.
 */
export function serializeJsonLd(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
