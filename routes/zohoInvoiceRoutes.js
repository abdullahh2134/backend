import express from "express";
import axios from "axios";
import getAccessToken, { getTokenStatus } from "../services/zohoService.js";
import { authMiddleware } from "../routes/userRoutes.js";
import User from "../models/users.js";
import { safeZohoCall } from "../services/zohoErrorWrapper.js";

const router = express.Router();
const ORG_ID = process.env.ZOHO_ORG_ID

router.get("/invoices/health", (req, res) => {
  if (process.env.NODE_ENV === 'development') {
    console.log("✅ Invoices Health check called");
  }
  const tokenStatus = getTokenStatus();
  
  res.json({ 
    status: "OK", 
    message: "Invoices API is running",
    timestamp: new Date().toISOString(),
    zohoToken: tokenStatus
  });
});

router.get("/invoices/email/:email", authMiddleware, async (req, res) => {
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
        
        let allInvoices = [];
        
        for (const customer of customers) {
          try {
            const invoicesRes = await axios.get(
              `https://www.zohoapis.com/books/v3/invoices?organization_id=${ORG_ID}&customer_id=${customer.contact_id}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );

            const invoices = invoicesRes.data.invoices || [];
            allInvoices = allInvoices.concat(invoices);
          } catch (err) {
            if (process.env.NODE_ENV === 'development') {
              console.error(`   ❌ Error fetching invoices for ${customer.contact_name}:`, err.message);
            }
          }
        }

        const detailedInvoices = await Promise.all(
          allInvoices.map(async (inv) => {
            try {
              const detailRes = await axios.get(
                `https://www.zohoapis.com/books/v3/invoices/${inv.invoice_id}?organization_id=${ORG_ID}`,
                { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
              );
              
              const detail = detailRes.data.invoice;
              
              return {
                _id: detail.invoice_id,
                invoice_id: detail.invoice_id,
                invoice_number: detail.invoice_number,
                customer_name: detail.customer_name,
                customer_email: email,
                date: detail.date,
                due_date: detail.due_date,
                status: detail.status?.toLowerCase() || "draft",
                total: detail.total,
                balance: detail.balance || 0,
                payment_made: detail.payment_made || 0,
                line_items: detail.line_items || [],
                pdf_url: detail.invoice_url || "",
              };
            } catch (err) {
              if (process.env.NODE_ENV === 'development') {
                console.error(`Error fetching details for invoice ${inv.invoice_id}:`, err.message);
              }
              return null;
            }
          })
        );

        const validInvoices = detailedInvoices.filter(inv => inv !== null);
        return validInvoices;
      },
      { operation: "Fetching invoices" }
    );

    if (result === null) {
      return res.status(500).json({ error: 'Failed to fetch invoices. Please try again later.' });
    }

    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error("Error fetching invoices:", err.message);
      console.error("Full error:", err.response?.data || err);
    }
    res.status(500).json({ error: 'Failed to fetch invoices. Please try again later.' });
  }
});

router.post("/invoices/pay", authMiddleware, async (req, res) => {
  try {
    const { invoiceId, amount } = req.body;
    
    const result = await safeZohoCall(
      async () => {
        const token = await getAccessToken();

        const paymentData = {
          customer_id: "",
          payment_mode: "cash",
          amount: amount,
          date: new Date().toISOString().split('T')[0],
          invoices: [
            {
              invoice_id: invoiceId,
              amount_applied: amount
            }
          ]
        };

        const invoiceRes = await axios.get(
          `https://www.zohoapis.com/books/v3/invoices/${invoiceId}?organization_id=${ORG_ID}`,
          { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
        );

        paymentData.customer_id = invoiceRes.data.invoice.customer_id;

        const paymentRes = await axios.post(
          `https://www.zohoapis.com/books/v3/customerpayments?organization_id=${ORG_ID}`,
          paymentData,
          { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
        );

        return { 
          success: true, 
          payment_id: paymentRes.data.payment?.payment_id 
        };
      },
      { operation: "Recording payment" }
    );

    if (result === null) {
      return res.status(500).json({ error: 'Failed to record payment. Please try again later.' });
    }

    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error("❌ Error recording payment:", err.message);
      console.error("Full error:", err.response?.data || err);
    }
    res.status(500).json({ error: 'Failed to record payment. Please try again later.' });
  }
});

async function checkAndNotifyNewInvoices(user, invoices) {
  if (!user.expoPushToken || !user.notificationsEnabled) {
    return;
  }

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const recentInvoices = invoices.filter(inv => {
    const invoiceDate = new Date(inv.date);
    return invoiceDate >= sevenDaysAgo && inv.status !== 'paid';
  });

  for (const invoice of recentInvoices.slice(0, 3)) {
    const notification = NotificationTemplates.newInvoice(
      invoice.invoice_number,
      parseFloat(invoice.total).toFixed(2)
    );
    
    await sendPushNotification(user.expoPushToken, notification);
  }
}

export default router;