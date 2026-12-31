const DEFAULT_STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:global.stun.twilio.com:3478" },
  { urls: "stun:stun.relay.metered.ca:80" }
];

async function fetchMeteredIceServers(domain, { apiKey, secretKey }) {
  const cleanDomain = domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");

  if (apiKey) {
    const url = `https://${cleanDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Metered HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("Invalid Metered response");
    return data;
  }

  if (secretKey) {
    throw new Error(
      "METERED_SECRET_KEY tidak cocok untuk endpoint /api/v1/turn/credentials; gunakan METERED_API_KEY"
    );
  }

  throw new Error("Metered credential missing");
}

async function fetchCloudflareIceServers(keyId, apiToken) {
  const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`;
  const res = await fetch(url, {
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

  const meteredDomain = process.env.METERED_DOMAIN;
  const meteredApiKey = process.env.METERED_API_KEY;
  const meteredSecretKey = process.env.METERED_SECRET_KEY;
  const cfKeyId = process.env.CLOUDFLARE_TURN_KEY_ID;
  const cfToken = process.env.CLOUDFLARE_TURN_API_TOKEN;

  try {
    if (meteredDomain && (meteredApiKey || meteredSecretKey)) {
      const turnServers = await fetchMeteredIceServers(meteredDomain, {
        apiKey: meteredApiKey,
        secretKey: meteredSecretKey
      });
      res.status(200).json({
        iceServers: [...DEFAULT_STUN_SERVERS, ...turnServers],
        turnEnabled: true,
        provider: "metered"
      });
      return;
    }

    if (cfKeyId && cfToken) {
      const turnServers = await fetchCloudflareIceServers(cfKeyId, cfToken);
      res.status(200).json({
        iceServers: [...DEFAULT_STUN_SERVERS, ...turnServers],
        turnEnabled: true,
        provider: "cloudflare"
      });
      return;
    }
  } catch (err) {
    res.status(200).json({
      iceServers: DEFAULT_STUN_SERVERS,
      turnEnabled: false,
      provider: "stun-fallback",
      warning: err.message
    });
    return;
  }

  res.status(200).json({
    iceServers: DEFAULT_STUN_SERVERS,
    turnEnabled: false,
    provider: "stun-only"
  });
};
