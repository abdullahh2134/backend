import express from "express";
import axios from "axios";
import getAccessToken from "../services/zohoService.js";
import { authMiddleware } from "../routes/userRoutes.js";
import User from "../models/users.js";
import { safeZohoCall } from "../services/zohoErrorWrapper.js";

const router = express.Router();
const ORG_ID = process.env.ZOHO_ORG_ID

router.get("/quotes/health", (req, res) => {
  if (process.env.NODE_ENV === 'development') {
    console.log("✅ Health check called");
  }
  res.json({ 
    status: "OK", 
    message: "Quotes API is running",
    timestamp: new Date().toISOString()
  });
});

router.get("/quotes/email/:email", authMiddleware, async (req, res) => {
  try {
    const { email } = req.params;
    
    const user = await User.findById(req.userId);
    if (!user || user.email !== email) {
      return res.status(403).json({ error: 'Access denied' });
    }
    
    const result = await safeZohoCall(
      async () => {
        const token = await getAccessToken();

        const contactsRes = await axios.get(
          `https://www.zohoapis.com/books/v3/contacts?organization_id=${ORG_ID}&email=${encodeURIComponent(email)}`,
          { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
        );

        if (!contactsRes.data.contacts || contactsRes.data.contacts.length === 0) {
          return [];
        }

        const customers = contactsRes.data.contacts;
        
        let allEstimates = [];
        
        for (const customer of customers) {
          try {
            const estimatesRes = await axios.get(
              `https://www.zohoapis.com/books/v3/estimates?organization_id=${ORG_ID}&customer_id=${customer.contact_id}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );

            const estimates = estimatesRes.data.estimates || [];
            allEstimates = allEstimates.concat(estimates);
          } catch (err) {
            if (process.env.NODE_ENV === 'development') {
              console.error(`   ❌ Error fetching estimates for ${customer.contact_name}:`, err.message);
            }
          }
        }

        const detailedQuotes = await Promise.all(
          allEstimates.map(async (est) => {
            try {
              const detailRes = await axios.get(
                `https://www.zohoapis.com/books/v3/estimates/${est.estimate_id}?organization_id=${ORG_ID}`,
                { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
              );
              
              const detail = detailRes.data.estimate;
              
              return {
                _id: detail.estimate_id,
                estimate_id: detail.estimate_id,
                estimate_number: detail.estimate_number,
                customer_name: detail.customer_name,
                customer_email: email,
                date: detail.date,
                status: detail.status?.toLowerCase() || "draft",
                total: detail.total,
                line_items: detail.line_items || [],
                pdf_url: detail.estimate_url || "",
                salesperson: detail.salesperson_name || "Unknown"
              };
            } catch (err) {
              if (process.env.NODE_ENV === 'development') {
                console.error(`Error fetching details for estimate ${est.estimate_id}:`, err.message);
              }
              return null;
            }
          })
        );

        const validQuotes = detailedQuotes.filter(q => q !== null);
        return validQuotes;
      },
      { operation: "Fetching quotes" }
    );

    if (result === null) {
      return res.status(500).json({ error: 'Failed to fetch quotes. Please try again later.' });
    }

    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error("Error fetching quotes:", err.message);
      console.error("Full error:", err.response?.data || err);
    }
    res.status(500).json({ error: 'Failed to fetch quotes. Please try again later.' });
  }
});

router.post("/quotes/accept", authMiddleware, async (req, res) => {
  try {
    const { estimateId } = req.body;
    
    const result = await safeZohoCall(
      async () => {
        const token = await getAccessToken();

        await axios.post(
          `https://www.zohoapis.com/books/v3/estimates/${estimateId}/status/accepted?organization_id=${ORG_ID}`,
          {},
          { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
        );

        return { success: true };
      },
      { operation: "Accepting estimate" }
    );

    if (result === null) {
      return res.status(500).json({ error: 'Failed to accept estimate. Please try again later.' });
    }

    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error("Error accepting estimate:", err.message);
      console.error("Full error:", err.response?.data || err);
    }
    res.status(500).json({ error: 'Failed to accept estimate. Please try again later.' });
  }
});

router.post("/quotes/reject", authMiddleware, async (req, res) => {
  try {
    const { estimateId, reason } = req.body;
    
    const result = await safeZohoCall(
      async () => {
        const token = await getAccessToken();

        await axios.post(
          `https://www.zohoapis.com/books/v3/estimates/${estimateId}/status/declined?organization_id=${ORG_ID}`,
          {},
          { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
        );

        if (reason && reason.trim() !== "") {
          try {
            await axios.post(
              `https://www.zohoapis.com/books/v3/estimates/${estimateId}/comments?organization_id=${ORG_ID}`,
              {
                description: `Rejection Reason: ${reason}`
              },
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );
          } catch (noteErr) {
            if (process.env.NODE_ENV === 'development') {
              console.error("⚠️ Could not add rejection reason as comment:", noteErr.message);
            }
          }
        }

        return { success: true };
      },
      { operation: "Declining estimate" }
    );

    if (result === null) {
      return res.status(500).json({ error: 'Failed to decline estimate. Please try again later.' });
    }

    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error("Error declining estimate:", err.message);
      console.error("Full error:", err.response?.data || err);
    }
    res.status(500).json({ error: 'Failed to decline estimate. Please try again later.' });
  }
});

export default router;