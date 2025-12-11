import axios from "axios";
import getAccessToken from "./zohoService.js";
import { safeZohoCall, extractZohoData, handleZohoError } from "./zohoErrorWrapper.js";

const ZOHO_SERVICES = [
  "Business Setup",
  "Accounting",
  "Transfer Pricing",
  "VAT Filing",
  "Corporate Tax",
  "Audit Services",
  "Software Solutions",
  "Excise Tax",
  "PRO Services",
  "Banking",
  "Other Services"
];

// Organization ID for Zoho Books
const ZOHO_ORG_ID = process.env.ZOHO_ORG_ID;

// ----------------------------
// Helper function: sanitize customer name
// ----------------------------
function sanitizeCustomerName(name) {
  if (!name || name.trim().length === 0) return "BestX Client";
  // Remove invalid characters and trim
  return name.replace(/[<>%&*?\/\\]/g, "").trim().substring(0, 100);
}

export async function createZohoServiceRequest(user, serviceData) {
  try {
    // Use safe wrapper to get token
    const result = await safeZohoCall(
      async () => {
        const accessToken = await getAccessToken();

        if (!user.id) throw new Error("User ID missing");

        // ----------------------------
        //  SEARCH ACCOUNT IN CRM BY EMAIL
        // ----------------------------
        let accountResp;
        try {
          accountResp = await axios.get(
            `https://www.zohoapis.com/crm/v2/Accounts/search?email=${encodeURIComponent(
              user.email
            )}`,
            { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } }
          );
        } catch (searchErr) {
          // If search fails or returns no results, treat as account not found
          accountResp = { data: { data: [] } };
        }

        let zohoResult = null;

        // Match service to predefined categories
        const matchedService =
          ZOHO_SERVICES.find(
            s => s.toLowerCase() === serviceData.service.toLowerCase()
          ) || "Other Services";

        // ----------------------------
        //  ACCOUNT EXISTS → CREATE DEAL
        // ----------------------------
        if (accountResp.data?.data?.length > 0) {
          const accountId = accountResp.data.data[0].id;
          const accountName = accountResp.data.data[0].Account_Name;

          const dealPayload = {
            data: [
              {
                Deal_Name: serviceData.subject || serviceData.service,
                Account_Name: accountId,
                Description: serviceData.description,
                Main_Services__c: matchedService,

                Mobile: user.phone || "",
                Email: user.email,

                Stage: "Qualification",
                Lead_Source: "Mobile App",
                Closing_Date: new Date().toISOString().split("T")[0]
              }
            ]
          };

          const dealResp = await axios.post(
            "https://www.zohoapis.com/crm/v2/Deals",
            dealPayload,
            {
              headers: { Authorization: `Zoho-oauthtoken ${accessToken}` }
            }
          );

          const zohoId = dealResp.data.data[0].details.id;

          zohoResult = { id: zohoId, type: "deal" };

        } 
        // ----------------------------
        //  ACCOUNT DOES NOT EXIST → CREATE LEAD
        // ----------------------------
        else {
          const leadPayload = {
            data: [
              {
                Last_Name: user.name || "Unknown",
                Company: user.name || "BestX Client",
                Email: user.email,
                Mobile: user.phone || "",

                Lead_Status: "Not Contacted",
                Lead_Source: "Mobile App",
                Conversion_ETA: "Not Decided Yet",

                Description: serviceData.description || serviceData.subject
              }
            ]
          };

          const leadResp = await axios.post(
            "https://www.zohoapis.com/crm/v8/Leads",
            leadPayload,
            {
              headers: { Authorization: `Zoho-oauthtoken ${accessToken}` }
            }
          );

          const zohoId = leadResp.data.data[0].details.id;

          zohoResult = { id: zohoId, type: "lead" };
        }

        // ----------------------------
        //  CREATE OR REUSE ZOHO BOOKS CUSTOMER 
        // ----------------------------
        try {
          // STEP 1: Check if customer already exists in Zoho Books by email
          const existingCustomerRes = await axios.get(
            `https://www.zohoapis.com/books/v3/contacts?organization_id=${ZOHO_ORG_ID}&email=${encodeURIComponent(user.email)}`,
            { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } }
          );

          const existingCustomers = extractZohoData(existingCustomerRes, "data.contacts", []);

          if (existingCustomers.length > 0) {
            // Customer already exists, skip creation
          } else {
            // Customer doesn't exist, create new one
            const safeName = sanitizeCustomerName(user.name);
            const nameParts = safeName.split(" ");
            const firstName = nameParts[0] || "BestX";
            const lastName = nameParts.slice(1).join(" ") || "Client";

            const booksCustomerPayload = {
              contact_name: safeName,
              contact_type: "customer",
              customer_sub_type: "individual",
              company_name: safeName,
              email: user.email,
              phone: user.phone || "",
              contact_persons: [
                {
                  first_name: firstName,
                  last_name: lastName,
                  email: user.email,
                  phone: user.phone || ""
                }
              ],
              currency_code: "AED",
              payment_terms: 0
            };

            await axios.post(
              `https://www.zohoapis.com/books/v3/contacts?organization_id=${ZOHO_ORG_ID}`,
              booksCustomerPayload,
              {
                headers: { Authorization: `Zoho-oauthtoken ${accessToken}` }
              }
            );
          }
        } catch (booksErr) {
          if (
            booksErr.response?.data?.code === 2011 ||
            booksErr.response?.data?.code === 2003 ||
            booksErr.response?.data?.message?.toLowerCase().includes("duplicate")
          ) {
            // Customer already exists, continue
          } else {
            handleZohoError(booksErr, "Creating Zoho Books customer");
          }
        }

        return zohoResult;
      },
      "Creating Zoho Service Request"
    );

    if (result === null) {
      throw new Error("Failed to create service request in Zoho");
    }

    return result;

  } catch (err) {
    console.error("Zoho Service Error:", err.message);
    throw new Error("Failed to create Lead/Deal in Zoho");
  }
}