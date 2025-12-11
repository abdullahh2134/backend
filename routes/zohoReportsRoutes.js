import express from "express";
import axios from "axios";
import getAccessToken, { getTokenStatus } from "../services/zohoService.js";
import { authMiddleware } from "../routes/userRoutes.js";
import User from "../models/users.js";
import { safeZohoCall } from "../services/zohoErrorWrapper.js";

const router = express.Router();
const ORG_ID = process.env.ZOHO_ORG_ID

router.get("/reports/health", (req, res) => {
  if (process.env.NODE_ENV === 'development') {
    console.log("✅ Reports Health check called");
  }
  const tokenStatus = getTokenStatus();
  
  res.json({ 
    status: "OK", 
    message: "Reports API is running",
    timestamp: new Date().toISOString(),
    zohoToken: tokenStatus
  });
});

router.get("/reports/email/:email", authMiddleware, async (req, res) => {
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

        const reports = [];

        for (const customer of customers) {
          const customerId = customer.contact_id;
          const customerName = customer.contact_name;

          try {
            const invoicesRes = await axios.get(
              `https://www.zohoapis.com/books/v3/invoices?organization_id=${ORG_ID}&customer_id=${customerId}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );

            const invoices = invoicesRes.data.invoices || [];

            for (const inv of invoices) {
              reports.push({
                id: `invoice-${inv.invoice_id}`,
                type: "Invoice",
                title: `Invoice #${inv.invoice_number}`,
                date: inv.date,
                status: inv.status,
                description: `Invoice for ${customerName}`,
                amount: inv.total,
                pdf_url: inv.invoice_url || "",
                metadata: {
                  invoice_number: inv.invoice_number,
                  due_date: inv.due_date,
                  balance: inv.balance,
                  customer_name: customerName
                }
              });
            }
          } catch (err) {
            if (process.env.NODE_ENV === 'development') {
              console.error(`   ⚠️ Error fetching invoices for ${customerName}:`, err.message);
            }
          }

          try {
            const creditNotesRes = await axios.get(
              `https://www.zohoapis.com/books/v3/creditnotes?organization_id=${ORG_ID}&customer_id=${customerId}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );

            const creditNotes = creditNotesRes.data.creditnotes || [];

            for (const cn of creditNotes) {
              reports.push({
                id: `creditnote-${cn.creditnote_id}`,
                type: "Credit Note",
                title: `Credit Note #${cn.creditnote_number}`,
                date: cn.date,
                status: cn.status,
                description: `Credit note for ${customerName}`,
                amount: cn.total,
                pdf_url: cn.creditnote_url || "",
                metadata: {
                  creditnote_number: cn.creditnote_number,
                  balance: cn.balance,
                  customer_name: customerName
                }
              });
            }
          } catch (err) {
            if (process.env.NODE_ENV === 'development') {
              console.error(`   ⚠️ Error fetching credit notes for ${customerName}:`, err.message);
            }
          }

          try {
            const estimatesRes = await axios.get(
              `https://www.zohoapis.com/books/v3/estimates?organization_id=${ORG_ID}&customer_id=${customerId}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );

            const estimates = estimatesRes.data.estimates || [];

            for (const est of estimates) {
              reports.push({
                id: `estimate-${est.estimate_id}`,
                type: "Quote",
                title: `Quote #${est.estimate_number}`,
                date: est.date,
                status: est.status,
                description: `Quote for ${customerName}`,
                amount: est.total,
                pdf_url: est.estimate_url || "",
                metadata: {
                  estimate_number: est.estimate_number,
                  expiry_date: est.expiry_date,
                  customer_name: customerName,
                  estimate_id: est.estimate_id
                }
              });
            }
          } catch (err) {
            if (process.env.NODE_ENV === 'development') {
              console.error(`   ⚠️ Error fetching quotes for ${customerName}:`, err.message);
            }
          }

          try {
            const contactDetailRes = await axios.get(
              `https://www.zohoapis.com/books/v3/contacts/${customerId}?organization_id=${ORG_ID}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );

            const contactDetail = contactDetailRes.data.contact;
            
            if (contactDetail && (contactDetail.outstanding_receivable_amount > 0 || contactDetail.unused_credits_receivable_amount > 0)) {
              const statementUrl = `https://books.zoho.com/app/752173522#/contacts/${customerId}/statement`;
              
              reports.push({
                id: `statement-${customerId}`,
                type: "Statement",
                title: `Account Statement - ${customerName}`,
                date: new Date().toISOString().split('T')[0],
                status: "current",
                description: `Statement of accounts for ${customerName}`,
                amount: contactDetail.outstanding_receivable_amount || 0,
                pdf_url: statementUrl,
                metadata: {
                  outstanding_balance: contactDetail.outstanding_receivable_amount || 0,
                  unused_credits: contactDetail.unused_credits_receivable_amount || 0,
                  customer_name: customerName,
                  is_statement: true
                }
              });
            }
          } catch (err) {
            if (process.env.NODE_ENV === 'development') {
              console.error(`   ⚠️ Error fetching statement for ${customerName}:`, err.message);
            }
          }
        }

        try {
          const billsRes = await axios.get(
            `https://www.zohoapis.com/books/v3/bills?organization_id=${ORG_ID}`,
            { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
          );

          const allBills = billsRes.data.bills || [];
          
          const relevantBills = allBills.filter(bill => 
            customers.some(customer => 
              bill.vendor_name?.toLowerCase().includes(customer.contact_name.toLowerCase())
            )
          );

          for (const bill of relevantBills) {
            reports.push({
              id: `bill-${bill.bill_id}`,
              type: "Bill",
              title: `Bill #${bill.bill_number}`,
              date: bill.date,
              status: bill.status,
              description: `Bill from ${bill.vendor_name}`,
              amount: bill.total,
              pdf_url: bill.bill_url || "",
              metadata: {
                bill_number: bill.bill_number,
                due_date: bill.due_date,
                vendor_name: bill.vendor_name
              }
            });
          }
        } catch (err) {
          console.error("   ⚠️ Error fetching bills:", err.message);
        }

        reports.sort((a, b) => new Date(b.date) - new Date(a.date));

        console.log(`\n📊 Total reports found: ${reports.length}`);
        console.log("   Breakdown:");
        const typeCounts = reports.reduce((acc, r) => {
          acc[r.type] = (acc[r.type] || 0) + 1;
          return acc;
        }, {});
        Object.entries(typeCounts).forEach(([type, count]) => {
          console.log(`   - ${type}: ${count}`);
        });
        console.log("=====================================");

        return reports;
      },
      { operation: "Fetching reports" }
    );

    if (result === null) {
      return res.status(500).json({ error: 'Failed to fetch reports. Please try again later.' });
    }

    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error("❌ Error fetching reports:", err.message);
      console.error("Full error:", err.response?.data || err);
    }
    res.status(500).json({ error: 'Failed to fetch reports. Please try again later.' });
  }
});

