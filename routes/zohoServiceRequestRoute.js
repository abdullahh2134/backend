import express from "express";
import { createZohoServiceRequest } from "../services/zohoServiceRequest.js";
import { safeZohoCall, handleZohoError } from "../services/zohoErrorWrapper.js";
import { authMiddleware } from "./userRoutes.js";

const router = express.Router();

// Helper function to validate email
const isValidEmail = (email) => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

router.post("/zoho/create-service-request/:userId", authMiddleware, async (req, res) => {
  try {
    const { userId } = req.params;
    
    // Verify user can only create requests for themselves
    if (req.userId !== userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { name, email, phone, referenceName, description, service } = req.body;

    // Validate required fields
    if (!name || !email || !referenceName || !description || !service) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // Validate email format
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    // SAFE ZOHO CALL
    const result = await safeZohoCall(
      async () => {
        return await createZohoServiceRequest(
          {
            id: userId,
            name,
            email,
            phone
          },
          {
            subject: referenceName,
            description,
            service
          }
        );
      },
      "Creating service request"
    );

    if (result === null) {
      // Zoho API failed, but we still want to give user feedback
      return res.status(500).json({ 
        error: 'Failed to create service request. Please try again later.' 
      });
    }

    res.status(201).json({
      message: `Created successfully as a ${result.type}`,
      zohoId: result.id
    });

  } catch (err) {
    // This catch block handles non-Zoho errors (validation, DB, etc)
    if (process.env.NODE_ENV === 'development') {
      console.error("❌ Service Request Error:", err);
    }
    res.status(500).json({ error: "Failed to create service request. Please try again later." });
  }
});

export default router;