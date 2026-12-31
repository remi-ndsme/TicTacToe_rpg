const DEFAULT_STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:global.stun.twilio.com:3478" },
  { urls: "stun:stun.relay.metered.ca:80" }
];

const METERED_CREDENTIAL_TTL_SECONDS = 14400;
const METERED_CACHE_WINDOW_MS = 30 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
let cachedMetered = { key: "", iceServers: null, expiresAt: 0 };

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function hasTurnUrl(iceServers) {
  return Array.isArray(iceServers) && iceServers.some((server) => {
    if (!server || !server.urls) return false;
    const list = Array.isArray(server.urls) ? server.urls : [server.urls];
    return list.some((u) => typeof u === "string" && /^turns?:/i.test(u.trim()));
  });
}

function mergeIceServers(baseServers, extraServers) {
  const merged = [];
  const seen = new Set();
  for (const server of [...baseServers, ...extraServers]) {
    if (!server || !server.urls) continue;
    const sig = JSON.stringify({
      urls: server.urls,
      username: server.username || "",
      credential: server.credential || ""
    });
    if (seen.has(sig)) continue;
    seen.add(sig);
    merged.push(server);
  }
  return merged;
}

function buildMeteredFallbackServers(username, credential) {
  return [
    { urls: "stun:stun.relay.metered.ca:80" },
    { urls: "turn:global.relay.metered.ca:80", username, credential },
    { urls: "turn:global.relay.metered.ca:80?transport=tcp", username, credential },
    { urls: "turn:global.relay.metered.ca:443", username, credential },
    { urls: "turns:global.relay.metered.ca:443?transport=tcp", username, credential }
  ];
}

async function fetchMeteredByApiKey(cleanDomain, apiKey) {
  const url = `https://${cleanDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Metered apiKey HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) throw new Error("Invalid Metered response");
  return data;
}

async function fetchMeteredIceServers(domain, { apiKey, secretKey }) {
  const cleanDomain = domain.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");

  if (apiKey) {
    return fetchMeteredByApiKey(cleanDomain, apiKey);
  }

  if (secretKey) {
    const cacheKey = `${cleanDomain}|${secretKey}`;
    if (
      cachedMetered.key === cacheKey &&
      Date.now() < cachedMetered.expiresAt &&
      Array.isArray(cachedMetered.iceServers)
    ) {
      return cachedMetered.iceServers;
    }

    const createUrl = `https://${cleanDomain}/api/v1/turn/credential?secretKey=${encodeURIComponent(secretKey)}`;
    const createRes = await fetchWithTimeout(createUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expiryInSeconds: METERED_CREDENTIAL_TTL_SECONDS,
        label: "tttrpg-auto"
      })
    });

    if (createRes.status === 401 || createRes.status === 403) {
      // Fallback jika yang dimasukkan ke METERED_SECRET_KEY ternyata adalah apiKey Metered
      try {
        const apiKeyServers = await fetchMeteredByApiKey(cleanDomain, secretKey);
        if (hasTurnUrl(apiKeyServers)) {
          cachedMetered = {
            key: cacheKey,
            iceServers: apiKeyServers,
            expiresAt: Date.now() + METERED_CACHE_WINDOW_MS
          };
          return apiKeyServers;
        }
      } catch (e) {
        throw new Error(
          `Metered HTTP ${createRes.status} (secretKey ditolak, fallback apiKey juga gagal: ${e && e.message ? e.message : "unknown"})`
        );
      }
    }

    if (!createRes.ok) throw new Error(`Metered credential HTTP ${createRes.status}`);
    const created = await createRes.json();

    let iceServers = null;
    if (created && created.apiKey) {
      try {
        const listData = await fetchMeteredByApiKey(cleanDomain, created.apiKey);
        if (Array.isArray(listData) && listData.length > 0) {
          iceServers = listData;
        }
      } catch (e) {}
    }

    if (!iceServers && created && created.username && created.password) {
      iceServers = buildMeteredFallbackServers(created.username, created.password);
    }

    if (!iceServers || !hasTurnUrl(iceServers)) {
      throw new Error("Metered credential response missing TURN servers");
    }

    cachedMetered = {
      key: cacheKey,
      iceServers,
      expiresAt: Date.now() + METERED_CACHE_WINDOW_MS
    };
    return iceServers;
  }

  throw new Error("Metered credential missing");
}

async function fetchCloudflareIceServers(keyId, apiToken) {
  const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ ttl: 86400 })
  });
  if (!res.ok) throw new Error(`Cloudflare HTTP ${res.status}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.iceServers)) throw new Error("Invalid Cloudflare response");
  return data.iceServers;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method !== "GET") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const meteredDomain = (process.env.METERED_DOMAIN || "").trim();
  const meteredApiKey = (process.env.METERED_API_KEY || "").trim();
  const meteredSecretKey = (process.env.METERED_SECRET_KEY || "").trim();
  const cfKeyId = (process.env.CLOUDFLARE_TURN_KEY_ID || "").trim();
  const cfToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || "").trim();
  const warnings = [];

  if (meteredDomain && (meteredApiKey || meteredSecretKey)) {
    try {
      const turnServers = await fetchMeteredIceServers(meteredDomain, {
        apiKey: meteredApiKey,
        secretKey: meteredSecretKey
      });
      const iceServers = mergeIceServers(DEFAULT_STUN_SERVERS, turnServers);
      const turnEnabled = hasTurnUrl(iceServers);
      res.status(200).json({
        iceServers,
        turnEnabled,
        provider: turnEnabled ? "metered" : "stun-fallback"
      });
      return;
    } catch (err) {
      warnings.push(err && err.message ? err.message : "Metered fetch failed");
    }
  }

  if (cfKeyId && cfToken) {
    try {
      const turnServers = await fetchCloudflareIceServers(cfKeyId, cfToken);
      const iceServers = mergeIceServers(DEFAULT_STUN_SERVERS, turnServers);
      const turnEnabled = hasTurnUrl(iceServers);
      res.status(200).json({
        iceServers,
        turnEnabled,
        provider: turnEnabled ? "cloudflare" : "stun-fallback"
      });
      return;
    } catch (err) {
      warnings.push(err && err.message ? err.message : "Cloudflare fetch failed");
    }
  }

  res.status(200).json({
    iceServers: DEFAULT_STUN_SERVERS,
    turnEnabled: false,
    provider: warnings.length > 0 ? "stun-fallback" : "stun-only",
    ...(warnings.length > 0 ? { warning: warnings.join(" | ") } : {})
  });
};
