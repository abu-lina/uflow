/** schema.org LocalBusiness for an approved listing's page (#1277). `url` is the readable address. */
export function ListingJsonLd({ name, url }: { name: string; url: string }) {
  const json = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name,
    url,
  });
  return (
    <script
      dangerouslySetInnerHTML={{ __html: json.replace(/</g, '\\u003c') }}
      type="application/ld+json"
    />
  );
}
