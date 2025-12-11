import express from 'express';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { ipKeyGenerator } from 'express-rate-limit';
import userRoutes from './routes/userRoutes.js';
import serviceRequestRoutes from "./routes/serviceRequestRoutes.js";
import zohoRoutes from './routes/zohoRoutes.js'; 
import zohoServiceRequestRoute from "./routes/zohoServiceRequestRoute.js";
import zohoQuoteRoute from "./routes/zohoQuoteRoutes.js";
import zohoInvoiceRoute from "./routes/zohoInvoiceRoutes.js";
import getAccessToken, { getTokenStatus, clearTokenCache } from "./services/zohoService.js";
import zohoReportRoutes from './routes/zohoReportsRoutes.js';
import chatbotRoutes from "./routes/chatbotRoutes..js";

dotenv.config();

const app = express();

// ============================================
// SECURITY MIDDLEWARE 
// ============================================

// 1. Security Headers
app.use(helmet());

// 2. CORS Configuration
const corsOptions = {
  origin: process.env.NODE_ENV === 'production' 
    ? (process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : false)
    : true,
  credentials: true,
  optionsSuccessStatus: 200,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};
app.use(cors(corsOptions));

// 3. Body Parser
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// 4. Request/Response Timeout Middleware
app.use((req, res, next) => {
  req.setTimeout(30000);
  res.setTimeout(30000);
  next();
});

// ============================================
// RATE LIMITING CONFIGURATION
// ============================================

//  All rate limiters now return JSON instead of HTML
const createRateLimiterHandler = (message) => {
  return (req, res) => {
    res.status(429).json({
      message: message,
      retryAfter: Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000)
    });
  };
};

// General API rate limiter (200 requests per 15 minutes)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200, // ✅ Increased from 100
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKeyGenerator,
  handler: createRateLimiterHandler('Too many requests from this IP, please try again later.'),
  skip: (req) => {
    // Don't rate limit health checks
    if (req.path === '/health' || req.path === '/api/health') {
      return true;
    }
    return false;
  },
});


// ✅ Invoice/Quote viewing rate limiter (50 requests per 5 minutes)
const financialDataLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 50, // ✅ Increased from 30
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKeyGenerator,
  handler: createRateLimiterHandler('Too many requests for financial data, please try again in a few minutes.'),
});

// ✅ Progress/Reports rate limiter (100 requests per 10 minutes)
const progressReportsLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 100, // ✅ Increased from 50
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKeyGenerator,
  handler: createRateLimiterHandler('Too many requests for progress reports, please try again later.'),
});

// ✅ Chatbot rate limiter (30 messages per 5 minutes)
const chatbotLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 30, // ✅ Increased from 20
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKeyGenerator,
  handler: createRateLimiterHandler('Too many chatbot requests, please wait before sending more messages.'),
});

// ============================================
// APPLY RATE LIMITERS
// ============================================

// General API rate limiter for all routes
app.use('/api/', apiLimiter);


// ✅ Financial data rate limiters (invoices & quotes)
app.use('/api/invoices/', financialDataLimiter);
app.use('/api/quotes/', financialDataLimiter);

// ✅ Progress/Reports rate limiter
app.use('/api/reports/', progressReportsLimiter);

// ✅ Chatbot rate limiter
app.use('/api/chatbot/', chatbotLimiter);

// ============================================
// ENVIRONMENT VALIDATION
// ============================================

if (!process.env.JWT_SECRET) {
  console.error('❌ JWT_SECRET is not set in environment variables');
  process.exit(1);
}
if (!process.env.MONGO_URI) {
  console.error('❌ MONGO_URI is not set in environment variables');
  process.exit(1);
}

// ============================================
// DATABASE CONNECTION
// ============================================

mongoose.connect(process.env.MONGO_URI, {
  maxPoolSize: 10,
  minPoolSize: 2,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 45000,
})
  .then(() => console.log('✅ MongoDB Connected'))
  .catch(err => {
    console.error('❌ MongoDB Error:', err.message);
    process.exit(1);
  });

// MongoDB connection event handlers
mongoose.connection.on('error', err => {
  console.error('❌ MongoDB runtime error:', err);
});

mongoose.connection.on('disconnected', () => {
  console.warn('⚠️ MongoDB disconnected');
});

// ============================================
// ROUTES
// ============================================

app.use('/api', userRoutes);
app.use('/api', serviceRequestRoutes);
app.use('/api', zohoRoutes);
app.use('/api', zohoServiceRequestRoute);
app.use('/api', zohoQuoteRoute);
app.use('/api', zohoInvoiceRoute);
app.use('/api', zohoReportRoutes);
app.use('/api/chatbot', chatbotRoutes);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'Server is running',
    timestamp: new Date().toISOString(),
    rateLimits: {
      general: '200 requests / 15 min',
      auth: '100 requests / 15 min (in userRoutes.js)',
      financialData: '50 requests / 5 min',
      progressReports: '100 requests / 10 min',
      chatbot: '30 messages / 5 min'
    }
  });
});

// ============================================
// ERROR HANDLING MIDDLEWARE
// ============================================

// 404 Not Found Handler
app.use((req, res) => {
  res.status(404).json({ 
    error: 'Route not found',
    path: req.originalUrl,
  });
});

// Global Error Handler
app.use((err, req, res, next) => {
  const isDev = process.env.NODE_ENV === 'development';
  
  // Extract status code (default to 500)
  const statusCode = err.status || err.statusCode || 500;
  const errorMessage = isDev ? err.message : 'Internal server error';
  
  // Log error details server-side only
  if (isDev) {
    console.error('❌ Server Error:', {
      message: err.message,
      status: statusCode,
      path: req.originalUrl,
      method: req.method
    });
  }
  
  // Send error response WITHOUT interrupting other requests
  res.status(statusCode).json({ 
    error: errorMessage,
    ...(isDev && { stack: err.stack }),
  });
});

// ============================================
// SERVER STARTUP
// ============================================

const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`🔒 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🔓 CORS enabled for: ${corsOptions.origin === true ? 'ALL origins (dev only)' : corsOptions.origin}`);
  console.log(`⏱️  Rate Limiting enabled:`);
  console.log(`   - General API: 200 requests / 15 min`);
  console.log(`   - Auth (userRoutes.js): 100 requests / 15 min`);
  console.log(`   - Invoices/Quotes: 50 requests / 5 min`);
  console.log(`   - Progress/Reports: 100 requests / 10 min`);
  console.log(`   - Chatbot: 30 messages / 5 min`);
});

// ============================================
// GRACEFUL SHUTDOWN
// ============================================

server.on('error', (err) => {
  console.error('❌ Server Error:', err.message);
  process.exit(1);
});

process.on('SIGTERM', () => {
  console.log('⚠️ SIGTERM signal received: closing HTTP server');
  server.close(() => {
    console.log('✅ HTTP server closed');
    mongoose.connection.close(false, () => {
      console.log('✅ MongoDB connection closed');
      process.exit(0);
    });
  });
});

process.on('SIGINT', () => {
  console.log('⚠️ SIGINT signal received: closing HTTP server');
  server.close(() => {
    console.log('✅ HTTP server closed');
    mongoose.connection.close(false, () => {
      console.log('✅ MongoDB connection closed');
      process.exit(0);
    });
  });
});

process.on('uncaughtException', (err) => {
  console.error('❌ Uncaught Exception:', err.message);
  process.exit(1);
});