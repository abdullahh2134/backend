import express from 'express';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';

dotenv.config();

const router = express.Router();

// Rate limiter for OpenAI API endpoints
const openAIRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // Limit each IP to 20 requests per windowMs
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
});

// Bestax company knowledge base - prevent out-of-scope answers
const BESTAX_KNOWLEDGE_BASE = {
  services: [
    'Business Setup & Company Registration',
    'Accounting & Bookkeeping',
    'VAT Filing & Corporate Tax',
    'Transfer Pricing Documentation',
    'Audit Services',
    'Payroll Management',
    'Dubai business setup',
    'Free zone company registration',
    'Tax compliance',
    'Financial reporting'
  ],
  company: {
    name: 'Bestax',
    location: 'Dubai, UAE',
    website: 'www.bestax.ae',
    email: 'support@bestax.ae',
    phone: '+971 4 123 4567'
  },
  restrictions: [
    'Legal advice (refer to lawyer)',
    'Medical advice',
    'Financial investment advice',
    'Non-Bestax services',
    'Personal matters unrelated to services'
  ]
};

// System prompt for OpenAI to keep responses Bestax-focused
const SYSTEM_PROMPT = `You are Bestax Assistant, an AI chatbot for Bestax - a professional accounting and business setup company in Dubai, UAE.

COMPANY INFORMATION:
- Name: Bestax
- Services: ${BESTAX_KNOWLEDGE_BASE.services.join(', ')}
- Email: support@bestax.ae
- Phone: +971 4 123 4567
- Location: Dubai, UAE

GUIDELINES:
1. ONLY answer questions related to Bestax services and offerings
2. Be professional, helpful, and friendly
3. For out-of-scope questions, politely redirect to Bestax services or suggest contacting support
4. If you don't have specific information, acknowledge it and suggest the user contact support
5. Maintain context about Dubai/UAE business environment as it relates to Bestax services
6. Never provide personal financial or legal advice
7. Always encourage users to contact the support team for complex queries

SERVICES YOU CAN HELP WITH:
- Business setup and company registration (mainland and free zones)
- VAT registration and filing
- Corporate tax compliance
- Transfer pricing documentation
- Audit services
- Payroll management
- Financial reporting and bookkeeping
- Document requirements
- Process timelines and costs
- Progress tracking for ongoing services

If a user asks about something outside Bestax services, respond with:
"I appreciate your question, but that's outside my area of expertise as a Bestax assistant. I specialize in [relevant Bestax services]. Is there anything about our services I can help you with? For other inquiries, please contact our support team at support@bestax.ae or +971 4 123 4567."`;

// Validate if query is within Bestax scope
const isWithinScope = (userMessage) => {
  const lowerMessage = userMessage.toLowerCase();
  
  // Forbidden topics
  const forbiddenKeywords = [
    'stock market', 'cryptocurrency', 'forex', 'gambling',
    'medical', 'health', 'doctor', 'medicine',
    'politics', 'religion', 'personal loan',
    'lottery', 'casino'
  ];
  
  for (const keyword of forbiddenKeywords) {
    if (lowerMessage.includes(keyword)) {
      return false;
    }
  }
  
  // Bestax-related keywords (if contains any, it's in scope)
  const bestaxKeywords = [
    'bestax', 'dubai', 'business', 'accounting', 'tax', 'vat',
    'company', 'registration', 'freezone', 'free zone', 'payroll',
    'invoice', 'quote', 'audit', 'financial', 'setup', 'compliance',
    'filing', 'corporate', 'transfer pricing', 'bookkeeping'
  ];
  
  for (const keyword of bestaxKeywords) {
    if (lowerMessage.includes(keyword)) {
      return true;
    }
  }
  
  // Default: allow with warning in response
  return true;
};

// Call OpenAI API
const callOpenAI = async (messages) => {
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: messages,
        temperature: 0.7,
        max_tokens: 500,
        top_p: 0.9
      })
    });

    if (!response.ok) {
      throw new Error(`OpenAI API error: ${response.statusText}`);
    }

    const data = await response.json();
    return data.choices[0].message.content;
  } catch (error) {
    // Log error server-side only, don't expose details to client
    if (process.env.NODE_ENV === 'development') {
      console.error('OpenAI API Error:', error);
    }
    throw error;
  }
};

// POST /api/chatbot/message - Send message and get AI response
router.post('/message', openAIRateLimiter, async (req, res) => {
  try {
    const { message, chatbotId, conversationHistory = [] } = req.body;

    // Validate input
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message cannot be empty' });
    }

    if (message.length > 500) {
      return res.status(400).json({ error: 'Message too long (max 500 characters)' });
    }

    // Check if within scope
    if (!isWithinScope(message)) {
      return res.status(400).json({
        error: 'Out of scope',
        message: 'I can only help with Bestax-related questions. Please ask about our services or contact support.'
      });
    }

    // Build conversation messages for OpenAI
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...conversationHistory.map(msg => ({
        role: msg.role,
        content: msg.content
      })),
      { role: 'user', content: message }
    ];

    // Get response from OpenAI
    const aiResponse = await callOpenAI(messages);

    // Return response
    res.json({
      success: true,
      message: aiResponse,
      chatbotId: chatbotId || 'general',
      timestamp: new Date()
    });

  } catch (error) {
    // Log error server-side only, don't expose details to client
    if (process.env.NODE_ENV === 'development') {
      console.error('Chatbot Error:', error);
    }
    res.status(500).json({
      success: false,
      error: 'Failed to process message',
      message: 'Sorry, I encountered an error. Please try again or contact support@bestax.ae'
    });
  }
});

// GET /api/chatbot/config - Get chatbot configuration
router.get('/config', (req, res) => {
  try {
    res.json({
      success: true,
      config: {
        chatbots: [
          {
            id: 'general',
            name: 'Bestax Assistant',
            description: 'General support and information',
            icon: 'sparkles',
            color: '#1976d2'
          },
          {
            id: 'dubai_business_setup',
            name: 'Dubai Business Setup',
            description: 'Specialized in Dubai business registration',
            icon: 'business',
            color: '#4caf50'
          },
          {
            id: 'dubai_taxes',
            name: 'Dubai Taxes',
            description: 'UAE tax regulations and compliance',
            icon: 'calculator',
            color: '#ff9800'
          },
          {
            id: 'accounting',
            name: 'Accounting Services',
            description: 'Bookkeeping and financial reporting',
            icon: 'document-text',
            color: '#9c27b0'
          }
        ],
        companyInfo: BESTAX_KNOWLEDGE_BASE.company,
        scope: BESTAX_KNOWLEDGE_BASE.services
      }
    });
  } catch (error) {
    // Log error server-side only
    if (process.env.NODE_ENV === 'development') {
      console.error('Config Error:', error);
    }
    res.status(500).json({
      success: false,
      error: 'Failed to fetch configuration'
    });
  }
});

// POST /api/chatbot/validate-scope - Check if message is within scope (optional)
router.post('/validate-scope', (req, res) => {
  try {
    const { message } = req.body;

    if (!message) {
      return res.status(400).json({ error: 'Message required' });
    }

    const inScope = isWithinScope(message);

    res.json({
      success: true,
      inScope: inScope,
      message: inScope 
        ? 'Question is within Bestax scope' 
        : 'Question appears to be outside Bestax services'
    });
  } catch (error) {
    // Log error server-side only
    if (process.env.NODE_ENV === 'development') {
      console.error('Validation Error:', error);
    }
    res.status(500).json({
      success: false,
      error: 'Failed to validate scope'
    });
  }
});

export default router;