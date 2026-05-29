const express = require('express');
const fetch = require('node-fetch');
const { CookieJar } = require('tough-cookie');
const fetchCookie = require('fetch-cookie');

const app = express();
const PORT = process.env.PORT || 3000;

// Cookie jar لحفظ cookies بين الطلبات
const jar = new CookieJar();
const fetchWithCookies = fetchCookie(fetch, jar);

// Cache بسيط في الذاكرة
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 دقائق

function getCache(key) {
    const item = cache.get(key);
    if (!item) return null;
    if (Date.now() - item.time > CACHE_TTL) { cache.delete(key); return null; }
    return item.data;
}
function setCache(key, data) {
    cache.set(key, { data, time: Date.now() });
}

// Headers تحاكي تطبيق Hespress الأصلي
const MOBILE_HEADERS = {
    'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 12; SM-S908B Build/SP1A.210812.016)',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'ar-MA,ar;q=0.9,fr;q=0.8',
    'Accept-Encoding': 'gzip, deflate',
    'Connection': 'keep-alive',
    'Cache-Control': 'no-cache',
    'X-Requested-With': 'com.hespress.hesport',
};

app.get('/', async (req, res) => {
    const targetUrl = req.query.url;

    if (!targetUrl) {
        return res.status(400).json({ error: 'Missing url parameter' });
    }

    if (!targetUrl.startsWith('https://iphone.hespress.com/')) {
        return res.status(403).json({ error: 'Target URL not allowed' });
    }

    // تحقق من الكاش
    const cached = getCache(targetUrl);
    if (cached) {
        res.setHeader('X-Cache', 'HIT');
        return res.json(cached);
    }

    try {
        const response = await fetchWithCookies(targetUrl, {
            headers: MOBILE_HEADERS,
            timeout: 20000,
        });

        const body = await response.text();

        // تحقق أن الرد JSON وليس HTML
        if (body.trim().startsWith('<')) {
            // حاول مرة ثانية بعد ثانية
            await new Promise(r => setTimeout(r, 1000));
            const retry = await fetchWithCookies(targetUrl, {
                headers: { ...MOBILE_HEADERS, 'Cache-Control': 'no-store' },
                timeout: 20000,
            });
            const retryBody = await retry.text();
            if (retryBody.trim().startsWith('<')) {
                return res.status(503).json({ error: 'CF challenge active', status: retry.status });
            }
            const retryData = JSON.parse(retryBody);
            setCache(targetUrl, retryData);
            res.setHeader('X-Cache', 'MISS');
            return res.json(retryData);
        }

        const data = JSON.parse(body);
        setCache(targetUrl, data);
        res.setHeader('X-Cache', 'MISS');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.json(data);

    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));

app.listen(PORT, () => console.log(`Proxy running on port ${PORT}`));
