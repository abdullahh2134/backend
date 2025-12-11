import express from "express";
import { authMiddleware } from "./userRoutes.js";

const router = express.Router();

router.get("/service-requests", authMiddleware, async (req, res) => {
  try {
    // Only return service requests for the authenticated user
    const requests = await ServiceRequest.find({ userId: req.userId }).sort({ createdAt: -1 });
    res.json(requests);
  } catch (err) {
    // Log error server-side only
    if (process.env.NODE_ENV === "development") {
      console.error("Service Request Error:", err.message);
    }
    res.status(500).json({
      error: "Failed to fetch service requests. Please try again later.",
    });
  }
});

export default router;