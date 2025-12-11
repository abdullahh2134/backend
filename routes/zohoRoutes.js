import express from "express";
import getAccessToken from "../services/zohoService.js";
import axios from "axios";

const router = express.Router();

// Get Zoho access token
router.get("/zoho/token", async (req, res) => {
  try {
    const token = await getAccessToken();
    res.json({ access_token: token });
  } catch (err) {
    // Log error server-side only
    if (process.env.NODE_ENV === 'development') {
      console.error("Zoho Token Error:", err);
    }
    res.status(500).json({ error: "Failed to generate Zoho access token" });
  }
});

// Check if email exists in Zoho Contacts
router.get("/zoho/check-contact/:email", async (req, res) => {
  try {
    const { email } = req.params;
    const accessToken = await getAccessToken();

    const response = await axios.get(
      `https://www.zohoapis.com/crm/v8/Contacts/search?email=${email}`,
      { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } }
    );

    const exists = response.data?.data?.length > 0;
    res.json({ exists });
  } catch (err) {
    // Log error server-side only
    if (process.env.NODE_ENV === 'development') {
      console.error("Zoho Check Contact Error:", err.response?.data || err.message);
    }
    res.status(500).json({ exists: false });
  }
});

export default router;
