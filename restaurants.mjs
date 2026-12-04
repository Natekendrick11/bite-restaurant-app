const YELP_BASE = 'https://api.yelp.com/v3';
const json = (statusCode, body, headers = {}) => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=180', ...headers },
  body: JSON.stringify(body),
});

export default async (request) => {
  const key = process.env.YELP_API_KEY;
  if (!key) return json(503, { error: 'Yelp is not connected yet. Add YELP_API_KEY in Netlify environment variables.' }, { 'cache-control': 'no-store' });
  const url = new URL(request.url);
  const businessId = (url.searchParams.get('business_id') || '').trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
    if (businessId) {
      if (!/^[A-Za-z0-9_-]{2,180}$/.test(businessId)) return json(400, { error: 'Invalid restaurant identifier.' });
      const response = await fetch(`${YELP_BASE}/businesses/${encodeURIComponent(businessId)}/reviews?limit=3&sort_by=yelp_sort`, { headers, signal: controller.signal });
      if (response.status === 403) return json(200, { reviews: [], reviewAccess: false });
      if (!response.ok) return json(response.status === 401 ? 502 : response.status, { error: 'Yelp review details are temporarily unavailable.' }, { 'cache-control': 'no-store' });
      const data = await response.json();
      return json(200, { reviews: (data.reviews || []).map(r => ({ text: r.text || '', rating: r.rating, url: r.url, time_created: r.time_created, user: r.user?.name || 'Yelp reviewer' })) });
    }

    const params = new URLSearchParams({ term: 'restaurants', limit: '30', sort_by: 'best_match' });
    const location = (url.searchParams.get('location') || '').trim().slice(0, 120);
    const rawLat = url.searchParams.get('latitude');
    const rawLon = url.searchParams.get('longitude');
    const lat = rawLat === null || rawLat === '' ? NaN : Number(rawLat);
    const lon = rawLon === null || rawLon === '' ? NaN : Number(rawLon);
    if (location) params.set('location', location);
    else if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      params.set('latitude', String(lat)); params.set('longitude', String(lon)); params.set('radius', '10000');
    } else return json(400, { error: 'Enter a city or allow location access.' });

    const response = await fetch(`${YELP_BASE}/businesses/search?${params}`, { headers, signal: controller.signal });
    if (!response.ok) {
      const status = response.status === 401 || response.status === 403 ? 502 : response.status;
      return json(status, { error: status === 502 ? 'Yelp rejected the API key. Check that YELP_API_KEY is correct and active.' : 'Yelp restaurant search is temporarily unavailable.' }, { 'cache-control': 'no-store' });
    }
    const data = await response.json();
    const businesses = (data.businesses || []).map(b => ({
      id: b.id, name: b.name, rating: b.rating, review_count: b.review_count, price: b.price || '',
      categories: (b.categories || []).map(c => ({ alias: c.alias, title: c.title })),
      location: { display_address: b.location?.display_address || [] },
      distance: b.distance, url: b.url, coordinates: b.coordinates,
    }));
    return json(200, { businesses, total: data.total || 0 });
  } catch (error) {
    const timedOut = error?.name === 'AbortError';
    return json(timedOut ? 504 : 502, { error: timedOut ? 'Yelp took too long to respond. Please try again.' : 'Could not reach Yelp right now. Please try again.' }, { 'cache-control': 'no-store' });
  } finally { clearTimeout(timeout); }
};