router.get("/reports/:reportId", authMiddleware, async (req, res) => {
  try {
    const { reportId } = req.params;
    
    const result = await safeZohoCall(
      async () => {
        const token = await getAccessToken();
        
        const [type, id] = reportId.split('-');
        let reportData = null;

        switch (type) {
          case 'invoice':
            const invRes = await axios.get(
              `https://www.zohoapis.com/books/v3/invoices/${id}?organization_id=${ORG_ID}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );
            reportData = invRes.data.invoice;
            break;

          case 'creditnote':
            const cnRes = await axios.get(
              `https://www.zohoapis.com/books/v3/creditnotes/${id}?organization_id=${ORG_ID}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );
            reportData = cnRes.data.creditnote;
            break;

          case 'estimate':
            const estRes = await axios.get(
              `https://www.zohoapis.com/books/v3/estimates/${id}?organization_id=${ORG_ID}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );
            reportData = estRes.data.estimate;
            break;

          case 'bill':
            const billRes = await axios.get(
              `https://www.zohoapis.com/books/v3/bills/${id}?organization_id=${ORG_ID}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );
            reportData = billRes.data.bill;
            break;

          case 'statement':
            const contactRes = await axios.get(
              `https://www.zohoapis.com/books/v3/contacts/${id}?organization_id=${ORG_ID}`,
              { headers: { Authorization: `Zoho-oauthtoken ${token}` } }
            );
            reportData = contactRes.data.contact;
            break;

          default:
            throw new Error("Unknown report type");
        }

        return reportData;
      },
      { operation: "Fetching report details" }
    );

    if (result === null) {
      return res.status(500).json({ error: 'Failed to fetch report details. Please try again later.' });
    }

    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error("❌ Error fetching report details:", err.message);
    }
    res.status(500).json({ error: 'Failed to fetch report details. Please try again later.' });
  }
});

export default router;