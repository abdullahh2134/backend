import axios from "axios";
import dotenv from "dotenv";
dotenv.config();

let cachedToken = null;
let tokenExpiry = null;
let tokenRefreshPromise = null;

async function getAccessToken() {
  const now = Date.now();

  if (cachedToken && tokenExpiry && now < tokenExpiry) {
    const remainingMinutes = Math.floor((tokenExpiry - now) / 60000);
    console.log(`✅ Using cached Zoho token (valid for ${remainingMinutes} more minutes)`);
    return cachedToken;
  }

  if (tokenRefreshPromise) {
    console.log("⏳ Token refresh in progress, waiting...");
    return tokenRefreshPromise;
  }

  console.log("🔄 Generating new Zoho access token...");
  
  tokenRefreshPromise = refreshToken();
  
  try {
    const token = await tokenRefreshPromise;
    return token;
  } finally {
    tokenRefreshPromise = null;
  }
}

async function refreshToken() {
  try {
    const response = await axios.post(
      "https://accounts.zoho.com/oauth/v2/token",
      null,
      {
        params: {
          refresh_token: process.env.ZOHO_REFRESH_TOKEN,
          client_id: process.env.ZOHO_CLIENT_ID,
          client_secret: process.env.ZOHO_CLIENT_SECRET,
          redirect_uri: process.env.ZOHO_REDIRECT_URI,
          grant_type: "refresh_token",
        },
        timeout: 10000
      }
    );

    cachedToken = response.data.access_token;
    
    const expiresInMs = (response.data.expires_in - 300) * 1000;
    tokenExpiry = Date.now() + expiresInMs;

    const expiryTime = new Date(tokenExpiry).toLocaleTimeString();
    console.log(`✅ New Zoho Access Token Generated`);
    console.log(`⏰ Token will expire at: ${expiryTime}`);
    console.log(`⏳ Token valid for: ${Math.floor(expiresInMs / 60000)} minutes`);
    
    return cachedToken;
  } catch (err) {
    console.error("❌ Zoho Token Error:", err.response?.data || err.message);
    
    cachedToken = null;
    tokenExpiry = null;
    
    throw new Error("Failed to generate Zoho access token");
  }
}

export function clearTokenCache() {
  cachedToken = null;
  tokenExpiry = null;
  tokenRefreshPromise = null;
  console.log("🗑️ Zoho token cache cleared");
}

export function getTokenStatus() {
  if (!cachedToken || !tokenExpiry) {
    return { cached: false, message: "No token cached" };
  }
  
  const now = Date.now();
  const remainingMs = tokenExpiry - now;
  
  if (remainingMs <= 0) {
    return { cached: false, message: "Token expired" };
  }
  
  const remainingMinutes = Math.floor(remainingMs / 60000);
  return {
    cached: true,
    remainingMinutes,
    expiresAt: new Date(tokenExpiry).toLocaleTimeString()
  };
}

export default getAccessToken;