/**
 * blogspro-seo-worker — sends old post.html?id=<id> links to the article's one canonical address.
 *
 * Every article now lives at /p/<slug>.html as full server-rendered HTML (the Astro build for the
 * curated archive, scripts/build-static.js for API posts), with its own canonical and Article JSON-LD.
 * post.html is the old client-rendered page: crawlers get an empty "Loading…" shell with a blank
 * canonical. So for post.html?id=<id> this worker:
 *   1. answers 301 → /p/<id>.html when that page exists (old links that already used the slug);
 *   2. otherwise reads the post from the BlogsPro API and answers 301 → /p/<slug>.html when that
 *      page exists (slug from the title, same rule as build-static.js);
 *   3. answers 404 with X-Robots-Tag: noindex when the API has no such post, so the shell is dropped;
 *   4. otherwise serves post.html with the post's title and social tags filled in, as before.
 * Any error falls back to the untouched origin page. Every other path passes straight through.
 */
import { pushTelemetryLog } from "../scripts/lib/storage-bridge.js";
import { slugify } from "../scripts/lib/slug.js";

const DEFAULT_API_URL = "https://blogspro.in";
/** Post ids are API document ids or slugs; anything else is never used to build a path. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Escapes text for a quoted HTML attribute. */
function attr(value) {
  return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** True when the origin serves /p/<slug>.html (a 200, not a redirect or error page). */
export async function articlePageExists(origin, slug, fetchImpl = fetch) {
  if (!SLUG.test(slug)) return false;
  try {
    const res = await fetchImpl(`${origin}/p/${slug}.html`, { method: "HEAD", redirect: "manual" });
    return res.status === 200;
  } catch {
    return false;
  }
}

/**
 * Works out where post.html?id=<id> belongs.
 * @returns {Promise<{kind: 'redirect', location: string}
 *   | {kind: 'gone'} | {kind: 'hydrate', post: object} | {kind: 'passthrough'}>}
 */
export async function resolvePostRequest(id, { origin, apiUrl, fetchImpl = fetch }) {
  if (!SAFE_ID.test(id)) return { kind: "passthrough" };
  const target = (slug) => ({ kind: "redirect", location: `${origin}/p/${slug}.html` });

  if (await articlePageExists(origin, id, fetchImpl)) return target(id);

  let res;
  try {
    res = await fetchImpl(`${apiUrl}/api/public/data/posts/${encodeURIComponent(id)}`);
  } catch {
    return { kind: "passthrough" };
  }
  if (res.status === 404) return { kind: "gone" };
  if (!res.ok) return { kind: "passthrough" };

  let post;
  try {
    post = await res.json();
  } catch {
    return { kind: "passthrough" };
  }
  if (!post || post.published === false) return { kind: "gone" };

  const slug = slugify(post.title, id);
  if (slug !== id && (await articlePageExists(origin, slug, fetchImpl))) return target(slug);
  return { kind: "hydrate", post };
}

/** Fills post.html's title and social tags for a post that has no /p/ page yet. */
export function hydratePostHtml(html, post, requestUrl) {
  const title = attr(post.title || "BlogsPro Article");
  const excerpt = attr(post.excerpt || post.title || "BlogsPro Article");
  const banner = /^https?:\/\//.test(String(post.coverImage || "")) ? attr(post.coverImage) : "https://blogspro.in/og-default.jpg";
  const author = attr(post.authorName || "BlogsPro");

  const metaTags = `
    <!-- Cloudflare Worker Injected SEO -->
    <meta property="og:title" content="${title} — BlogsPro">
    <meta property="og:description" content="${excerpt}">
    <meta property="og:image" content="${banner}">
    <meta property="og:url" content="${attr(requestUrl)}">
    <meta property="og:type" content="article">
    <meta property="article:author" content="${author}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${title}">
    <meta name="twitter:description" content="${excerpt}">
    <meta name="twitter:image" content="${banner}">
    <!-- End Cloudflare Worker Injected SEO -->
  `;

  // Functions as replacements, so a "$&" or "$1" in a title is inserted literally.
  return html
    .replace(/<title[^>]*>.*?<\/title>/i, () => `<title>${title} — BlogsPro</title>`)
    .replace(/<meta name="description"[^>]*>/i, () => `<meta name="description" content="${excerpt}">`)
    .replace("</head>", () => `${metaTags}\n</head>`);
}

/** Copies origin headers for a rewritten body (the old length no longer applies). */
function rewrittenHeaders(response) {
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return headers;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const postId = url.pathname.endsWith("/post.html") ? url.searchParams.get("id") : null;
    if (!postId) return fetch(request);

    let decision = { kind: "passthrough" };
    try {
      const apiUrl = String((env && env.BLOGSPRO_API_URL) || DEFAULT_API_URL).replace(/\/+$/, "");
      decision = await resolvePostRequest(postId, { origin: url.origin, apiUrl });
    } catch (e) {
      console.error("SEO Edge Worker Error:", e);
    }

    if (decision.kind === "redirect") return Response.redirect(decision.location, 301);

    const response = await fetch(request);
    if (!response.ok || decision.kind === "passthrough") return response;

    if (decision.kind === "gone") {
      const headers = new Headers(response.headers);
      headers.set("X-Robots-Tag", "noindex");
      return new Response(response.body, { status: 404, statusText: "Not Found", headers });
    }

    const html = hydratePostHtml(await response.text(), decision.post, request.url);
    ctx.waitUntil(pushTelemetryLog("SEO_HYDRATION", {
      frequency: "pulse",
      status: "success",
      message: `Hydrated SEO for post: ${postId}`,
      details: { title: decision.post.title || "" }
    }, env));
    return new Response(html, { status: response.status, statusText: response.statusText, headers: rewrittenHeaders(response) });
  }
};
