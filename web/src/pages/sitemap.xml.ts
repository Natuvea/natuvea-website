import type { APIRoute } from 'astro';

// Date the static pages were last substantively edited.
const PAGES_LASTMOD = '2026-12-28';

type Entry = { path: string; lastmod: string; changefreq: string; priority: string };

const staticPages: Entry[] = [
  { path: '/', lastmod: PAGES_LASTMOD, changefreq: 'monthly', priority: '1.0' },
  { path: '/contact.html', lastmod: PAGES_LASTMOD, changefreq: 'monthly', priority: '0.7' },
  { path: '/privacy.html', lastmod: PAGES_LASTMOD, changefreq: 'yearly', priority: '0.3' },
  { path: '/legal.html', lastmod: PAGES_LASTMOD, changefreq: 'yearly', priority: '0.2' },
];

export const GET: APIRoute = async ({ site }) => {
  const urls = staticPages
    .map(
      (e) => `  <url>
    <loc>${new URL(e.path, site).href}</loc>
    <lastmod>${e.lastmod}</lastmod>
    <changefreq>${e.changefreq}</changefreq>
    <priority>${e.priority}</priority>
  </url>`,
    )
    .join('\n');

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
